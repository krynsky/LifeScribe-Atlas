"""Canonical People Directory, alias/identifier resolution, merge/split, Ignore Forever, and duplicate detection."""

from __future__ import annotations

import difflib
import re
import sqlite3
import uuid
from typing import Any

from lifescribe.config import utc_now_iso
from lifescribe.db.connection import Database
from lifescribe.db.repositories.profile import VALID_IDENTITY_TYPES, normalize_identity_value

VALID_RELATIONSHIPS = (
    "",
    "self",
    "spouse",
    "partner",
    "parent",
    "child",
    "sibling",
    "family",
    "friend",
    "colleague",
    "acquaintance",
    "other",
)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_ANGLE_EMAIL_RE = re.compile(r"^(.*?)\s*<\s*([^<>\s]+@[^<>\s]+\.[^<>\s]+)\s*>$")
_ANGLE_PHONE_RE = re.compile(r"^(.*?)\s*<\s*(\+?[\d\s().-]{7,18})\s*>$")
_PAREN_UIN_RE = re.compile(r"^(.*?)\s*\(\s*(\d{5,12})\s*\)$")
_DIGITS_ONLY_RE = re.compile(r"^\d{5,12}$")
_PHONE_RE = re.compile(r"^\+?[\d\s().-]{7,18}$")
_HANDLE_RE = re.compile(r"^@[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$")
_NAME_LIKE_TYPES = ("name", "alias", "xmp_face", "handle")
_IDENTITY_TYPE_PRIORITY: dict[str, int] = {
    "email": 0,
    "icq_uin": 1,
    "phone": 2,
    "name": 3,
    "xmp_face": 4,
    "handle": 5,
    "alias": 6,
    "other": 7,
}


def _dedupe_person_identities(conn: sqlite3.Connection, person_id: str) -> int:
    """Remove duplicate (person_id, normalized_value) rows, keeping the most specific identifier_type."""
    rows = conn.execute(
        """
        SELECT id, identifier_type, normalized_value
        FROM person_identities
        WHERE person_id = ?
        """,
        (person_id,),
    ).fetchall()
    grouped: dict[str, list[sqlite3.Row]] = {}
    for r in rows:
        grouped.setdefault(r["normalized_value"], []).append(r)

    removed = 0
    for group in grouped.values():
        if len(group) <= 1:
            continue
        group.sort(key=lambda r: (_IDENTITY_TYPE_PRIORITY.get(r["identifier_type"], 99), r["id"]))
        for dup in group[1:]:
            conn.execute("DELETE FROM person_identities WHERE id = ?", (dup["id"],))
            removed += 1
    return removed


def parse_raw_person_label(
    raw_label: str,
    *,
    source: str = "",
    source_platform: str = "",
) -> tuple[str, str, list[tuple[str, str]]]:
    """Infer (display_name, primary_identifier_type, [(identifier_type, raw_val), ...]) from an extracted label."""
    cleaned = re.sub(r"\s+", " ", (raw_label or "").strip())
    # Strip stray matching surrounding quotes (e.g. "'order-tracking@half.com'")
    while len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ("'", '"'):
        cleaned = cleaned[1:-1].strip()
    if not cleaned:
        return "", "name", []

    # Case 1: "John Doe <john@example.com>"
    m_angle = _ANGLE_EMAIL_RE.match(cleaned)
    if m_angle:
        name_part = m_angle.group(1).strip().strip('"').strip("'")
        email_part = m_angle.group(2).strip()
        identities: list[tuple[str, str]] = [("email", email_part)]
        if name_part and name_part.lower() != email_part.lower():
            identities.append(("name", name_part))
        return name_part or email_part, "email", identities

    # Case 1b: "Elena Rivera <+15555550147>" (SMS / Calls / Google Voice)
    m_angle_phone = _ANGLE_PHONE_RE.match(cleaned)
    if m_angle_phone and sum(ch.isdigit() for ch in m_angle_phone.group(2)) >= 7:
        name_part = m_angle_phone.group(1).strip().strip('"').strip("'")
        phone_part = m_angle_phone.group(2).strip()
        identities = [("phone", phone_part)]
        if name_part and name_part.lower() != phone_part.lower():
            identities.append(("name", name_part))
        return name_part or phone_part, "phone", identities

    # Case 2: "Johnny (2063396)" (ICQ)
    m_uin = _PAREN_UIN_RE.match(cleaned)
    if m_uin:
        name_part = m_uin.group(1).strip()
        uin_part = m_uin.group(2).strip()
        identities = [("icq_uin", uin_part)]
        if name_part:
            identities.append(("alias", name_part))
        return name_part or uin_part, "icq_uin", identities

    # Case 3: Plain email
    if _EMAIL_RE.match(cleaned):
        return cleaned, "email", [("email", cleaned)]

    # Case 4: Plain ICQ UIN
    if _DIGITS_ONLY_RE.match(cleaned) and source_platform in ("icq", "trillian", "digsby", ""):
        return cleaned, "icq_uin", [("icq_uin", cleaned)]

    # Case 5: Phone number
    if _PHONE_RE.match(cleaned) and sum(ch.isdigit() for ch in cleaned) >= 7:
        return cleaned, "phone", [("phone", cleaned)]

    # Case 5b: Social media handle (e.g. "@xprize", "@louisgray")
    if _HANDLE_RE.match(cleaned):
        return cleaned, "handle", [("handle", cleaned)]

    # Case 6: XMP face region
    if source == "xmp_mwg_face":
        return cleaned, "xmp_face", [("xmp_face", cleaned)]

    return cleaned, "name", [("name", cleaned)]


def infer_person_role(*, source: str = "", source_platform: str = "") -> str:
    if source == "xmp_mwg_face":
        return "in_photo"
    if source_platform in ("icq", "trillian", "digsby", "sms_backup", "google_voice", "outlook", "gmail"):
        return "participant"
    return "mentioned"


def _follow_merge_chain(conn: sqlite3.Connection, person_id: str) -> str:
    visited: set[str] = set()
    cur = person_id
    while cur and cur not in visited:
        visited.add(cur)
        row = conn.execute(
            "SELECT status, merged_into_id FROM people WHERE id = ?",
            (cur,),
        ).fetchone()
        if not row or row["status"] != "merged" or not row["merged_into_id"]:
            return cur
        cur = row["merged_into_id"]
    return cur


def resolve_person_in_tx(
    conn: sqlite3.Connection,
    *,
    item_id: str,
    raw_label: str,
    source: str = "export",
    verified: bool = False,
    source_platform: str = "",
) -> str | None:
    """Resolve an extracted person label via `person_identities` and link it in `item_people`."""
    display_name, primary_type, parsed_identities = parse_raw_person_label(
        raw_label,
        source=source,
        source_platform=source_platform,
    )
    if not display_name or not parsed_identities:
        return None

    matched_person_id: str | None = None
    plat = (source_platform or "").strip().lower()

    # 0. If this label/handle was previously mapped to a canonical/unreviewed Concept
    #    (e.g. "@xprize" moved to Organization "XPRIZE"), link item_concepts directly and skip People.
    for itype, val in parsed_identities:
        norm = normalize_identity_value(itype, val)
        crow = conn.execute(
            """
            SELECT c.id, c.status, c.merged_into_id
            FROM concept_aliases ca
            JOIN concepts c ON c.id = ca.concept_id
            WHERE ca.normalized_value = ?
              AND ca.source_platform IN (?, '')
              AND c.status IN ('canonical', 'unreviewed')
            ORDER BY CASE WHEN ca.source_platform = ? THEN 0 ELSE 1 END
            LIMIT 1
            """,
            (norm, plat, plat),
        ).fetchone()
        if crow:
            concept_id = crow["id"]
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
                (item_id, concept_id, raw_label.strip()[:160], norm, source, 1 if verified else 0),
            )
            return None

    # 1. Exact identity lookup (platform-scoped first, then global)
    for itype, val in parsed_identities:
        norm = normalize_identity_value(itype, val)
        row = conn.execute(
            """
            SELECT person_id FROM person_identities
            WHERE identifier_type = ? AND normalized_value = ? AND source_platform IN (?, '')
            ORDER BY CASE WHEN source_platform = ? THEN 0 ELSE 1 END
            LIMIT 1
            """,
            (itype, norm, plat, plat),
        ).fetchone()
        if row:
            matched_person_id = _follow_merge_chain(conn, row["person_id"])
            break

        # 2. Cross-match name-like types (e.g. XMP face "Alex Rivera" matches Profile name/alias "Alex Rivera")
        if itype in _NAME_LIKE_TYPES:
            row2 = conn.execute(
                """
                SELECT person_id FROM person_identities
                WHERE identifier_type IN ('name', 'alias', 'xmp_face', 'handle')
                  AND normalized_value = ?
                  AND source_platform IN (?, '')
                ORDER BY CASE WHEN source_platform = ? THEN 0 ELSE 1 END
                LIMIT 1
                """,
                (norm, plat, plat),
            ).fetchone()
            if row2:
                matched_person_id = _follow_merge_chain(conn, row2["person_id"])
                break

    now = utc_now_iso()
    if not matched_person_id:
        matched_person_id = f"person_{uuid.uuid4().hex[:12]}"
        parts = display_name.split()
        given = parts[0] if parts and "@" not in display_name else ""
        family = parts[-1] if len(parts) > 1 and "@" not in display_name else ""
        # Stage unmatched @handles as 'unreviewed' so social brand/org handles don't pollute Top People
        initial_status = "unreviewed" if (primary_type == "handle" and source != "manual") else "active"
        conn.execute(
            """
            INSERT INTO people (
                id, display_name, preferred_name, given_name, family_name,
                is_primary_user, relationship, status, created_at, updated_at
            )
            VALUES (?, ?, '', ?, ?, 0, '', ?, ?, ?)
            """,
            (matched_person_id, display_name[:120], given[:60], family[:60], initial_status, now, now),
        )
        for itype, val in parsed_identities:
            norm = normalize_identity_value(itype, val)
            conn.execute(
                """
                INSERT OR IGNORE INTO person_identities (
                    person_id, identifier_type, raw_value, normalized_value,
                    source_platform, confidence, created_at
                )
                VALUES (?, ?, ?, ?, '', 'auto_exact', ?)
                """,
                (matched_person_id, itype, val[:160], norm, now),
            )

    norm_label = normalize_identity_value(primary_type, raw_label)
    role = infer_person_role(source=source, source_platform=source_platform)
    conn.execute(
        """
        INSERT INTO item_people (
            item_id, person_id, raw_label, normalized_label,
            identifier_type, role, source, verified
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(item_id, normalized_label, identifier_type, role, source) DO UPDATE SET
            person_id = excluded.person_id,
            verified = MAX(item_people.verified, excluded.verified)
        """,
        (
            item_id,
            matched_person_id,
            raw_label.strip()[:160],
            norm_label,
            primary_type,
            role,
            source,
            1 if verified else 0,
        ),
    )
    return matched_person_id


