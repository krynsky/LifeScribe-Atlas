"""Phase C Taxonomy Repository: 2-level Life Domains + SKOS-lite Controlled Tag Vocabulary."""

from __future__ import annotations

import json
import re
import sqlite3
import uuid
from typing import TYPE_CHECKING, Any

from lifescribe.config import utc_now_iso
from lifescribe.db.connection import Database

if TYPE_CHECKING:
    from lifescribe.db.repositories.settings import SettingsRepository

DOMAINS_KEY = "life_domains"


def _norm_tag(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip()).lower()

LIFE_PILLARS_PRESET: tuple[str, ...] = (
    "Career",
    "Communication",
    "Creative & Publishing",
    "Events",
    "Finance",
    "Genealogy",
    "Health",
    "Hobbies & Sports",
    "Knowledge",
    "Personal & Family",
    "Social Media",
    "Travel & Places",
    "Unclassified",
)

VALID_CONCEPT_KINDS = ("topic", "event", "organization", "place", "category")
VALID_TAG_IMPORT_POLICIES = ("auto_clean", "stage_review", "known_only", "ignore_all")


def clean_concept_label(raw: str) -> str:
    """Clean raw extracted keyword/category text (trim, strip leading #, collapse spaces)."""
    val = re.sub(r"\s+", " ", (raw or "").strip())
    if val.startswith("#") and len(val) > 1:
        val = val.lstrip("#").strip()
    return val[:120]


def _humanize_person_name(raw: str) -> str:
    """Convert WordPress slug-style tags like 'matt-mullenweg' or 'louis_gray' to 'Matt Mullenweg'."""
    val = (raw or "").strip()
    if not val or "@" in val:
        return val[:120]
    if " " not in val and ("-" in val or "_" in val):
        parts = [p for p in re.split(r"[-_]+", val) if p]
        if len(parts) >= 2:
            return " ".join(p.capitalize() if p.islower() else p for p in parts)[:120]
    if val.islower() and " " in val:
        return " ".join(p.capitalize() for p in val.split())[:120]
    return val[:120]


def _tag_type_to_concept_kind(tag_type: str) -> str:
    t = (tag_type or "").strip().lower()
    if t in ("place", "category", "event", "organization"):
        return t
    return "topic"


def _follow_concept_merge(conn: sqlite3.Connection, concept_id: str) -> str:
    visited: set[str] = set()
    cur = concept_id
    while cur and cur not in visited:
        visited.add(cur)
        row = conn.execute(
            "SELECT status, merged_into_id FROM concepts WHERE id = ?",
            (cur,),
        ).fetchone()
        if not row or row["status"] != "merged" or not row["merged_into_id"]:
            return cur
        cur = row["merged_into_id"]
    return cur


def resolve_concept_in_tx(
    conn: sqlite3.Connection,
    *,
    item_id: str,
    raw_label: str,
    tag_type: str = "keyword",
    source: str = "export",
    verified: bool = False,
    source_platform: str = "",
    tag_import_policy: str = "auto_clean",
    default_status: str = "unreviewed",
) -> str | None:
    """Resolve an extracted non-person tag via `concept_aliases` & `concepts`, supporting XMP `|` hierarchies."""
    if source != "manual" and tag_import_policy == "ignore_all":
        return None

    cleaned = clean_concept_label(raw_label)
    if not cleaned:
        return None

    norm_full = _norm_tag(cleaned)
    plat = (source_platform or "").strip().lower()
    kind = _tag_type_to_concept_kind(tag_type)
    now = utc_now_iso()

    # 1. Exact alias lookup (platform-scoped first, then global)
    matched_id: str | None = None
    alias_row = conn.execute(
        """
        SELECT concept_id FROM concept_aliases
        WHERE normalized_value = ? AND source_platform IN (?, '')
        ORDER BY CASE WHEN source_platform = ? THEN 0 ELSE 1 END
        LIMIT 1
        """,
        (norm_full, plat, plat),
    ).fetchone()
    if alias_row:
        matched_id = _follow_concept_merge(conn, alias_row["concept_id"])

    # 2. Direct canonical/unreviewed/ignored concept lookup by normalized label
    if not matched_id:
        c_row = conn.execute(
            """
            SELECT id FROM concepts
            WHERE normalized_label = ?
            ORDER BY CASE WHEN status = 'canonical' THEN 0 WHEN status = 'ignored' THEN 1 ELSE 2 END
            LIMIT 1
            """,
            (norm_full,),
        ).fetchone()
        if c_row:
            matched_id = _follow_concept_merge(conn, c_row["id"])

    # 3. Respect 'known_only' policy for unmatched external tags
    if not matched_id and source != "manual" and tag_import_policy == "known_only":
        return None

    # 4. If unmatched, handle XMP pipe-delimited hierarchy (e.g., "Places|Europe|Italy") or create flat concept
    if not matched_id:
        create_status = "canonical" if source == "manual" else default_status
        segments = [clean_concept_label(s) for s in cleaned.split("|") if clean_concept_label(s)]
        if not segments:
            return None

        parent_id: str | None = None
        for seg in segments:
            seg_norm = _norm_tag(seg)
            existing_seg = conn.execute(
                """
                SELECT id FROM concepts
                WHERE normalized_label = ?
                ORDER BY CASE WHEN status = 'canonical' THEN 0 ELSE 1 END
                LIMIT 1
                """,
                (seg_norm,),
            ).fetchone()
            if existing_seg:
                seg_id = _follow_concept_merge(conn, existing_seg["id"])
                # If this segment has no parent yet and we have a parent from the XMP path, nest it safely
                if parent_id and seg_id != parent_id:
                    cur_parent = conn.execute("SELECT parent_id FROM concepts WHERE id = ?", (seg_id,)).fetchone()
                    if cur_parent and cur_parent["parent_id"] is None:
                        conn.execute(
                            "UPDATE concepts SET parent_id = ?, updated_at = ? WHERE id = ?",
                            (parent_id, now, seg_id),
                        )
            else:
                seg_id = f"concept_{uuid.uuid4().hex[:12]}"
                conn.execute(
                    """
                    INSERT INTO concepts (
                        id, pref_label, normalized_label, concept_kind,
                        parent_id, status, description, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)
                    """,
                    (seg_id, seg, seg_norm, kind, parent_id, create_status, now, now),
                )
                conn.execute(
                    """
                    INSERT OR IGNORE INTO concept_aliases (
                        concept_id, raw_value, normalized_value, source_platform, created_at
                    )
                    VALUES (?, ?, ?, '', ?)
                    """,
                    (seg_id, seg, seg_norm, now),
                )
            parent_id = seg_id

        matched_id = parent_id
        # Remember the full pipe-delimited path as an alias on the leaf concept
        if matched_id and len(segments) > 1:
            conn.execute(
                """
                INSERT OR IGNORE INTO concept_aliases (
                    concept_id, raw_value, normalized_value, source_platform, created_at
                )
                VALUES (?, ?, ?, '', ?)
                """,
                (matched_id, cleaned, norm_full, now),
            )

    # Link item to resolved concept (preserving raw_label!)
    conn.execute(
        """
        INSERT INTO item_concepts (
            item_id, concept_id, raw_label, normalized_label, source, verified
        )
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(item_id, normalized_label, source) DO UPDATE SET
            concept_id = excluded.concept_id,
            verified = MAX(item_concepts.verified, excluded.verified)
        """,
        (item_id, matched_id, cleaned, norm_full, source, 1 if verified else 0),
    )
    return matched_id


