"""Repository for the Primary User ("Archive Subject") Profile backed by `people` and `person_identities`."""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

from lifescribe.config import utc_now_iso
from lifescribe.db.connection import Database

ONBOARDING_DISMISSED_KEY = "profile_onboarding_dismissed"
VALID_IDENTITY_TYPES = ("name", "alias", "email", "phone", "icq_uin", "handle", "xmp_face", "other")
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def normalize_identity_value(identifier_type: str, raw_value: str) -> str:
    """Normalize an identity string deterministically for matching across imports."""
    val = re.sub(r"\s+", " ", raw_value.strip())
    if identifier_type == "email":
        return val.lower()
    if identifier_type == "phone":
        digits = re.sub(r"\D", "", val)
        if len(digits) == 10:
            return f"+1{digits}"
        if len(digits) == 11 and digits.startswith("1"):
            return f"+{digits}"
        cleaned_phone = re.sub(r"[^\d+]", "", val)
        return cleaned_phone or val.lower()
    if identifier_type == "icq_uin":
        digits = re.sub(r"\D", "", val)
        return digits or val.lower()
    return val.lower()


def _clean_home_locations(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    cleaned: list[dict[str, Any]] = []
    for entry in raw[:30]:
        if not isinstance(entry, dict):
            continue
        city = str(entry.get("city") or "").strip()[:100]
        region = str(entry.get("region") or "").strip()[:100]
        country = str(entry.get("country") or "").strip()[:100]
        if not (city or region or country):
            continue
        start_year = entry.get("start_year")
        end_year = entry.get("end_year")
        try:
            start_year_int = int(start_year) if start_year not in (None, "") else None
        except (TypeError, ValueError):
            start_year_int = None
        try:
            end_year_int = int(end_year) if end_year not in (None, "") else None
        except (TypeError, ValueError):
            end_year_int = None
        cleaned.append(
            {
                "city": city,
                "region": region,
                "country": country,
                "start_year": start_year_int,
                "end_year": end_year_int,
                "is_current": bool(entry.get("is_current", False)),
            }
        )
    return cleaned


def _clean_life_chapters(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    cleaned: list[dict[str, Any]] = []
    for entry in raw[:40]:
        if not isinstance(entry, dict):
            continue
        title = str(entry.get("title") or "").strip()[:100]
        if not title:
            continue
        try:
            start_year = int(entry.get("start_year")) if entry.get("start_year") not in (None, "") else None
        except (TypeError, ValueError):
            start_year = None
        try:
            end_year = int(entry.get("end_year")) if entry.get("end_year") not in (None, "") else None
        except (TypeError, ValueError):
            end_year = None
        cleaned.append(
            {
                "id": str(entry.get("id") or uuid.uuid4().hex[:10]),
                "title": title,
                "start_year": start_year,
                "end_year": end_year,
                "notes": str(entry.get("notes") or "").strip()[:400],
            }
        )
    cleaned.sort(key=lambda c: (c["start_year"] is None, c["start_year"] or 9999, c["title"].lower()))
    return cleaned


def _clean_identities(raw: Any) -> list[dict[str, str]]:
    if not isinstance(raw, list):
        return []
    seen: set[tuple[str, str, str]] = set()
    cleaned: list[dict[str, str]] = []
    for entry in raw[:100]:
        if not isinstance(entry, dict):
            continue
        itype = str(entry.get("identifier_type") or "alias").strip().lower()
        if itype not in VALID_IDENTITY_TYPES:
            itype = "other"
        raw_val = str(entry.get("value") or entry.get("raw_value") or "").strip()[:160]
        if not raw_val:
            continue
        platform = str(entry.get("source_platform") or "").strip().lower()[:60]
        norm = normalize_identity_value(itype, raw_val)
        key = (itype, norm, platform)
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(
            {
                "identifier_type": itype,
                "value": raw_val,
                "normalized_value": norm,
                "source_platform": platform,
            }
        )
    return cleaned


class ProfileRepository:
    """Manages the archive's Primary User record in `people` + `person_identities`."""

    def __init__(self, db: Database) -> None:
        self.db = db

    def get_profile(self) -> dict[str, Any]:
        with self.db.read() as conn:
            dismissed_row = conn.execute(
                "SELECT value_json FROM settings WHERE key = ?",
                (ONBOARDING_DISMISSED_KEY,),
            ).fetchone()
            onboarding_dismissed = False
            if dismissed_row:
                try:
                    onboarding_dismissed = bool(json.loads(dismissed_row["value_json"]))
                except json.JSONDecodeError:
                    onboarding_dismissed = False

            row = conn.execute(
                "SELECT * FROM people WHERE is_primary_user = 1 LIMIT 1",
            ).fetchone()
            if not row:
                return {
                    "id": None,
                    "is_configured": False,
                    "onboarding_dismissed": onboarding_dismissed,
                    "display_name": "",
                    "legal_name": "",
                    "preferred_name": "",
                    "birth_date": None,
                    "birth_place": "",
                    "pronouns": "",
                    "bio": "",
                    "home_locations": [],
                    "life_chapters": [],
                    "share_profile_with_cloud_ai": False,
                    "identities": [],
                    "updated_at": None,
                }

            id_rows = conn.execute(
                """
                SELECT id, identifier_type, raw_value, normalized_value, source_platform, confidence
                FROM person_identities
                WHERE person_id = ?
                ORDER BY identifier_type ASC, raw_value ASC
                """,
                (row["id"],),
            ).fetchall()

            try:
                home_locations = json.loads(row["home_locations_json"] or "[]")
            except json.JSONDecodeError:
                home_locations = []
            try:
                life_chapters = json.loads(row["life_chapters_json"] or "[]")
            except json.JSONDecodeError:
                life_chapters = []

            return {
                "id": row["id"],
                "is_configured": bool((row["display_name"] or "").strip()),
                "onboarding_dismissed": onboarding_dismissed,
                "display_name": row["display_name"] or "",
                "legal_name": row["legal_name"] or "",
                "preferred_name": row["preferred_name"] or "",
                "birth_date": row["birth_date"],
                "birth_place": row["birth_place"] or "",
                "pronouns": row["pronouns"] or "",
                "bio": row["bio"] or "",
                "home_locations": home_locations,
                "life_chapters": life_chapters,
                "share_profile_with_cloud_ai": bool(row["share_profile_with_cloud_ai"]),
                "identities": [
                    {
                        "id": r["id"],
                        "identifier_type": r["identifier_type"],
                        "value": r["raw_value"],
                        "normalized_value": r["normalized_value"],
                        "source_platform": r["source_platform"],
                        "confidence": r["confidence"],
                    }
                    for r in id_rows
                ],
                "updated_at": row["updated_at"],
            }

    def save_profile(self, payload: dict[str, Any]) -> dict[str, Any]:
        display_name = str(payload.get("display_name") or "").strip()
        if not display_name:
            raise ValueError("Display name is required.")
        if len(display_name) > 120:
            raise ValueError("Display name must be 120 characters or fewer.")

        legal_name = str(payload.get("legal_name") or "").strip()[:140]
        preferred_name = str(payload.get("preferred_name") or "").strip()[:80]
        raw_birth = payload.get("birth_date")
        birth_date: str | None = None
        if raw_birth is not None and str(raw_birth).strip():
            candidate = str(raw_birth).strip()
            if not _ISO_DATE_RE.match(candidate):
                raise ValueError("Birth date must be in YYYY-MM-DD format.")
            birth_date = candidate

        birth_place = str(payload.get("birth_place") or "").strip()[:160]
        pronouns = str(payload.get("pronouns") or "").strip()[:40]
        bio = str(payload.get("bio") or "").strip()[:2000]
        home_locations = _clean_home_locations(payload.get("home_locations"))
        life_chapters = _clean_life_chapters(payload.get("life_chapters"))
        share_cloud = 1 if bool(payload.get("share_profile_with_cloud_ai", False)) else 0

        # Split display_name lightly for given/family convenience
        name_parts = display_name.split()
        given_name = name_parts[0] if name_parts else ""
        family_name = name_parts[-1] if len(name_parts) > 1 else ""

        identities = _clean_identities(payload.get("identities"))
        # Ensure canonical display_name (and legal_name / preferred_name if distinct) are registered as name identities
        existing_norms = {i["normalized_value"] for i in identities}
        for auto_name in (display_name, legal_name, preferred_name):
            if not auto_name:
                continue
            norm = normalize_identity_value("name", auto_name)
            if norm not in existing_norms:
                identities.insert(
                    0,
                    {
                        "identifier_type": "name",
                        "value": auto_name,
                        "normalized_value": norm,
                        "source_platform": "",
                    },
                )
                existing_norms.add(norm)

        now = utc_now_iso()
        with self.db.write() as conn:
            existing = conn.execute("SELECT id FROM people WHERE is_primary_user = 1 LIMIT 1").fetchone()
            if existing:
                person_id = existing["id"]
                conn.execute(
                    """
                    UPDATE people
                    SET display_name = ?, legal_name = ?, preferred_name = ?, given_name = ?, family_name = ?,
                        relationship = 'self', birth_date = ?, birth_place = ?, pronouns = ?,
                        bio = ?, home_locations_json = ?, life_chapters_json = ?,
                        share_profile_with_cloud_ai = ?, status = 'active', updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        display_name,
                        legal_name,
                        preferred_name,
                        given_name,
                        family_name,
                        birth_date,
                        birth_place,
                        pronouns,
                        bio,
                        json.dumps(home_locations, ensure_ascii=False),
                        json.dumps(life_chapters, ensure_ascii=False),
                        share_cloud,
                        now,
                        person_id,
                    ),
                )
            else:
                person_id = f"person_{uuid.uuid4().hex[:12]}"
                conn.execute(
                    """
                    INSERT INTO people (
                        id, display_name, legal_name, preferred_name, given_name, family_name,
                        is_primary_user, relationship, birth_date, birth_place, pronouns,
                        bio, notes, home_locations_json, life_chapters_json,
                        share_profile_with_cloud_ai, status, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, 1, 'self', ?, ?, ?, ?, '', ?, ?, ?, 'active', ?, ?)
                    """,
                    (
                        person_id,
                        display_name,
                        legal_name,
                        preferred_name,
                        given_name,
                        family_name,
                        birth_date,
                        birth_place,
                        pronouns,
                        bio,
                        json.dumps(home_locations, ensure_ascii=False),
                        json.dumps(life_chapters, ensure_ascii=False),
                        share_cloud,
                        now,
                        now,
                    ),
                )

            # Replace primary user's manual identities cleanly
            conn.execute("DELETE FROM person_identities WHERE person_id = ?", (person_id,))
            for ident in identities:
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
                    (
                        person_id,
                        ident["identifier_type"],
                        ident["value"],
                        ident["normalized_value"],
                        ident["source_platform"],
                        now,
                    ),
                )

            # Saving a profile satisfies onboarding
            conn.execute(
                """
                INSERT INTO settings (key, value_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (ONBOARDING_DISMISSED_KEY, "true", now),
            )

        return self.get_profile()

    def dismiss_onboarding(self) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.write() as conn:
            conn.execute(
                """
                INSERT INTO settings (key, value_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (ONBOARDING_DISMISSED_KEY, "true", now),
            )
        return self.get_profile()

    def build_ai_context_block(self, *, is_cloud_provider: bool) -> str:
        """Build a concise, grounded profile summary for AI Chat / MCP system prompts."""
        prof = self.get_profile()
        if not prof.get("is_configured"):
            return ""
        if is_cloud_provider and not prof.get("share_profile_with_cloud_ai"):
            return ""

        lines: list[str] = ["ARCHIVE SUBJECT PROFILE (User-provided context for resolving 'I' / 'me' / 'my'):"]
        name_line = prof["display_name"]
        if prof.get("legal_name") and prof["legal_name"].lower() != name_line.lower():
            name_line += f" (full legal name: {prof['legal_name']})"
        elif prof.get("preferred_name") and prof["preferred_name"].lower() != name_line.lower():
            name_line += f" (preferred: {prof['preferred_name']})"
        if prof.get("pronouns"):
            name_line += f" [{prof['pronouns']}]"
        lines.append(f"- Subject: {name_line}")
        if prof.get("birth_date"):
            lines.append(f"- Birth date: {prof['birth_date']}")
        if prof.get("birth_place"):
            lines.append(f"- Birthplace: {prof['birth_place']}")

        aliases = [
            f"{i['value']} ({i['identifier_type']})"
            for i in prof.get("identities", [])
            if i["value"].lower() != prof["display_name"].lower()
        ]
        if aliases:
            lines.append(f"- Known aliases / emails / handles: {', '.join(aliases[:15])}")

        homes = prof.get("home_locations") or []
        if homes:
            home_strs = []
            for h in homes[:8]:
                loc = ", ".join(p for p in (h.get("city"), h.get("region"), h.get("country")) if p)
                if not loc:
                    continue
                if h.get("start_year") or h.get("end_year"):
                    span = f"{h.get('start_year') or '?'}–{h.get('end_year') or ('present' if h.get('is_current') else '?')}"
                    loc = f"{loc} ({span})"
                elif h.get("is_current"):
                    loc = f"{loc} (current)"
                home_strs.append(loc)
            if home_strs:
                lines.append(f"- Home locations: {'; '.join(home_strs)}")

        chapters = prof.get("life_chapters") or []
        if chapters:
            ch_strs = []
            for c in chapters[:12]:
                span = ""
                if c.get("start_year") or c.get("end_year"):
                    span = f" ({c.get('start_year') or '?'}–{c.get('end_year') or 'present'})"
                ch_strs.append(f"{c['title']}{span}")
            lines.append(f"- Life chapters: {'; '.join(ch_strs)}")

        if prof.get("bio"):
            lines.append(f"- Bio notes: {prof['bio'][:500]}")

        # Compact verified family tree kinship summary (when a GEDCOM tree is imported)
        try:
            with self.db.read() as conn:
                fam_rows = conn.execute(
                    """
                    SELECT display_name, kinship_label, birth_date, death_date, birth_place
                    FROM genealogy_individuals
                    WHERE kinship_label IN (
                        'Spouse', 'Father', 'Mother', 'Stepmother', 'Stepfather',
                        'Son', 'Daughter', 'Brother', 'Sister', 'Half-Brother', 'Half-Sister',
                        'Sister-in-Law', 'Brother-in-Law', 'Niece', 'Nephew',
                        'Paternal Grandfather', 'Paternal Grandmother',
                        'Maternal Grandfather', 'Maternal Grandmother'
                    )
                    ORDER BY
                        CASE kinship_label
                            WHEN 'Spouse' THEN 1
                            WHEN 'Son' THEN 2 WHEN 'Daughter' THEN 2
                            WHEN 'Father' THEN 3 WHEN 'Mother' THEN 3 WHEN 'Stepmother' THEN 4
                            WHEN 'Brother' THEN 5 WHEN 'Sister' THEN 5 WHEN 'Half-Brother' THEN 6 WHEN 'Half-Sister' THEN 6
                            ELSE 10
                        END,
                        display_name ASC
                    LIMIT 20
                    """
                ).fetchall()
                if fam_rows:
                    lines.append("- Verified Family Tree relatives (from GEDCOM):")
                    for fr in fam_rows:
                        span_bits = []
                        if fr["birth_date"]:
                            span_bits.append(f"b. {fr['birth_date']}")
                        if fr["death_date"]:
                            span_bits.append(f"d. {fr['death_date']}")
                        if fr["birth_place"]:
                            span_bits.append(fr["birth_place"])
                        meta = f" ({', '.join(span_bits)})" if span_bits else ""
                        lines.append(f"  * {fr['kinship_label']}: {fr['display_name']}{meta}")
        except Exception:
            pass

        return "\n".join(lines)
