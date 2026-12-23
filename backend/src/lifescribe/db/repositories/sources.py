"""Repository for configured archive sources (root folders and managed uploads)."""

from __future__ import annotations

import json
import re
import uuid
from pathlib import Path
from typing import Any

from lifescribe.config import utc_now_iso
from lifescribe.db.connection import Database

VALID_DELETE_POLICIES = ("auto_delete", "keep_missing")
VALID_TAG_IMPORT_POLICIES = ("auto_clean", "stage_review", "known_only", "ignore_all")
_ISO_DAY_RE = re.compile(r"^(\d{4})(?:-\d{2}(?:-\d{2})?)?$")


def _normalize_iso_day(val: str | None) -> str | None:
    if not val:
        return None
    cand = str(val).strip()[:10]
    m = _ISO_DAY_RE.match(cand)
    if not m:
        return None
    year = int(m.group(1))
    if 1800 <= year <= 2100:
        return cand
    return None


def _row_to_source(row: Any) -> dict[str, Any]:
    d = dict(row)
    d["folder_domain_map"] = json.loads(d.pop("folder_domain_map_json", "{}") or "{}")
    d["default_tags"] = json.loads(d.pop("default_tags_json", "[]") or "[]")
    d["enabled"] = bool(d.get("enabled", 1))
    d["watch_enabled"] = bool(d.get("watch_enabled", 1))
    d["delete_policy"] = str(d.get("delete_policy") or "auto_delete")
    d["tag_import_policy"] = str(d.get("tag_import_policy") or "auto_clean")
    return d


class SourcesRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def list_sources(self) -> list[dict[str, Any]]:
        with self.db.read() as conn:
            source_rows = conn.execute("SELECT * FROM sources ORDER BY created_at DESC").fetchall()
            if not source_rows:
                return []

            item_stats = {
                r["source_id"]: dict(r)
                for r in conn.execute(
                    """
                    SELECT
                        source_id,
                        SUM(CASE WHEN parent_item_id IS NULL THEN 1 ELSE 0 END) AS item_count,
                        SUM(CASE WHEN parent_item_id IS NOT NULL THEN 1 ELSE 0 END) AS child_count,
                        SUM(CASE WHEN parent_item_id IS NULL AND availability = 'available' THEN 1 ELSE 0 END) AS available_count,
                        SUM(CASE WHEN parent_item_id IS NULL AND availability = 'missing' THEN 1 ELSE 0 END) AS missing_count,
                        SUM(CASE WHEN parent_item_id IS NULL AND availability = 'offline' THEN 1 ELSE 0 END) AS offline_count,
                        COALESCE(SUM(CASE WHEN parent_item_id IS NULL THEN file_size ELSE 0 END), 0) AS total_bytes,
                        COALESCE(SUM(word_count), 0) AS total_words,
                        MIN(CASE WHEN primary_date IS NOT NULL AND primary_date GLOB '[0-9][0-9][0-9][0-9]*' THEN substr(primary_date, 1, 10) END) AS p_min,
                        MAX(CASE WHEN primary_date IS NOT NULL AND primary_date GLOB '[0-9][0-9][0-9][0-9]*' THEN substr(primary_date, 1, 10) END) AS p_max
                    FROM items
                    GROUP BY source_id
                    """
                ).fetchall()
            }

            date_stats = {
                r["source_id"]: dict(r)
                for r in conn.execute(
                    """
                    SELECT i.source_id,
                           MIN(substr(d.date_value, 1, 10)) AS d_min,
                           MAX(substr(d.date_value, 1, 10)) AS d_max
                    FROM item_dates d
                    JOIN items i ON i.id = d.item_id
                    WHERE d.date_value IS NOT NULL AND d.date_value GLOB '[0-9][0-9][0-9][0-9]*'
                    GROUP BY i.source_id
                    """
                ).fetchall()
            }

            loc_stats = {
                r["source_id"]: dict(r)
                for r in conn.execute(
                    """
                    SELECT i.source_id,
                           MIN(CASE WHEN l.visited_at IS NOT NULL AND l.visited_at GLOB '[0-9][0-9][0-9][0-9]*' THEN substr(l.visited_at, 1, 10) END) AS l_min,
                           MAX(CASE WHEN l.visited_at IS NOT NULL AND l.visited_at GLOB '[0-9][0-9][0-9][0-9]*' THEN substr(l.visited_at, 1, 10) END) AS l_max,
                           COUNT(*) AS location_count,
                           COUNT(DISTINCT CASE WHEN l.city IS NOT NULL AND l.city != '' THEN lower(l.city) END) AS city_count,
                           COUNT(DISTINCT CASE WHEN l.country IS NOT NULL AND l.country != '' THEN lower(l.country) END) AS country_count
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    GROUP BY i.source_id
                    """
                ).fetchall()
            }

            statuses_by_source: dict[str, dict[str, int]] = {}
            for r in conn.execute(
                """
                SELECT source_id, extraction_status, COUNT(*) AS cnt
                FROM items
                WHERE extraction_status IS NOT NULL
                GROUP BY source_id, extraction_status
                """
            ).fetchall():
                statuses_by_source.setdefault(r["source_id"], {})[str(r["extraction_status"])] = int(r["cnt"])

            types_by_source: dict[str, list[dict[str, Any]]] = {}
            for r in conn.execute(
                """
                SELECT source_id, content_type, COUNT(*) AS cnt
                FROM items
                WHERE content_type IS NOT NULL AND content_type != ''
                GROUP BY source_id, content_type
                ORDER BY cnt DESC, content_type ASC
                """
            ).fetchall():
                types_by_source.setdefault(r["source_id"], []).append(
                    {"content_type": str(r["content_type"]), "count": int(r["cnt"])}
                )

            people_by_source = {
                r["source_id"]: int(r["cnt"])
                for r in conn.execute(
                    """
                    SELECT i.source_id, COUNT(DISTINCT t.normalized_value) AS cnt
                    FROM item_tags t
                    JOIN items i ON i.id = t.item_id
                    WHERE t.tag_type = 'person'
                    GROUP BY i.source_id
                    """
                ).fetchall()
            }

            out = []
            for r in source_rows:
                src = _row_to_source(r)
                sid = src["id"]
                ist = item_stats.get(sid, {})
                dst = date_stats.get(sid, {})
                lst = loc_stats.get(sid, {})

                src["item_count"] = int(ist.get("item_count") or 0)
                src["child_count"] = int(ist.get("child_count") or 0)
                src["available_count"] = int(ist.get("available_count") or 0)
                src["missing_count"] = int(ist.get("missing_count") or 0)
                src["offline_count"] = int(ist.get("offline_count") or 0)
                src["total_bytes"] = int(ist.get("total_bytes") or 0)
                src["total_words"] = int(ist.get("total_words") or 0)

                min_cands = [
                    d
                    for d in (
                        _normalize_iso_day(ist.get("p_min")),
                        _normalize_iso_day(dst.get("d_min")),
                        _normalize_iso_day(lst.get("l_min")),
                    )
                    if d is not None
                ]
                max_cands = [
                    d
                    for d in (
                        _normalize_iso_day(ist.get("p_max")),
                        _normalize_iso_day(dst.get("d_max")),
                        _normalize_iso_day(lst.get("l_max")),
                    )
                    if d is not None
                ]
                src["date_min"] = min(min_cands) if min_cands else None
                src["date_max"] = max(max_cands) if max_cands else None

                src["extraction_statuses"] = statuses_by_source.get(sid, {})
                src["content_types"] = types_by_source.get(sid, [])
                src["people_count"] = people_by_source.get(sid, 0)
                src["location_count"] = int(lst.get("location_count") or 0)
                src["city_count"] = int(lst.get("city_count") or 0)
                src["country_count"] = int(lst.get("country_count") or 0)
                out.append(src)
            return out

    def get(self, source_id: str) -> dict[str, Any] | None:
        with self.db.read() as conn:
            row = conn.execute(
                """
                SELECT s.*,
                       COUNT(i.id) AS item_count
                FROM sources s
                LEFT JOIN items i ON i.source_id = s.id AND i.parent_item_id IS NULL
                WHERE s.id = ?
                GROUP BY s.id
                """,
                (source_id,),
            ).fetchone()
            if not row:
                return None
            src = _row_to_source(row)
            src["item_count"] = int(src.get("item_count") or 0)
            return src

    def get_by_root_path(self, root_path: str) -> dict[str, Any] | None:
        normalized = str(Path(root_path).expanduser().resolve())
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM sources WHERE root_path = ?", (normalized,)).fetchone()
            return _row_to_source(row) if row else None

    def create(
        self,
        *,
        name: str,
        root_path: str,
        mode: str = "reference",
        default_domain: str | None = None,
        folder_domain_map: dict[str, str] | None = None,
        default_tags: list[str] | None = None,
        enabled: bool = True,
        watch_enabled: bool = True,
        delete_policy: str = "auto_delete",
        tag_import_policy: str = "auto_clean",
    ) -> dict[str, Any]:
        if mode not in ("reference", "managed_upload"):
            raise ValueError(f"Invalid source mode: {mode}")
        if delete_policy not in VALID_DELETE_POLICIES:
            raise ValueError(f"Invalid delete_policy: {delete_policy}")
        if tag_import_policy not in VALID_TAG_IMPORT_POLICIES:
            raise ValueError(f"Invalid tag_import_policy: {tag_import_policy}")
        resolved = str(Path(root_path).expanduser().resolve())
        source_id = uuid.uuid4().hex
        now = utc_now_iso()
        with self.db.write() as conn:
            existing = conn.execute("SELECT id FROM sources WHERE root_path = ?", (resolved,)).fetchone()
            if existing:
                raise ValueError(f"Source already registered for path: {resolved}")
            conn.execute(
                """
                INSERT INTO sources (
                    id, name, root_path, mode, default_domain,
                    folder_domain_map_json, default_tags_json, enabled,
                    watch_enabled, delete_policy, tag_import_policy, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    source_id,
                    name.strip() or Path(resolved).name,
                    resolved,
                    mode,
                    default_domain.strip() if default_domain and default_domain.strip() else None,
                    json.dumps(folder_domain_map or {}, ensure_ascii=False),
                    json.dumps(default_tags or [], ensure_ascii=False),
                    1 if enabled else 0,
                    1 if watch_enabled else 0,
                    delete_policy,
                    tag_import_policy,
                    now,
                ),
            )
        return self.get(source_id)  # type: ignore[return-value]

    def update(
        self,
        source_id: str,
        *,
        name: str | None = None,
        default_domain: str | None = ...,  # type: ignore[assignment]
        folder_domain_map: dict[str, str] | None = None,
        default_tags: list[str] | None = None,
        enabled: bool | None = None,
        watch_enabled: bool | None = None,
        delete_policy: str | None = None,
        tag_import_policy: str | None = None,
    ) -> dict[str, Any] | None:
        current = self.get(source_id)
        if not current:
            return None
        if delete_policy is not None and delete_policy not in VALID_DELETE_POLICIES:
            raise ValueError(f"Invalid delete_policy: {delete_policy}")
        if tag_import_policy is not None and tag_import_policy not in VALID_TAG_IMPORT_POLICIES:
            raise ValueError(f"Invalid tag_import_policy: {tag_import_policy}")
        new_name = name.strip() if name is not None and name.strip() else current["name"]
        new_domain = (
            current["default_domain"]
            if default_domain is ...
            else (default_domain.strip() if default_domain and default_domain.strip() else None)
        )
        new_map = folder_domain_map if folder_domain_map is not None else current["folder_domain_map"]
        new_tags = default_tags if default_tags is not None else current["default_tags"]
        new_enabled = enabled if enabled is not None else current["enabled"]
        new_watch = watch_enabled if watch_enabled is not None else current["watch_enabled"]
        new_delete_policy = delete_policy if delete_policy is not None else current["delete_policy"]
        new_tag_policy = tag_import_policy if tag_import_policy is not None else current["tag_import_policy"]
        with self.db.write() as conn:
            conn.execute(
                """
                UPDATE sources
                SET name = ?, default_domain = ?, folder_domain_map_json = ?,
                    default_tags_json = ?, enabled = ?, watch_enabled = ?,
                    delete_policy = ?, tag_import_policy = ?
                WHERE id = ?
                """,
                (
                    new_name,
                    new_domain,
                    json.dumps(new_map, ensure_ascii=False),
                    json.dumps(new_tags, ensure_ascii=False),
                    1 if new_enabled else 0,
                    1 if new_watch else 0,
                    new_delete_policy,
                    new_tag_policy,
                    source_id,
                ),
            )
        return self.get(source_id)

    def mark_scanned(self, source_id: str, scanned_at: str | None = None) -> None:
        ts = scanned_at or utc_now_iso()
        with self.db.write() as conn:
            conn.execute("UPDATE sources SET last_scanned_at = ? WHERE id = ?", (ts, source_id))

    def delete(self, source_id: str) -> bool:
        with self.db.write() as conn:
            # Clean FTS and vector rows in single set-based queries (avoids O(N) FTS5 scans on large sources).
            has_vec = bool(
                conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chunk_vectors'").fetchone()
            )
            if has_vec:
                conn.execute(
                    """
                    DELETE FROM chunk_vectors
                    WHERE chunk_id IN (
                        SELECT c.id FROM chunks c
                        JOIN items i ON i.id = c.item_id
                        WHERE i.source_id = ?
                    )
                    """,
                    (source_id,),
                )
            conn.execute(
                "DELETE FROM chunks_fts WHERE item_id IN (SELECT id FROM items WHERE source_id = ?)",
                (source_id,),
            )
            cur = conn.execute("DELETE FROM sources WHERE id = ?", (source_id,))
            return cur.rowcount > 0