class TaxonomyRepository:
    """Manages 2-level Life Domains and SKOS-lite Controlled Tag Vocabulary."""

    def __init__(self, db: Database, settings_repo: SettingsRepository) -> None:
        self.db = db
        self.settings = settings_repo

    # ------------------------------------------------------------------
    # PART 1: 2-LEVEL LIFE DOMAINS
    # ------------------------------------------------------------------

    def ensure_domains_seeded(self) -> None:
        """Seed `life_domains` preserving existing archives intact, or using Life Pillars for fresh archives."""
        with self.db.write() as conn:
            existing_count = int(conn.execute("SELECT COUNT(*) FROM life_domains").fetchone()[0])
            if existing_count > 0:
                return

            # Detect whether this is an existing archive or a fresh brand-new archive
            has_sources = conn.execute("SELECT 1 FROM sources LIMIT 1").fetchone() is not None
            has_items = conn.execute("SELECT 1 FROM items LIMIT 1").fetchone() is not None
            stored_row = conn.execute("SELECT value_json FROM settings WHERE key = ?", (DOMAINS_KEY,)).fetchone()
            has_custom_domains = stored_row is not None

            if has_sources or has_items or has_custom_domains:
                # Preserve existing archive domains untouched!
                seed_names = self.settings.get_domains()
            else:
                # Brand-new archive gets the clean Life Pillars preset
                seed_names = list(LIFE_PILLARS_PRESET)

            if not any(n.lower() == "unclassified" for n in seed_names):
                seed_names.append("Unclassified")

            now = utc_now_iso()
            for idx, name in enumerate(seed_names):
                clean = name.strip()
                if not clean:
                    continue
                is_sys = 1 if clean.lower() == "unclassified" else 0
                conn.execute(
                    """
                    INSERT OR IGNORE INTO life_domains (
                        id, name, parent_id, sort_order, is_system, created_at, updated_at
                    )
                    VALUES (?, ?, NULL, ?, ?, ?, ?)
                    """,
                    (f"dom_{uuid.uuid4().hex[:10]}", clean, idx * 10, is_sys, now, now),
                )

            # Keep legacy settings key synced
            all_names = [
                r["name"]
                for r in conn.execute(
                    "SELECT name FROM life_domains ORDER BY lower(name) ASC"
                ).fetchall()
            ]
            conn.execute(
                """
                INSERT INTO settings (key, value_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (DOMAINS_KEY, json.dumps(all_names, ensure_ascii=False), now),
            )

    def _sync_domains_settings_key(self, conn: sqlite3.Connection) -> list[str]:
        rows = conn.execute(
            "SELECT name FROM life_domains ORDER BY lower(name) ASC"
        ).fetchall()
        names = [r["name"] for r in rows]
        now = utc_now_iso()
        conn.execute(
            """
            INSERT INTO settings (key, value_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (DOMAINS_KEY, json.dumps(names, ensure_ascii=False), now),
        )
        return names

    def list_domains_tree(self) -> dict[str, Any]:
        with self.db.read() as conn:
            rows = conn.execute(
                """
                SELECT d.id, d.name, d.parent_id, d.sort_order, d.is_system,
                       COUNT(i.id) AS item_count
                FROM life_domains d
                LEFT JOIN items i ON i.domain = d.name
                GROUP BY d.id
                ORDER BY lower(d.name) ASC
                """
            ).fetchall()

        by_id: dict[str, dict[str, Any]] = {}
        flat: list[dict[str, Any]] = []
        for r in rows:
            node = {
                "id": r["id"],
                "name": r["name"],
                "parent_id": r["parent_id"],
                "parent_name": None,
                "sort_order": int(r["sort_order"] or 0),
                "is_system": bool(r["is_system"]),
                "item_count": int(r["item_count"] or 0),
                "total_item_count": int(r["item_count"] or 0),
                "children": [],
            }
            by_id[node["id"]] = node
            flat.append(node)

        roots: list[dict[str, Any]] = []
        for node in flat:
            pid = node["parent_id"]
            if pid and pid in by_id:
                parent = by_id[pid]
                node["parent_name"] = parent["name"]
                parent["children"].append(node)
                parent["total_item_count"] += node["item_count"]
            else:
                roots.append(node)

        return {
            "tree": roots,
            "flat": flat,
            "names": [n["name"] for n in flat],
            "life_pillars_preset": list(LIFE_PILLARS_PRESET),
        }

    def create_domain(self, *, name: str, parent_id: str | None = None) -> dict[str, Any]:
        clean = name.strip()
        if not clean:
            raise ValueError("Domain name is required.")
        if len(clean) > 80:
            raise ValueError("Domain name must be 80 characters or fewer.")

        now = utc_now_iso()
        with self.db.write() as conn:
            dup = conn.execute(
                "SELECT 1 FROM life_domains WHERE lower(name) = lower(?)",
                (clean,),
            ).fetchone()
            if dup:
                raise ValueError(f"A Life Domain named '{clean}' already exists.")

            resolved_parent: str | None = None
            if parent_id:
                prow = conn.execute(
                    "SELECT id, parent_id, is_system FROM life_domains WHERE id = ?",
                    (parent_id,),
                ).fetchone()
                if not prow:
                    raise ValueError("Parent domain not found.")
                if prow["is_system"]:
                    raise ValueError("Cannot nest sub-domains under 'Unclassified'.")
                if prow["parent_id"] is not None:
                    raise ValueError("Life Domains support up to 2 levels (Domain → Sub-Domain).")
                resolved_parent = prow["id"]

            max_order = int(conn.execute("SELECT COALESCE(MAX(sort_order), 0) FROM life_domains").fetchone()[0])
            did = f"dom_{uuid.uuid4().hex[:10]}"
            conn.execute(
                """
                INSERT INTO life_domains (id, name, parent_id, sort_order, is_system, created_at, updated_at)
                VALUES (?, ?, ?, ?, 0, ?, ?)
                """,
                (did, clean, resolved_parent, max_order + 10, now, now),
            )
            self._sync_domains_settings_key(conn)

        return self.list_domains_tree()

    def update_domain(
        self,
        domain_id: str,
        *,
        name: str | None = None,
        parent_id: str | None = ...,  # type: ignore[assignment]
    ) -> dict[str, Any]:
        now = utc_now_iso()
        items_updated = 0
        with self.db.write() as conn:
            row = conn.execute("SELECT * FROM life_domains WHERE id = ?", (domain_id,)).fetchone()
            if not row:
                raise ValueError("Life Domain not found.")

            old_name = row["name"]
            new_name = old_name
            if name is not None:
                clean = name.strip()
                if not clean:
                    raise ValueError("Domain name cannot be empty.")
                if len(clean) > 80:
                    raise ValueError("Domain name must be 80 characters or fewer.")
                if row["is_system"] and clean.lower() != old_name.lower():
                    raise ValueError("'Unclassified' is the built-in fallback domain and cannot be renamed.")
                dup = conn.execute(
                    "SELECT 1 FROM life_domains WHERE lower(name) = lower(?) AND id != ?",
                    (clean, domain_id),
                ).fetchone()
                if dup:
                    raise ValueError(f"A Life Domain named '{clean}' already exists.")
                new_name = clean

            new_parent_id = row["parent_id"]
            if parent_id is not ...:
                if row["is_system"] and parent_id is not None:
                    raise ValueError("'Unclassified' cannot be nested under another domain.")
                if parent_id is None or parent_id == "":
                    new_parent_id = None
                else:
                    if parent_id == domain_id:
                        raise ValueError("A domain cannot be its own parent.")
                    prow = conn.execute(
                        "SELECT id, parent_id, is_system FROM life_domains WHERE id = ?",
                        (parent_id,),
                    ).fetchone()
                    if not prow:
                        raise ValueError("Parent domain not found.")
                    if prow["is_system"]:
                        raise ValueError("Cannot nest under 'Unclassified'.")
                    if prow["parent_id"] is not None:
                        raise ValueError("Life Domains support up to 2 levels (Domain → Sub-Domain).")
                    has_children = conn.execute(
                        "SELECT 1 FROM life_domains WHERE parent_id = ? LIMIT 1",
                        (domain_id,),
                    ).fetchone()
                    if has_children:
                        raise ValueError("Move or promote this domain's sub-domains before nesting it under another domain.")
                    new_parent_id = prow["id"]

            conn.execute(
                "UPDATE life_domains SET name = ?, parent_id = ?, updated_at = ? WHERE id = ?",
                (new_name, new_parent_id, now, domain_id),
            )

            # Propagate rename to items, FTS5, sources, and saved rules
            if new_name != old_name:
                item_ids = [
                    r["id"]
                    for r in conn.execute("SELECT id FROM items WHERE domain = ?", (old_name,)).fetchall()
                ]
                if item_ids:
                    conn.execute(
                        "UPDATE items SET domain = ?, updated_at = ? WHERE domain = ?",
                        (new_name, now, old_name),
                    )
                    from lifescribe.db.repositories.items import rebuild_item_fts

                    for iid in item_ids:
                        rebuild_item_fts(conn, iid)
                    items_updated = len(item_ids)

                for srow in conn.execute(
                    "SELECT id, default_domain, folder_domain_map_json FROM sources"
                ).fetchall():
                    changed = False
                    new_def = srow["default_domain"]
                    if new_def == old_name:
                        new_def = new_name
                        changed = True
                    fmap = json.loads(srow["folder_domain_map_json"] or "{}")
                    for k, v in list(fmap.items()):
                        if v == old_name:
                            fmap[k] = new_name
                            changed = True
                    if changed:
                        conn.execute(
                            "UPDATE sources SET default_domain = ?, folder_domain_map_json = ? WHERE id = ?",
                            (new_def, json.dumps(fmap, ensure_ascii=False), srow["id"]),
                        )

                for rrow in conn.execute(
                    "SELECT id, conditions_json, actions_json FROM classification_rules"
                ).fetchall():
                    changed = False
                    conds = json.loads(rrow["conditions_json"] or "{}")
                    acts = json.loads(rrow["actions_json"] or "{}")
                    if isinstance(conds.get("domain_in"), list):
                        new_din = [new_name if d == old_name else d for d in conds["domain_in"]]
                        if new_din != conds["domain_in"]:
                            conds["domain_in"] = new_din
                            changed = True
                    if acts.get("set_domain") == old_name:
                        acts["set_domain"] = new_name
                        changed = True
                    if changed:
                        conn.execute(
                            "UPDATE classification_rules SET conditions_json = ?, actions_json = ? WHERE id = ?",
                            (
                                json.dumps(conds, ensure_ascii=False),
                                json.dumps(acts, ensure_ascii=False),
                                rrow["id"],
                            ),
                        )

            self._sync_domains_settings_key(conn)

        res = self.list_domains_tree()
        res["items_updated"] = items_updated
        return res

    def delete_domain(self, domain_id: str, *, reassign_to: str = "Unclassified") -> dict[str, Any]:
        now = utc_now_iso()
        items_moved = 0
        with self.db.write() as conn:
            row = conn.execute("SELECT * FROM life_domains WHERE id = ?", (domain_id,)).fetchone()
            if not row:
                raise ValueError("Life Domain not found.")
            if row["is_system"]:
                raise ValueError("'Unclassified' is the built-in fallback domain and cannot be deleted.")

            old_name = row["name"]
            target_name = reassign_to.strip() or "Unclassified"
            target_row = conn.execute(
                "SELECT name FROM life_domains WHERE lower(name) = lower(?) AND id != ?",
                (target_name, domain_id),
            ).fetchone()
            if not target_row:
                target_name = "Unclassified"
            else:
                target_name = target_row["name"]

            # Promote any sub-domains to top-level before deleting parent
            conn.execute(
                "UPDATE life_domains SET parent_id = NULL, updated_at = ? WHERE parent_id = ?",
                (now, domain_id),
            )

            # Reassign items + rebuild FTS5
            item_ids = [
                r["id"]
                for r in conn.execute("SELECT id FROM items WHERE domain = ?", (old_name,)).fetchall()
            ]
            if item_ids:
                from lifescribe.db.repositories.items import rebuild_item_fts

                conn.execute(
                    "UPDATE items SET domain = ?, updated_at = ? WHERE domain = ?",
                    (target_name, now, old_name),
                )
                for iid in item_ids:
                    rebuild_item_fts(conn, iid)
                items_moved = len(item_ids)

            # Update sources referencing the deleted domain
            for srow in conn.execute(
                "SELECT id, default_domain, folder_domain_map_json FROM sources"
            ).fetchall():
                changed = False
                new_def = srow["default_domain"]
                if new_def == old_name:
                    new_def = target_name
                    changed = True
                fmap = json.loads(srow["folder_domain_map_json"] or "{}")
                for k, v in list(fmap.items()):
                    if v == old_name:
                        fmap[k] = target_name
                        changed = True
                if changed:
                    conn.execute(
                        "UPDATE sources SET default_domain = ?, folder_domain_map_json = ? WHERE id = ?",
                        (new_def, json.dumps(fmap, ensure_ascii=False), srow["id"]),
                    )

            conn.execute("DELETE FROM life_domains WHERE id = ?", (domain_id,))
            self._sync_domains_settings_key(conn)

        res = self.list_domains_tree()
        res["items_moved"] = items_moved
        res["reassigned_to"] = target_name
        return res

    def reset_to_life_pillars(self) -> dict[str, Any]:
        """Add any missing Life Pillars preset domains (non-destructive if items use existing ones)."""
        now = utc_now_iso()
        with self.db.write() as conn:
            for idx, name in enumerate(LIFE_PILLARS_PRESET):
                exists = conn.execute(
                    "SELECT 1 FROM life_domains WHERE lower(name) = lower(?)",
                    (name,),
                ).fetchone()
                if not exists:
                    is_sys = 1 if name.lower() == "unclassified" else 0
                    conn.execute(
                        """
                        INSERT INTO life_domains (id, name, parent_id, sort_order, is_system, created_at, updated_at)
                        VALUES (?, ?, NULL, ?, ?, ?, ?)
                        """,
                        (f"dom_{uuid.uuid4().hex[:10]}", name, idx * 10, is_sys, now, now),
                    )
            self._sync_domains_settings_key(conn)
        return self.list_domains_tree()

    # ------------------------------------------------------------------
    # PART 2: SKOS-LITE CONTROLLED VOCABULARY (CONCEPTS & ALIASES)
    # ------------------------------------------------------------------

    def sync_from_item_tags(self) -> dict[str, int]:
        """Idempotently backfill `concepts`, `concept_aliases`, and `item_concepts` from non-person `item_tags`."""
        processed = 0
        with self.db.write() as conn:
            concepts_before = int(conn.execute("SELECT COUNT(*) FROM concepts").fetchone()[0])
            links_before = int(conn.execute("SELECT COUNT(*) FROM item_concepts").fetchone()[0])

            # Ensure curated managed_tags are marked canonical
            managed = self.settings.get_managed_tags()
            now = utc_now_iso()
            for mt in managed:
                if mt.get("tag_type") == "person":
                    continue
                val = clean_concept_label(mt.get("value", ""))
                if not val:
                    continue
                norm = _norm_tag(val)
                kind = _tag_type_to_concept_kind(mt.get("tag_type", "topic"))
                exists = conn.execute(
                    "SELECT id FROM concepts WHERE normalized_label = ? LIMIT 1",
                    (norm,),
                ).fetchone()
                if not exists:
                    cid = f"concept_{uuid.uuid4().hex[:12]}"
                    conn.execute(
                        """
                        INSERT INTO concepts (
                            id, pref_label, normalized_label, concept_kind,
                            parent_id, status, description, created_at, updated_at
                        )
                        VALUES (?, ?, ?, ?, NULL, 'canonical', '', ?, ?)
                        """,
                        (cid, val, norm, kind, now, now),
                    )
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO concept_aliases (
                            concept_id, raw_value, normalized_value, source_platform, created_at
                        )
                        VALUES (?, ?, ?, '', ?)
                        """,
                        (cid, val, norm, now),
                    )

            rows = conn.execute(
                """
                SELECT t.item_id, t.tag_type, t.value, t.source, t.verified, i.source_platform
                FROM item_tags t
                JOIN items i ON i.id = t.item_id
                WHERE t.tag_type != 'person'
                """
            ).fetchall()

            for r in rows:
                processed += 1
                resolve_concept_in_tx(
                    conn,
                    item_id=r["item_id"],
                    raw_label=r["value"],
                    tag_type=r["tag_type"],
                    source=r["source"],
                    verified=bool(r["verified"]),
                    source_platform=r["source_platform"] or "",
                    tag_import_policy="auto_clean",
                    default_status="unreviewed",
                )

            concepts_after = int(conn.execute("SELECT COUNT(*) FROM concepts").fetchone()[0])
            links_after = int(conn.execute("SELECT COUNT(*) FROM item_concepts").fetchone()[0])

        return {
            "processed_tags": processed,
            "concepts_created": max(0, concepts_after - concepts_before),
            "links_created": max(0, links_after - links_before),
        }

    def ensure_initial_sync(self) -> None:
        with self.db.read() as conn:
            has_links = conn.execute("SELECT 1 FROM item_concepts LIMIT 1").fetchone()
            if has_links:
                return
            has_tags = conn.execute(
                "SELECT 1 FROM item_tags WHERE tag_type != 'person' LIMIT 1"
            ).fetchone()
            if not has_tags:
                return
        self.sync_from_item_tags()

    def list_concepts(
        self,
        *,
        q: str = "",
        status: str = "all",
        concept_kind: str = "",
        hide_people: bool = False,
        people_filter: str = "all",
        sort: str = "count_desc",
        offset: int = 0,
        limit: int = 40,
    ) -> dict[str, Any]:
        safe_limit = max(1, min(limit, 200))
        safe_offset = max(0, offset)

        person_match_sql = """EXISTS (
            SELECT 1 FROM people p
            WHERE p.status = 'active'
              AND (
                  lower(trim(p.display_name)) = c.normalized_label
                  OR EXISTS (
                      SELECT 1 FROM person_identities pi
                      WHERE pi.person_id = p.id
                        AND pi.identifier_type IN ('name', 'xmp_face', 'alias')
                        AND pi.normalized_value = c.normalized_label
                  )
              )
        )"""

        where_parts: list[str] = ["c.status != 'merged'"]
        params: list[Any] = []
        if status in ("canonical", "unreviewed", "ignored"):
            where_parts.append("c.status = ?")
            params.append(status)
        elif status == "active":
            where_parts.append("c.status IN ('canonical', 'unreviewed')")

        if concept_kind in VALID_CONCEPT_KINDS:
            where_parts.append("c.concept_kind = ?")
            params.append(concept_kind)

        eff_people_filter = "non_people" if hide_people else people_filter
        if eff_people_filter == "non_people":
            where_parts.append(f"NOT {person_match_sql}")
        elif eff_people_filter == "people_only":
            where_parts.append(person_match_sql)

        q_clean = q.strip().lower()
        if q_clean:
            like = f"%{q_clean}%"
            where_parts.append(
                """(
                    lower(c.pref_label) LIKE ?
                    OR EXISTS (
                        SELECT 1 FROM concept_aliases ca
                        WHERE ca.concept_id = c.id AND (lower(ca.raw_value) LIKE ? OR ca.normalized_value LIKE ?)
                    )
                )"""
            )
            params.extend([like, like, like])

        where_sql = " AND ".join(where_parts)
        order_sql = (
            "lower(c.pref_label) ASC"
            if sort == "alpha_asc"
            else "item_count DESC, lower(c.pref_label) ASC"
        )

        with self.db.read() as conn:
            counts_row = conn.execute(
                """
                SELECT
                    SUM(CASE WHEN status = 'canonical' THEN 1 ELSE 0 END) AS canonical_count,
                    SUM(CASE WHEN status = 'unreviewed' THEN 1 ELSE 0 END) AS unreviewed_count,
                    SUM(CASE WHEN status = 'ignored' THEN 1 ELSE 0 END) AS ignored_count
                FROM concepts
                """
            ).fetchone()

            total = int(
                conn.execute(f"SELECT COUNT(*) FROM concepts c WHERE {where_sql}", params).fetchone()[0]
            )

            rows = conn.execute(
                f"""
                SELECT
                    c.id, c.pref_label, c.normalized_label, c.concept_kind,
                    c.parent_id, p.pref_label AS parent_label,
                    c.status, c.description, c.updated_at,
                    CASE WHEN {person_match_sql} THEN 1 ELSE 0 END AS is_person_match,
                    COUNT(DISTINCT ic.item_id) AS item_count
                FROM concepts c
                LEFT JOIN concepts p ON p.id = c.parent_id
                LEFT JOIN item_concepts ic ON ic.concept_id = c.id
                WHERE {where_sql}
                GROUP BY c.id
                ORDER BY {order_sql}
                LIMIT ? OFFSET ?
                """,
                [*params, safe_limit, safe_offset],
            ).fetchall()

            cids = [r["id"] for r in rows]
            aliases_by_concept: dict[str, list[dict[str, Any]]] = {cid: [] for cid in cids}
            if cids:
                ph = ",".join("?" for _ in cids)
                arows = conn.execute(
                    f"""
                    SELECT id, concept_id, raw_value, normalized_value, source_platform
                    FROM concept_aliases
                    WHERE concept_id IN ({ph})
                    ORDER BY raw_value ASC
                    """,
                    cids,
                ).fetchall()
                for ar in arows:
                    aliases_by_concept[ar["concept_id"]].append(
                        {
                            "id": ar["id"],
                            "value": ar["raw_value"],
                            "normalized_value": ar["normalized_value"],
                            "source_platform": ar["source_platform"],
                        }
                    )

            # Lightweight list of canonical parent choices for nesting dropdowns
            parent_choices = [
                {"id": pr["id"], "pref_label": pr["pref_label"], "parent_id": pr["parent_id"]}
                for pr in conn.execute(
                    """
                    SELECT id, pref_label, parent_id FROM concepts
                    WHERE status IN ('canonical', 'unreviewed')
                    ORDER BY CASE WHEN status = 'canonical' THEN 0 ELSE 1 END, lower(pref_label) ASC
                    LIMIT 250
                    """
                ).fetchall()
            ]

            concepts_out = [
                {
                    "id": r["id"],
                    "pref_label": r["pref_label"],
                    "normalized_label": r["normalized_label"],
                    "concept_kind": r["concept_kind"],
                    "parent_id": r["parent_id"],
                    "parent_label": r["parent_label"],
                    "status": r["status"],
                    "description": r["description"] or "",
                    "is_person_match": bool(r["is_person_match"]),
                    "item_count": int(r["item_count"] or 0),
                    "aliases": aliases_by_concept.get(r["id"], []),
                    "updated_at": r["updated_at"],
                }
                for r in rows
            ]

            # Count active/unreviewed concepts that exact-match an active person name/face
            people_match_count = int(
                conn.execute(
                    """
                    SELECT COUNT(*) FROM concepts c
                    WHERE c.status IN ('canonical', 'unreviewed')
                      AND EXISTS (
                          SELECT 1 FROM people p
                          WHERE p.status = 'active'
                            AND (
                                lower(trim(p.display_name)) = c.normalized_label
                                OR EXISTS (
                                    SELECT 1 FROM person_identities pi
                                    WHERE pi.person_id = p.id
                                      AND pi.identifier_type IN ('name', 'xmp_face', 'alias')
                                      AND pi.normalized_value = c.normalized_label
                                )
                            )
                      )
                    """
                ).fetchone()[0]
            )

        return {
            "concepts": concepts_out,
            "total": total,
            "offset": safe_offset,
            "limit": safe_limit,
            "canonical_count": int(counts_row["canonical_count"] or 0),
            "unreviewed_count": int(counts_row["unreviewed_count"] or 0),
            "ignored_count": int(counts_row["ignored_count"] or 0),
            "people_match_count": people_match_count,
            "parent_choices": parent_choices,
        }

    def get_concepts_tree(
        self,
        *,
        status: str = "active",
        q: str = "",
        concept_kind: str = "",
        hide_people: bool = False,
        people_filter: str = "all",
    ) -> dict[str, Any]:
        """Return a hierarchical tree of concepts with rolled-up item counts across descendants."""
        person_match_sql = """EXISTS (
            SELECT 1 FROM people p
            WHERE p.status = 'active'
              AND (
                  lower(trim(p.display_name)) = c.normalized_label
                  OR EXISTS (
                      SELECT 1 FROM person_identities pi
                      WHERE pi.person_id = p.id
                        AND pi.identifier_type IN ('name', 'xmp_face', 'alias')
                        AND pi.normalized_value = c.normalized_label
                  )
              )
        )"""
        where_parts = ["c.status != 'merged'"]
        params: list[Any] = []
        if status in ("canonical", "unreviewed", "ignored"):
            where_parts.append("c.status = ?")
            params.append(status)
        elif status == "active":
            where_parts.append("c.status IN ('canonical', 'unreviewed')")
        if concept_kind in VALID_CONCEPT_KINDS:
            where_parts.append("c.concept_kind = ?")
            params.append(concept_kind)
        eff_people_filter = "non_people" if hide_people else people_filter
        if eff_people_filter == "non_people":
            where_parts.append(f"NOT {person_match_sql}")
        elif eff_people_filter == "people_only":
            where_parts.append(person_match_sql)

        where_sql = " AND ".join(where_parts)
        with self.db.read() as conn:
            rows = conn.execute(
                f"""
                SELECT
                    c.id, c.pref_label, c.normalized_label, c.concept_kind,
                    c.parent_id, c.status,
                    CASE WHEN {person_match_sql} THEN 1 ELSE 0 END AS is_person_match,
                    COUNT(DISTINCT ic.item_id) AS item_count
                FROM concepts c
                LEFT JOIN item_concepts ic ON ic.concept_id = c.id
                WHERE {where_sql}
                GROUP BY c.id
                ORDER BY item_count DESC, lower(c.pref_label) ASC
                LIMIT 1000
                """,
                params,
            ).fetchall()

        nodes: dict[str, dict[str, Any]] = {}
        for r in rows:
            nodes[r["id"]] = {
                "id": r["id"],
                "pref_label": r["pref_label"],
                "concept_kind": r["concept_kind"],
                "parent_id": r["parent_id"],
                "status": r["status"],
                "is_person_match": bool(r["is_person_match"]),
                "item_count": int(r["item_count"] or 0),
                "total_item_count": int(r["item_count"] or 0),
                "children": [],
            }

        roots: list[dict[str, Any]] = []
        for node in nodes.values():
            pid = node["parent_id"]
            if pid and pid in nodes and pid != node["id"]:
                nodes[pid]["children"].append(node)
            else:
                roots.append(node)

        def _rollup(node: dict[str, Any], visited: set[str]) -> int:
            if node["id"] in visited:
                return node["item_count"]
            visited.add(node["id"])
            total = node["item_count"]
            for ch in node["children"]:
                total += _rollup(ch, visited)
            node["children"].sort(key=lambda x: (-x["total_item_count"], x["pref_label"].lower()))
            node["total_item_count"] = total
            return total

        for r in roots:
            _rollup(r, set())
        roots.sort(key=lambda x: (0 if x["children"] else 1, -x["total_item_count"], x["pref_label"].lower()))

        q_clean = q.strip().lower()
        if q_clean:
            def _filter_tree(node: dict[str, Any]) -> dict[str, Any] | None:
                matched_children = [fc for ch in node["children"] if (fc := _filter_tree(ch)) is not None]
                if q_clean in node["pref_label"].lower() or matched_children:
                    return {**node, "children": matched_children}
                return None

            roots = [fr for r in roots if (fr := _filter_tree(r)) is not None]

        return {"tree": roots, "total_nodes": len(nodes)}

    def get_concept_detail(self, concept_id: str) -> dict[str, Any] | None:
        """Return full concept detail including parent, children, aliases, and recent linked items."""
        with self.db.read() as conn:
            row = conn.execute(
                """
                SELECT c.*, p.pref_label AS parent_label
                FROM concepts c
                LEFT JOIN concepts p ON p.id = c.parent_id
                WHERE c.id = ?
                """,
                (concept_id,),
            ).fetchone()
            if not row:
                return None

            aliases = [
                {
                    "id": ar["id"],
                    "value": ar["raw_value"],
                    "normalized_value": ar["normalized_value"],
                    "source_platform": ar["source_platform"],
                }
                for ar in conn.execute(
                    """
                    SELECT id, raw_value, normalized_value, source_platform
                    FROM concept_aliases
                    WHERE concept_id = ?
                    ORDER BY raw_value ASC
                    """,
                    (concept_id,),
                ).fetchall()
            ]

            children = [
                {
                    "id": cr["id"],
                    "pref_label": cr["pref_label"],
                    "status": cr["status"],
                    "item_count": int(cr["item_count"] or 0),
                }
                for cr in conn.execute(
                    """
                    SELECT c.id, c.pref_label, c.status, COUNT(DISTINCT ic.item_id) AS item_count
                    FROM concepts c
                    LEFT JOIN item_concepts ic ON ic.concept_id = c.id
                    WHERE c.parent_id = ? AND c.status != 'merged'
                    GROUP BY c.id
                    ORDER BY item_count DESC, lower(c.pref_label) ASC
                    """,
                    (concept_id,),
                ).fetchall()
            ]

            direct_count = int(
                conn.execute(
                    "SELECT COUNT(DISTINCT item_id) FROM item_concepts WHERE concept_id = ?",
                    (concept_id,),
                ).fetchone()[0]
            )

            # Recent items across this concept and its descendants
            recent_items = [
                dict(ir)
                for ir in conn.execute(
                    """
                    WITH RECURSIVE tree(id) AS (
                        SELECT ?
                        UNION ALL
                        SELECT c.id FROM concepts c JOIN tree t ON c.parent_id = t.id
                    )
                    SELECT
                        i.id, i.title, i.domain, i.content_type, i.source_platform,
                        i.primary_date, ic.raw_label, ic.source
                    FROM item_concepts ic
                    JOIN items i ON i.id = ic.item_id
                    WHERE ic.concept_id IN (SELECT id FROM tree)
                    GROUP BY i.id
                    ORDER BY i.primary_date DESC NULLS LAST, i.title ASC
                    LIMIT 25
                    """,
                    (concept_id,),
                ).fetchall()
            ]

            return {
                "id": row["id"],
                "pref_label": row["pref_label"],
                "normalized_label": row["normalized_label"],
                "concept_kind": row["concept_kind"],
                "parent_id": row["parent_id"],
                "parent_label": row["parent_label"],
                "status": row["status"],
                "description": row["description"] or "",
                "item_count": direct_count,
                "aliases": aliases,
                "children": children,
                "recent_items": recent_items,
                "updated_at": row["updated_at"],
            }

    def list_people_matching_concepts(self) -> list[dict[str, Any]]:
        """List active/unreviewed concepts that exact-match an active person, for user review before ignoring."""
        with self.db.read() as conn:
            rows = conn.execute(
                """
                SELECT
                    c.id,
                    c.pref_label,
                    c.status,
                    COUNT(DISTINCT ic.item_id) AS item_count,
                    (
                        SELECT p.display_name FROM people p
                        WHERE p.status = 'active'
                          AND (
                              lower(trim(p.display_name)) = c.normalized_label
                              OR EXISTS (
                                  SELECT 1 FROM person_identities pi
                                  WHERE pi.person_id = p.id
                                    AND pi.identifier_type IN ('name', 'xmp_face', 'alias')
                                    AND pi.normalized_value = c.normalized_label
                              )
                          )
                        ORDER BY p.is_primary_user DESC
                        LIMIT 1
                    ) AS matched_person
                FROM concepts c
                LEFT JOIN item_concepts ic ON ic.concept_id = c.id
                WHERE c.status IN ('canonical', 'unreviewed')
                  AND EXISTS (
                      SELECT 1 FROM people p
                      WHERE p.status = 'active'
                        AND (
                            lower(trim(p.display_name)) = c.normalized_label
                            OR EXISTS (
                                SELECT 1 FROM person_identities pi
                                WHERE pi.person_id = p.id
                                  AND pi.identifier_type IN ('name', 'xmp_face', 'alias')
                                  AND pi.normalized_value = c.normalized_label
                            )
                        )
                  )
                GROUP BY c.id
                ORDER BY item_count DESC, lower(c.pref_label) ASC
                """
            ).fetchall()
        return [
            {
                "id": r["id"],
                "pref_label": r["pref_label"],
                "status": r["status"],
                "item_count": int(r["item_count"] or 0),
                "matched_person": r["matched_person"] or r["pref_label"],
            }
            for r in rows
        ]

    def ignore_people_matching_concepts(self) -> dict[str, Any]:
        """Mark active/unreviewed concepts that exact-match an active person as 'ignored'."""
        now = utc_now_iso()
        with self.db.write() as conn:
            matches = conn.execute(
                """
                SELECT c.id, c.pref_label FROM concepts c
                WHERE c.status IN ('canonical', 'unreviewed')
                  AND EXISTS (
                      SELECT 1 FROM people p
                      WHERE p.status = 'active'
                        AND (
                            lower(trim(p.display_name)) = c.normalized_label
                            OR EXISTS (
                                SELECT 1 FROM person_identities pi
                                WHERE pi.person_id = p.id
                                  AND pi.identifier_type IN ('name', 'xmp_face', 'alias')
                                  AND pi.normalized_value = c.normalized_label
                            )
                        )
                  )
                """
            ).fetchall()
            ids = [r["id"] for r in matches]
            if ids:
                ph = ",".join("?" for _ in ids)
                conn.execute(
                    f"UPDATE concepts SET status = 'ignored', updated_at = ? WHERE id IN ({ph})",
                    [now, *ids],
                )
        return {
            "ignored_count": len(ids),
            "sample_labels": [r["pref_label"] for r in matches[:10]],
        }

    def convert_concepts_to_people(self, concept_ids: list[str]) -> dict[str, Any]:
        """Convert one or more vocabulary tags into canonical People, transferring all item links and ignoring the old tags."""
        clean_ids = [cid for cid in dict.fromkeys(concept_ids) if cid]
        if not clean_ids:
            raise ValueError("Select at least one tag to convert to a Person.")

        now = utc_now_iso()
        converted_count = 0
        people_created = 0
        links_transferred = 0
        created_or_matched: list[dict[str, str]] = []

        with self.db.write() as conn:
            for cid in clean_ids:
                crow = conn.execute("SELECT * FROM concepts WHERE id = ?", (cid,)).fetchone()
                if not crow:
                    continue
                raw_pref_label = (crow["pref_label"] or "").strip()[:120]
                norm_label = crow["normalized_label"]
                if not raw_pref_label:
                    continue
                pref_label = _humanize_person_name(raw_pref_label)
                human_norm = _norm_tag(pref_label)

                # 1. Find existing active person (matching either humanized name or raw slug) or create new Person
                prow = conn.execute(
                    """
                    SELECT p.id, p.display_name FROM people p
                    WHERE p.status = 'active'
                      AND (
                          lower(trim(p.display_name)) IN (?, ?)
                          OR EXISTS (
                              SELECT 1 FROM person_identities pi
                              WHERE pi.person_id = p.id AND pi.normalized_value IN (?, ?)
                          )
                      )
                    ORDER BY p.is_primary_user DESC
                    LIMIT 1
                    """,
                    (human_norm, norm_label, human_norm, norm_label),
                ).fetchone()

                if prow:
                    person_id = prow["id"]
                    person_name = prow["display_name"]
                else:
                    person_id = f"person_{uuid.uuid4().hex[:12]}"
                    person_name = pref_label
                    parts = pref_label.split()
                    given = parts[0] if parts else ""
                    family = parts[-1] if len(parts) > 1 else ""
                    conn.execute(
                        """
                        INSERT INTO people (
                            id, display_name, preferred_name, given_name, family_name,
                            is_primary_user, relationship, status, created_at, updated_at
                        )
                        VALUES (?, ?, '', ?, ?, 0, '', 'active', ?, ?)
                        """,
                        (person_id, pref_label, given[:60], family[:60], now, now),
                    )
                    people_created += 1

                # 2. Register humanized name, original raw slug (if different), and all tag aliases
                conn.execute(
                    """
                    INSERT OR IGNORE INTO person_identities (
                        person_id, identifier_type, raw_value, normalized_value,
                        source_platform, confidence, created_at
                    )
                    VALUES (?, 'name', ?, ?, '', 'manual', ?)
                    """,
                    (person_id, pref_label, human_norm, now),
                )
                if norm_label != human_norm:
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO person_identities (
                            person_id, identifier_type, raw_value, normalized_value,
                            source_platform, confidence, created_at
                        )
                        VALUES (?, 'alias', ?, ?, '', 'manual', ?)
                        """,
                        (person_id, raw_pref_label, norm_label, now),
                    )
                alias_rows = conn.execute(
                    "SELECT raw_value, normalized_value FROM concept_aliases WHERE concept_id = ?",
                    (cid,),
                ).fetchall()
                for ar in alias_rows:
                    if ar["normalized_value"] != norm_label:
                        conn.execute(
                            """
                            INSERT OR IGNORE INTO person_identities (
                                person_id, identifier_type, raw_value, normalized_value,
                                source_platform, confidence, created_at
                            )
                            VALUES (?, 'alias', ?, ?, '', 'manual', ?)
                            """,
                            (person_id, ar["raw_value"][:160], ar["normalized_value"], now),
                        )

                # 3. Transfer all item_concepts links into item_people
                ic_rows = conn.execute(
                    """
                    SELECT item_id, raw_label, normalized_label, source, verified
                    FROM item_concepts
                    WHERE concept_id = ?
                    """,
                    (cid,),
                ).fetchall()
                for ic in ic_rows:
                    res = conn.execute(
                        """
                        INSERT INTO item_people (
                            item_id, person_id, raw_label, normalized_label,
                            identifier_type, role, source, verified
                        )
                        VALUES (?, ?, ?, ?, 'name', 'mentioned', ?, ?)
                        ON CONFLICT(item_id, normalized_label, identifier_type, role, source) DO UPDATE SET
                            person_id = excluded.person_id
                        """,
                        (
                            ic["item_id"],
                            person_id,
                            ic["raw_label"],
                            ic["normalized_label"],
                            ic["source"] or "export",
                            1 if ic["verified"] else 0,
                        ),
                    )
                    links_transferred += int(res.rowcount or 0)

                # 4. Mark old tag as ignored so it stays out of Tags cleanly
                conn.execute(
                    "UPDATE concepts SET status = 'ignored', updated_at = ? WHERE id = ?",
                    (now, cid),
                )
                converted_count += 1
                created_or_matched.append({"id": person_id, "display_name": person_name})

        return {
            "converted_count": converted_count,
            "people_created": people_created,
            "links_transferred": links_transferred,
            "people": created_or_matched,
        }

    def create_concept(
        self,
        *,
        pref_label: str,
        concept_kind: str = "topic",
        parent_id: str | None = None,
        status: str = "canonical",
        aliases: list[str] | None = None,
    ) -> dict[str, Any]:
        clean = clean_concept_label(pref_label)
        if not clean:
            raise ValueError("Term label is required.")
        kind = concept_kind if concept_kind in VALID_CONCEPT_KINDS else "topic"
        st = status if status in ("canonical", "unreviewed", "ignored") else "canonical"
        norm = _norm_tag(clean)
        now = utc_now_iso()

        with self.db.write() as conn:
            existing = conn.execute(
                "SELECT id FROM concepts WHERE normalized_label = ? AND concept_kind = ?",
                (norm, kind),
            ).fetchone()
            if existing:
                cid = existing["id"]
                conn.execute(
                    "UPDATE concepts SET pref_label = ?, parent_id = ?, status = ?, updated_at = ? WHERE id = ?",
                    (clean, parent_id or None, st, now, cid),
                )
            else:
                cid = f"concept_{uuid.uuid4().hex[:12]}"
                conn.execute(
                    """
                    INSERT INTO concepts (
                        id, pref_label, normalized_label, concept_kind,
                        parent_id, status, description, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)
                    """,
                    (cid, clean, norm, kind, parent_id or None, st, now, now),
                )
            for raw_al in [clean, *(aliases or [])]:
                al = clean_concept_label(raw_al)
                if not al:
                    continue
                conn.execute(
                    """
                    INSERT OR IGNORE INTO concept_aliases (
                        concept_id, raw_value, normalized_value, source_platform, created_at
                    )
                    VALUES (?, ?, ?, '', ?)
                    """,
                    (cid, al, _norm_tag(al), now),
                )

        return {"id": cid, "pref_label": clean, "status": st}

    def _would_create_cycle(self, conn: sqlite3.Connection, concept_id: str, new_parent_id: str) -> bool:
        cur: str | None = new_parent_id
        visited: set[str] = {concept_id}
        while cur:
            if cur in visited:
                return True
            visited.add(cur)
            row = conn.execute("SELECT parent_id FROM concepts WHERE id = ?", (cur,)).fetchone()
            cur = row["parent_id"] if row else None
        return False

    def update_concept(
        self,
        concept_id: str,
        *,
        pref_label: str | None = None,
        concept_kind: str | None = None,
        parent_id: str | None = ...,  # type: ignore[assignment]
        status: str | None = None,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.write() as conn:
            row = conn.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,)).fetchone()
            if not row:
                raise ValueError("Vocabulary term not found.")

            new_label = row["pref_label"]
            new_norm = row["normalized_label"]
            if pref_label is not None:
                cleaned = clean_concept_label(pref_label)
                if not cleaned:
                    raise ValueError("Term label cannot be empty.")
                new_label = cleaned
                new_norm = _norm_tag(cleaned)

            new_kind = concept_kind if concept_kind in VALID_CONCEPT_KINDS else row["concept_kind"]
            new_status = status if status in ("canonical", "unreviewed", "ignored") else row["status"]

            new_parent = row["parent_id"]
            if parent_id is not ...:
                if not parent_id:
                    new_parent = None
                else:
                    if self._would_create_cycle(conn, concept_id, parent_id):
                        raise ValueError("Cannot nest a term inside itself or one of its descendants.")
                    new_parent = parent_id

            conn.execute(
                """
                UPDATE concepts
                SET pref_label = ?, normalized_label = ?, concept_kind = ?,
                    parent_id = ?, status = ?, updated_at = ?
                WHERE id = ?
                """,
                (new_label, new_norm, new_kind, new_parent, new_status, now, concept_id),
            )
            # Remember both old and new label as aliases so future scans resolve seamlessly
            for al in (row["pref_label"], new_label):
                conn.execute(
                    """
                    INSERT OR IGNORE INTO concept_aliases (
                        concept_id, raw_value, normalized_value, source_platform, created_at
                    )
                    VALUES (?, ?, ?, '', ?)
                    """,
                    (concept_id, al, _norm_tag(al), now),
                )

        return {"id": concept_id, "pref_label": new_label, "status": new_status, "parent_id": new_parent}

    def bulk_update_status(self, concept_ids: list[str], status: str) -> dict[str, int]:
        if status not in ("canonical", "unreviewed", "ignored"):
            raise ValueError("Invalid vocabulary status.")
        clean_ids = [cid for cid in dict.fromkeys(concept_ids) if cid]
        if not clean_ids:
            return {"updated": 0}
        now = utc_now_iso()
        ph = ",".join("?" for _ in clean_ids)
        with self.db.write() as conn:
            res = conn.execute(
                f"UPDATE concepts SET status = ?, updated_at = ? WHERE id IN ({ph})",
                [status, now, *clean_ids],
            )
            return {"updated": int(res.rowcount or 0)}

    def bulk_set_parent(
        self,
        concept_ids: list[str],
        *,
        parent_id: str | None = None,
        new_parent_label: str | None = None,
        also_approve: bool = False,
    ) -> dict[str, Any]:
        """Nest multiple concepts under an existing or newly created parent (with cycle protection)."""
        clean_ids = [cid for cid in dict.fromkeys(concept_ids) if cid]
        if not clean_ids:
            return {"updated": 0, "parent_id": parent_id}

        resolved_parent_id = parent_id
        resolved_parent_label: str | None = None
        if not resolved_parent_id and new_parent_label and new_parent_label.strip():
            created = self.create_concept(
                pref_label=new_parent_label.strip(),
                concept_kind="topic",
                status="canonical",
            )
            resolved_parent_id = created["id"]
            resolved_parent_label = created["pref_label"]

        now = utc_now_iso()
        updated = 0
        with self.db.write() as conn:
            if resolved_parent_id:
                prow = conn.execute(
                    "SELECT id, pref_label FROM concepts WHERE id = ?",
                    (resolved_parent_id,),
                ).fetchone()
                if not prow:
                    raise ValueError("Parent tag not found.")
                resolved_parent_label = prow["pref_label"]

            for cid in clean_ids:
                if resolved_parent_id:
                    if cid == resolved_parent_id or self._would_create_cycle(conn, cid, resolved_parent_id):
                        continue
                if also_approve:
                    conn.execute(
                        "UPDATE concepts SET parent_id = ?, status = 'canonical', updated_at = ? WHERE id = ?",
                        (resolved_parent_id, now, cid),
                    )
                else:
                    conn.execute(
                        "UPDATE concepts SET parent_id = ?, updated_at = ? WHERE id = ?",
                        (resolved_parent_id, now, cid),
                    )
                updated += 1

        return {
            "updated": updated,
            "parent_id": resolved_parent_id,
            "parent_label": resolved_parent_label,
        }

    def merge_concepts(self, source_ids: list[str], target_id: str) -> dict[str, Any]:
        sources = [cid for cid in dict.fromkeys(source_ids) if cid and cid != target_id]
        if not sources:
            raise ValueError("Select at least one term to merge into the target.")
        now = utc_now_iso()
        with self.db.write() as conn:
            target = conn.execute("SELECT * FROM concepts WHERE id = ?", (target_id,)).fetchone()
            if not target:
                raise ValueError("Target vocabulary term not found.")

            ph = ",".join("?" for _ in sources)
            src_rows = conn.execute(f"SELECT * FROM concepts WHERE id IN ({ph})", sources).fetchall()
            aliases_moved = 0
            links_moved = 0

            for srow in src_rows:
                sid = srow["id"]
                # Move aliases
                for al in conn.execute("SELECT * FROM concept_aliases WHERE concept_id = ?", (sid,)).fetchall():
                    conflict = conn.execute(
                        """
                        SELECT id FROM concept_aliases
                        WHERE normalized_value = ? AND source_platform = ? AND concept_id = ?
                        """,
                        (al["normalized_value"], al["source_platform"], target_id),
                    ).fetchone()
                    if conflict:
                        conn.execute("DELETE FROM concept_aliases WHERE id = ?", (al["id"],))
                    else:
                        conn.execute(
                            "UPDATE concept_aliases SET concept_id = ? WHERE id = ?",
                            (target_id, al["id"]),
                        )
                        aliases_moved += 1

                # Remember source pref_label as alias of target
                conn.execute(
                    """
                    INSERT OR IGNORE INTO concept_aliases (
                        concept_id, raw_value, normalized_value, source_platform, created_at
                    )
                    VALUES (?, ?, ?, '', ?)
                    """,
                    (target_id, srow["pref_label"], srow["normalized_label"], now),
                )

                # Re-point child concepts and item_concepts links
                conn.execute(
                    "UPDATE concepts SET parent_id = ? WHERE parent_id = ? AND id != ?",
                    (target_id, sid, target_id),
                )
                res = conn.execute(
                    "UPDATE item_concepts SET concept_id = ? WHERE concept_id = ?",
                    (target_id, sid),
                )
                links_moved += int(res.rowcount or 0)

                conn.execute(
                    "UPDATE concepts SET status = 'merged', merged_into_id = ?, updated_at = ? WHERE id = ?",
                    (target_id, now, sid),
                )

            # Promote target to canonical when merging into it
            conn.execute(
                "UPDATE concepts SET status = 'canonical', updated_at = ? WHERE id = ?",
                (now, target_id),
            )

        return {
            "target_id": target_id,
            "target_label": target["pref_label"],
            "merged_count": len(src_rows),
            "aliases_moved": aliases_moved,
            "links_moved": links_moved,
        }

    def add_alias(self, concept_id: str, raw_value: str) -> dict[str, Any]:
        cleaned = clean_concept_label(raw_value)
        if not cleaned:
            raise ValueError("Synonym value is required.")
        norm = _norm_tag(cleaned)
        now = utc_now_iso()
        with self.db.write() as conn:
            exists = conn.execute("SELECT 1 FROM concepts WHERE id = ?", (concept_id,)).fetchone()
            if not exists:
                raise ValueError("Vocabulary term not found.")
            conn.execute(
                """
                INSERT INTO concept_aliases (concept_id, raw_value, normalized_value, source_platform, created_at)
                VALUES (?, ?, ?, '', ?)
                ON CONFLICT(normalized_value, source_platform) DO UPDATE SET
                    concept_id = excluded.concept_id,
                    raw_value = excluded.raw_value
                """,
                (concept_id, cleaned, norm, now),
            )
            conn.execute(
                "UPDATE item_concepts SET concept_id = ? WHERE normalized_label = ?",
                (concept_id, norm),
            )
        return {"concept_id": concept_id, "value": cleaned}

    def remove_alias(self, concept_id: str, alias_id: int) -> dict[str, bool]:
        with self.db.write() as conn:
            conn.execute(
                "DELETE FROM concept_aliases WHERE id = ? AND concept_id = ?",
                (alias_id, concept_id),
            )
        return {"removed": True}