def resolve_icq_metadata_in_tx(
    conn: sqlite3.Connection,
    *,
    item_id: str,
    metadata: dict[str, Any] | None,
) -> None:
    """Use structured ICQ contact metadata (contact_name, contact_nick, contact_email, contact_uin)
    so nicknames/UINs/emails attach as aliases of the single real person instead of separate people."""
    if not isinstance(metadata, dict):
        return

    contact_name = str(metadata.get("contact_name") or "").strip()[:120]
    contact_nick = str(metadata.get("contact_nick") or "").strip()[:120]
    contact_email = str(metadata.get("contact_email") or "").strip().strip("'\"").strip()[:160]
    contact_uin = str(metadata.get("contact_uin") or "").strip()
    if contact_uin in ("None", "0"):
        contact_uin = ""

    # Only consolidate when we have a real name alongside at least one alias/email/UIN
    if not contact_name:
        return

    idents: list[tuple[str, str]] = [("name", contact_name)]
    if contact_nick and contact_nick.lower() != contact_name.lower():
        idents.append(("alias", contact_nick))
    if contact_email and "@" in contact_email:
        idents.append(("email", contact_email))
    if contact_uin and _DIGITS_ONLY_RE.match(contact_uin):
        idents.append(("icq_uin", contact_uin))

    now = utc_now_iso()
    # Find canonical target person: prefer Primary User, then exact match on contact_name, then email/uin
    target_pid: str | None = None
    for itype, val in idents:
        norm = normalize_identity_value(itype, val)
        row = conn.execute(
            """
            SELECT p.id FROM people p
            JOIN person_identities pi ON pi.person_id = p.id
            WHERE p.status != 'merged'
              AND pi.normalized_value = ?
            ORDER BY p.is_primary_user DESC,
                     CASE WHEN lower(p.display_name) = lower(?) THEN 0 ELSE 1 END,
                     p.created_at ASC
            LIMIT 1
            """,
            (norm, contact_name),
        ).fetchone()
        if row:
            target_pid = _follow_merge_chain(conn, row["id"])
            break

    if not target_pid:
        target_pid = f"person_{uuid.uuid4().hex[:12]}"
        parts = contact_name.split()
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
            (target_pid, contact_name, given[:60], family[:60], now, now),
        )

    # Register all structured identifiers on target_pid & fold any separate single-nickname/email person into target_pid
    for itype, val in idents:
        norm = normalize_identity_value(itype, val)
        # Check if another non-primary person owns this exact nickname/email/UIN
        other_rows = conn.execute(
            """
            SELECT DISTINCT p.id FROM people p
            JOIN person_identities pi ON pi.person_id = p.id
            WHERE p.id != ? AND p.status = 'active' AND p.is_primary_user = 0
              AND pi.normalized_value = ?
            """,
            (target_pid, norm),
        ).fetchall()

        conn.execute(
            """
            INSERT INTO person_identities (
                person_id, identifier_type, raw_value, normalized_value,
                source_platform, confidence, created_at
            )
            VALUES (?, ?, ?, ?, '', 'auto_exact', ?)
            ON CONFLICT(identifier_type, normalized_value, source_platform) DO UPDATE SET
                person_id = excluded.person_id,
                raw_value = excluded.raw_value
            """,
            (target_pid, itype, val, norm, now),
        )
        conn.execute(
            "UPDATE item_people SET person_id = ? WHERE normalized_label = ?",
            (target_pid, norm),
        )

        for orow in other_rows:
            other_pid = orow["id"]
            conn.execute(
                "DELETE FROM person_identities WHERE person_id = ? AND normalized_value = ?",
                (other_pid, norm),
            )
            rem_ids = int(
                conn.execute(
                    "SELECT COUNT(*) FROM person_identities WHERE person_id = ?",
                    (other_pid,),
                ).fetchone()[0]
            )
            rem_items = int(
                conn.execute(
                    "SELECT COUNT(*) FROM item_people WHERE person_id = ?",
                    (other_pid,),
                ).fetchone()[0]
            )
            if rem_ids == 0 and rem_items == 0:
                conn.execute(
                    "UPDATE people SET status = 'merged', merged_into_id = ?, updated_at = ? WHERE id = ?",
                    (target_pid, now, other_pid),
                )

    _dedupe_person_identities(conn, target_pid)
    # Link item_people for contact_name
    conn.execute(
        """
        INSERT INTO item_people (
            item_id, person_id, raw_label, normalized_label,
            identifier_type, role, source, verified
        )
        VALUES (?, ?, ?, ?, 'name', 'participant', 'export', 0)
        ON CONFLICT(item_id, normalized_label, identifier_type, role, source) DO UPDATE SET
            person_id = excluded.person_id
        """,
        (item_id, target_pid, contact_name, normalize_identity_value("name", contact_name)),
    )


