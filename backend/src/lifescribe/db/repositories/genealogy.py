"""Genealogy graph repository, kinship calculator, safe People enrichment, and portrait caching."""

from __future__ import annotations

import csv
import datetime
import json
import logging
import random
import re
import sqlite3
import unicodedata
import urllib.request
from pathlib import Path
from typing import Any

from lifescribe.config import utc_now_iso
from lifescribe.db.connection import Database
from lifescribe.db.repositories.people import (
    VALID_RELATIONSHIPS,
    _dedupe_person_identities,
    _follow_merge_chain,
)
from lifescribe.db.repositories.profile import normalize_identity_value

logger = logging.getLogger(__name__)


def _norm_tokens(name: str) -> list[str]:
    clean = re.sub(r"[^a-z0-9\s]", " ", (name or "").lower())
    return [t for t in clean.split() if t]


def _gendered(sex: str, male: str, female: str, neutral: str) -> str:
    s = (sex or "").upper()
    if s == "M":
        return male
    if s == "F":
        return female
    return neutral


def compute_kinship_map(
    root_xref: str,
    individuals: dict[str, dict[str, Any]],
    families: dict[str, dict[str, Any]],
) -> dict[str, tuple[str, str]]:
    """Mathematically derive (kinship_label, kinship_category) for every relative from root_xref."""
    if not root_xref or root_xref not in individuals:
        return {}

    result: dict[str, tuple[str, str]] = {root_xref: ("Self", "self")}

    def set_kin(xref: str | None, label: str, category: str) -> None:
        if xref and xref in individuals and xref not in result:
            result[xref] = (label, category)

    def sex_of(xref: str) -> str:
        return str(individuals.get(xref, {}).get("sex") or "")

    def parents_of(xref: str) -> list[str]:
        out: list[str] = []
        for fx in individuals.get(xref, {}).get("famc") or []:
            fam = families.get(fx)
            if not fam:
                continue
            for px in (fam.get("husband_xref"), fam.get("wife_xref")):
                if px and px in individuals and px not in out:
                    out.append(px)
        return out

    def spouses_of(xref: str) -> list[str]:
        out: list[str] = []
        for fx in individuals.get(xref, {}).get("fams") or []:
            fam = families.get(fx)
            if not fam:
                continue
            for sx in (fam.get("husband_xref"), fam.get("wife_xref")):
                if sx and sx != xref and sx in individuals and sx not in out:
                    out.append(sx)
        return out

    def children_of(xref: str) -> list[str]:
        out: list[str] = []
        for fx in individuals.get(xref, {}).get("fams") or []:
            fam = families.get(fx)
            if not fam:
                continue
            for cx in fam.get("children_xrefs") or []:
                if cx and cx in individuals and cx not in out:
                    out.append(cx)
        return out

    # 1. Spouses & children & grandchildren of root
    for sx in spouses_of(root_xref):
        set_kin(sx, "Spouse", "spouse")
    for cx in children_of(root_xref):
        set_kin(cx, _gendered(sex_of(cx), "Son", "Daughter", "Child"), "child")
        for gcx in children_of(cx):
            set_kin(gcx, _gendered(sex_of(gcx), "Grandson", "Granddaughter", "Grandchild"), "family")

    # 2. Parents, full siblings, stepparents, half-siblings
    root_famc = set(individuals[root_xref].get("famc") or [])
    father_xref: str | None = None
    mother_xref: str | None = None
    full_siblings: list[str] = []

    for fx in root_famc:
        fam = families.get(fx)
        if not fam:
            continue
        hx, wx = fam.get("husband_xref"), fam.get("wife_xref")
        if hx and hx in individuals:
            father_xref = hx
            set_kin(hx, "Father", "parent")
        if wx and wx in individuals:
            mother_xref = wx
            set_kin(wx, "Mother", "parent")
        for cx in fam.get("children_xrefs") or []:
            if cx and cx != root_xref and cx in individuals:
                full_siblings.append(cx)
                set_kin(cx, _gendered(sex_of(cx), "Brother", "Sister", "Sibling"), "sibling")

    half_siblings: list[str] = []
    for px in (father_xref, mother_xref):
        if not px:
            continue
        for sx in spouses_of(px):
            if sx not in (father_xref, mother_xref):
                set_kin(sx, _gendered(sex_of(sx), "Stepfather", "Stepmother", "Stepparent"), "family")
        for fx in individuals[px].get("fams") or []:
            if fx in root_famc:
                continue
            fam = families.get(fx)
            if not fam:
                continue
            for cx in fam.get("children_xrefs") or []:
                if cx and cx != root_xref and cx not in result:
                    half_siblings.append(cx)
                    set_kin(cx, _gendered(sex_of(cx), "Half-Brother", "Half-Sister", "Half-Sibling"), "sibling")

    # 3. Siblings' spouses and children (in-laws, nieces, nephews)
    for sib in full_siblings + half_siblings:
        for sx in spouses_of(sib):
            set_kin(sx, _gendered(sex_of(sx), "Brother-in-Law", "Sister-in-Law", "Sibling-in-Law"), "family")
        for cx in children_of(sib):
            set_kin(cx, _gendered(sex_of(cx), "Nephew", "Niece", "Nibling"), "family")

    # 4. Aunts, uncles, cousins (siblings of parents)
    for px in (father_xref, mother_xref):
        if not px:
            continue
        for p_famc in individuals[px].get("famc") or []:
            pfam = families.get(p_famc)
            if not pfam:
                continue
            for au in pfam.get("children_xrefs") or []:
                if au and au != px and au in individuals:
                    set_kin(au, _gendered(sex_of(au), "Uncle", "Aunt", "Aunt/Uncle"), "family")
                    for au_sp in spouses_of(au):
                        set_kin(au_sp, _gendered(sex_of(au_sp), "Uncle", "Aunt", "Aunt/Uncle"), "family")
                    for cous in children_of(au):
                        set_kin(cous, "Cousin", "family")
                        for c_sp in spouses_of(cous):
                            set_kin(c_sp, "Cousin-in-Law", "family")

    # 5. Ancestors up the tree (Grandparents -> Great-Grandparents -> Nth Great-Grandparents + Great-Aunts/Uncles)
    def walk_ancestors(cur_xref: str, gen: int, side: str) -> None:
        for p_famc in individuals.get(cur_xref, {}).get("famc") or []:
            pfam = families.get(p_famc)
            if not pfam:
                continue
            for px, role_sex in ((pfam.get("husband_xref"), "M"), (pfam.get("wife_xref"), "F")):
                if not px or px not in individuals:
                    continue
                if gen == 2:
                    lbl = f"{side} {'Grandfather' if role_sex == 'M' else 'Grandmother'}"
                elif gen == 3:
                    lbl = "Great-Grandfather" if role_sex == "M" else "Great-Grandmother"
                else:
                    n = gen - 2
                    suffix = "nd" if n == 2 else ("rd" if n == 3 else "th")
                    lbl = f"{n}{suffix} Great-{'Grandfather' if role_sex == 'M' else 'Grandmother'}"
                set_kin(px, lbl, "family")
                # Siblings of grandparents -> Great-Uncle / Great-Aunt
                if gen == 2:
                    for gp_famc in individuals[px].get("famc") or []:
                        gpfam = families.get(gp_famc)
                        if not gpfam:
                            continue
                        for ga in gpfam.get("children_xrefs") or []:
                            if ga and ga != px:
                                set_kin(ga, _gendered(sex_of(ga), "Great-Uncle", "Great-Aunt", "Great-Aunt/Uncle"), "family")
                walk_ancestors(px, gen + 1, side)

    if father_xref:
        walk_ancestors(father_xref, 2, "Paternal")
    if mother_xref:
        walk_ancestors(mother_xref, 2, "Maternal")

    # 6. Any other connected individual in the tree
    for xref in individuals:
        if xref not in result:
            result[xref] = ("Extended Family", "family")

    return result


def _find_root_xref(conn: sqlite3.Connection, individuals: dict[str, dict[str, Any]]) -> str:
    """Identify the GEDCOM individual matching the LifeScribe Primary User (fallback to @I1@)."""
    primary = conn.execute(
        "SELECT display_name, legal_name, birth_date FROM people WHERE is_primary_user = 1 LIMIT 1"
    ).fetchone()
    if primary:
        p_bday = (primary["birth_date"] or "").strip()
        p_tokens = set(_norm_tokens(primary["display_name"] or "") + _norm_tokens(primary["legal_name"] or ""))
        if p_bday:
            for xref, rec in individuals.items():
                if rec.get("birth_date") == p_bday:
                    r_tokens = set(_norm_tokens(rec.get("display_name") or ""))
                    if p_tokens & r_tokens:
                        return xref
        for xref, rec in individuals.items():
            r_tokens = _norm_tokens(rec.get("display_name") or "")
            if r_tokens and len(r_tokens) >= 2 and r_tokens[0] in p_tokens and r_tokens[-1] in p_tokens:
                return xref
    if "@I1@" in individuals:
        return "@I1@"
    return next(iter(individuals), "")