def resolve_contacts_metadata_in_tx(
    conn: sqlite3.Connection,
    *,
    item_id: str,
    metadata: dict[str, Any] | None,
) -> dict[str, int]:
    """Safely align & enrich People Directory from structured Google Contacts metadata.

    Safety guarantees:
    - NEVER auto-merges two distinct existing people (shared phones/emails are left for manual review).
    - NEVER overwrites non-empty user fields (birth_date, relationship, preferred_name, notes).
    - Only upgrades display_name when an existing person's display_name is purely an email or phone placeholder.
    """
    stats = {"processed": 0, "matched": 0, "created": 0, "enriched": 0, "identities_added": 0}
    if not isinstance(metadata, dict):
        return stats
    contacts = metadata.get("contacts")
    if not isinstance(contacts, list) or not contacts:
        return stats

    now = utc_now_iso()
    for c in contacts:
        if not isinstance(c, dict):
            continue
        display_name = str(c.get("display_name") or "").strip()[:120]
        if not display_name:
            continue
        stats["processed"] += 1

        given = str(c.get("given_name") or "").strip()[:60]
        family = str(c.get("family_name") or "").strip()[:60]
        if not given and not family:
            parts = display_name.split()
            given = parts[0][:60] if parts else ""
            family = parts[-1][:60] if len(parts) > 1 else ""
        nickname = str(c.get("nickname") or "").strip()[:80]
        birthday = str(c.get("birthday") or "").strip()[:20]
        rel_hint = str(c.get("relationship_hint") or "").strip().lower()
        if rel_hint not in VALID_RELATIONSHIPS:
            rel_hint = ""
        emails = [str(e).strip()[:160] for e in (c.get("emails") or []) if "@" in str(e)]
        phones = [str(p).strip()[:60] for p in (c.get("phones") or []) if sum(ch.isdigit() for ch in str(p)) >= 7]

        norm_name = normalize_identity_value("name", display_name)
        target_pid: str | None = None
        upgrade_display_name = False

        # Step A: Exact name match (display_name or name/xmp_face identity)
        row = conn.execute(
            """
            SELECT p.id FROM people p
            LEFT JOIN person_identities pi
              ON pi.person_id = p.id AND pi.identifier_type IN ('name', 'xmp_face')
            WHERE p.status != 'merged'
              AND (lower(p.display_name) = lower(?) OR pi.normalized_value = ?)
            ORDER BY p.is_primary_user DESC,
                     CASE WHEN lower(p.display_name) = lower(?) THEN 0 ELSE 1 END,
                     p.created_at ASC
            LIMIT 1
            """,
            (display_name, norm_name, display_name),
        ).fetchone()
        if row:
            target_pid = _follow_merge_chain(conn, row["id"])

        # Step B: Unambiguous email-only placeholder match
        if not target_pid and emails:
            email_pids: set[str] = set()
            for e in emails:
                enorm = normalize_identity_value("email", e)
                for r in conn.execute(
                    """
                    SELECT p.id FROM people p
                    JOIN person_identities pi ON pi.person_id = p.id
                    WHERE p.status != 'merged' AND pi.identifier_type = 'email' AND pi.normalized_value = ?
                    """,
                    (enorm,),
                ).fetchall():
                    email_pids.add(_follow_merge_chain(conn, r["id"]))
            if len(email_pids) == 1:
                cand_pid = next(iter(email_pids))
                cand = conn.execute("SELECT display_name FROM people WHERE id = ?", (cand_pid,)).fetchone()
                if cand and _EMAIL_RE.match((cand["display_name"] or "").strip()):
                    target_pid = cand_pid
                    upgrade_display_name = True

        # Step C: Unambiguous phone-only placeholder match
        if not target_pid and phones:
            phone_pids: set[str] = set()
            for ph in phones:
                pnorm = normalize_identity_value("phone", ph)
                for r in conn.execute(
                    """
                    SELECT p.id FROM people p
                    JOIN person_identities pi ON pi.person_id = p.id
                    WHERE p.status != 'merged' AND pi.identifier_type = 'phone' AND pi.normalized_value = ?
                    """,
                    (pnorm,),
                ).fetchall():
                    phone_pids.add(_follow_merge_chain(conn, r["id"]))
            if len(phone_pids) == 1:
                cand_pid = next(iter(phone_pids))
                cand = conn.execute("SELECT display_name FROM people WHERE id = ?", (cand_pid,)).fetchone()
                cand_dn = (cand["display_name"] or "").strip() if cand else ""
                if cand_dn and _PHONE_RE.match(cand_dn) and not any(ch.isalpha() for ch in cand_dn):
                    target_pid = cand_pid
                    upgrade_display_name = True

        # Build optional [Google Contacts] notes block
        note_bits: list[str] = []
        org = str(c.get("organization") or "").strip()
        title = str(c.get("title") or "").strip()
        if org:
            note_bits.append(f"Org: {org}" + (f" ({title})" if title else ""))
        elif title:
            note_bits.append(f"Title: {title}")
        addrs = [str(a).strip() for a in (c.get("addresses") or []) if str(a).strip()]
        if addrs:
            note_bits.append(f"Address: {' ; '.join(addrs)}")
        sites = [str(w).strip() for w in (c.get("websites") or []) if str(w).strip()]
        if sites:
            note_bits.append(f"Website: {', '.join(sites)}")
        c_notes = str(c.get("notes") or "").strip()
        if c_notes:
            note_bits.append(f"Contact Notes: {c_notes}")
        gc_notes_block = ("[Google Contacts] " + " | ".join(note_bits)) if note_bits else ""

        if not target_pid:
            target_pid = f"person_{uuid.uuid4().hex[:12]}"
            conn.execute(
                """
                INSERT INTO people (
                    id, display_name, preferred_name, given_name, family_name,
                    is_primary_user, relationship, birth_date, notes,
                    status, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'active', ?, ?)
                """,
                (
                    target_pid,
                    display_name,
                    nickname,
                    given,
                    family,
                    rel_hint,
                    birthday or None,
                    gc_notes_block,
                    now,
                    now,
                ),
            )
            stats["created"] += 1
        else:
            stats["matched"] += 1
            existing = conn.execute(
                """
                SELECT display_name, preferred_name, given_name, family_name,
                       relationship, birth_date, notes
                FROM people WHERE id = ?
                """,
                (target_pid,),
            ).fetchone()
            if existing:
                updates: dict[str, Any] = {}
                if upgrade_display_name:
                    updates["display_name"] = display_name
                if nickname and not (existing["preferred_name"] or "").strip():
                    updates["preferred_name"] = nickname
                if given and not (existing["given_name"] or "").strip():
                    updates["given_name"] = given
                if family and not (existing["family_name"] or "").strip():
                    updates["family_name"] = family
                if birthday and not (existing["birth_date"] or "").strip():
                    updates["birth_date"] = birthday
                if rel_hint and not (existing["relationship"] or "").strip():
                    updates["relationship"] = rel_hint
                cur_notes = (existing["notes"] or "").strip()
                if gc_notes_block and "[Google Contacts]" not in cur_notes:
                    updates["notes"] = f"{cur_notes}\n\n{gc_notes_block}".strip() if cur_notes else gc_notes_block
                if updates:
                    updates["updated_at"] = now
                    set_clause = ", ".join(f"{k} = ?" for k in updates)
                    conn.execute(
                        f"UPDATE people SET {set_clause} WHERE id = ?",
                        (*updates.values(), target_pid),
                    )
                    stats["enriched"] += 1

        # Attach structured identities (idempotent, never mutating other people)
        idents: list[tuple[str, str]] = [("name", display_name)]
        if nickname and nickname.lower() != display_name.lower():
            idents.append(("alias", nickname))
        for e in emails:
            idents.append(("email", e))
        for ph in phones:
            idents.append(("phone", ph))

        for itype, val in idents:
            norm = normalize_identity_value(itype, val)
            if not norm:
                continue
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO person_identities (
                    person_id, identifier_type, raw_value, normalized_value,
                    source_platform, confidence, created_at
                )
                VALUES (?, ?, ?, ?, 'google_contacts', 1.0, ?)
                """,
                (target_pid, itype, val, norm, now),
            )
            if cur.rowcount:
                stats["identities_added"] += 1

        _dedupe_person_identities(conn, target_pid)

        conn.execute(
            """
            INSERT INTO item_people (
                item_id, person_id, raw_label, normalized_label,
                identifier_type, role, source, verified
            )
            VALUES (?, ?, ?, ?, 'name', 'contact', 'export', 0)
            ON CONFLICT(item_id, normalized_label, identifier_type, role, source) DO UPDATE SET
                person_id = excluded.person_id
            """,
            (item_id, target_pid, display_name, norm_name),
        )

    return stats


class PeopleRepository:
    """Manages canonical People, remembered identities/aliases, merge/split, and duplicate suggestions."""

    def __init__(self, db: Database) -> None:
        self.db = db

    def sync_from_item_tags(self) -> dict[str, int]:
        """Idempotently backfill `item_people` and `people` from existing `item_tags` where tag_type='person'."""
        processed = 0
        links_before = 0
        people_before = 0
        with self.db.write() as conn:
            people_before = int(conn.execute("SELECT COUNT(*) FROM people").fetchone()[0])
            links_before = int(conn.execute("SELECT COUNT(*) FROM item_people").fetchone()[0])

            rows = conn.execute(
                """
                SELECT t.item_id, t.value, t.source, t.verified, i.source_platform
                FROM item_tags t
                JOIN items i ON i.id = t.item_id
                WHERE t.tag_type = 'person'
                """
            ).fetchall()

            for r in rows:
                processed += 1
                resolve_person_in_tx(
                    conn,
                    item_id=r["item_id"],
                    raw_label=r["value"],
                    source=r["source"],
                    verified=bool(r["verified"]),
                    source_platform=r["source_platform"] or "",
                )

            people_after = int(conn.execute("SELECT COUNT(*) FROM people").fetchone()[0])
            links_after = int(conn.execute("SELECT COUNT(*) FROM item_people").fetchone()[0])

        self.consolidate_structured_icq_contacts()
        return {
            "processed_tags": processed,
            "people_created": max(0, people_after - people_before),
            "links_created": max(0, links_after - links_before),
        }

    def consolidate_structured_icq_contacts(self) -> dict[str, int]:
        """Consolidate ICQ nicknames, emails, and UINs into their real contact's canonical person record."""
        import json

        items_scanned = 0
        with self.db.write() as conn:
            active_before = int(
                conn.execute("SELECT COUNT(*) FROM people WHERE status = 'active'").fetchone()[0]
            )
            rows = conn.execute(
                """
                SELECT id, metadata_json FROM items
                WHERE source_platform = 'icq' AND metadata_json IS NOT NULL AND metadata_json != '{}'
                """
            ).fetchall()
            for r in rows:
                try:
                    meta = json.loads(r["metadata_json"])
                except Exception:
                    continue
                if meta.get("contact_name"):
                    items_scanned += 1
                    resolve_icq_metadata_in_tx(conn, item_id=r["id"], metadata=meta)
            active_after = int(
                conn.execute("SELECT COUNT(*) FROM people WHERE status = 'active'").fetchone()[0]
            )

        return {
            "icq_items_scanned": items_scanned,
            "people_consolidated": max(0, active_before - active_after),
        }

    def ensure_initial_sync(self) -> None:
        """Auto-backfill once if existing archive has person tags but no item_people links yet."""
        with self.db.read() as conn:
            has_links = conn.execute("SELECT 1 FROM item_people LIMIT 1").fetchone()
            if has_links:
                return
            has_tags = conn.execute("SELECT 1 FROM item_tags WHERE tag_type = 'person' LIMIT 1").fetchone()
            if not has_tags:
                return
        self.sync_from_item_tags()

    def list_people(
        self,
        *,
        q: str = "",
        status: str = "active",
        relationship: str = "",
        name_filter: str = "all",
        sort: str = "count_desc",
        offset: int = 0,
        limit: int = 40,
    ) -> dict[str, Any]:
        safe_limit = max(1, min(limit, 200))
        safe_offset = max(0, offset)
        where_parts = ["p.status = ?"]
        params: list[Any] = [status if status in ("active", "unreviewed", "ignored") else "active"]

        if relationship:
            where_parts.append("p.relationship = ?")
            params.append(relationship)

        if name_filter == "named":
            where_parts.append("(p.is_primary_user = 1 OR p.display_name NOT LIKE '%@%')")
        elif name_filter == "email_only":
            where_parts.append("(p.is_primary_user = 0 AND p.display_name LIKE '%@%' AND p.display_name NOT LIKE '@%')")
        elif name_filter == "handles_only":
            where_parts.append("(p.is_primary_user = 0 AND p.display_name LIKE '@%')")

        q_clean = q.strip().lower()
        if q_clean:
            like = f"%{q_clean}%"
            where_parts.append(
                """(
                    lower(p.display_name) LIKE ?
                    OR lower(p.preferred_name) LIKE ?
                    OR EXISTS (
                        SELECT 1 FROM person_identities pi
                        WHERE pi.person_id = p.id
                          AND (lower(pi.raw_value) LIKE ? OR pi.normalized_value LIKE ?)
                    )
                )"""
            )
            params.extend([like, like, like, like])

        where_sql = " AND ".join(where_parts)
        order_sql = (
            "p.is_primary_user DESC, lower(p.display_name) ASC"
            if sort == "alpha_asc"
            else "p.is_primary_user DESC, item_count DESC, lower(p.display_name) ASC"
        )

        with self.db.read() as conn:
            counts_row = conn.execute(
                """
                SELECT
                    SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_count,
                    SUM(CASE WHEN status = 'unreviewed' THEN 1 ELSE 0 END) AS unreviewed_count,
                    SUM(CASE WHEN status = 'ignored' THEN 1 ELSE 0 END) AS ignored_count
                FROM people
                """
            ).fetchone()

            total = int(
                conn.execute(f"SELECT COUNT(*) FROM people p WHERE {where_sql}", params).fetchone()[0]
            )

            rows = conn.execute(
                f"""
                SELECT
                    p.id, p.display_name, p.preferred_name, p.is_primary_user,
                    p.relationship, p.birth_date, p.notes, p.status, p.updated_at,
                    COUNT(DISTINCT ip.item_id) AS item_count,
                    MIN(i.primary_date) AS first_seen_date,
                    MAX(i.primary_date) AS last_seen_date
                FROM people p
                LEFT JOIN item_people ip ON ip.person_id = p.id
                LEFT JOIN items i ON i.id = ip.item_id
                WHERE {where_sql}
                GROUP BY p.id
                ORDER BY {order_sql}
                LIMIT ? OFFSET ?
                """,
                [*params, safe_limit, safe_offset],
            ).fetchall()

            person_ids = [r["id"] for r in rows]
            identities_by_person: dict[str, list[dict[str, Any]]] = {pid: [] for pid in person_ids}
            kinship_by_person: dict[str, str] = {}
            if person_ids:
                ph = ",".join("?" for _ in person_ids)
                for kr in conn.execute(
                    f"""
                    SELECT person_id, kinship_label
                    FROM genealogy_individuals
                    WHERE person_id IN ({ph}) AND kinship_label != ''
                    """,
                    person_ids,
                ).fetchall():
                    if kr["person_id"] not in kinship_by_person:
                        kinship_by_person[kr["person_id"]] = kr["kinship_label"]
                id_rows = conn.execute(
                    f"""
                    SELECT id, person_id, identifier_type, raw_value, normalized_value, source_platform, confidence
                    FROM person_identities
                    WHERE person_id IN ({ph})
                    ORDER BY identifier_type ASC, raw_value ASC
                    """,
                    person_ids,
                ).fetchall()
                for ir in id_rows:
                    identities_by_person[ir["person_id"]].append(
                        {
                            "id": ir["id"],
                            "identifier_type": ir["identifier_type"],
                            "value": ir["raw_value"],
                            "normalized_value": ir["normalized_value"],
                            "source_platform": ir["source_platform"],
                            "confidence": ir["confidence"],
                        }
                    )

            items_out = [
                {
                    "id": r["id"],
                    "display_name": r["display_name"],
                    "preferred_name": r["preferred_name"] or "",
                    "is_primary_user": bool(r["is_primary_user"]),
                    "relationship": r["relationship"] or "",
                    "kinship_label": kinship_by_person.get(r["id"], ""),
                    "birth_date": r["birth_date"],
                    "notes": r["notes"] or "",
                    "status": r["status"],
                    "item_count": int(r["item_count"] or 0),
                    "first_seen_date": r["first_seen_date"],
                    "last_seen_date": r["last_seen_date"],
                    "identities": identities_by_person.get(r["id"], []),
                    "updated_at": r["updated_at"],
                }
                for r in rows
            ]

        return {
            "people": items_out,
            "total": total,
            "offset": safe_offset,
            "limit": safe_limit,
            "active_count": int(counts_row["active_count"] or 0),
            "unreviewed_count": int(counts_row["unreviewed_count"] or 0),
            "ignored_count": int(counts_row["ignored_count"] or 0),
        }

    def get_person(self, person_id: str) -> dict[str, Any] | None:
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM people WHERE id = ?", (person_id,)).fetchone()
            if not row:
                return None

            id_rows = conn.execute(
                """
                SELECT id, identifier_type, raw_value, normalized_value, source_platform, confidence
                FROM person_identities
                WHERE person_id = ?
                ORDER BY identifier_type ASC, raw_value ASC
                """,
                (person_id,),
            ).fetchall()

            # Compute item counts per normalized identity label
            identities = []
            for ir in id_rows:
                cnt = int(
                    conn.execute(
                        """
                        SELECT COUNT(DISTINCT item_id) FROM item_people
                        WHERE person_id = ? AND normalized_label = ?
                        """,
                        (person_id, ir["normalized_value"]),
                    ).fetchone()[0]
                )
                identities.append(
                    {
                        "id": ir["id"],
                        "identifier_type": ir["identifier_type"],
                        "value": ir["raw_value"],
                        "normalized_value": ir["normalized_value"],
                        "source_platform": ir["source_platform"],
                        "confidence": ir["confidence"],
                        "item_count": cnt,
                    }
                )

            stats_row = conn.execute(
                """
                SELECT
                    COUNT(DISTINCT ip.item_id) AS item_count,
                    MIN(i.primary_date) AS first_seen_date,
                    MAX(i.primary_date) AS last_seen_date
                FROM item_people ip
                JOIN items i ON i.id = ip.item_id
                WHERE ip.person_id = ?
                """,
                (person_id,),
            ).fetchone()

            ct_rows = conn.execute(
                """
                SELECT i.content_type, COUNT(DISTINCT i.id) AS count
                FROM item_people ip
                JOIN items i ON i.id = ip.item_id
                WHERE ip.person_id = ?
                GROUP BY i.content_type
                ORDER BY count DESC
                """,
                (person_id,),
            ).fetchall()

            recent_rows = conn.execute(
                """
                SELECT
                    i.id, i.title, i.domain, i.content_type, i.source_platform,
                    i.primary_date, ip.raw_label, ip.role, ip.source
                FROM item_people ip
                JOIN items i ON i.id = ip.item_id
                WHERE ip.person_id = ?
                GROUP BY i.id
                ORDER BY i.primary_date DESC NULLS LAST, i.title ASC
                LIMIT 25
                """,
                (person_id,),
            ).fetchall()

            kin_row = conn.execute(
                """
                SELECT kinship_label FROM genealogy_individuals
                WHERE person_id = ? AND kinship_label != ''
                LIMIT 1
                """,
                (person_id,),
            ).fetchone()
            kinship_label = kin_row["kinship_label"] if kin_row else ""

            # Build chronological format / platform arc ("Follow a Relationship Through Formats")
            arc_rows = conn.execute(
                """
                SELECT
                    i.id,
                    i.title,
                    i.primary_date,
                    COALESCE(i.source_platform, '') AS source_platform,
                    COALESCE(i.content_type, 'other') AS content_type
                FROM items i
                WHERE i.id IN (
                    SELECT DISTINCT item_id FROM item_people WHERE person_id = ?
                )
                """,
                (person_id,),
            ).fetchall()

            earliest_exchange: dict[str, Any] | None = None
            latest_exchange: dict[str, Any] | None = None
            lane_acc: dict[str, dict[str, Any]] = {}
            arc_min_year: int | None = None
            arc_max_year: int | None = None

            for ar in arc_rows:
                pdate = (ar["primary_date"] or "").strip()
                plat = (ar["source_platform"] or "").strip()
                ctype = (ar["content_type"] or "other").strip() or "other"

                has_valid_year = len(pdate) >= 4 and pdate[:4].isdigit()
                yr = int(pdate[:4]) if has_valid_year else None
                if yr is not None and (yr < 1800 or yr > 2100):
                    yr = None
                    has_valid_year = False

                if has_valid_year and pdate:
                    if earliest_exchange is None or pdate < earliest_exchange["date"]:
                        earliest_exchange = {
                            "item_id": ar["id"],
                            "title": ar["title"],
                            "date": pdate,
                            "source_platform": plat,
                            "content_type": ctype,
                        }
                    if latest_exchange is None or pdate > latest_exchange["date"]:
                        latest_exchange = {
                            "item_id": ar["id"],
                            "title": ar["title"],
                            "date": pdate,
                            "source_platform": plat,
                            "content_type": ctype,
                        }
                    if yr is not None:
                        arc_min_year = yr if arc_min_year is None else min(arc_min_year, yr)
                        arc_max_year = yr if arc_max_year is None else max(arc_max_year, yr)

                use_platform = bool(plat) and plat.lower() not in ("local_file", "local", "unknown")
                lane_key = f"platform:{plat}" if use_platform else f"type:{ctype}"
                lane = lane_acc.get(lane_key)
                if lane is None:
                    lane = {
                        "lane_key": lane_key,
                        "kind": "platform" if use_platform else "content_type",
                        "source_platform": plat if use_platform else "",
                        "content_type": ctype,
                        "ct_counts": {},
                        "item_count": 0,
                        "first_date": None,
                        "last_date": None,
                        "first_year": None,
                        "last_year": None,
                    }
                    lane_acc[lane_key] = lane

                lane["item_count"] += 1
                lane["ct_counts"][ctype] = lane["ct_counts"].get(ctype, 0) + 1
                if has_valid_year and pdate:
                    if lane["first_date"] is None or pdate < lane["first_date"]:
                        lane["first_date"] = pdate
                    if lane["last_date"] is None or pdate > lane["last_date"]:
                        lane["last_date"] = pdate
                    if yr is not None:
                        lane["first_year"] = yr if lane["first_year"] is None else min(lane["first_year"], yr)
                        lane["last_year"] = yr if lane["last_year"] is None else max(lane["last_year"], yr)

            lanes: list[dict[str, Any]] = []
            for lane in lane_acc.values():
                dominant_ct = max(lane["ct_counts"].items(), key=lambda kv: kv[1])[0]
                lanes.append(
                    {
                        "lane_key": lane["lane_key"],
                        "kind": lane["kind"],
                        "source_platform": lane["source_platform"],
                        "content_type": dominant_ct,
                        "item_count": lane["item_count"],
                        "first_date": lane["first_date"],
                        "last_date": lane["last_date"],
                        "first_year": lane["first_year"],
                        "last_year": lane["last_year"],
                    }
                )
            lanes.sort(
                key=lambda x: (
                    x["first_date"] is None,
                    x["first_date"] or "9999-99-99",
                    -x["item_count"],
                )
            )

            format_arc = {
                "earliest_exchange": earliest_exchange,
                "latest_exchange": latest_exchange,
                "min_year": arc_min_year,
                "max_year": arc_max_year,
                "total_lanes": len(lanes),
                "lanes": lanes,
            }

            return {
                "id": row["id"],
                "display_name": row["display_name"],
                "preferred_name": row["preferred_name"] or "",
                "legal_name": row["legal_name"] or "",
                "is_primary_user": bool(row["is_primary_user"]),
                "relationship": row["relationship"] or "",
                "kinship_label": kinship_label,
                "birth_date": row["birth_date"],
                "birth_place": row["birth_place"] or "",
                "notes": row["notes"] or "",
                "status": row["status"],
                "item_count": int(stats_row["item_count"] or 0),
                "first_seen_date": stats_row["first_seen_date"],
                "last_seen_date": stats_row["last_seen_date"],
                "identities": identities,
                "content_types": [{"content_type": r["content_type"], "count": int(r["count"])} for r in ct_rows],
                "recent_items": [dict(r) for r in recent_rows],
                "format_arc": format_arc,
                "updated_at": row["updated_at"],
            }

    def create_person(
        self,
        *,
        display_name: str,
        preferred_name: str = "",
        relationship: str = "",
        birth_date: str | None = None,
        notes: str = "",
        identities: list[dict[str, str]] | None = None,
    ) -> dict[str, Any]:
        clean_name = display_name.strip()
        if not clean_name:
            raise ValueError("Display name is required.")
        if len(clean_name) > 120:
            raise ValueError("Display name must be 120 characters or fewer.")
        rel = relationship.strip().lower()
        if rel not in VALID_RELATIONSHIPS:
            rel = "other"

        now = utc_now_iso()
        pid = f"person_{uuid.uuid4().hex[:12]}"
        parts = clean_name.split()
        given = parts[0] if parts else ""
        family = parts[-1] if len(parts) > 1 else ""

        with self.db.write() as conn:
            conn.execute(
                """
                INSERT INTO people (
                    id, display_name, preferred_name, given_name, family_name,
                    is_primary_user, relationship, birth_date, notes, status, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'active', ?, ?)
                """,
                (
                    pid,
                    clean_name,
                    preferred_name.strip()[:80],
                    given[:60],
                    family[:60],
                    rel,
                    (birth_date or "").strip() or None,
                    notes.strip()[:2000],
                    now,
                    now,
                ),
            )
            # Register canonical name + supplied identities
            all_idents = [{"identifier_type": "name", "value": clean_name, "source_platform": ""}]
            if identities:
                all_idents.extend(identities)
            for ident in all_idents:
                itype = str(ident.get("identifier_type") or "alias").strip().lower()
                if itype not in VALID_IDENTITY_TYPES:
                    itype = "other"
                raw_val = str(ident.get("value") or "").strip()[:160]
                if not raw_val:
                    continue
                plat = str(ident.get("source_platform") or "").strip().lower()[:60]
                norm = normalize_identity_value(itype, raw_val)
                conn.execute(
                    """
                    INSERT OR IGNORE INTO person_identities (
                        person_id, identifier_type, raw_value, normalized_value,
                        source_platform, confidence, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, 'manual', ?)
                    """,
                    (pid, itype, raw_val, norm, plat, now),
                )

        return self.get_person(pid) or {}

    def update_person(self, person_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.write() as conn:
            row = conn.execute("SELECT * FROM people WHERE id = ?", (person_id,)).fetchone()
            if not row:
                raise ValueError("Person not found.")

            display_name = str(payload.get("display_name", row["display_name"])).strip()
            if not display_name:
                raise ValueError("Display name cannot be empty.")
            preferred_name = str(payload.get("preferred_name", row["preferred_name"] or "")).strip()[:80]
            rel = str(payload.get("relationship", row["relationship"] or "")).strip().lower()
            if row["is_primary_user"]:
                rel = "self"
            elif rel not in VALID_RELATIONSHIPS:
                rel = "other"
            birth_date = payload.get("birth_date", row["birth_date"])
            birth_date = str(birth_date).strip() if birth_date else None
            notes = str(payload.get("notes", row["notes"] or "")).strip()[:2000]
            status = str(payload.get("status", row["status"])).strip().lower()
            if row["is_primary_user"]:
                status = "active"
            elif status not in ("active", "unreviewed", "ignored"):
                status = row["status"]

            conn.execute(
                """
                UPDATE people
                SET display_name = ?, preferred_name = ?, relationship = ?,
                    birth_date = ?, notes = ?, status = ?, updated_at = ?
                WHERE id = ?
                """,
                (display_name[:120], preferred_name, rel, birth_date, notes, status, now, person_id),
            )
            # Ensure updated display_name is registered as a name identity (if not already present)
            norm_name = normalize_identity_value("name", display_name)
            conn.execute(
                """
                INSERT OR IGNORE INTO person_identities (
                    person_id, identifier_type, raw_value, normalized_value,
                    source_platform, confidence, created_at
                )
                VALUES (?, 'name', ?, ?, '', 'manual', ?)
                """,
                (person_id, display_name[:160], norm_name, now),
            )
            _dedupe_person_identities(conn, person_id)
        return self.get_person(person_id) or {}

    def add_identity(
        self,
        person_id: str,
        *,
        identifier_type: str,
        value: str,
        source_platform: str = "",
    ) -> dict[str, Any]:
        itype = identifier_type.strip().lower()
        if itype not in VALID_IDENTITY_TYPES:
            itype = "other"
        raw_val = value.strip()[:160]
        if not raw_val:
            raise ValueError("Identifier value is required.")
        plat = source_platform.strip().lower()[:60]
        norm = normalize_identity_value(itype, raw_val)
        now = utc_now_iso()

        with self.db.write() as conn:
            exists = conn.execute("SELECT 1 FROM people WHERE id = ?", (person_id,)).fetchone()
            if not exists:
                raise ValueError("Person not found.")

            # Find any other non-primary people that currently own this exact alias/email
            stripped_norm = norm.strip("'\"")
            prior_owners = {
                r["person_id"]
                for r in conn.execute(
                    """
                    SELECT DISTINCT person_id FROM person_identities
                    WHERE person_id != ?
                      AND (normalized_value = ? OR trim(normalized_value, '''"') = ?)
                    """,
                    (person_id, norm, stripped_norm),
                ).fetchall()
            }

            conn.execute(
                """
                INSERT INTO person_identities (
                    person_id, identifier_type, raw_value, normalized_value,
                    source_platform, confidence, created_at
                )
                VALUES (?, ?, ?, ?, ?, 'manual', ?)
                ON CONFLICT(identifier_type, normalized_value, source_platform) DO UPDATE SET
                    person_id = excluded.person_id,
                    raw_value = excluded.raw_value,
                    confidence = 'manual'
                """,
                (person_id, itype, raw_val, norm, plat, now),
            )
            # Re-link existing item_people rows matching this normalized value (including stray-quoted variants)
            conn.execute(
                """
                UPDATE item_people
                SET person_id = ?
                WHERE normalized_label = ? OR trim(normalized_label, '''"') = ?
                """,
                (person_id, norm, stripped_norm),
            )
            # Remove any duplicate identity rows left on prior owners for this value,
            # and auto-merge any prior owner that now has 0 identities & 0 items
            for other_pid in prior_owners:
                other = conn.execute(
                    "SELECT is_primary_user FROM people WHERE id = ?",
                    (other_pid,),
                ).fetchone()
                if not other or other["is_primary_user"]:
                    continue
                conn.execute(
                    """
                    DELETE FROM person_identities
                    WHERE person_id = ?
                      AND (normalized_value = ? OR trim(normalized_value, '''"') = ?)
                    """,
                    (other_pid, norm, stripped_norm),
                )
                rem_ids = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM person_identities WHERE person_id = ?",
                        (other_pid,),
                    ).fetchone()[0]
                )
                rem_items = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM item_people WHERE person_id = ?",
                        (other_pid,),
                    ).fetchone()[0]
                )
                if rem_ids == 0 and rem_items == 0:
                    conn.execute(
                        """
                        UPDATE people
                        SET status = 'merged', merged_into_id = ?, updated_at = ?
                        WHERE id = ?
                        """,
                        (person_id, now, other_pid),
                    )

            _dedupe_person_identities(conn, person_id)
            conn.execute("UPDATE people SET updated_at = ? WHERE id = ?", (now, person_id))

        return self.get_person(person_id) or {}

    def remove_identity(self, person_id: str, identity_id: int) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.write() as conn:
            conn.execute(
                "DELETE FROM person_identities WHERE id = ? AND person_id = ?",
                (identity_id, person_id),
            )
            conn.execute("UPDATE people SET updated_at = ? WHERE id = ?", (now, person_id))
        return self.get_person(person_id) or {}

    def split_identity(
        self,
        person_id: str,
        identity_id: int,
        new_display_name: str | None = None,
    ) -> dict[str, Any]:
        """Split a single identity (and its matching item_people rows) out into a new canonical person."""
        now = utc_now_iso()
        with self.db.write() as conn:
            ident = conn.execute(
                "SELECT * FROM person_identities WHERE id = ? AND person_id = ?",
                (identity_id, person_id),
            ).fetchone()
            if not ident:
                raise ValueError("Identity not found for this person.")

            new_name = (new_display_name or ident["raw_value"]).strip()[:120]
            new_pid = f"person_{uuid.uuid4().hex[:12]}"
            conn.execute(
                """
                INSERT INTO people (
                    id, display_name, preferred_name, is_primary_user,
                    relationship, status, created_at, updated_at
                )
                VALUES (?, ?, '', 0, '', 'active', ?, ?)
                """,
                (new_pid, new_name, now, now),
            )
            conn.execute(
                "UPDATE person_identities SET person_id = ? WHERE id = ?",
                (new_pid, identity_id),
            )
            moved_links = conn.execute(
                """
                UPDATE item_people
                SET person_id = ?
                WHERE person_id = ? AND normalized_label = ?
                """,
                (new_pid, person_id, ident["normalized_value"]),
            ).rowcount
            conn.execute("UPDATE people SET updated_at = ? WHERE id = ?", (now, person_id))

        return {
            "source_person": self.get_person(person_id),
            "new_person": self.get_person(new_pid),
            "links_moved": int(moved_links or 0),
        }

    def merge_people(
        self,
        source_person_ids: list[str],
        target_person_id: str | None = None,
        *,
        new_display_name: str | None = None,
    ) -> dict[str, Any]:
        """Merge one or more people into target_person_id (or a newly created person), preserving all aliases."""
        all_ids = [pid for pid in dict.fromkeys(source_person_ids) if pid]
        created_target_id: str | None = None

        if not target_person_id:
            clean_new = (new_display_name or "").strip()
            if not clean_new:
                raise ValueError("Provide either target_person_id or new_display_name.")
            created = self.create_person(display_name=clean_new)
            target_person_id = created["id"]
            created_target_id = target_person_id

        sources = [pid for pid in all_ids if pid != target_person_id]
        if not sources:
            raise ValueError("Select at least one other person to merge into the target.")

        now = utc_now_iso()
        with self.db.write() as conn:
            target = conn.execute("SELECT * FROM people WHERE id = ?", (target_person_id,)).fetchone()
            if not target:
                raise ValueError("Target person not found.")

            ph = ",".join("?" for _ in sources)
            src_rows = conn.execute(f"SELECT * FROM people WHERE id IN ({ph})", sources).fetchall()
            if any(r["is_primary_user"] for r in src_rows):
                if created_target_id:
                    conn.execute("DELETE FROM people WHERE id = ?", (created_target_id,))
                raise ValueError(
                    "The Primary User profile cannot be merged away; select your profile as the merge target instead."
                )

            if new_display_name and new_display_name.strip() and not created_target_id:
                clean_ren = new_display_name.strip()[:120]
                conn.execute(
                    "UPDATE people SET display_name = ?, updated_at = ? WHERE id = ?",
                    (clean_ren, now, target_person_id),
                )
                conn.execute(
                    """
                    INSERT OR IGNORE INTO person_identities (
                        person_id, identifier_type, raw_value, normalized_value,
                        source_platform, confidence, created_at
                    )
                    VALUES (?, 'name', ?, ?, '', 'manual', ?)
                    """,
                    (target_person_id, clean_ren, normalize_identity_value("name", clean_ren), now),
                )

            identities_moved = 0
            links_moved = 0
            for srow in src_rows:
                sid = srow["id"]
                # Move identities safely (handle unique conflicts by updating existing target)
                s_idents = conn.execute(
                    "SELECT * FROM person_identities WHERE person_id = ?",
                    (sid,),
                ).fetchall()
                for si in s_idents:
                    conflict = conn.execute(
                        """
                        SELECT id FROM person_identities
                        WHERE identifier_type = ? AND normalized_value = ? AND source_platform = ? AND person_id = ?
                        """,
                        (si["identifier_type"], si["normalized_value"], si["source_platform"], target_person_id),
                    ).fetchone()
                    if conflict:
                        conn.execute("DELETE FROM person_identities WHERE id = ?", (si["id"],))
                    else:
                        conn.execute(
                            "UPDATE person_identities SET person_id = ? WHERE id = ?",
                            (target_person_id, si["id"]),
                        )
                        identities_moved += 1

                # Also ensure the source person's display_name is remembered as an alias
                norm_disp = normalize_identity_value("alias", srow["display_name"])
                conn.execute(
                    """
                    INSERT OR IGNORE INTO person_identities (
                        person_id, identifier_type, raw_value, normalized_value,
                        source_platform, confidence, created_at
                    )
                    VALUES (?, 'alias', ?, ?, '', 'manual', ?)
                    """,
                    (target_person_id, srow["display_name"][:160], norm_disp, now),
                )

                # Re-point item_people links (preserving raw_label!)
                res = conn.execute(
                    "UPDATE item_people SET person_id = ? WHERE person_id = ?",
                    (target_person_id, sid),
                )
                links_moved += int(res.rowcount or 0)

                # Re-point any genealogy_individuals links to the surviving target person
                conn.execute(
                    "UPDATE genealogy_individuals SET person_id = ?, updated_at = ? WHERE person_id = ?",
                    (target_person_id, now, sid),
                )

                # Mark source as merged
                conn.execute(
                    """
                    UPDATE people
                    SET status = 'merged', merged_into_id = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (target_person_id, now, sid),
                )

            _dedupe_person_identities(conn, target_person_id)
            conn.execute("UPDATE people SET updated_at = ? WHERE id = ?", (now, target_person_id))

        return {
            "target_person": self.get_person(target_person_id),
            "merged_count": len(src_rows),
            "identities_moved": identities_moved,
            "links_moved": links_moved,
        }

    def dedupe_all_identities(self) -> int:
        """Deduplicate person_identities across all people, keeping the most specific type per value."""
        removed = 0
        with self.db.write() as conn:
            pids = [r["id"] for r in conn.execute("SELECT id FROM people").fetchall()]
            for pid in pids:
                removed += _dedupe_person_identities(conn, pid)
        return removed

    def cleanup_orphans_and_quoted_people(self) -> dict[str, int]:
        """Strip stray surrounding quotes from existing people/identities and merge empty orphan records."""
        unquoted_merged = 0
        unquoted_renamed = 0
        orphans_cleaned = 0
        now = utc_now_iso()

        with self.db.write() as conn:
            # 1. Clean quoted identities & people (e.g., "'will@kalman.org'" -> "will@kalman.org")
            quoted_rows = conn.execute(
                """
                SELECT id, display_name FROM people
                WHERE status = 'active' AND is_primary_user = 0
                  AND (
                      (display_name LIKE '''%''' AND length(display_name) >= 3)
                      OR (display_name LIKE '"%"' AND length(display_name) >= 3)
                  )
                """
            ).fetchall()

            for qr in quoted_rows:
                qid = qr["id"]
                clean_disp = qr["display_name"].strip().strip("'\"").strip()
                if not clean_disp:
                    continue
                clean_norm = normalize_identity_value("email" if "@" in clean_disp else "name", clean_disp)

                # Check if an existing active person already owns this unquoted identity
                existing = conn.execute(
                    """
                    SELECT p.id FROM people p
                    JOIN person_identities pi ON pi.person_id = p.id
                    WHERE p.id != ? AND p.status = 'active' AND pi.normalized_value = ?
                    ORDER BY p.is_primary_user DESC
                    LIMIT 1
                    """,
                    (qid, clean_norm),
                ).fetchone()

                if existing:
                    target_id = existing["id"]
                    conn.execute(
                        "UPDATE item_people SET person_id = ? WHERE person_id = ?",
                        (target_id, qid),
                    )
                    conn.execute("DELETE FROM person_identities WHERE person_id = ?", (qid,))
                    conn.execute(
                        "UPDATE people SET status = 'merged', merged_into_id = ?, updated_at = ? WHERE id = ?",
                        (target_id, now, qid),
                    )
                    unquoted_merged += 1
                else:
                    conn.execute(
                        "UPDATE people SET display_name = ?, updated_at = ? WHERE id = ?",
                        (clean_disp, now, qid),
                    )
                    # Clean quoted identity rows on this person
                    for ir in conn.execute(
                        "SELECT id, identifier_type, raw_value FROM person_identities WHERE person_id = ?",
                        (qid,),
                    ).fetchall():
                        cv = ir["raw_value"].strip().strip("'\"").strip()
                        if cv and cv != ir["raw_value"]:
                            cn = normalize_identity_value(ir["identifier_type"], cv)
                            conflict = conn.execute(
                                """
                                SELECT 1 FROM person_identities
                                WHERE identifier_type = ? AND normalized_value = ? AND source_platform = '' AND id != ?
                                """,
                                (ir["identifier_type"], cn, ir["id"]),
                            ).fetchone()
                            if conflict:
                                conn.execute("DELETE FROM person_identities WHERE id = ?", (ir["id"],))
                            else:
                                conn.execute(
                                    "UPDATE person_identities SET raw_value = ?, normalized_value = ? WHERE id = ?",
                                    (cv, cn, ir["id"]),
                                )
                    _dedupe_person_identities(conn, qid)
                    unquoted_renamed += 1

            # 2. Clean up empty orphan people (0 identities AND 0 linked items, non-primary)
            orphans = conn.execute(
                """
                SELECT p.id FROM people p
                WHERE p.status = 'active'
                  AND p.is_primary_user = 0
                  AND NOT EXISTS (SELECT 1 FROM person_identities pi WHERE pi.person_id = p.id)
                  AND NOT EXISTS (SELECT 1 FROM item_people ip WHERE ip.person_id = p.id)
                """
            ).fetchall()
            for orow in orphans:
                conn.execute("DELETE FROM people WHERE id = ?", (orow["id"],))
                orphans_cleaned += 1

        return {
            "unquoted_merged": unquoted_merged,
            "unquoted_renamed": unquoted_renamed,
            "orphans_cleaned": orphans_cleaned,
        }

    def dismiss_duplicate_pair(self, person_a_id: str, person_b_id: str) -> dict[str, bool]:
        a, b = (person_a_id, person_b_id) if person_a_id <= person_b_id else (person_b_id, person_a_id)
        if not a or not b or a == b:
            raise ValueError("Two distinct people are required to dismiss a duplicate pair.")
        now = utc_now_iso()
        with self.db.write() as conn:
            conn.execute(
                """
                INSERT OR IGNORE INTO person_duplicate_dismissals (person_a_id, person_b_id, created_at)
                VALUES (?, ?, ?)
                """,
                (a, b, now),
            )
        return {"dismissed": True}

    def bulk_update_status(self, person_ids: list[str], status: str) -> dict[str, int]:
        if status not in ("active", "unreviewed", "ignored"):
            raise ValueError("Status must be 'active', 'unreviewed', or 'ignored'.")
        clean_ids = [pid for pid in dict.fromkeys(person_ids) if pid]
        if not clean_ids:
            return {"updated": 0}
        now = utc_now_iso()
        ph = ",".join("?" for _ in clean_ids)
        with self.db.write() as conn:
            res = conn.execute(
                f"UPDATE people SET status = ?, updated_at = ? WHERE id IN ({ph}) AND is_primary_user = 0",
                [status, now, *clean_ids],
            )
            return {"updated": int(res.rowcount or 0)}

    def convert_people_to_concepts(
        self,
        person_ids: list[str],
        *,
        concept_kind: str = "organization",
        pref_label: str | None = None,
    ) -> dict[str, Any]:
        """Move one or more non-person records (e.g. @xprize) into Vocabulary concepts,
        transferring item links, remembering aliases for future scans, and ignoring the person record."""
        clean_ids = [pid for pid in dict.fromkeys(person_ids) if pid]
        if not clean_ids:
            raise ValueError("Select at least one person/handle to move to Tags.")

        valid_kinds = ("organization", "topic", "event", "place", "category")
        kind = (concept_kind or "organization").strip().lower()
        if kind not in valid_kinds:
            kind = "organization"

        now = utc_now_iso()
        converted_count = 0
        concepts_created = 0
        links_transferred = 0
        concepts_out: list[dict[str, str]] = []

        with self.db.write() as conn:
            for pid in clean_ids:
                prow = conn.execute("SELECT * FROM people WHERE id = ?", (pid,)).fetchone()
                if not prow or prow["is_primary_user"]:
                    continue

                raw_display = (prow["display_name"] or "").strip()[:120]
                if not raw_display:
                    continue

                if pref_label and pref_label.strip() and len(clean_ids) == 1:
                    target_label = pref_label.strip()[:120]
                else:
                    # Strip leading '@' for cleaner concept display (e.g. "@xprize" -> "xprize")
                    target_label = raw_display.lstrip("@").strip()[:120] or raw_display

                norm_label = re.sub(r"\s+", " ", target_label.lower())
                raw_norm = re.sub(r"\s+", " ", raw_display.lower())

                # 1. Find existing concept by exact normalized_label or remembered alias
                crow = conn.execute(
                    """
                    SELECT c.id, c.pref_label, c.concept_kind, c.status
                    FROM concepts c
                    WHERE c.status != 'merged'
                      AND (
                          c.normalized_label IN (?, ?)
                          OR EXISTS (
                              SELECT 1 FROM concept_aliases ca
                              WHERE ca.concept_id = c.id AND ca.normalized_value IN (?, ?)
                          )
                      )
                    ORDER BY CASE WHEN c.concept_kind = ? THEN 0 ELSE 1 END, c.created_at ASC
                    LIMIT 1
                    """,
                    (norm_label, raw_norm, norm_label, raw_norm, kind),
                ).fetchone()

                if crow:
                    concept_id = crow["id"]
                    final_label = crow["pref_label"]
                    final_kind = crow["concept_kind"]
                    if crow["status"] != "canonical":
                        conn.execute(
                            "UPDATE concepts SET status = 'canonical', updated_at = ? WHERE id = ?",
                            (now, concept_id),
                        )
                else:
                    concept_id = f"concept_{uuid.uuid4().hex[:12]}"
                    final_label = target_label
                    final_kind = kind
                    conn.execute(
                        """
                        INSERT INTO concepts (
                            id, pref_label, normalized_label, concept_kind,
                            parent_id, status, description, created_at, updated_at
                        )
                        VALUES (?, ?, ?, ?, NULL, 'canonical', '', ?, ?)
                        """,
                        (concept_id, final_label, norm_label, final_kind, now, now),
                    )
                    concepts_created += 1

                # 2. Remember display_name, target_label, and all person_identities as concept_aliases
                aliases_to_add: list[tuple[str, str]] = [
                    (raw_display, raw_norm),
                    (final_label, norm_label),
                ]
                for ir in conn.execute(
                    "SELECT raw_value, normalized_value FROM person_identities WHERE person_id = ?",
                    (pid,),
                ).fetchall():
                    aliases_to_add.append((ir["raw_value"], ir["normalized_value"]))

                for raw_val, norm_val in aliases_to_add:
                    if not norm_val:
                        continue
                    conn.execute(
                        """
                        INSERT INTO concept_aliases (
                            concept_id, raw_value, normalized_value, source_platform, created_at
                        )
                        VALUES (?, ?, ?, '', ?)
                        ON CONFLICT(normalized_value, source_platform) DO UPDATE SET
                            concept_id = excluded.concept_id,
                            raw_value = excluded.raw_value
                        """,
                        (concept_id, raw_val[:160], norm_val, now),
                    )

                # 3. Transfer all item_people links to item_concepts
                ip_rows = conn.execute(
                    """
                    SELECT item_id, raw_label, normalized_label, source, verified
                    FROM item_people
                    WHERE person_id = ?
                    """,
                    (pid,),
                ).fetchall()
                for ipr in ip_rows:
                    cur = conn.execute(
                        """
                        INSERT INTO item_concepts (
                            item_id, concept_id, raw_label, normalized_label, source, verified
                        )
                        VALUES (?, ?, ?, ?, ?, ?)
                        ON CONFLICT(item_id, normalized_label, source) DO UPDATE SET
                            concept_id = excluded.concept_id,
                            verified = MAX(item_concepts.verified, excluded.verified)
                        """,
                        (
                            ipr["item_id"],
                            concept_id,
                            ipr["raw_label"],
                            ipr["normalized_label"],
                            ipr["source"],
                            int(ipr["verified"] or 0),
                        ),
                    )
                    if cur.rowcount:
                        links_transferred += 1

                # 4. Mark the person record ignored so it disappears from People
                conn.execute(
                    "UPDATE people SET status = 'ignored', updated_at = ? WHERE id = ?",
                    (now, pid),
                )
                converted_count += 1
                concepts_out.append(
                    {"id": concept_id, "pref_label": final_label, "concept_kind": final_kind}
                )

        return {
            "converted_count": converted_count,
            "concepts_created": concepts_created,
            "links_transferred": links_transferred,
            "concepts": concepts_out,
        }

    def get_duplicate_suggestions(self, limit: int = 25) -> list[dict[str, Any]]:
        """Deterministically surface likely duplicate people (Zero-AI)."""
        with self.db.read() as conn:
            rows = conn.execute(
                """
                SELECT
                    p.id, p.display_name, p.is_primary_user,
                    COUNT(DISTINCT ip.item_id) AS item_count
                FROM people p
                LEFT JOIN item_people ip ON ip.person_id = p.id
                WHERE p.status = 'active'
                GROUP BY p.id
                ORDER BY item_count DESC, lower(p.display_name) ASC
                LIMIT 300
                """
            ).fetchall()

            id_rows = conn.execute(
                "SELECT person_id, identifier_type, normalized_value FROM person_identities"
            ).fetchall()

            dismissed_pairs = {
                (r["person_a_id"], r["person_b_id"])
                for r in conn.execute(
                    "SELECT person_a_id, person_b_id FROM person_duplicate_dismissals"
                ).fetchall()
            }

        ident_map: dict[str, list[tuple[str, str]]] = {}
        for r in id_rows:
            ident_map.setdefault(r["person_id"], []).append((r["identifier_type"], r["normalized_value"]))

        # Precompute normalized names and email local-parts per person
        entries = []
        for r in rows:
            pid = r["id"]
            disp = (r["display_name"] or "").strip()
            norm = re.sub(r"[^a-z0-9\s]", " ", disp.lower())
            norm = re.sub(r"\s+", " ", norm).strip()
            tokens = [t for t in norm.split() if len(t) >= 2]
            local_parts: set[str] = set()
            emails_set: set[str] = set()
            phones_set: set[str] = set()
            for itype, val in ident_map.get(pid, []):
                if itype == "email" and "@" in val:
                    emails_set.add(val)
                    lp = val.split("@", 1)[0]
                    if len(lp) >= 4:
                        local_parts.add(lp)
                elif itype == "phone" and len(val) >= 7:
                    phones_set.add(val)
                elif itype in ("handle", "alias") and len(val) >= 4:
                    local_parts.add(val)
            entries.append(
                {
                    "id": pid,
                    "display_name": disp,
                    "is_primary_user": bool(r["is_primary_user"]),
                    "item_count": int(r["item_count"] or 0),
                    "norm": norm,
                    "tokens": tokens,
                    "local_parts": local_parts,
                    "emails": emails_set,
                    "phones": phones_set,
                }
            )

        suggestions: list[dict[str, Any]] = []
        seen_pairs: set[tuple[str, str]] = set()

        for i in range(len(entries)):
            a = entries[i]
            for j in range(i + 1, len(entries)):
                b = entries[j]
                pair_key = (min(a["id"], b["id"]), max(a["id"], b["id"]))
                if pair_key in seen_pairs or pair_key in dismissed_pairs:
                    continue

                reason = ""
                score = 0.0

                # 0a. Exact shared email address
                shared_emails = a["emails"] & b["emails"]
                shared_phones = a["phones"] & b["phones"]
                # 1. Shared email local-part / handle
                shared_lp = a["local_parts"] & b["local_parts"]
                if shared_emails:
                    reason = f"Shared email address ({next(iter(shared_emails))})"
                    score = 0.98
                elif shared_lp:
                    reason = f"Shared handle / email prefix ({next(iter(shared_lp))})"
                    score = 0.95
                elif shared_phones:
                    reason = f"Shared phone number ({next(iter(shared_phones))}) — verify not a shared household/work line"
                    score = 0.90
                # 2. Exact normalized name (e.g. punctuation/spacing difference)
                elif a["norm"] and a["norm"] == b["norm"]:
                    reason = "Identical normalized name"
                    score = 0.94
                # 3. Same first name + initial match (e.g. "John Doe" vs "John D")
                elif (
                    len(a["tokens"]) >= 2
                    and len(b["tokens"]) >= 2
                    and a["tokens"][0] == b["tokens"][0]
                    and (
                        a["tokens"][-1].startswith(b["tokens"][-1])
                        or b["tokens"][-1].startswith(a["tokens"][-1])
                    )
                    and min(len(a["tokens"][-1]), len(b["tokens"][-1])) >= 1
                ):
                    reason = "Matching first name and last initial"
                    score = 0.88
                # 4. High fuzzy name similarity (only for names >= 5 chars)
                elif len(a["norm"]) >= 5 and len(b["norm"]) >= 5:
                    ratio = difflib.SequenceMatcher(None, a["norm"], b["norm"]).ratio()
                    if ratio >= 0.85:
                        reason = f"Very similar names ({int(ratio * 100)}%)"
                        score = round(ratio, 3)

                if reason:
                    seen_pairs.add(pair_key)
                    # Always suggest Primary User (or higher-count person) as target
                    if b["is_primary_user"] or (not a["is_primary_user"] and b["item_count"] > a["item_count"]):
                        target, source = b, a
                    else:
                        target, source = a, b
                    suggestions.append(
                        {
                            "source_person": {
                                "id": source["id"],
                                "display_name": source["display_name"],
                                "item_count": source["item_count"],
                            },
                            "target_person": {
                                "id": target["id"],
                                "display_name": target["display_name"],
                                "is_primary_user": target["is_primary_user"],
                                "item_count": target["item_count"],
                            },
                            "reason": reason,
                            "score": score,
                        }
                    )

        suggestions.sort(key=lambda s: (-s["score"], -s["target_person"]["item_count"]))
        return suggestions[: max(1, min(limit, 100))]