def _match_existing_person(
    conn: sqlite3.Connection,
    rec: dict[str, Any],
    *,
    is_root: bool,
    primary_person_id: str | None,
) -> str | None:
    """Safely match a GEDCOM individual to an existing LifeScribe person without ever guessing or auto-merging."""
    if is_root and primary_person_id:
        return primary_person_id

    display_name = rec.get("display_name") or ""
    given = rec.get("given_name") or ""
    surname = rec.get("surname") or ""
    married = rec.get("married_surname") or ""
    bday = rec.get("birth_date") or ""

    # Candidate full names (birth name + married name)
    cand_names = [display_name]
    if given and married and married.lower() != surname.lower():
        cand_names.append(f"{given} {married}".strip())
        # Also handle "Elvira Alicia" + "Krynsky" -> "Alicia Krynsky" (last given token + married surname)
        g_tokens = _norm_tokens(given)
        if len(g_tokens) >= 2:
            cand_names.append(f"{g_tokens[-1]} {married}".strip())

    # 1. Exact display_name or name/xmp_face identity match
    for cname in cand_names:
        norm = normalize_identity_value("name", cname)
        if not norm:
            continue
        rows = conn.execute(
            """
            SELECT DISTINCT p.id FROM people p
            LEFT JOIN person_identities pi
              ON pi.person_id = p.id AND pi.identifier_type IN ('name', 'xmp_face')
            WHERE p.status != 'merged'
              AND (lower(p.display_name) = lower(?) OR pi.normalized_value = ?)
            """,
            (cname, norm),
        ).fetchall()
        resolved = {_follow_merge_chain(conn, r["id"]) for r in rows}
        if len(resolved) == 1:
            return next(iter(resolved))

    # 2. First + Last token match (handles middle names like "Rick Dave Krynsky" -> "Rick Krynsky")
    tokens = _norm_tokens(display_name)
    if len(tokens) >= 3:
        short_name = f"{tokens[0]} {tokens[-1]}"
        norm_short = normalize_identity_value("name", short_name)
        rows = conn.execute(
            """
            SELECT DISTINCT p.id, p.birth_date FROM people p
            LEFT JOIN person_identities pi
              ON pi.person_id = p.id AND pi.identifier_type IN ('name', 'xmp_face')
            WHERE p.status != 'merged'
              AND (lower(p.display_name) = lower(?) OR pi.normalized_value = ?)
            """,
            (short_name, norm_short),
        ).fetchall()
        resolved_rows: dict[str, str] = {}
        for r in rows:
            pid = _follow_merge_chain(conn, r["id"])
            resolved_rows[pid] = (r["birth_date"] or "").strip()
        if len(resolved_rows) == 1:
            pid, existing_bday = next(iter(resolved_rows.items()))
            # Guard: if both have full YYYY-MM-DD birthdays and they disagree, do NOT match!
            if bday and existing_bday and len(bday) == 10 and len(existing_bday) == 10 and bday != existing_bday:
                return None
            return pid

    return None


def resolve_gedcom_metadata_in_tx(
    conn: sqlite3.Connection,
    *,
    item_id: str,
    metadata: dict[str, Any] | None,
) -> dict[str, int]:
    """Persist structured genealogy graph tables and safely enrich matched People Directory records."""
    stats = {
        "individuals": 0,
        "families": 0,
        "linked_people": 0,
        "enriched_people": 0,
        "birthdays_upgraded": 0,
        "identities_added": 0,
    }
    if not isinstance(metadata, dict):
        return stats

    raw_indis = metadata.get("individuals")
    raw_fams = metadata.get("families")
    if not isinstance(raw_indis, list) or not raw_indis:
        return stats


    indis_by_xref = {str(r["xref"]): r for r in raw_indis if isinstance(r, dict) and r.get("xref")}
    fams_by_xref = {
        str(f["xref"]): f for f in (raw_fams or []) if isinstance(f, dict) and f.get("xref")
    }
    root_xref = _find_root_xref(conn, indis_by_xref)
    kinship_map = compute_kinship_map(root_xref, indis_by_xref, fams_by_xref)

    prim_row = conn.execute("SELECT id FROM people WHERE is_primary_user = 1 LIMIT 1").fetchone()
    primary_pid = prim_row["id"] if prim_row else None

    # Preserve any existing manual links or cached local_photo_path across rescans
    existing_indis = {
        r["xref"]: dict(r)
        for r in conn.execute(
            "SELECT id, xref, person_id, local_photo_path FROM genealogy_individuals WHERE item_id = ?",
            (item_id,),
        ).fetchall()
    }

    now = utc_now_iso()

    # 1. Upsert families
    for xref, fam in fams_by_xref.items():
        fid = f"gfam_{item_id[:8]}_{re.sub(r'[^a-zA-Z0-9]', '', xref)}"
        conn.execute(
            """
            INSERT INTO genealogy_families (
                id, item_id, xref, husband_xref, wife_xref, children_xrefs_json,
                marriage_date, marriage_date_raw, marriage_place, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(item_id, xref) DO UPDATE SET
                husband_xref = excluded.husband_xref,
                wife_xref = excluded.wife_xref,
                children_xrefs_json = excluded.children_xrefs_json,
                marriage_date = excluded.marriage_date,
                marriage_date_raw = excluded.marriage_date_raw,
                marriage_place = excluded.marriage_place,
                updated_at = excluded.updated_at
            """,
            (
                fid,
                item_id,
                xref,
                fam.get("husband_xref"),
                fam.get("wife_xref"),
                json.dumps(fam.get("children_xrefs") or [], ensure_ascii=False),
                fam.get("marriage_date") or None,
                fam.get("marriage_date_raw") or "",
                fam.get("marriage_place") or "",
                now,
                now,
            ),
        )
        stats["families"] += 1

    # 2. Upsert individuals + safely enrich matched People Directory entries
    for xref, rec in indis_by_xref.items():
        gid = f"gind_{item_id[:8]}_{re.sub(r'[^a-zA-Z0-9]', '', xref)}"
        kin_label, kin_cat = kinship_map.get(xref, ("Extended Family", "family"))
        prev = existing_indis.get(xref) or {}
        person_id = prev.get("person_id") or _match_existing_person(
            conn,
            rec,
            is_root=(xref == root_xref),
            primary_person_id=primary_pid,
        )
        local_photo = prev.get("local_photo_path") or ""

        conn.execute(
            """
            INSERT INTO genealogy_individuals (
                id, item_id, xref, display_name, given_name, surname, married_surname,
                nickname, sex, birth_date, birth_date_raw, birth_place,
                death_date, death_date_raw, death_place, is_deceased,
                occupations_json, residences_json, emails_json, description_json,
                notes, famc_xrefs_json, fams_xrefs_json,
                primary_photo_url, local_photo_path, person_id,
                kinship_label, kinship_category, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(item_id, xref) DO UPDATE SET
                display_name = excluded.display_name,
                given_name = excluded.given_name,
                surname = excluded.surname,
                married_surname = excluded.married_surname,
                nickname = excluded.nickname,
                sex = excluded.sex,
                birth_date = excluded.birth_date,
                birth_date_raw = excluded.birth_date_raw,
                birth_place = excluded.birth_place,
                death_date = excluded.death_date,
                death_date_raw = excluded.death_date_raw,
                death_place = excluded.death_place,
                is_deceased = excluded.is_deceased,
                occupations_json = excluded.occupations_json,
                residences_json = excluded.residences_json,
                emails_json = excluded.emails_json,
                description_json = excluded.description_json,
                notes = excluded.notes,
                famc_xrefs_json = excluded.famc_xrefs_json,
                fams_xrefs_json = excluded.fams_xrefs_json,
                primary_photo_url = excluded.primary_photo_url,
                person_id = COALESCE(genealogy_individuals.person_id, excluded.person_id),
                kinship_label = excluded.kinship_label,
                kinship_category = excluded.kinship_category,
                updated_at = excluded.updated_at
            """,
            (
                gid,
                item_id,
                xref,
                rec.get("display_name") or xref,
                rec.get("given_name") or "",
                rec.get("surname") or "",
                rec.get("married_surname") or "",
                rec.get("nickname") or "",
                rec.get("sex") or "",
                rec.get("birth_date") or None,
                rec.get("birth_date_raw") or "",
                rec.get("birth_place") or "",
                rec.get("death_date") or None,
                rec.get("death_date_raw") or "",
                rec.get("death_place") or "",
                1 if rec.get("is_deceased") else 0,
                json.dumps(rec.get("occupations") or [], ensure_ascii=False),
                json.dumps(rec.get("residences") or [], ensure_ascii=False),
                json.dumps(rec.get("emails") or [], ensure_ascii=False),
                json.dumps(rec.get("description") or {}, ensure_ascii=False),
                rec.get("notes") or "",
                json.dumps(rec.get("famc") or [], ensure_ascii=False),
                json.dumps(rec.get("fams") or [], ensure_ascii=False),
                rec.get("primary_photo_url") or "",
                local_photo,
                person_id,
                kin_label,
                kin_cat,
                now,
                now,
            ),
        )
        stats["individuals"] += 1

        if not person_id:
            continue
        stats["linked_people"] += 1

        # Safely enrich the matched existing person (non-destructive)
        existing = conn.execute(
            """
            SELECT display_name, legal_name, birth_date, birth_place, relationship, notes
            FROM people WHERE id = ?
            """,
            (person_id,),
        ).fetchone()
        if existing:
            updates: dict[str, Any] = {}
            ged_bday = (rec.get("birth_date") or "").strip()
            cur_bday = (existing["birth_date"] or "").strip()
            if ged_bday:
                if not cur_bday:
                    updates["birth_date"] = ged_bday
                elif (
                    cur_bday.startswith("--")
                    and len(cur_bday) == 7
                    and len(ged_bday) == 10
                    and ged_bday[5:] == cur_bday[2:]
                ):
                    # Safe upgrade: --10-31 -> 1998-10-31 when month & day match exactly
                    updates["birth_date"] = ged_bday
                    stats["birthdays_upgraded"] += 1

            ged_bplace = (rec.get("birth_place") or "").strip()
            if ged_bplace and not (existing["birth_place"] or "").strip():
                updates["birth_place"] = ged_bplace

            ged_name = (rec.get("display_name") or "").strip()
            if (
                ged_name
                and ged_name.lower() != (existing["display_name"] or "").strip().lower()
                and not (existing["legal_name"] or "").strip()
            ):
                updates["legal_name"] = ged_name

            cur_rel = (existing["relationship"] or "").strip()
            specific_immediate = {"spouse", "parent", "child", "sibling"}
            if kin_cat in VALID_RELATIONSHIPS and kin_cat and (
                not cur_rel or (cur_rel == "family" and kin_cat in specific_immediate)
            ):
                updates["relationship"] = kin_cat

            # Build concise [Genealogy] notes snippet
            g_bits = [f"Kinship: {kin_label}"]
            if rec.get("is_deceased") or rec.get("death_date") or rec.get("death_place"):
                d_str = " ".join(
                    p
                    for p in (
                        rec.get("death_date") or rec.get("death_date_raw") or "Deceased",
                        f"in {rec['death_place']}" if rec.get("death_place") else "",
                    )
                    if p
                )
                g_bits.append(f"Died: {d_str}")
            if rec.get("occupations"):
                occ = "; ".join(
                    " — ".join(p for p in (o.get("title"), o.get("place"), o.get("date")) if p)
                    for o in rec["occupations"]
                )
                if occ:
                    g_bits.append(f"Occupation: {occ}")
            if rec.get("residences"):
                res = "; ".join(r["place"] for r in rec["residences"] if r.get("place"))
                if res:
                    g_bits.append(f"Residence: {res}")
            g_block = "[Genealogy] " + " | ".join(g_bits)
            cur_notes = (existing["notes"] or "").strip()
            if "[Genealogy]" not in cur_notes:
                updates["notes"] = f"{cur_notes}\n\n{g_block}".strip() if cur_notes else g_block

            if updates:
                updates["updated_at"] = now
                set_clause = ", ".join(f"{k} = ?" for k in updates)
                conn.execute(
                    f"UPDATE people SET {set_clause} WHERE id = ?",
                    (*updates.values(), person_id),
                )
                stats["enriched_people"] += 1

            # Attach full legal/maiden/married aliases and unescaped emails
            aliases: list[tuple[str, str]] = []
            if ged_name and ged_name.lower() != (existing["display_name"] or "").strip().lower():
                aliases.append(("alias", ged_name))
            if rec.get("given_name") and rec.get("married_surname"):
                m_full = f"{rec['given_name']} {rec['married_surname']}".strip()
                if m_full.lower() != (existing["display_name"] or "").strip().lower():
                    aliases.append(("alias", m_full))
            for e in rec.get("emails") or []:
                if "@" in e:
                    aliases.append(("email", e))

            for itype, val in aliases:
                norm = normalize_identity_value(itype, val)
                if not norm:
                    continue
                cur = conn.execute(
                    """
                    INSERT OR IGNORE INTO person_identities (
                        person_id, identifier_type, raw_value, normalized_value,
                        source_platform, confidence, created_at
                    )
                    VALUES (?, ?, ?, ?, 'gedcom', 1.0, ?)
                    """,
                    (person_id, itype, val, norm, now),
                )
                if cur.rowcount:
                    stats["identities_added"] += 1

            _dedupe_person_identities(conn, person_id)

            conn.execute(
                """
                INSERT INTO item_people (
                    item_id, person_id, raw_label, normalized_label,
                    identifier_type, role, source, verified
                )
                VALUES (?, ?, ?, ?, 'name', 'relative', 'export', 0)
                ON CONFLICT(item_id, normalized_label, identifier_type, role, source) DO UPDATE SET
                    person_id = excluded.person_id
                """,
                (item_id, person_id, ged_name or xref, normalize_identity_value("name", ged_name or xref)),
            )

    return stats


class GenealogyRepository:
    """Queries and updates the structured genealogy graph and caches portrait photos offline."""

    def __init__(self, db: Database, thumbnails_dir: Path | None = None) -> None:
        self.db = db
        self.thumbnails_dir = thumbnails_dir

    def resolve_portrait_path(self, individual_id: str, stored_path: str | None = None) -> Path | None:
        """Resolve a cached portrait path, falling back to the active thumbnails_dir if data_dir moved."""
        raw = (stored_path or "").strip()
        if raw:
            p = Path(raw)
            if p.is_file():
                return p
        if self.thumbnails_dir:
            genealogy_dir = self.thumbnails_dir / "genealogy"
            candidates = [genealogy_dir / f"{individual_id}.jpg"]
            if raw:
                candidates.append(genealogy_dir / Path(raw).name)
            for cand in candidates:
                if cand.is_file():
                    return cand
        return None

    def _serialize_individual(
        self,
        row: sqlite3.Row,
        archive_counts: dict[str, int],
        linked_people_meta: dict[str, dict[str, str | None]] | None = None,
        content_types_map: dict[str, list[dict[str, Any]]] | None = None,
        sample_photos_map: dict[str, list[dict[str, Any]]] | None = None,
    ) -> dict[str, Any]:
        pid = row["person_id"]
        ged_birth_date = row["birth_date"]
        ged_birth_date_raw = row["birth_date_raw"]
        ged_birth_place = row["birth_place"] or ""

        person_meta = (linked_people_meta or {}).get(pid) if pid else None
        fallback_birth_date = (person_meta.get("birth_date") or "").strip() if person_meta else ""
        fallback_birth_place = (person_meta.get("birth_place") or "").strip() if person_meta else ""

        if ged_birth_date or ged_birth_date_raw:
            eff_birth_date = ged_birth_date
            eff_birth_date_raw = ged_birth_date_raw
            birth_date_source = "gedcom"
        elif fallback_birth_date:
            eff_birth_date = fallback_birth_date
            eff_birth_date_raw = ""
            birth_date_source = "people"
        else:
            eff_birth_date = ged_birth_date
            eff_birth_date_raw = ged_birth_date_raw
            birth_date_source = ""

        eff_birth_place = ged_birth_place or fallback_birth_place

        return {
            "id": row["id"],
            "item_id": row["item_id"],
            "xref": row["xref"],
            "display_name": row["display_name"],
            "given_name": row["given_name"],
            "surname": row["surname"],
            "married_surname": row["married_surname"],
            "nickname": row["nickname"],
            "sex": row["sex"],
            "birth_date": eff_birth_date,
            "birth_date_raw": eff_birth_date_raw,
            "birth_date_source": birth_date_source,
            "birth_place": eff_birth_place,
            "death_date": row["death_date"],
            "death_date_raw": row["death_date_raw"],
            "death_place": row["death_place"],
            "is_deceased": bool(row["is_deceased"]),
            "occupations": json.loads(row["occupations_json"] or "[]"),
            "residences": json.loads(row["residences_json"] or "[]"),
            "emails": json.loads(row["emails_json"] or "[]"),
            "description": json.loads(row["description_json"] or "{}"),
            "notes": row["notes"],
            "famc": json.loads(row["famc_xrefs_json"] or "[]"),
            "fams": json.loads(row["fams_xrefs_json"] or "[]"),
            "primary_photo_url": row["primary_photo_url"],
            "has_local_photo": self.resolve_portrait_path(row["id"], row["local_photo_path"]) is not None,
            "local_photo_path": row["local_photo_path"],
            "person_id": pid,
            "archive_item_count": archive_counts.get(pid, 0) if pid else 0,
            "content_types": (content_types_map or {}).get(pid, []) if pid else [],
            "sample_photos": (sample_photos_map or {}).get(pid, []) if pid else [],
            "kinship_label": row["kinship_label"],
            "kinship_category": row["kinship_category"],
        }

    def get_tree(self, item_id: str | None = None) -> dict[str, Any]:
        with self.db.read() as conn:
            if item_id:
                ind_rows = conn.execute(
                    "SELECT * FROM genealogy_individuals WHERE item_id = ? ORDER BY xref",
                    (item_id,),
                ).fetchall()
                fam_rows = conn.execute(
                    "SELECT * FROM genealogy_families WHERE item_id = ? ORDER BY xref",
                    (item_id,),
                ).fetchall()
            else:
                ind_rows = conn.execute("SELECT * FROM genealogy_individuals ORDER BY xref").fetchall()
                fam_rows = conn.execute("SELECT * FROM genealogy_families ORDER BY xref").fetchall()

            linked_pids = [r["person_id"] for r in ind_rows if r["person_id"]]
            archive_counts: dict[str, int] = {}
            linked_people_meta: dict[str, dict[str, str | None]] = {}
            content_types_map: dict[str, list[dict[str, Any]]] = {}
            sample_photos_map: dict[str, list[dict[str, Any]]] = {}
            if linked_pids:
                ph = ",".join("?" for _ in linked_pids)
                for r in conn.execute(
                    f"SELECT person_id, COUNT(DISTINCT item_id) AS cnt FROM item_people WHERE person_id IN ({ph}) GROUP BY person_id",
                    linked_pids,
                ).fetchall():
                    archive_counts[r["person_id"]] = int(r["cnt"] or 0)
                for r in conn.execute(
                    f"SELECT id, birth_date, birth_place FROM people WHERE id IN ({ph})",
                    linked_pids,
                ).fetchall():
                    linked_people_meta[r["id"]] = {
                        "birth_date": r["birth_date"],
                        "birth_place": r["birth_place"],
                    }
                for r in conn.execute(
                    f"""
                    SELECT ip.person_id, i.content_type, COUNT(DISTINCT i.id) AS cnt
                    FROM item_people ip
                    JOIN items i ON i.id = ip.item_id
                    WHERE ip.person_id IN ({ph})
                      AND i.availability = 'available'
                    GROUP BY ip.person_id, i.content_type
                    ORDER BY ip.person_id, cnt DESC
                    """,
                    linked_pids,
                ).fetchall():
                    bucket = content_types_map.setdefault(r["person_id"], [])
                    if len(bucket) < 6:
                        bucket.append({"content_type": r["content_type"], "count": int(r["cnt"] or 0)})

                for r in conn.execute(
                    f"""
                    SELECT ip.person_id, i.id, i.title, i.primary_date
                    FROM item_people ip
                    JOIN items i ON i.id = ip.item_id
                    WHERE ip.person_id IN ({ph})
                      AND i.availability = 'available'
                      AND i.content_type = 'photo'
                    GROUP BY ip.person_id, i.id
                    ORDER BY COALESCE(i.primary_date, '') DESC
                    """,
                    linked_pids,
                ).fetchall():
                    bucket = sample_photos_map.setdefault(r["person_id"], [])
                    if len(bucket) < 4:
                        bucket.append({
                            "id": str(r["id"]),
                            "title": r["title"] or "",
                            "primary_date": r["primary_date"],
                        })

            src_rows = conn.execute(
                """
                SELECT i.id, i.title, i.source_platform, i.content_type, i.primary_date,
                       i.extension, i.extraction_status, i.canonical_path,
                       (SELECT COUNT(*) FROM genealogy_individuals gi WHERE gi.item_id = i.id) AS individual_count
                FROM items i
                WHERE i.parent_item_id IS NULL
                  AND (
                    lower(i.domain) = 'genealogy'
                    OR i.id IN (SELECT DISTINCT item_id FROM genealogy_individuals)
                    OR i.id IN (SELECT DISTINCT item_id FROM genealogy_families)
                  )
                ORDER BY COALESCE(i.primary_date, '') DESC, i.title ASC
                """
            ).fetchall()

        def _infer_family_platform(row: sqlite3.Row) -> str:
            raw = (row["source_platform"] or "").strip()
            if raw and raw != "local_file":
                return raw
            hay = f"{row['title'] or ''} {row['canonical_path'] or ''}".lower()
            for slug, needle in (
                ("23andme", "23andme"),
                ("myheritage", "myheritage"),
                ("ancestry", "ancestry"),
                ("geni", "geni"),
                ("familysearch", "familysearch"),
            ):
                if needle in hay:
                    return slug
            return raw or "local_file"

        source_items = [
            {
                "id": str(r["id"]),
                "title": r["title"] or "",
                "source_platform": _infer_family_platform(r),
                "content_type": r["content_type"] or "genealogy",
                "primary_date": r["primary_date"],
                "extension": r["extension"] or "",
                "extraction_status": r["extraction_status"] or "ready",
                "individual_count": int(r["individual_count"] or 0),
            }
            for r in src_rows
        ]

        individuals = [
            self._serialize_individual(r, archive_counts, linked_people_meta, content_types_map, sample_photos_map)
            for r in ind_rows
        ]
        families = [
            {
                "id": f["id"],
                "item_id": f["item_id"],
                "xref": f["xref"],
                "husband_xref": f["husband_xref"],
                "wife_xref": f["wife_xref"],
                "children_xrefs": json.loads(f["children_xrefs_json"] or "[]"),
                "marriage_date": f["marriage_date"],
                "marriage_date_raw": f["marriage_date_raw"],
                "marriage_place": f["marriage_place"],
            }
            for f in fam_rows
        ]
        root_ind = next((i for i in individuals if i["kinship_category"] == "self"), None)
        return {
            "root_xref": root_ind["xref"] if root_ind else (individuals[0]["xref"] if individuals else None),
            "individual_count": len(individuals),
            "family_count": len(families),
            "linked_count": sum(1 for i in individuals if i["person_id"]),
            "individuals": individuals,
            "families": families,
            "source_items": source_items,
        }

    def link_individual_to_person(self, individual_id: str, person_id: str | None) -> dict[str, Any] | None:
        now = utc_now_iso()
        with self.db.write() as conn:
            row = conn.execute(
                "SELECT * FROM genealogy_individuals WHERE id = ?",
                (individual_id,),
            ).fetchone()
            if not row:
                return None
            if person_id:
                p_exists = conn.execute("SELECT id FROM people WHERE id = ?", (person_id,)).fetchone()
                if not p_exists:
                    raise ValueError(f"Person not found: {person_id}")
            conn.execute(
                "UPDATE genealogy_individuals SET person_id = ?, updated_at = ? WHERE id = ?",
                (person_id, now, individual_id),
            )
            updated = conn.execute(
                "SELECT * FROM genealogy_individuals WHERE id = ?",
                (individual_id,),
            ).fetchone()
        return self._serialize_individual(updated, {}) if updated else None

    def cache_portrait_photos(self, *, timeout: float = 10.0) -> dict[str, int]:
        """Download expiring remote GEDCOM portrait URLs locally into <thumbnails_dir>/genealogy/."""
        stats = {"total_with_url": 0, "downloaded": 0, "already_cached": 0, "failed": 0}
        if not self.thumbnails_dir:
            return stats

        out_dir = self.thumbnails_dir / "genealogy"
        out_dir.mkdir(parents=True, exist_ok=True)

        with self.db.read() as conn:
            rows = conn.execute(
                "SELECT id, xref, primary_photo_url, local_photo_path FROM genealogy_individuals WHERE primary_photo_url != ''"
            ).fetchall()

        now = utc_now_iso()
        for r in rows:
            stats["total_with_url"] += 1
            existing_local = (r["local_photo_path"] or "").strip()
            resolved = self.resolve_portrait_path(r["id"], existing_local)
            if resolved is not None:
                if str(resolved) != existing_local:
                    with self.db.write() as conn:
                        conn.execute(
                            "UPDATE genealogy_individuals SET local_photo_path = ?, updated_at = ? WHERE id = ?",
                            (str(resolved), now, r["id"]),
                        )
                stats["already_cached"] += 1
                continue
            url = r["primary_photo_url"]
            if not url.startswith(("http://", "https://")):
                continue
            dest = out_dir / f"{r['id']}.jpg"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "LifeScribeAtlas/0.4"})
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    data = resp.read(5 * 1024 * 1024)
                if len(data) < 256:
                    stats["failed"] += 1
                    continue
                dest.write_bytes(data)
                with self.db.write() as conn:
                    conn.execute(
                        "UPDATE genealogy_individuals SET local_photo_path = ?, updated_at = ? WHERE id = ?",
                        (str(dest), now, r["id"]),
                    )
                stats["downloaded"] += 1
            except Exception as exc:
                logger.warning("Could not cache genealogy portrait for %s: %s", r["xref"], exc)
                stats["failed"] += 1
        return stats

    def get_places(self) -> dict[str, Any]:
        """Return geocoded ancestral places and parent->child migration arcs for MapPage."""
        gazetteer: list[tuple[str, str, float, float]] = [
            ("tandil", "Tandil, Buenos Aires, Argentina", -37.3217, -59.1332),
            ("bahia blanca", "Bahía Blanca, Buenos Aires, Argentina", -38.7183, -62.2663),
            ("la plata", "La Plata, Buenos Aires, Argentina", -34.9215, -57.9545),
            ("rosario", "Rosario, Santa Fe, Argentina", -32.9442, -60.6505),
            ("buenos aires", "Buenos Aires, Argentina", -34.6037, -58.3816),
            ("herval", "Herval, Rio Grande do Sul, Brazil", -32.0236, -53.3958),
            ("rio grande do sul", "Rio Grande do Sul, Brazil", -30.0346, -51.2177),
            ("rs,brasil", "Rio Grande do Sul, Brazil", -30.0346, -51.2177),
            ("el salvador", "El Salvador", 13.7942, -88.8965),
            ("skokie", "Skokie, Illinois, USA", 42.0324, -87.7416),
            ("chicago", "Chicago, Illinois, USA", 41.8781, -87.6298),
            ("panorama city", "Panorama City, California, USA", 34.2276, -118.4487),
            ("burbank", "Burbank, California, USA", 34.1808, -118.3090),
            ("culver city", "Culver City, California, USA", 34.0211, -118.3965),
            ("west hollywood", "West Hollywood, California, USA", 34.0900, -118.3617),
            ("santa monica", "Santa Monica, California, USA", 34.0195, -118.4912),
            ("chatsworth", "Chatsworth, California, USA", 34.2572, -118.6009),
            ("valencia", "Valencia, California, USA", 34.4150, -118.5587),
            ("los angeles", "Los Angeles, California, USA", 34.0522, -118.2437),
            ("phoenix", "Phoenix, Arizona, USA", 33.4484, -112.0740),
            ("mesa", "Mesa, Arizona, USA", 33.4152, -111.8315),
            ("gilbert", "Gilbert, Arizona, USA", 33.3528, -111.7890),
            ("argentina", "Argentina", -38.4161, -63.6167),
            ("uruguay", "Uruguay", -32.5228, -55.7658),
            ("paraguay", "Paraguay", -23.4425, -58.4438),
            ("brasil", "Brazil", -14.2350, -51.9253),
            ("brazil", "Brazil", -14.2350, -51.9253),
            # North America, Europe & Asia major genealogy cities
            ("seattle", "Seattle, Washington, USA", 47.6062, -122.3321),
            ("portland", "Portland, Oregon, USA", 45.5152, -122.6784),
            ("san francisco", "San Francisco, California, USA", 37.7749, -122.4194),
            ("napa", "Napa Valley, California, USA", 38.5025, -122.4694),
            ("boston", "Boston, Massachusetts, USA", 42.3601, -71.0589),
            ("austin", "Austin, Texas, USA", 30.2672, -97.7431),
            ("new york", "New York, New York, USA", 40.7128, -74.0060),
            ("vancouver", "Vancouver, British Columbia, Canada", 49.2827, -123.1207),
            ("toronto", "Toronto, Ontario, Canada", 43.6532, -79.3832),
            ("dublin", "Dublin, Ireland", 53.3498, -6.2603),
            ("london", "London, United Kingdom", 51.5072, -0.1276),
            ("l'aquila", "L'Aquila, Abruzzo, Italy", 42.3498, 13.3995),
            ("abruzzo", "Abruzzo, Italy", 42.3498, 13.3995),
            ("naples", "Naples, Campania, Italy", 40.8518, 14.2681),
            ("rome", "Rome, Lazio, Italy", 41.9028, 12.4964),
            ("munich", "Munich, Bavaria, Germany", 48.1351, 11.5820),
            ("berlin", "Berlin, Germany", 52.5200, 13.4050),
            ("paris", "Paris, France", 48.8566, 2.3522),
            ("lisbon", "Lisbon, Portugal", 38.7223, -9.1393),
            ("madrid", "Madrid, Spain", 40.4168, -3.7038),
            ("warsaw", "Warsaw, Poland", 52.2297, 21.0122),
            ("kyoto", "Kyoto, Japan", 35.0116, 135.7681),
            ("tokyo", "Tokyo, Japan", 35.6762, 139.6503),
        ]

        def resolve_place(raw: str) -> tuple[str, float, float] | None:
            if not raw or not raw.strip():
                return None
            norm = unicodedata.normalize("NFKD", raw).encode("ascii", "ignore").decode("ascii").lower()
            norm = re.sub(r"\s+", " ", norm).strip()
            for needle, label, lat, lon in gazetteer:
                if needle in norm:
                    return label, lat, lon
            return None

        tree = self.get_tree()
        by_xref = {i["xref"]: i for i in tree["individuals"]}
        place_buckets: dict[str, dict[str, Any]] = {}
        unmapped_counts: dict[str, int] = {}

        def _parse_yr(s: str) -> int | None:
            m = re.search(r"\b(1[5-9]\d{2}|20\d{2})\b", s or "")
            return int(m.group(1)) if m else None

        def add_event(raw_place: str, event_type: str, year: str, person_name: str, ind_id: str, kinship: str) -> tuple[str, float, float] | None:
            hit = resolve_place(raw_place)
            if not hit:
                cleaned = (raw_place or "").strip()
                if cleaned:
                    unmapped_counts[cleaned] = unmapped_counts.get(cleaned, 0) + 1
                return None
            label, lat, lon = hit
            bucket = place_buckets.setdefault(
                label,
                {"label": label, "lat": lat, "lon": lon, "event_count": 0, "events": []},
            )
            bucket["event_count"] += 1
            bucket["events"].append({
                "event_type": event_type,
                "year": year,
                "year_num": _parse_yr(year),
                "person_name": person_name,
                "individual_id": ind_id,
                "kinship_label": kinship,
            })
            return hit

        birth_coords: dict[str, tuple[str, float, float]] = {}
        for ind in tree["individuals"]:
            if ind["birth_place"]:
                yr = (ind["birth_date"] or ind["birth_date_raw"] or "")[:4]
                hit = add_event(ind["birth_place"], "birth", yr, ind["display_name"], ind["id"], ind["kinship_label"])
                if hit:
                    birth_coords[ind["xref"]] = hit
            if ind["death_place"]:
                yr = (ind["death_date"] or ind["death_date_raw"] or "")[:4]
                add_event(ind["death_place"], "death", yr, ind["display_name"], ind["id"], ind["kinship_label"])
            for r in ind.get("residences") or []:
                if r.get("place"):
                    add_event(r["place"], "residence", str(r.get("date") or "")[:4], ind["display_name"], ind["id"], ind["kinship_label"])

        for fam in tree["families"]:
            if fam.get("marriage_place"):
                h = by_xref.get(fam.get("husband_xref") or "")
                w = by_xref.get(fam.get("wife_xref") or "")
                couple = " & ".join(p["display_name"] for p in (h, w) if p) or fam["xref"]
                yr = (fam.get("marriage_date") or fam.get("marriage_date_raw") or "")[:4]
                lead = h or w
                add_event(
                    fam["marriage_place"],
                    "marriage",
                    yr,
                    couple,
                    lead["id"] if lead else "",
                    lead["kinship_label"] if lead else "",
                )

        # Build distinct parent birthplace -> child birthplace migration arcs
        arc_map: dict[tuple[str, str], dict[str, Any]] = {}
        for fam in tree["families"]:
            parent_coords = [
                birth_coords[px]
                for px in (fam.get("husband_xref"), fam.get("wife_xref"))
                if px and px in birth_coords
            ]
            if not parent_coords:
                continue
            for cx in fam.get("children_xrefs") or []:
                if cx not in birth_coords:
                    continue
                child_ind = by_xref.get(cx)
                child_name = child_ind["display_name"] if child_ind else ""
                child_yr = _parse_yr((child_ind.get("birth_date") or child_ind.get("birth_date_raw") or "") if child_ind else "")
                c_label, c_lat, c_lon = birth_coords[cx]
                for p_label, p_lat, p_lon in parent_coords:
                    if p_label == c_label:
                        continue
                    key = (p_label, c_label)
                    if key not in arc_map:
                        arc_map[key] = {
                            "from_label": p_label,
                            "from_lat": p_lat,
                            "from_lon": p_lon,
                            "to_label": c_label,
                            "to_lat": c_lat,
                            "to_lon": c_lon,
                            "count": 0,
                            "people": [],
                            "min_year": None,
                            "max_year": None,
                        }
                    arc = arc_map[key]
                    arc["count"] += 1
                    if child_name and child_name not in arc["people"] and len(arc["people"]) < 6:
                        arc["people"].append(child_name)
                    if child_yr is not None:
                        arc["min_year"] = child_yr if arc["min_year"] is None else min(arc["min_year"], child_yr)
                        arc["max_year"] = child_yr if arc["max_year"] is None else max(arc["max_year"], child_yr)

        # Lived Family Archive places (geotagged items featuring linked relatives excluding self)
        lived_places: list[dict[str, Any]] = []
        non_self_pids = [i["person_id"] for i in tree["individuals"] if i["person_id"] and i["kinship_category"] != "self"]
        if non_self_pids:
            ph = ",".join("?" for _ in non_self_pids)
            with self.db.read() as conn:
                rows = conn.execute(
                    f"""
                    SELECT COALESCE(NULLIF(TRIM(il.city), ''), NULLIF(TRIM(il.country), ''), 'Pinned Location') AS place_label,
                           COALESCE(il.city, '') AS city,
                           COALESCE(il.country, '') AS country,
                           AVG(il.latitude) AS lat,
                           AVG(il.longitude) AS lon,
                           COUNT(DISTINCT il.item_id) AS item_count,
                           MIN(substr(COALESCE(il.date_day, i.primary_date, ''), 1, 4)) AS min_year,
                           MAX(substr(COALESCE(il.date_day, i.primary_date, ''), 1, 4)) AS max_year
                    FROM item_locations il
                    JOIN items i ON i.id = il.item_id
                    JOIN item_people ip ON ip.item_id = il.item_id
                    WHERE ip.person_id IN ({ph})
                      AND i.availability = 'available'
                      AND il.latitude IS NOT NULL
                      AND il.longitude IS NOT NULL
                    GROUP BY COALESCE(il.country, ''), COALESCE(il.city, '')
                    ORDER BY item_count DESC
                    LIMIT 80
                    """,
                    non_self_pids,
                ).fetchall()
            for r in rows:
                if r["lat"] is None or r["lon"] is None:
                    continue
                lbl = ", ".join(p for p in (r["city"], r["country"]) if p) or r["place_label"]
                lived_places.append({
                    "label": lbl,
                    "city": r["city"] or "",
                    "country": r["country"] or "",
                    "lat": float(r["lat"]),
                    "lon": float(r["lon"]),
                    "item_count": int(r["item_count"] or 0),
                    "min_year": int(r["min_year"]) if r["min_year"] and str(r["min_year"]).isdigit() else None,
                    "max_year": int(r["max_year"]) if r["max_year"] and str(r["max_year"]).isdigit() else None,
                })

        places = sorted(place_buckets.values(), key=lambda p: (-p["event_count"], p["label"]))
        unmapped_places = [
            {"raw_place": raw, "count": cnt}
            for raw, cnt in sorted(unmapped_counts.items(), key=lambda x: (-x[1], x[0]))
        ]
        return {
            "place_count": len(places),
            "places": places,
            "migration_arcs": list(arc_map.values()),
            "lived_places": lived_places,
            "unmapped_places": unmapped_places,
        }

    def get_milestones(self) -> dict[str, Any]:
        """Return chronological family milestones (births, marriages, passings) for TimelinePage."""
        tree = self.get_tree()
        by_xref = {i["xref"]: i for i in tree["individuals"]}
        immediate_kins = {
            "Self", "Spouse", "Father", "Mother", "Stepmother", "Stepfather",
            "Son", "Daughter", "Child", "Brother", "Sister", "Half-Brother",
            "Half-Sister", "Sister-in-Law", "Brother-in-Law", "Niece", "Nephew",
            "Paternal Grandfather", "Paternal Grandmother", "Maternal Grandfather", "Maternal Grandmother",
        }
        milestones: list[dict[str, Any]] = []

        for ind in tree["individuals"]:
            scope = "immediate" if ind["kinship_label"] in immediate_kins else "ancestors"
            if ind["birth_date"] and len(ind["birth_date"]) >= 4 and ind["birth_date"][:4].isdigit():
                milestones.append({
                    "id": f"birt_{ind['id']}",
                    "event_type": "birth",
                    "year": int(ind["birth_date"][:4]),
                    "date": ind["birth_date"],
                    "title": f"{ind['display_name']} born",
                    "subtitle": ind["kinship_label"] + (f" · {ind['birth_place']}" if ind["birth_place"] else ""),
                    "individual_id": ind["id"],
                    "person_id": ind["person_id"],
                    "kinship_label": ind["kinship_label"],
                    "scope": scope,
                })
            if ind["death_date"] and len(ind["death_date"]) >= 4 and ind["death_date"][:4].isdigit():
                milestones.append({
                    "id": f"deat_{ind['id']}",
                    "event_type": "death",
                    "year": int(ind["death_date"][:4]),
                    "date": ind["death_date"],
                    "title": f"{ind['display_name']} passed",
                    "subtitle": ind["kinship_label"] + (f" · {ind['death_place']}" if ind["death_place"] else ""),
                    "individual_id": ind["id"],
                    "person_id": ind["person_id"],
                    "kinship_label": ind["kinship_label"],
                    "scope": scope,
                })

        for fam in tree["families"]:
            mdate = fam.get("marriage_date") or ""
            if mdate and len(mdate) >= 4 and mdate[:4].isdigit():
                h = by_xref.get(fam.get("husband_xref") or "")
                w = by_xref.get(fam.get("wife_xref") or "")
                couple = " & ".join(p["display_name"] for p in (h, w) if p) or "Marriage"
                lead = h or w
                scope = "immediate" if (lead and lead["kinship_label"] in immediate_kins) else "ancestors"
                milestones.append({
                    "id": f"marr_{fam['id']}",
                    "event_type": "marriage",
                    "year": int(mdate[:4]),
                    "date": mdate,
                    "title": f"Marriage: {couple}",
                    "subtitle": fam.get("marriage_place") or "",
                    "individual_id": lead["id"] if lead else "",
                    "person_id": lead["person_id"] if lead else None,
                    "kinship_label": lead["kinship_label"] if lead else "",
                    "scope": scope,
                })

        milestones.sort(key=lambda m: (m["date"], m["title"]))
        return {"total": len(milestones), "milestones": milestones}

    def get_heritage(self) -> dict[str, Any]:
        """Parse imported 23andMe ancestry reports (percentages, timeline, chromosome CSV) for DNA & Heritage tab."""
        with self.db.read() as conn:
            items = conn.execute(
                """
                SELECT id, title, canonical_path, extension
                FROM items
                WHERE availability = 'available'
                  AND lower(extension) IN ('.pdf', '.csv')
                  AND lower(content_type) NOT IN ('social_post', 'email', 'message', 'chat')
                  AND (
                    lower(canonical_path) LIKE '%23andme%'
                    OR (lower(title) LIKE '%23andme%' AND lower(domain) = 'genealogy')
                  )
                ORDER BY title ASC
                """
            ).fetchall()

            if not items:
                return {"available": False, "percentages": [], "timeline": [], "chromosomes": [], "source_items": []}

            source_items = [{"id": r["id"], "title": r["title"], "extension": r["extension"]} for r in items]
            chunk_texts: dict[str, str] = {}
            for r in items:
                c_rows = conn.execute(
                    "SELECT text FROM chunks WHERE item_id = ? ORDER BY chunk_index ASC",
                    (r["id"],),
                ).fetchall()
                chunk_texts[r["id"]] = "\n".join(c["text"] for c in c_rows)

        percentages: list[dict[str, Any]] = []
        timeline: list[dict[str, Any]] = []
        chromosomes: list[dict[str, Any]] = []

        # 1. Parse Percentages PDF text
        for r in items:
            low = (r["title"] + " " + r["canonical_path"]).lower()
            if "percent" in low:
                txt = chunk_texts.get(r["id"], "")
                # Match lines like "Southern European 49.5%", "Italian 34.6%", "Ashkenazi Jewish 47.0%", "Indigenous American 1.6%"
                known = [
                    ("Southern European", "European", "#0f766e"),
                    ("Italian", "Southern European", "#14b8a6"),
                    ("Spanish & Portuguese", "Southern European", "#0ea5e9"),
                    ("Greek & Balkan", "Southern European", "#38bdf8"),
                    ("Broadly Southern European", "Southern European", "#99f6e4"),
                    ("Ashkenazi Jewish", "European", "#6366f1"),
                    ("Northwestern European", "European", "#8b5cf6"),
                    ("French & German", "Northwestern European", "#a78bfa"),
                    ("Indigenous American", "East Asian & Indigenous American", "#d97706"),
                    ("Trace Ancestry", "Trace", "#a8a29e"),
                ]
                for label, group, color in known:
                    m = re.search(rf"{re.escape(label)}\s+(\d+(?:\.\d+)?)%", txt, re.IGNORECASE)
                    if not m:
                        m = re.search(rf"(\d+(?:\.\d+)?)%\s*{re.escape(label)}", txt, re.IGNORECASE)
                    if m:
                        region_note = ""
                        if label == "Italian" and "abruzzo" in txt.lower():
                            region_note = "Abruzzo, Italy (+2 regions)"
                        elif label == "French & German" and "germany" in txt.lower():
                            region_note = "Germany"
                        percentages.append({
                            "label": label,
                            "group": group,
                            "percent": float(m.group(1)),
                            "color": color,
                            "region_note": region_note,
                        })
                break

        # Anchor generation year estimates to the Primary User's actual birth year (fallback 1970)
        anchor_year = 1970
        health_genetics_count = 0
        with self.db.read() as conn:
            prim = conn.execute(
                "SELECT birth_date FROM people WHERE is_primary_user = 1 LIMIT 1"
            ).fetchone()
            if prim and prim["birth_date"] and str(prim["birth_date"])[:4].isdigit():
                anchor_year = int(str(prim["birth_date"])[:4])
            try:
                gen_row = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM health_clinical_records WHERE record_type = 'genetic_report'"
                ).fetchone()
                health_genetics_count = int(gen_row["cnt"] or 0) if gen_row else 0
            except sqlite3.OperationalError:
                health_genetics_count = 0

        # Compute documented tree generations for overlay with DNA Ancestry Timeline
        tree_generations: list[dict[str, Any]] = []
        tree = self.get_tree()
        if tree["individuals"] and tree["root_xref"]:
            by_xref = {i["xref"]: i for i in tree["individuals"]}
            fams_by_xref = {f["xref"]: f for f in tree["families"]}
            gen_buckets: dict[int, list[dict[str, Any]]] = {}
            visited: set[str] = set()
            frontier = [tree["root_xref"]]
            gen_level = 0
            while frontier and gen_level <= 8:
                next_frontier: list[str] = []
                for xref in frontier:
                    ind = by_xref.get(xref)
                    if not ind:
                        continue
                    for fx in ind.get("famc") or []:
                        fam = fams_by_xref.get(fx)
                        if not fam:
                            continue
                        for px in (fam.get("husband_xref"), fam.get("wife_xref")):
                            if px and px in by_xref and px not in visited:
                                visited.add(px)
                                next_frontier.append(px)
                                gen_buckets.setdefault(gen_level + 1, []).append(by_xref[px])
                frontier = next_frontier
                gen_level += 1

            gen_labels = {
                1: "Parents",
                2: "Grandparents",
                3: "Great-Grandparents",
                4: "2nd Great-Grandparents",
                5: "3rd Great-Grandparents",
                6: "4th Great-Grandparents",
                7: "5th Great-Grandparents",
                8: "6th Great-Grandparents",
            }
            for g in sorted(gen_buckets):
                members = gen_buckets[g]
                yrs = [
                    int(m["birth_date"][:4])
                    for m in members
                    if m.get("birth_date") and str(m["birth_date"])[:4].isdigit()
                ]
                tree_generations.append({
                    "generation": g,
                    "label": gen_labels.get(g, f"Gen {g}"),
                    "count": len(members),
                    "min_year": min(yrs) if yrs else None,
                    "max_year": max(yrs) if yrs else None,
                })

        # 2. Parse Timeline PDF text
        for r in items:
            low = (r["title"] + " " + r["canonical_path"]).lower()
            if "timeline" in low:
                txt = chunk_texts.get(r["id"], "")
                lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
                gen_re = re.compile(r"^(\d+)\s*-\s*(\d+\+?)$")
                for idx in range(len(lines) - 1):
                    m = gen_re.match(lines[idx + 1])
                    if m and len(lines[idx]) < 45 and not lines[idx][0].isdigit():
                        g_min = int(m.group(1))
                        g_max_raw = m.group(2)
                        g_max = int(g_max_raw.rstrip("+"))
                        yr_end = anchor_year - (g_min * 30)
                        yr_start = anchor_year - (g_max * 30)
                        timeline.append({
                            "population": lines[idx],
                            "generations": f"{g_min}–{g_max_raw}",
                            "gen_min": g_min,
                            "gen_max": g_max,
                            "approx_years": f"{yr_start}–{yr_end}",
                        })
                break

        # 3. Parse Chromosome Composition CSV (leaf populations only so segments don't overlap)
        broad_parents = {"European", "Southern European", "Northwestern European", "East Asian & Indigenous American", "Sub-Saharan African"}
        color_map = {
            "Italian": "#14b8a6",
            "Spanish & Portuguese": "#0ea5e9",
            "Greek & Balkan": "#38bdf8",
            "Broadly Southern European": "#99f6e4",
            "Ashkenazi Jewish": "#6366f1",
            "French & German": "#8b5cf6",
            "Indigenous American": "#d97706",
            "Angolan & Congolese": "#f43f5e",
            "Congolese & Southern East African": "#f43f5e",
        }
        fallback_palette = ["#0f766e", "#2563eb", "#7c3aed", "#d97706", "#e11d48", "#059669", "#0284c7", "#ea580c"]
        for r in items:
            if r["extension"].lower() == ".csv":
                csv_path = Path(r["canonical_path"])
                if csv_path.is_file():
                    by_chr: dict[str, dict[str, Any]] = {}
                    with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
                        for row in csv.DictReader(f):
                            anc = (row.get("Ancestry") or "").strip()
                            if not anc or anc in broad_parents:
                                continue
                            if anc not in color_map:
                                color_map[anc] = fallback_palette[len(color_map) % len(fallback_palette)]
                            chrom = (row.get("Chromosome") or "").replace("chr", "").strip()
                            copy_num = str(row.get("Copy") or "1").strip()
                            try:
                                start_bp = int(row.get("Start Point") or 0)
                                end_bp = int(row.get("End Point") or 0)
                            except ValueError:
                                continue
                            if end_bp <= start_bp:
                                continue
                            entry = by_chr.setdefault(chrom, {"chromosome": chrom, "max_bp": 0, "copies": {"1": [], "2": []}})
                            entry["max_bp"] = max(entry["max_bp"], end_bp)
                            entry["copies"].setdefault(copy_num, []).append({
                                "ancestry": anc,
                                "start": start_bp,
                                "end": end_bp,
                                "color": color_map[anc],
                            })
                    def _chr_sort(c: dict[str, Any]) -> tuple[int, str]:
                        ch = c["chromosome"]
                        return (0, f"{int(ch):02d}") if ch.isdigit() else (1, ch)
                    chromosomes = sorted(by_chr.values(), key=_chr_sort)
                break

        return {
            "available": bool(percentages or timeline or chromosomes),
            "percentages": percentages,
            "timeline": timeline,
            "chromosomes": chromosomes,
            "source_items": source_items,
            "anchor_birth_year": anchor_year,
            "health_genetics_count": health_genetics_count,
            "tree_generations": tree_generations,
        }

    def get_overview(
        self,
        *,
        photo_mode: str = "recent",
        photo_seed: int = 0,
        today: str | None = None,
    ) -> dict[str, Any]:
        """Dashboard-inspired overview payload combining genealogy tree, family archive activity, photos, and upcoming dates."""
        tree = self.get_tree()
        places = self.get_places()
        milestones_resp = self.get_milestones()
        heritage = self.get_heritage()

        individuals = tree["individuals"]
        families = tree["families"]
        non_self_inds = [i for i in individuals if i["person_id"] and i["kinship_category"] != "self"]
        non_self_pids = [i["person_id"] for i in non_self_inds]
        pid_to_ind = {i["person_id"]: i for i in non_self_inds}

        # Generation depth & birth year span
        max_generations = max((g["generation"] for g in heritage.get("tree_generations") or []), default=0)
        birth_years = [
            int(i["birth_date"][:4])
            for i in individuals
            if i.get("birth_date") and str(i["birth_date"])[:4].isdigit()
        ]
        min_birth_year = min(birth_years) if birth_years else None
        max_birth_year = max(birth_years) if birth_years else None

        # Family archive activity across years + photo highlights
        yearly_activity: list[dict[str, Any]] = []
        photo_highlights_items: list[dict[str, Any]] = []
        archive_item_count = 0
        photo_count = 0
        geotagged_count = 0
        archive_min_year: int | None = None
        archive_max_year: int | None = None

        if non_self_pids:
            ph = ",".join("?" for _ in non_self_pids)
            with self.db.read() as conn:
                archive_item_count = int(
                    conn.execute(
                        f"""
                        SELECT COUNT(DISTINCT i.id)
                        FROM items i
                        JOIN item_people ip ON ip.item_id = i.id
                        WHERE ip.person_id IN ({ph})
                          AND i.availability = 'available'
                        """,
                        non_self_pids,
                    ).fetchone()[0]
                    or 0
                )
                photo_count = int(
                    conn.execute(
                        f"""
                        SELECT COUNT(DISTINCT i.id)
                        FROM items i
                        JOIN item_people ip ON ip.item_id = i.id
                        WHERE ip.person_id IN ({ph})
                          AND i.availability = 'available'
                          AND i.content_type = 'photo'
                        """,
                        non_self_pids,
                    ).fetchone()[0]
                    or 0
                )
                geotagged_count = int(
                    conn.execute(
                        f"""
                        SELECT COUNT(DISTINCT il.item_id)
                        FROM item_locations il
                        JOIN items i ON i.id = il.item_id
                        JOIN item_people ip ON ip.item_id = il.item_id
                        WHERE ip.person_id IN ({ph})
                          AND i.availability = 'available'
                          AND il.latitude IS NOT NULL
                        """,
                        non_self_pids,
                    ).fetchone()[0]
                    or 0
                )

                # Stacked yearly activity for items involving family members
                yr_rows = conn.execute(
                    f"""
                    SELECT CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr,
                           i.content_type,
                           COUNT(DISTINCT i.id) AS cnt
                    FROM items i
                    JOIN item_people ip ON ip.item_id = i.id
                    WHERE ip.person_id IN ({ph})
                      AND i.availability = 'available'
                      AND i.primary_date IS NOT NULL
                      AND length(i.primary_date) >= 4
                      AND substr(i.primary_date, 1, 4) GLOB '[12][0-9][0-9][0-9]'
                    GROUP BY yr, i.content_type
                    ORDER BY yr ASC
                    """,
                    non_self_pids,
                ).fetchall()

                by_yr: dict[int, dict[str, int]] = {}
                for r in yr_rows:
                    yr = int(r["yr"])
                    if yr < 1900 or yr > 2100:
                        continue
                    ct = (r["content_type"] or "").lower()
                    cnt = int(r["cnt"] or 0)
                    row_b = by_yr.setdefault(
                        yr,
                        {
                            "year": yr,
                            "photos_videos": 0,
                            "calls_voicemails": 0,
                            "sms_chats": 0,
                            "emails": 0,
                            "social_docs": 0,
                            "other": 0,
                            "total": 0,
                        },
                    )
                    if ct in ("photo", "video"):
                        row_b["photos_videos"] += cnt
                    elif ct in ("call_log", "voicemail"):
                        row_b["calls_voicemails"] += cnt
                    elif ct in ("sms_log", "chat_log", "message"):
                        row_b["sms_chats"] += cnt
                    elif ct == "email":
                        row_b["emails"] += cnt
                    elif ct in ("social_post", "blog_post", "document", "note", "transcript"):
                        row_b["social_docs"] += cnt
                    else:
                        row_b["other"] += cnt
                    row_b["total"] += cnt

                if by_yr:
                    archive_min_year = min(by_yr)
                    archive_max_year = max(by_yr)
                    yearly_activity = [by_yr[y] for y in sorted(by_yr)]

                # Family photo highlights (recent or seeded shuffle)
                photo_rows = conn.execute(
                    f"""
                    SELECT i.id, i.title, i.primary_date,
                           GROUP_CONCAT(DISTINCT ip.person_id) AS pids,
                           (SELECT COALESCE(NULLIF(TRIM(il.city), ''), NULLIF(TRIM(il.country), ''))
                            FROM item_locations il WHERE il.item_id = i.id LIMIT 1) AS place
                    FROM items i
                    JOIN item_people ip ON ip.item_id = i.id
                    WHERE ip.person_id IN ({ph})
                      AND i.availability = 'available'
                      AND i.content_type = 'photo'
                    GROUP BY i.id
                    ORDER BY COALESCE(i.primary_date, '') DESC
                    LIMIT 120
                    """,
                    non_self_pids,
                ).fetchall()

                candidates = list(photo_rows)
                if photo_mode == "random" and candidates:
                    rng = random.Random(photo_seed + 42)
                    rng.shuffle(candidates)
                for pr in candidates[:6]:
                    pdate = pr["primary_date"] or ""
                    yr_val = int(pdate[:4]) if len(pdate) >= 4 and pdate[:4].isdigit() else None
                    pnames = []
                    for pid in (pr["pids"] or "").split(","):
                        ind = pid_to_ind.get(pid)
                        if ind and ind["display_name"] not in pnames:
                            pnames.append(ind["display_name"])
                    photo_highlights_items.append({
                        "id": str(pr["id"]),
                        "title": pr["title"] or "",
                        "primary_date": pr["primary_date"],
                        "year": yr_val,
                        "place": pr["place"] or "",
                        "people_names": pnames[:3],
                    })

        # Upcoming birthdays, anniversaries, and remembrances (next 60 days)
        ref_date = datetime.date.today()
        if today and re.match(r"^\d{4}-\d{2}-\d{2}$", today):
            try:
                ref_date = datetime.date.fromisoformat(today)
            except ValueError:
                pass

        def _days_until(mm: int, dd: int) -> int | None:
            for yr in (ref_date.year, ref_date.year + 1):
                try:
                    cand = datetime.date(yr, mm, dd)
                except ValueError:
                    if mm == 2 and dd == 29:
                        cand = datetime.date(yr, 2, 28)
                    else:
                        return None
                diff = (cand - ref_date).days
                if diff >= 0:
                    return diff
            return None

        upcoming_events: list[dict[str, Any]] = []
        by_xref = {i["xref"]: i for i in individuals}
        for ind in individuals:
            for ev_type, raw_d in (("birth", ind.get("birth_date")), ("death", ind.get("death_date"))):
                if not raw_d:
                    continue
                m = re.match(r"^(?:(\d{4})|-)--?(\d{2})-(\d{2})$", raw_d) or re.match(r"^(\d{4})-(\d{2})-(\d{2})", raw_d)
                if not m:
                    continue
                yr_s, mm_s, dd_s = m.group(1), m.group(2), m.group(3)
                days = _days_until(int(mm_s), int(dd_s))
                if days is not None and days <= 60:
                    ev_yr = int(yr_s) if yr_s and yr_s.isdigit() else None
                    occ_year = (ref_date + datetime.timedelta(days=days)).year
                    upcoming_events.append({
                        "id": f"up_{ev_type}_{ind['id']}",
                        "event_type": ev_type,
                        "display_name": ind["display_name"],
                        "kinship_label": ind["kinship_label"],
                        "month_day": f"{mm_s}-{dd_s}",
                        "year": ev_yr,
                        "days_until": days,
                        "years_since": (occ_year - ev_yr) if ev_yr else None,
                        "is_deceased": bool(ind["is_deceased"]),
                        "individual_id": ind["id"],
                        "person_id": ind["person_id"],
                    })

        for fam in families:
            mdate = fam.get("marriage_date") or ""
            m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", mdate)
            if not m:
                continue
            yr_s, mm_s, dd_s = m.group(1), m.group(2), m.group(3)
            days = _days_until(int(mm_s), int(dd_s))
            if days is not None and days <= 60:
                h = by_xref.get(fam.get("husband_xref") or "")
                w = by_xref.get(fam.get("wife_xref") or "")
                couple = " & ".join(p["display_name"] for p in (h, w) if p) or "Anniversary"
                lead = h or w
                occ_year = (ref_date + datetime.timedelta(days=days)).year
                upcoming_events.append({
                    "id": f"up_marr_{fam['id']}",
                    "event_type": "marriage",
                    "display_name": couple,
                    "kinship_label": lead["kinship_label"] if lead else "",
                    "month_day": f"{mm_s}-{dd_s}",
                    "year": int(yr_s),
                    "days_until": days,
                    "years_since": occ_year - int(yr_s),
                    "is_deceased": False,
                    "individual_id": lead["id"] if lead else "",
                    "person_id": lead["person_id"] if lead else None,
                })

        upcoming_events.sort(key=lambda e: (e["days_until"], e["display_name"]))

        # Top linked family connections (excluding Self)
        top_connections = sorted(
            [
                {
                    "individual_id": i["id"],
                    "person_id": i["person_id"],
                    "display_name": i["display_name"],
                    "kinship_label": i["kinship_label"],
                    "has_local_photo": i["has_local_photo"],
                    "archive_item_count": i["archive_item_count"],
                    "content_types": i.get("content_types") or [],
                }
                for i in non_self_inds
                if i["archive_item_count"] > 0
            ],
            key=lambda x: (-x["archive_item_count"], x["display_name"]),
        )[:8]

        missing_portraits_count = sum(1 for i in individuals if not i["has_local_photo"])
        unlinked_count = sum(1 for i in individuals if not i["person_id"])
        unmapped_places = places.get("unmapped_places") or []

        return {
            "kpis": {
                "individual_count": tree["individual_count"],
                "family_count": tree["family_count"],
                "linked_count": tree["linked_count"],
                "max_generations": max_generations,
                "min_birth_year": min_birth_year,
                "max_birth_year": max_birth_year,
                "archive_item_count": archive_item_count,
                "archive_min_year": archive_min_year,
                "archive_max_year": archive_max_year,
                "photo_count": photo_count,
                "geotagged_count": geotagged_count,
                "places_count": places["place_count"],
                "migration_arcs_count": len(places["migration_arcs"]),
                "milestones_count": milestones_resp["total"],
                "has_dna": heritage["available"],
                "health_genetics_count": heritage.get("health_genetics_count", 0),
            },
            "yearly_activity": yearly_activity,
            "photo_highlights": {
                "total_photos": photo_count,
                "items": photo_highlights_items,
            },
            "upcoming_events": upcoming_events[:10],
            "top_connections": top_connections,
            "curation": {
                "missing_portraits_count": missing_portraits_count,
                "unlinked_count": unlinked_count,
                "unmapped_places_count": len(unmapped_places),
                "unmapped_places": unmapped_places[:6],
            },
        }
