"""LLM-free SQLite analytics aggregations for all five Phase 2 visualizations."""

from __future__ import annotations

import json
import math
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any

from lifescribe.db.connection import Database
from lifescribe.db.repositories.items import normalize_tag

_PHOTO_EXTS = frozenset({".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".heic", ".gif", ".bmp"})


_EXCLUDE_GEOLOCATED_PARENT_SQL = (
    "i.id NOT IN ("
    "SELECT DISTINCT c.parent_item_id FROM items c "
    "JOIN item_locations cl ON cl.item_id = c.id "
    "WHERE c.parent_item_id IS NOT NULL"
    ")"
)


def _clean_snippet(raw: str | None, max_len: int = 160) -> str | None:
    if not raw:
        return None
    cleaned = " ".join(raw.split())
    if not cleaned:
        return None
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 1].rstrip() + "…"


def _extract_local_hhmm(iso_str: str | None) -> str | None:
    if not iso_str or len(iso_str) < 16:
        return None
    if iso_str[10] not in ("T", " "):
        return None
    hhmm = iso_str[11:16]
    return hhmm if len(hhmm) == 5 and hhmm[2] == ":" else None


def _extract_utc_offset_minutes(meta_raw: str | dict[str, Any] | None) -> int | None:
    if not meta_raw:
        return None
    try:
        meta = json.loads(meta_raw) if isinstance(meta_raw, str) else meta_raw
    except (ValueError, TypeError):
        return None
    if not isinstance(meta, dict):
        return None
    val = meta.get("utc_offset_minutes")
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return int(val)
    return None


def _localize_iso(iso_str: str | None, utc_offset_minutes: int | None) -> str | None:
    """Convert an offset-aware ISO timestamp to the destination's local wall-clock time."""
    if not iso_str or utc_offset_minutes is None:
        return iso_str
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
    except ValueError:
        return iso_str
    if dt.tzinfo is None:
        return iso_str
    target_tz = timezone(timedelta(minutes=utc_offset_minutes))
    return dt.astimezone(target_tz).isoformat(timespec="seconds")


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0088
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2.0) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lon / 2.0) ** 2
    )
    return 2.0 * r * math.asin(min(1.0, math.sqrt(max(0.0, a))))


def _normalize_mobility_mode(raw: str | None) -> str:
    if not raw:
        return "Other"
    u = raw.strip().upper()
    if u in ("FLYING", "IN_AIRPLANE"):
        return "Flying"
    if u in ("IN_PASSENGER_VEHICLE", "IN_VEHICLE", "DRIVING", "MOTORCYCLING", "IN_TAXI"):
        return "Driving"
    if u in ("WALKING", "WALKING_NORDIC", "HIKING"):
        return "Walking"
    if u in ("RUNNING", "JOGGING"):
        return "Running"
    if u in ("CYCLING", "BIKING"):
        return "Cycling"
    if u in ("IN_FERRY", "SAILING", "BOATING", "KAYAKING"):
        return "Ferry & Boat"
    if u in ("IN_BUS", "IN_SUBWAY", "IN_TRAIN", "IN_TRAM", "TRANSIT", "IN_RAIL"):
        return "Transit"
    if u in ("SKIING", "SNOWBOARDING"):
        return "Snow Sports"
    return "Other"


def _parse_bbox(raw: str | None) -> tuple[float, float, float, float] | None:
    if not raw:
        return None
    parts = [p.strip() for p in raw.split(",")]
    if len(parts) != 4:
        return None
    try:
        min_lat, min_lon, max_lat, max_lon = (float(p) for p in parts)
    except ValueError:
        return None
    if min_lat > max_lat:
        min_lat, max_lat = max_lat, min_lat
    if min_lon > max_lon:
        min_lon, max_lon = max_lon, min_lon
    return min_lat, min_lon, max_lat, max_lon

# Stopwords for recurring document title/term trend extraction (zero-AI)
_STOPWORDS = frozenset(
    {
        "the", "and", "for", "with", "from", "that", "this", "have", "your", "about", "into",
        "over", "under", "after", "before", "between", "through", "during", "without", "within",
        "file", "files", "document", "documents", "page", "pages", "copy", "final", "draft",
        "new", "old", "img", "dsc", "pxl", "mov", "mp4", "jpg", "jpeg", "png", "pdf", "docx",
        "xlsx", "txt", "xml", "json", "html", "export", "backup", "archive", "data", "notes",
        "note", "item", "untitled", "unnamed", "photo", "video", "image", "scan", "scanned",
        "report", "summary", "list", "info", "more", "some", "other", "all", "are", "was",
        "were", "been", "being", "will", "would", "could", "should", "can", "not", "but",
        "you", "our", "out", "one", "two", "how", "what", "when", "where", "who", "why",
    }
)

_TOKEN_RE = re.compile(r"[A-Za-z][A-Za-z'-]{2,}")

# Timeline stacked buckets mapping content_type -> canonical Type Category key
# (100% partition of CONTENT_TYPES; mirrors TYPE_CATEGORIES in web/src/lib/labels.ts)
TIMELINE_BUCKETS = (
    "communications",
    "social_web",
    "documents_notes",
    "media",
    "life_records",
    "other",
)


def _timeline_bucket(content_type: str) -> str:
    if content_type in ("email", "chat_log", "sms_log", "call_log", "voicemail"):
        return "communications"
    if content_type in ("social_post", "blog_post", "bookmark", "web_archive"):
        return "social_web"
    if content_type in ("document", "note", "spreadsheet", "presentation", "transcript"):
        return "documents_notes"
    if content_type in ("photo", "video", "audio"):
        return "media"
    if content_type in ("health_record", "financial_record", "genealogy", "location_history"):
        return "life_records"
    return "other"


def _build_global_where(
    *,
    alias: str = "i",
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
) -> tuple[str, list[Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if domain:
        clauses.append(f"{alias}.domain = ?")
        params.append(domain)
    if content_type:
        clauses.append(f"{alias}.content_type = ?")
        params.append(content_type)
    if source_platform:
        clauses.append(f"{alias}.source_platform = ?")
        params.append(source_platform)
    if year_from is not None:
        clauses.append(
            f"""(
                ({alias}.primary_date IS NOT NULL AND CAST(substr({alias}.primary_date, 1, 4) AS INTEGER) >= ?)
                OR EXISTS (SELECT 1 FROM item_dates d WHERE d.item_id = {alias}.id AND d.date_year >= ?)
            )"""
        )
        params.extend([year_from, year_from])
    if year_to is not None:
        clauses.append(
            f"""(
                ({alias}.primary_date IS NOT NULL AND CAST(substr({alias}.primary_date, 1, 4) AS INTEGER) <= ?)
                OR EXISTS (SELECT 1 FROM item_dates d WHERE d.item_id = {alias}.id AND d.date_year <= ?)
            )"""
        )
        params.extend([year_to, year_to])
    if country:
        clauses.append(
            f"{alias}.id IN (SELECT DISTINCT l_c.item_id FROM item_locations l_c WHERE lower(l_c.country) = lower(?))"
        )
        params.append(country)
    if tag:
        clauses.append(
            f"{alias}.id IN (SELECT DISTINCT t.item_id FROM item_tags t WHERE t.normalized_value = ?)"
        )
        params.append(normalize_tag(tag))
    if person_id:
        clauses.append(
            f"{alias}.id IN (SELECT DISTINCT ip.item_id FROM item_people ip WHERE ip.person_id = ?)"
        )
        params.append(person_id)
    if concept_id:
        clauses.append(
            f"{alias}.id IN (SELECT DISTINCT ic.item_id FROM item_concepts ic WHERE ic.concept_id = ?)"
        )
        params.append(concept_id)

    sql = (" AND ".join(clauses)) if clauses else "1=1"
    return sql, params


class AnalyticsRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def overview(
        self,
        *,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        country: str | None = None,
        tag: str | None = None,
        include_self: bool = False,
        on_this_day: str | None = None,
        otd_seed: int = 0,
        photo_mode: str = "recent",
        photo_seed: int = 0,
    ) -> dict[str, Any]:
        where_sql, params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            year_from=year_from,
            year_to=year_to,
            country=country,
            tag=tag,
        )
        loc_where_sql, loc_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            year_from=year_from,
            year_to=year_to,
            tag=tag,
        )
        if country:
            loc_where_sql = f"{loc_where_sql} AND lower(l.country) = lower(?)"
            loc_params = [*loc_params, country]
        with self.db.read() as conn:
            row = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS total_items,
                    COALESCE(SUM(i.word_count), 0) AS total_words,
                    COALESCE(SUM(i.file_size), 0) AS total_bytes,
                    SUM(CASE WHEN i.primary_date IS NOT NULL THEN 1 ELSE 0 END) AS dated_items,
                    MIN(CASE WHEN i.primary_date IS NOT NULL THEN CAST(substr(i.primary_date, 1, 4) AS INTEGER) END) AS min_year,
                    MAX(CASE WHEN i.primary_date IS NOT NULL THEN CAST(substr(i.primary_date, 1, 4) AS INTEGER) END) AS max_year,
                    SUM(CASE WHEN i.availability IN ('missing', 'offline') THEN 1 ELSE 0 END) AS missing_offline_count,
                    SUM(CASE WHEN i.extraction_status = 'unsupported' THEN 1 ELSE 0 END) AS unsupported_count,
                    SUM(CASE WHEN i.domain IN ('Unclassified', 'Misc') THEN 1 ELSE 0 END) AS unclassified_count
                FROM items i
                WHERE {where_sql}
                """,
                params,
            ).fetchone()

            sources_count = int(conn.execute("SELECT COUNT(*) FROM sources").fetchone()[0])

            geo_row = conn.execute(
                f"""
                SELECT
                    COUNT(DISTINCT CASE WHEN l.country IS NOT NULL AND l.country != '' THEN l.country END) AS countries_count,
                    COUNT(DISTINCT CASE WHEN l.city IS NOT NULL AND l.city != '' THEN l.city || ',' || COALESCE(l.country, '') END) AS cities_count,
                    COUNT(DISTINCT l.item_id) AS geotagged_items
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE {loc_where_sql}
                """,
                loc_params,
            ).fetchone()

            dup_row = conn.execute(
                f"""
                SELECT COUNT(*) AS dup_groups, COALESCE(SUM(extra_count), 0) AS duplicate_files
                FROM (
                    SELECT content_hash, COUNT(*) - 1 AS extra_count
                    FROM items i
                    WHERE i.parent_item_id IS NULL AND i.file_size > 0 AND {where_sql}
                    GROUP BY content_hash
                    HAVING COUNT(*) > 1
                )
                """,
                params,
            ).fetchone()

            top_domains = [
                {"domain": r["domain"], "count": int(r["cnt"]), "words": int(r["words"])}
                for r in conn.execute(
                    f"""
                    SELECT i.domain, COUNT(*) AS cnt, COALESCE(SUM(i.word_count), 0) AS words
                    FROM items i
                    WHERE {where_sql}
                    GROUP BY i.domain
                    ORDER BY cnt DESC, i.domain ASC
                    LIMIT 8
                    """,
                    params,
                ).fetchall()
            ]

            top_countries = [
                {"country": r["country"], "count": int(r["cnt"])}
                for r in conn.execute(
                    f"""
                    SELECT l.country, COUNT(DISTINCT l.item_id) AS cnt
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE l.country IS NOT NULL AND l.country != '' AND {loc_where_sql}
                    GROUP BY l.country
                    ORDER BY cnt DESC, l.country ASC
                    LIMIT 8
                    """,
                    loc_params,
                ).fetchall()
            ]

            self_filter_sql = "" if include_self else "AND COALESCE(p.is_primary_user, 0) = 0"
            top_people = [
                {
                    "person_id": r["person_id"],
                    "value": r["label"],
                    "count": int(r["cnt"]),
                    "is_primary_user": bool(r["is_primary_user"]),
                }
                for r in conn.execute(
                    f"""
                    SELECT
                        p.id AS person_id,
                        p.display_name AS label,
                        p.is_primary_user AS is_primary_user,
                        COUNT(DISTINCT ip.item_id) AS cnt
                    FROM item_people ip
                    JOIN people p ON p.id = ip.person_id
                    JOIN items i ON i.id = ip.item_id
                    WHERE p.status = 'active' {self_filter_sql} AND {where_sql}
                    GROUP BY p.id
                    ORDER BY cnt DESC, lower(p.display_name) ASC
                    LIMIT 8
                    """,
                    params,
                ).fetchall()
            ]

            # Active people names/aliases to exclude from Top Tags
            active_people_names = {
                str(r[0]).strip().lower()
                for r in conn.execute(
                    """
                    SELECT lower(trim(display_name)) FROM people WHERE status = 'active'
                    UNION
                    SELECT pi.normalized_value
                    FROM person_identities pi
                    JOIN people p ON p.id = pi.person_id
                    WHERE p.status = 'active'
                      AND pi.identifier_type IN ('name', 'xmp_face', 'alias')
                    """
                ).fetchall()
                if r[0]
            }

            raw_top_tags = conn.execute(
                f"""
                SELECT
                    c.id AS concept_id,
                    c.pref_label AS label,
                    c.normalized_label AS norm_label,
                    c.concept_kind AS kind,
                    COUNT(DISTINCT ic.item_id) AS cnt
                FROM item_concepts ic
                JOIN concepts c ON c.id = ic.concept_id
                JOIN items i ON i.id = ic.item_id
                WHERE c.status IN ('canonical', 'unreviewed') AND {where_sql}
                GROUP BY c.id
                ORDER BY cnt DESC, lower(c.pref_label) ASC
                LIMIT 30
                """,
                params,
            ).fetchall()
            top_tags = []
            for r in raw_top_tags:
                norm = str(r["norm_label"] or "").strip().lower()
                if norm and norm in active_people_names:
                    continue
                top_tags.append(
                    {
                        "concept_id": r["concept_id"],
                        "label": r["label"],
                        "kind": r["kind"] or "topic",
                        "count": int(r["cnt"]),
                    }
                )
                if len(top_tags) >= 10:
                    break

            content_types = [
                {
                    "content_type": r["content_type"],
                    "count": int(r["cnt"]),
                    "words": int(r["words"]),
                }
                for r in conn.execute(
                    f"""
                    SELECT i.content_type, COUNT(*) AS cnt, COALESCE(SUM(i.word_count), 0) AS words
                    FROM items i
                    WHERE {where_sql}
                    GROUP BY i.content_type
                    ORDER BY cnt DESC, i.content_type ASC
                    LIMIT 12
                    """,
                    params,
                ).fetchall()
            ]

            top_platforms = [
                {
                    "source_platform": r["source_platform"],
                    "count": int(r["cnt"]),
                    "words": int(r["words"]),
                }
                for r in conn.execute(
                    f"""
                    SELECT i.source_platform, COUNT(*) AS cnt, COALESCE(SUM(i.word_count), 0) AS words
                    FROM items i
                    WHERE i.source_platform IS NOT NULL AND i.source_platform != '' AND {where_sql}
                    GROUP BY i.source_platform
                    ORDER BY cnt DESC, i.source_platform ASC
                    LIMIT 12
                    """,
                    params,
                ).fetchall()
            ]

            # Stacked yearly timeline + backwards-compatible sparkline
            year_bucket_rows = conn.execute(
                f"""
                SELECT
                    CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr,
                    i.content_type,
                    COUNT(*) AS cnt,
                    COALESCE(SUM(i.word_count), 0) AS words
                FROM items i
                WHERE i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 4
                  AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1900 AND 2100
                  AND {where_sql}
                GROUP BY yr, i.content_type
                ORDER BY yr ASC
                """,
                params,
            ).fetchall()

            stacked_by_year: dict[int, dict[str, int]] = {}
            for r in year_bucket_rows:
                yr = int(r["yr"])
                entry = stacked_by_year.get(yr)
                if entry is None:
                    entry = {"year": yr, "count": 0, "words": 0}
                    for b in TIMELINE_BUCKETS:
                        entry[b] = 0
                    stacked_by_year[yr] = entry
                cnt = int(r["cnt"])
                entry["count"] += cnt
                entry["words"] += int(r["words"] or 0)
                entry[_timeline_bucket(str(r["content_type"] or ""))] += cnt

            timeline_stacked = [stacked_by_year[yr] for yr in sorted(stacked_by_year)]
            year_spark = [{"year": e["year"], "count": e["count"]} for e in timeline_stacked]

            # Structured Life Pillars summaries (lightweight aggregate counts)
            fin_row = conn.execute(
                """
                SELECT
                    COUNT(*) AS tx_count,
                    COUNT(DISTINCT account_name) AS accounts_count,
                    MIN(CASE WHEN tx_year BETWEEN 1900 AND 2100 THEN tx_year END) AS min_year,
                    MAX(CASE WHEN tx_year BETWEEN 1900 AND 2100 THEN tx_year END) AS max_year,
                    COUNT(DISTINCT NULLIF(source_platform, '')) AS platforms_count
                FROM financial_transactions
                """
            ).fetchone()

            health_daily_row = conn.execute(
                """
                SELECT
                    COUNT(DISTINCT date_day) AS daily_days,
                    MIN(CASE WHEN year BETWEEN 1900 AND 2100 THEN year END) AS min_year,
                    MAX(CASE WHEN year BETWEEN 1900 AND 2100 THEN year END) AS max_year
                FROM health_daily_metrics
                """
            ).fetchone()
            health_workouts_count = int(conn.execute("SELECT COUNT(*) FROM health_workouts").fetchone()[0])
            health_clinical_count = int(conn.execute("SELECT COUNT(*) FROM health_clinical_records").fetchone()[0])

            gen_ind_row = conn.execute(
                """
                SELECT
                    COUNT(*) AS individuals_count,
                    COUNT(DISTINCT NULLIF(birth_place, '')) AS birth_places
                FROM genealogy_individuals
                """
            ).fetchone()
            gen_fam_count = int(conn.execute("SELECT COUNT(*) FROM genealogy_families").fetchone()[0])
            has_dna = bool(
                conn.execute(
                    "SELECT 1 FROM items WHERE source_platform = '23andme' LIMIT 1"
                ).fetchone()
            )

            loc_points_count = int(conn.execute("SELECT COUNT(*) FROM item_locations").fetchone()[0])
            track_points_count = int(conn.execute("SELECT COUNT(*) FROM location_track_points").fetchone()[0])

            # Workspace & Curation Pulse
            unreviewed_people_count = int(
                conn.execute("SELECT COUNT(*) FROM people WHERE status = 'unreviewed'").fetchone()[0]
            )
            src_meta = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_sources,
                    SUM(CASE WHEN watch_enabled = 1 AND enabled = 1 THEN 1 ELSE 0 END) AS watched_sources,
                    MAX(last_scanned_at) AS last_scan_at
                FROM sources
                """
            ).fetchone()

            # On This Day in Your Archive
            mm_dd = on_this_day or datetime.now().strftime("%m-%d")
            otd_stats = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS total_count,
                    COUNT(DISTINCT substr(i.primary_date, 1, 4)) AS distinct_years
                FROM items i
                WHERE i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 10
                  AND substr(i.primary_date, 6, 5) = ?
                  AND {where_sql}
                """,
                [mm_dd, *params],
            ).fetchone()

            otd_candidates = conn.execute(
                f"""
                SELECT
                    i.id,
                    i.title,
                    i.content_type,
                    i.source_platform,
                    i.domain,
                    i.primary_date,
                    i.extension,
                    CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr,
                    (
                        SELECT substr(c.text, 1, 240)
                        FROM chunks c
                        WHERE c.item_id = i.id
                        ORDER BY c.chunk_index ASC
                        LIMIT 1
                    ) AS first_chunk
                FROM items i
                WHERE i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 10
                  AND substr(i.primary_date, 6, 5) = ?
                  AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1900 AND 2100
                  AND {where_sql}
                ORDER BY
                    CASE
                        WHEN i.content_type = 'photo' THEN 0
                        WHEN i.content_type IN ('blog_post', 'note', 'document') THEN 1
                        WHEN i.content_type = 'social_post' THEN 2
                        WHEN i.content_type IN ('email', 'chat_log', 'sms_log') THEN 3
                        ELSE 4
                    END ASC,
                    i.primary_date DESC
                LIMIT 120
                """,
                [mm_dd, *params],
            ).fetchall()

            # Group candidates by year to ensure diversity across years, rotating by otd_seed
            by_year: dict[int, list[Any]] = defaultdict(list)
            for r in otd_candidates:
                by_year[int(r["yr"])].append(r)

            distinct_yrs = sorted(by_year.keys(), reverse=True)
            otd_items: list[dict[str, Any]] = []
            if distinct_yrs:
                # Rotate starting year offset by otd_seed so Shuffle shows fresh years/items.
                # Round-robin across distinct years first, then additional items per year up to 8.
                year_rot = otd_seed % len(distinct_yrs)
                ordered_yrs = distinct_yrs[year_rot:] + distinct_yrs[:year_rot]
                seen_otd_ids: set[str] = set()
                max_bucket = max(len(by_year[yr]) for yr in ordered_yrs)
                for round_idx in range(max_bucket):
                    for idx, yr in enumerate(ordered_yrs):
                        bucket = by_year[yr]
                        if round_idx >= len(bucket):
                            continue
                        pick = bucket[(otd_seed + idx + round_idx) % len(bucket)]
                        if pick["id"] in seen_otd_ids:
                            continue
                        seen_otd_ids.add(pick["id"])
                        ext = str(pick["extension"] or "").lower()
                        has_thumb = pick["content_type"] == "photo" or ext in _PHOTO_EXTS
                        otd_items.append(
                            {
                                "id": pick["id"],
                                "title": pick["title"],
                                "content_type": pick["content_type"],
                                "source_platform": pick["source_platform"] or "",
                                "domain": pick["domain"],
                                "primary_date": pick["primary_date"],
                                "year": int(pick["yr"]),
                                "snippet": _clean_snippet(pick["first_chunk"], max_len=140),
                                "has_thumbnail": has_thumb,
                            }
                        )
                        if len(otd_items) >= 8:
                            break
                    if len(otd_items) >= 8:
                        break
                otd_items.sort(key=lambda x: x["year"], reverse=True)

            # Family birthdays & passings on this month-day (GEDCOM + linked/family People fallback)
            otd_family_events: list[dict[str, Any]] = []
            seen_family_keys: set[tuple[str, str]] = set()
            linked_person_ids_seen: set[str] = set()

            gi_rows = conn.execute(
                """
                SELECT
                    gi.id,
                    gi.display_name,
                    gi.given_name,
                    gi.surname,
                    gi.married_surname,
                    gi.kinship_label,
                    gi.is_deceased,
                    gi.person_id,
                    COALESCE(NULLIF(gi.birth_date, ''), NULLIF(p.birth_date, '')) AS eff_birth_date,
                    COALESCE(NULLIF(gi.birth_place, ''), NULLIF(p.birth_place, '')) AS eff_birth_place,
                    gi.death_date,
                    gi.death_place
                FROM genealogy_individuals gi
                LEFT JOIN people p ON p.id = gi.person_id
                """
            ).fetchall()

            def _matches_mm_dd(date_str: str | None) -> tuple[bool, int | None]:
                s = (date_str or "").strip()
                if len(s) >= 10 and s[5:10] == mm_dd:
                    yr = int(s[:4]) if s[:4].isdigit() else None
                    return True, yr
                if s.startswith("--") and len(s) >= 7 and s[2:7] == mm_dd:
                    return True, None
                return False, None

            for g in gi_rows:
                pid = g["person_id"]
                if pid:
                    linked_person_ids_seen.add(pid)
                # Prefer given + married surname when married surname differs (consistent with FamilyTreePage)
                given = (g["given_name"] or "").strip()
                surn = (g["surname"] or "").strip()
                married = (g["married_surname"] or "").strip()
                if given and married and married.lower() != surn.lower():
                    card_name = f"{given} {married}".strip()
                else:
                    card_name = (g["display_name"] or "").strip()

                b_match, b_year = _matches_mm_dd(g["eff_birth_date"])
                if b_match:
                    key = ("birth", pid or g["id"])
                    if key not in seen_family_keys:
                        seen_family_keys.add(key)
                        otd_family_events.append(
                            {
                                "id": f"birt_{g['id']}",
                                "event_type": "birth",
                                "display_name": card_name,
                                "kinship_label": g["kinship_label"] or "Family",
                                "date": g["eff_birth_date"],
                                "year": b_year,
                                "place": g["eff_birth_place"] or "",
                                "is_deceased": bool(g["is_deceased"]),
                                "individual_id": g["id"],
                                "person_id": pid,
                            }
                        )

                d_match, d_year = _matches_mm_dd(g["death_date"])
                if d_match:
                    key = ("death", pid or g["id"])
                    if key not in seen_family_keys:
                        seen_family_keys.add(key)
                        otd_family_events.append(
                            {
                                "id": f"deat_{g['id']}",
                                "event_type": "death",
                                "display_name": card_name,
                                "kinship_label": g["kinship_label"] or "Family",
                                "date": g["death_date"],
                                "year": d_year,
                                "place": g["death_place"] or "",
                                "is_deceased": True,
                                "individual_id": g["id"],
                                "person_id": pid,
                            }
                        )

            # Also include family members in `people` (e.g. from Google Contacts) not in GEDCOM
            rel_labels = {
                "spouse": "Spouse",
                "parent": "Parent",
                "child": "Child",
                "sibling": "Sibling",
                "family": "Family",
            }
            for p in conn.execute(
                """
                SELECT id, display_name, preferred_name, is_primary_user, relationship, birth_date, birth_place
                FROM people
                WHERE status = 'active'
                  AND COALESCE(birth_date, '') != ''
                  AND (is_primary_user = 1 OR relationship IN ('spouse', 'parent', 'child', 'sibling', 'family'))
                """
            ).fetchall():
                if p["id"] in linked_person_ids_seen:
                    continue
                b_match, b_year = _matches_mm_dd(p["birth_date"])
                if not b_match:
                    continue
                key = ("birth", p["id"])
                if key in seen_family_keys:
                    continue
                seen_family_keys.add(key)
                label = "Self" if p["is_primary_user"] else rel_labels.get(p["relationship"] or "", "Family")
                otd_family_events.append(
                    {
                        "id": f"pbirt_{p['id']}",
                        "event_type": "birth",
                        "display_name": (p["preferred_name"] or p["display_name"] or "").strip(),
                        "kinship_label": label,
                        "date": p["birth_date"],
                        "year": b_year,
                        "place": p["birth_place"] or "",
                        "is_deceased": False,
                        "individual_id": None,
                        "person_id": p["id"],
                    }
                )

            otd_family_events.sort(
                key=lambda ev: (
                    0 if ev["event_type"] == "birth" else 1,
                    -(ev["year"] or 0),
                    ev["display_name"].lower(),
                )
            )

            # Clustered travel pins for Overview Mini-Map (fast grid clustering)
            travel_pins = [
                {
                    "lat": round(float(r["avg_lat"]), 4),
                    "lon": round(float(r["avg_lon"]), 4),
                    "count": int(r["cnt"]),
                    "country": r["country"] or "",
                    "city": r["city"] or "",
                }
                for r in conn.execute(
                    f"""
                    SELECT
                        AVG(l.latitude) AS avg_lat,
                        AVG(l.longitude) AS avg_lon,
                        COUNT(*) AS cnt,
                        MAX(NULLIF(l.country, '')) AS country,
                        MAX(NULLIF(l.city, '')) AS city
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE l.latitude IS NOT NULL AND l.longitude IS NOT NULL
                      AND l.latitude BETWEEN -90 AND 90
                      AND l.longitude BETWEEN -180 AND 180
                      AND {loc_where_sql}
                    GROUP BY CAST(ROUND(l.latitude * 2) AS INTEGER), CAST(ROUND(l.longitude * 2) AS INTEGER)
                    ORDER BY cnt DESC
                    LIMIT 120
                    """,
                    loc_params,
                ).fetchall()
            ]

            # Photo Highlights (6 photos: recent or deterministic shuffle)
            total_photos = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM items i WHERE i.content_type = 'photo' AND {where_sql}",
                    params,
                ).fetchone()[0]
            )
            if photo_mode == "random":
                photo_rows = conn.execute(
                    f"""
                    SELECT i.id, i.title, i.primary_date, i.source_platform
                    FROM items i
                    WHERE i.content_type = 'photo'
                      AND i.availability = 'available'
                      AND {where_sql}
                    ORDER BY ((i.rowid * 1103515245 + ? * 1234567) & 2147483647) ASC
                    LIMIT 6
                    """,
                    [*params, int(photo_seed) + 1],
                ).fetchall()
            else:
                photo_rows = conn.execute(
                    f"""
                    SELECT i.id, i.title, i.primary_date, i.source_platform
                    FROM items i
                    WHERE i.content_type = 'photo'
                      AND i.availability = 'available'
                      AND {where_sql}
                    ORDER BY (i.primary_date IS NULL) ASC, i.primary_date DESC, i.imported_at DESC
                    LIMIT 6
                    """,
                    params,
                ).fetchall()

            photo_ids = [r["id"] for r in photo_rows]
            photo_places: dict[str, str] = {}
            if photo_ids:
                ph = ",".join("?" for _ in photo_ids)
                for lr in conn.execute(
                    f"""
                    SELECT item_id, city, country, place_label
                    FROM item_locations
                    WHERE item_id IN ({ph})
                    """,
                    photo_ids,
                ).fetchall():
                    if lr["item_id"] not in photo_places:
                        lbl = lr["city"] or lr["place_label"] or lr["country"] or ""
                        if lbl:
                            photo_places[lr["item_id"]] = str(lbl)

            photo_highlights = []
            for r in photo_rows:
                pd = r["primary_date"] or ""
                yr = int(pd[:4]) if len(pd) >= 4 and pd[:4].isdigit() else None
                photo_highlights.append(
                    {
                        "id": r["id"],
                        "title": r["title"],
                        "primary_date": r["primary_date"],
                        "year": yr,
                        "source_platform": r["source_platform"] or "",
                        "place": photo_places.get(r["id"], ""),
                    }
                )

        return {
            "kpis": {
                "total_items": int(row["total_items"] or 0),
                "total_words": int(row["total_words"] or 0),
                "total_bytes": int(row["total_bytes"] or 0),
                "dated_items": int(row["dated_items"] or 0),
                "min_year": int(row["min_year"]) if row["min_year"] is not None else None,
                "max_year": int(row["max_year"]) if row["max_year"] is not None else None,
                "sources_count": sources_count,
                "countries_count": int(geo_row["countries_count"] or 0),
                "cities_count": int(geo_row["cities_count"] or 0),
                "geotagged_items": int(geo_row["geotagged_items"] or 0),
                "duplicate_groups": int(dup_row["dup_groups"] or 0),
                "duplicate_files": int(dup_row["duplicate_files"] or 0),
                "missing_offline_count": int(row["missing_offline_count"] or 0),
                "unsupported_count": int(row["unsupported_count"] or 0),
                "unclassified_count": int(row["unclassified_count"] or 0),
            },
            "pillars": {
                "finance": {
                    "transactions": int(fin_row["tx_count"] or 0),
                    "accounts": int(fin_row["accounts_count"] or 0),
                    "platforms": int(fin_row["platforms_count"] or 0),
                    "min_year": int(fin_row["min_year"]) if fin_row["min_year"] is not None else None,
                    "max_year": int(fin_row["max_year"]) if fin_row["max_year"] is not None else None,
                },
                "health": {
                    "daily_days": int(health_daily_row["daily_days"] or 0),
                    "workouts": health_workouts_count,
                    "clinical_records": health_clinical_count,
                    "min_year": int(health_daily_row["min_year"]) if health_daily_row["min_year"] is not None else None,
                    "max_year": int(health_daily_row["max_year"]) if health_daily_row["max_year"] is not None else None,
                },
                "genealogy": {
                    "individuals": int(gen_ind_row["individuals_count"] or 0),
                    "families": gen_fam_count,
                    "places_count": int(gen_ind_row["birth_places"] or 0),
                    "has_dna": has_dna,
                },
                "travel": {
                    "countries_count": int(geo_row["countries_count"] or 0),
                    "cities_count": int(geo_row["cities_count"] or 0),
                    "geotagged_items": int(geo_row["geotagged_items"] or 0),
                    "location_points": loc_points_count,
                    "track_points": track_points_count,
                },
            },
            "top_domains": top_domains,
            "top_countries": top_countries,
            "top_people": top_people,
            "top_tags": top_tags,
            "content_types": content_types,
            "top_platforms": top_platforms,
            "timeline_sparkline": year_spark,
            "timeline_stacked": timeline_stacked,
            "curation_pulse": {
                "unreviewed_people_count": unreviewed_people_count,
                "unclassified_count": int(row["unclassified_count"] or 0),
                "duplicate_files": int(dup_row["duplicate_files"] or 0),
                "missing_offline_count": int(row["missing_offline_count"] or 0),
                "unsupported_count": int(row["unsupported_count"] or 0),
                "watched_sources_count": int(src_meta["watched_sources"] or 0),
                "total_sources_count": int(src_meta["total_sources"] or 0),
                "last_scan_at": src_meta["last_scan_at"],
            },
            "on_this_day": {
                "month_day": mm_dd,
                "total_count": int(otd_stats["total_count"] or 0),
                "distinct_years": int(otd_stats["distinct_years"] or 0),
                "items": otd_items,
                "family_events": otd_family_events,
            },
            "travel_pins": travel_pins,
            "photo_highlights": {
                "total_photos": total_photos,
                "mode": photo_mode,
                "items": photo_highlights,
            },
        }

    def timeline(
        self,
        *,
        granularity: str = "year",
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
    ) -> dict[str, Any]:
        """Viz 1: Life Timeline & Activity grouped by decade, year, or month."""
        where_sql, params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            year_from=year_from,
            year_to=year_to,
            country=country,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        with self.db.read() as conn:
            rows = conn.execute(
                f"""
                SELECT i.primary_date, i.content_type, COALESCE(i.word_count, 0) AS word_count
                FROM items i
                WHERE {where_sql}
                """,
                params,
            ).fetchall()

            # Optional multi-pillar counts per period (workouts & transactions)
            workouts_by_period: Counter[str] = Counter()
            tx_by_period: Counter[str] = Counter()
            if not (person_id or concept_id or country or tag):
                for wr in conn.execute(
                    """
                    SELECT date_day, COUNT(*) AS cnt
                    FROM health_workouts
                    WHERE date_day IS NOT NULL AND length(date_day) >= 7
                    GROUP BY substr(date_day, 1, 7)
                    """
                ).fetchall():
                    d = str(wr["date_day"])
                    if len(d) >= 4 and d[:4].isdigit():
                        yr = int(d[:4])
                        if year_from is not None and yr < year_from:
                            continue
                        if year_to is not None and yr > year_to:
                            continue
                        p_key = f"{(yr // 10) * 10}s" if granularity == "decade" else (d[:7] if granularity == "month" else str(yr))
                        workouts_by_period[p_key] += int(wr["cnt"])

                for fr in conn.execute(
                    """
                    SELECT tx_year, tx_month, COUNT(*) AS cnt
                    FROM financial_transactions
                    WHERE is_transfer = 0 AND tx_year BETWEEN 1800 AND 2100
                    GROUP BY tx_year, tx_month
                    """
                ).fetchall():
                    yr = int(fr["tx_year"])
                    if year_from is not None and yr < year_from:
                        continue
                    if year_to is not None and yr > year_to:
                        continue
                    mo = str(int(fr["tx_month"])).zfill(2)
                    p_key = f"{(yr // 10) * 10}s" if granularity == "decade" else (f"{yr}-{mo}" if granularity == "month" else str(yr))
                    tx_by_period[p_key] += int(fr["cnt"])

            # Key family/life milestones across the visible span
            milestones: list[dict[str, Any]] = []
            for g in conn.execute(
                """
                SELECT gi.id, gi.display_name, gi.given_name, gi.surname, gi.married_surname,
                       gi.kinship_label, gi.person_id,
                       COALESCE(NULLIF(gi.birth_date, ''), NULLIF(p.birth_date, '')) AS eff_birth_date,
                       gi.death_date
                FROM genealogy_individuals gi
                LEFT JOIN people p ON p.id = gi.person_id
                """
            ).fetchall():
                given = (g["given_name"] or "").strip()
                surn = (g["surname"] or "").strip()
                married = (g["married_surname"] or "").strip()
                card_name = (
                    f"{given} {married}".strip()
                    if given and married and married.lower() != surn.lower()
                    else (g["display_name"] or "").strip()
                )
                kin = (g["kinship_label"] or "").strip()
                # Focus on immediate/close family or self so milestones stay high-signal
                is_close = any(
                    k in kin.lower()
                    for k in ("self", "spouse", "wife", "husband", "mother", "father", "parent", "son", "daughter", "child", "brother", "sister", "sibling")
                )
                if not is_close:
                    continue
                for ev_type, raw_d in (("birth", g["eff_birth_date"]), ("death", g["death_date"])):
                    s = (raw_d or "").strip()
                    if len(s) >= 4 and s[:4].isdigit():
                        yr = int(s[:4])
                        if (year_from is not None and yr < year_from) or (year_to is not None and yr > year_to):
                            continue
                        milestones.append(
                            {
                                "year": yr,
                                "date": s[:10] if len(s) >= 10 else str(yr),
                                "event_type": ev_type,
                                "label": f"{card_name} ({kin})" if kin else card_name,
                                "individual_id": g["id"],
                                "person_id": g["person_id"],
                            }
                        )
            milestones.sort(key=lambda m: (m["year"], m["date"], m["label"]))

        buckets: dict[str, dict[str, Any]] = {}
        undated_count = 0
        dated_count = 0

        for r in rows:
            pdate = r["primary_date"]
            ctype = r["content_type"] or "other"
            wcnt = int(r["word_count"] or 0)
            if not pdate or len(pdate) < 4 or not pdate[:4].isdigit():
                undated_count += 1
                continue
            yr = int(pdate[:4])
            if yr < 1800 or yr > 2100:
                undated_count += 1
                continue

            dated_count += 1
            if granularity == "decade":
                dec = (yr // 10) * 10
                period = f"{dec}s"
                y_start, y_end = dec, dec + 9
            elif granularity == "month":
                mo = pdate[5:7] if len(pdate) >= 7 and pdate[5:7].isdigit() else "01"
                period = f"{yr}-{mo}"
                y_start, y_end = yr, yr
            else:
                period = str(yr)
                y_start, y_end = yr, yr

            entry = buckets.get(period)
            if entry is None:
                entry = {
                    "period": period,
                    "year_from": y_start,
                    "year_to": y_end,
                    "total": 0,
                    "words": 0,
                    "workouts_count": workouts_by_period.get(period, 0),
                    "transactions_count": tx_by_period.get(period, 0),
                    **{b: 0 for b in TIMELINE_BUCKETS},
                }
                buckets[period] = entry
            bkey = _timeline_bucket(ctype)
            entry[bkey] += 1
            entry["total"] += 1
            entry["words"] += wcnt

        series = [buckets[k] for k in sorted(buckets.keys())]
        # Filter milestones to the actual archive year range if no explicit year_from/year_to
        if series and year_from is None and year_to is None:
            min_s_yr = series[0]["year_from"]
            max_s_yr = series[-1]["year_to"]
            milestones = [m for m in milestones if min_s_yr <= m["year"] <= max_s_yr]

        return {
            "granularity": granularity,
            "dated_items": dated_count,
            "undated_items": undated_count,
            "series": series,
            "milestones": milestones[:40],
        }

    def timeline_gap_explain(
        self,
        *,
        year: int,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
    ) -> dict[str, Any]:
        """Explain why a given year is quiet or empty by checking active filters, source/platform date boundaries, offline sources, and extraction/undated issues."""
        where_sql, params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            country=country,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        yr_str = str(year)
        prev_str = str(year - 1)
        next_str = str(year + 1)

        with self.db.read() as conn:
            # 1. Filtered vs unfiltered counts for target year & neighbors
            filtered_count = int(
                conn.execute(
                    f"""
                    SELECT COUNT(*) FROM items i
                    WHERE {where_sql}
                      AND i.primary_date IS NOT NULL
                      AND substr(i.primary_date, 1, 4) = ?
                    """,
                    [*params, yr_str],
                ).fetchone()[0]
            )

            unfiltered_count = int(
                conn.execute(
                    """
                    SELECT COUNT(*) FROM items
                    WHERE primary_date IS NOT NULL
                      AND substr(primary_date, 1, 4) = ?
                    """,
                    (yr_str,),
                ).fetchone()[0]
            )

            prev_count = int(
                conn.execute(
                    f"""
                    SELECT COUNT(*) FROM items i
                    WHERE {where_sql}
                      AND i.primary_date IS NOT NULL
                      AND substr(i.primary_date, 1, 4) = ?
                    """,
                    [*params, prev_str],
                ).fetchone()[0]
            )
            next_count = int(
                conn.execute(
                    f"""
                    SELECT COUNT(*) FROM items i
                    WHERE {where_sql}
                      AND i.primary_date IS NOT NULL
                      AND substr(i.primary_date, 1, 4) = ?
                    """,
                    [*params, next_str],
                ).fetchone()[0]
            )

            # Archive-wide yearly distribution for median & span
            yr_rows = conn.execute(
                """
                SELECT CAST(substr(primary_date, 1, 4) AS INTEGER) AS yr, COUNT(*) AS cnt
                FROM items
                WHERE primary_date IS NOT NULL
                  AND length(primary_date) >= 4
                  AND substr(primary_date, 1, 4) GLOB '[0-9][0-9][0-9][0-9]'
                GROUP BY yr
                HAVING yr BETWEEN 1800 AND 2100
                ORDER BY yr ASC
                """
            ).fetchall()
            yr_counts = sorted(int(r["cnt"]) for r in yr_rows)
            archive_median = yr_counts[len(yr_counts) // 2] if yr_counts else 0
            archive_min_year = int(yr_rows[0]["yr"]) if yr_rows else None
            archive_max_year = int(yr_rows[-1]["yr"]) if yr_rows else None

            # 2. Source-level date boundaries & status
            source_rows = conn.execute(
                """
                SELECT
                    s.id,
                    s.name,
                    s.root_path,
                    s.enabled,
                    s.last_scanned_at,
                    COUNT(i.id) AS total_items,
                    MIN(CASE
                        WHEN i.primary_date IS NOT NULL AND length(i.primary_date) >= 4
                             AND substr(i.primary_date, 1, 4) GLOB '[0-9][0-9][0-9][0-9]'
                             AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                        THEN CAST(substr(i.primary_date, 1, 4) AS INTEGER)
                    END) AS min_year,
                    MAX(CASE
                        WHEN i.primary_date IS NOT NULL AND length(i.primary_date) >= 4
                             AND substr(i.primary_date, 1, 4) GLOB '[0-9][0-9][0-9][0-9]'
                             AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                        THEN CAST(substr(i.primary_date, 1, 4) AS INTEGER)
                    END) AS max_year,
                    SUM(CASE WHEN i.primary_date IS NOT NULL AND substr(i.primary_date, 1, 4) = ? THEN 1 ELSE 0 END) AS year_items
                FROM sources s
                LEFT JOIN items i ON i.source_id = s.id
                GROUP BY s.id
                ORDER BY s.enabled DESC, total_items DESC, s.name ASC
                """,
                (yr_str,),
            ).fetchall()

            sources_summary: list[dict[str, Any]] = []
            disabled_sources = 0
            unscanned_sources = 0
            for sr in source_rows:
                enabled = bool(sr["enabled"])
                last_scanned = sr["last_scanned_at"]
                total_i = int(sr["total_items"] or 0)
                min_y = int(sr["min_year"]) if sr["min_year"] is not None else None
                max_y = int(sr["max_year"]) if sr["max_year"] is not None else None
                yr_i = int(sr["year_items"] or 0)
                if not enabled:
                    disabled_sources += 1
                    st = "disabled"
                elif not last_scanned:
                    unscanned_sources += 1
                    st = "unscanned"
                elif total_i == 0 or min_y is None or max_y is None:
                    st = "empty"
                elif min_y > year:
                    st = "starts_after"
                elif max_y < year:
                    st = "ended_before"
                elif yr_i == 0:
                    st = "mid_span_gap"
                else:
                    st = "active"
                sources_summary.append(
                    {
                        "source_id": sr["id"],
                        "name": sr["name"],
                        "root_path": sr["root_path"],
                        "enabled": enabled,
                        "last_scanned_at": last_scanned,
                        "total_items": total_i,
                        "min_year": min_y,
                        "max_year": max_y,
                        "year_items": yr_i,
                        "status": st,
                    }
                )

            # 3. Platform-level date boundaries (critical when many exports live under 1 root source)
            plat_rows = conn.execute(
                """
                SELECT
                    COALESCE(source_platform, 'local_file') AS source_platform,
                    COUNT(*) AS total_items,
                    MIN(CASE
                        WHEN primary_date IS NOT NULL AND length(primary_date) >= 4
                             AND substr(primary_date, 1, 4) GLOB '[0-9][0-9][0-9][0-9]'
                             AND CAST(substr(primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                        THEN CAST(substr(primary_date, 1, 4) AS INTEGER)
                    END) AS min_year,
                    MAX(CASE
                        WHEN primary_date IS NOT NULL AND length(primary_date) >= 4
                             AND substr(primary_date, 1, 4) GLOB '[0-9][0-9][0-9][0-9]'
                             AND CAST(substr(primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                        THEN CAST(substr(primary_date, 1, 4) AS INTEGER)
                    END) AS max_year,
                    SUM(CASE WHEN primary_date IS NOT NULL AND substr(primary_date, 1, 4) = ? THEN 1 ELSE 0 END) AS year_items
                FROM items
                GROUP BY COALESCE(source_platform, 'local_file')
                HAVING total_items > 0
                """,
                (yr_str,),
            ).fetchall()

            platforms_summary: list[dict[str, Any]] = []
            for pr in plat_rows:
                min_y = int(pr["min_year"]) if pr["min_year"] is not None else None
                max_y = int(pr["max_year"]) if pr["max_year"] is not None else None
                yr_i = int(pr["year_items"] or 0)
                if min_y is None or max_y is None:
                    continue
                if min_y > year:
                    st = "starts_after"
                elif max_y < year:
                    st = "ended_before"
                elif yr_i == 0:
                    st = "mid_span_gap"
                else:
                    st = "active"
                platforms_summary.append(
                    {
                        "source_platform": pr["source_platform"],
                        "total_items": int(pr["total_items"]),
                        "min_year": min_y,
                        "max_year": max_y,
                        "year_items": yr_i,
                        "status": st,
                    }
                )
            _plat_rank = {"mid_span_gap": 0, "starts_after": 1, "ended_before": 2, "active": 3}
            platforms_summary.sort(key=lambda x: (_plat_rank.get(x["status"], 9), -x["total_items"]))

            # 4. Offline / missing items
            offline_total = int(
                conn.execute("SELECT COUNT(*) FROM items WHERE availability IN ('missing', 'offline')").fetchone()[0]
            )
            offline_in_year = int(
                conn.execute(
                    """
                    SELECT COUNT(*) FROM items
                    WHERE availability IN ('missing', 'offline')
                      AND primary_date IS NOT NULL AND substr(primary_date, 1, 4) = ?
                    """,
                    (yr_str,),
                ).fetchone()[0]
            )

            # 5. Extraction failures & undated leads mentioning this year
            failed_in_year = int(
                conn.execute(
                    """
                    SELECT COUNT(*) FROM items
                    WHERE extraction_status = 'failed'
                      AND primary_date IS NOT NULL AND substr(primary_date, 1, 4) = ?
                    """,
                    (yr_str,),
                ).fetchone()[0]
            )
            partial_in_year = int(
                conn.execute(
                    """
                    SELECT COUNT(*) FROM items
                    WHERE extraction_status IN ('partial', 'unsupported', 'metadata_only')
                      AND primary_date IS NOT NULL AND substr(primary_date, 1, 4) = ?
                    """,
                    (yr_str,),
                ).fetchone()[0]
            )
            total_failed = int(
                conn.execute("SELECT COUNT(*) FROM items WHERE extraction_status = 'failed'").fetchone()[0]
            )
            total_undated = int(
                conn.execute(
                    "SELECT COUNT(*) FROM items WHERE primary_date IS NULL OR length(primary_date) < 4"
                ).fetchone()[0]
            )
            undated_or_failed_mentioning_year = int(
                conn.execute(
                    """
                    SELECT COUNT(*) FROM items
                    WHERE (primary_date IS NULL OR length(primary_date) < 4 OR extraction_status IN ('failed', 'unsupported'))
                      AND (canonical_path LIKE ? OR title LIKE ?)
                    """,
                    (f"%{yr_str}%", f"%{yr_str}%"),
                ).fetchone()[0]
            )

        # 6. Synthesize prioritized, actionable reasons
        _plat_pretty_map = {
            "sms": "SMS",
            "icq": "ICQ",
            "aim": "AIM",
            "irc": "IRC",
            "twitter": "Twitter / X",
            "google_timeline": "Google Timeline",
            "google_voice": "Google Voice",
            "google_contacts": "Google Contacts",
            "local_file": "Local Files",
            "outlook": "Outlook",
            "linkedin": "LinkedIn",
            "facebook": "Facebook",
            "instagram": "Instagram",
            "wordpress": "WordPress",
            "whatsapp": "WhatsApp",
            "oura": "Oura",
            "fitbit": "Fitbit",
            "garmin": "Garmin",
            "strava": "Strava",
            "quicken": "Quicken",
            "mint": "Mint",
            "schwab": "Schwab",
            "ssa": "Social Security (SSA)",
        }

        def _pretty_plat(slug: str) -> str:
            key = (slug or "").strip().lower()
            if key in _plat_pretty_map:
                return _plat_pretty_map[key]
            return key.replace("_", " ").replace("-", " ").title() or "Unknown"

        reasons: list[dict[str, Any]] = []
        active_filter_hiding = max(0, unfiltered_count - filtered_count)
        if active_filter_hiding > 0:
            reasons.append(
                {
                    "code": "active_filters",
                    "severity": "warning",
                    "title": f"Active filters hide {active_filter_hiding:,} items from {year}",
                    "detail": (
                        f"Your archive actually has {unfiltered_count:,} dated items in {year}, "
                        f"but the current filter scope narrows this view to {filtered_count:,}."
                    ),
                    "action_kind": "clear_filters",
                }
            )

        mid_span_plats = [p for p in platforms_summary if p["status"] == "mid_span_gap"]
        if mid_span_plats:
            names = ", ".join(_pretty_plat(p["source_platform"]) for p in mid_span_plats[:4])
            extra = f" (+{len(mid_span_plats) - 4} more)" if len(mid_span_plats) > 4 else ""
            reasons.append(
                {
                    "code": "platform_mid_span_gap",
                    "severity": "lead",
                    "title": f"{len(mid_span_plats)} platform(s) span across {year} with 0 items in {year}",
                    "detail": (
                        f"Platforms with data both before and after {year} but nothing in {year}: "
                        f"{names}{extra}. Check for a missing backup folder or partial export."
                    ),
                    "action_kind": "open_sources",
                }
            )

        starts_after_plats = [p for p in platforms_summary if p["status"] == "starts_after"]
        if starts_after_plats:
            earliest_after = min(starts_after_plats, key=lambda p: p["min_year"] or 9999)
            reasons.append(
                {
                    "code": "platform_starts_after",
                    "severity": "info",
                    "title": f"{len(starts_after_plats)} imported platform(s) begin after {year}",
                    "detail": (
                        f"For example, {_pretty_plat(earliest_after['source_platform'])} starts in {earliest_after['min_year']} "
                        f"({earliest_after['total_items']:,} items). Earlier exports from those platforms are not indexed."
                    ),
                    "action_kind": "open_sources",
                }
            )

        ended_before_plats = [p for p in platforms_summary if p["status"] == "ended_before"]
        if ended_before_plats:
            latest_before = max(ended_before_plats, key=lambda p: p["max_year"] or 0)
            reasons.append(
                {
                    "code": "platform_ended_before",
                    "severity": "info",
                    "title": f"{len(ended_before_plats)} imported platform(s) ended before {year}",
                    "detail": (
                        f"For example, {_pretty_plat(latest_before['source_platform'])} ends in {latest_before['max_year']} "
                        f"({latest_before['total_items']:,} items)."
                    ),
                    "action_kind": None,
                }
            )

        if undated_or_failed_mentioning_year > 0:
            reasons.append(
                {
                    "code": "undated_or_failed_path_match",
                    "severity": "lead",
                    "title": f"{undated_or_failed_mentioning_year:,} undated or failed item(s) mention '{year}' in their path or title",
                    "detail": (
                        "These files lack a parsed event date or failed extraction, so they do not appear on the yearly chart."
                    ),
                    "action_kind": "search_year_text",
                }
            )

        if disabled_sources > 0 or unscanned_sources > 0 or offline_total > 0:
            parts = []
            if disabled_sources:
                parts.append(f"{disabled_sources} disabled source(s)")
            if unscanned_sources:
                parts.append(f"{unscanned_sources} never-scanned source(s)")
            if offline_total:
                parts.append(f"{offline_total:,} offline/missing item(s)")
            reasons.append(
                {
                    "code": "offline_or_unscanned",
                    "severity": "warning",
                    "title": "Offline, disabled, or unscanned sources detected",
                    "detail": f"Found {', '.join(parts)}. Reconnecting drives or running a scan may fill gaps in {year}.",
                    "action_kind": "open_sources",
                }
            )

        if failed_in_year > 0 or total_failed > 0:
            reasons.append(
                {
                    "code": "extraction_failures",
                    "severity": "warning",
                    "title": (
                        f"{failed_in_year:,} extraction failure(s) in {year}"
                        if failed_in_year > 0
                        else f"{total_failed:,} failed extraction(s) across the archive"
                    ),
                    "detail": (
                        f"There are also {total_undated:,} undated items archive-wide that cannot be placed on a year bar."
                    ),
                    "action_kind": "open_sources",
                }
            )

        if not reasons:
            reasons.append(
                {
                    "code": "genuinely_quiet",
                    "severity": "info",
                    "title": f"No missing-source or extraction anomalies detected for {year}",
                    "detail": (
                        f"All configured sources are enabled and scanned. {year} appears genuinely quieter "
                        f"({filtered_count:,} items vs. archive median of {archive_median:,}/yr), or its records live outside your currently linked folders."
                    ),
                    "action_kind": "open_sources",
                }
            )

        return {
            "year": year,
            "filtered_count": filtered_count,
            "unfiltered_count": unfiltered_count,
            "active_filter_hiding_count": active_filter_hiding,
            "archive_median_per_year": archive_median,
            "archive_min_year": archive_min_year,
            "archive_max_year": archive_max_year,
            "prev_year": {"year": year - 1, "count": prev_count},
            "next_year": {"year": year + 1, "count": next_count},
            "sources_summary": sources_summary,
            "platforms_summary": platforms_summary[:18],
            "offline_or_missing": {
                "total_items": offline_total,
                "year_items": offline_in_year,
                "disabled_sources": disabled_sources,
                "unscanned_sources": unscanned_sources,
            },
            "extraction_issues": {
                "failed_in_year": failed_in_year,
                "partial_or_unsupported_in_year": partial_in_year,
                "total_failed_archive": total_failed,
                "total_undated_archive": total_undated,
                "undated_or_failed_mentioning_year": undated_or_failed_mentioning_year,
            },
            "reasons": reasons,
        }

    def timeline_year_review(
        self,
        *,
        year: int,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
    ) -> dict[str, Any]:
        """Rich Year-in-Review dossier for a single year: monthly breakdown, top people/places/tags, photos, health, finance, family."""
        where_sql, params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            country=country,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        y_start = f"{year}-01-01"
        y_end = f"{year}-12-31"
        yr_str = str(year)

        with self.db.read() as conn:
            # 1. Monthly stacked counts + totals
            month_buckets: dict[int, dict[str, Any]] = {
                m: {
                    "month": m,
                    "period": f"{year}-{str(m).zfill(2)}",
                    "total": 0,
                    "words": 0,
                    **{b: 0 for b in TIMELINE_BUCKETS},
                }
                for m in range(1, 13)
            }
            total_items = 0
            total_words = 0
            active_days: set[str] = set()

            for r in conn.execute(
                f"""
                SELECT i.primary_date, i.content_type, COALESCE(i.word_count, 0) AS word_count
                FROM items i
                WHERE {where_sql}
                  AND i.primary_date IS NOT NULL
                  AND substr(i.primary_date, 1, 4) = ?
                """,
                [*params, yr_str],
            ).fetchall():
                pd = str(r["primary_date"])
                total_items += 1
                total_words += int(r["word_count"] or 0)
                if len(pd) >= 10:
                    active_days.add(pd[:10])
                mo = int(pd[5:7]) if len(pd) >= 7 and pd[5:7].isdigit() and 1 <= int(pd[5:7]) <= 12 else 1
                mb = month_buckets[mo]
                mb[_timeline_bucket(r["content_type"] or "other")] += 1
                mb["total"] += 1
                mb["words"] += int(r["word_count"] or 0)

            # 2. Top People in this year (canonical, excluding primary user)
            top_people = [
                {"person_id": r["person_id"], "display_name": r["display_name"], "count": int(r["cnt"])}
                for r in conn.execute(
                    f"""
                    SELECT p.id AS person_id, p.display_name, COUNT(DISTINCT ip.item_id) AS cnt
                    FROM item_people ip
                    JOIN people p ON p.id = ip.person_id
                    JOIN items i ON i.id = ip.item_id
                    WHERE p.status = 'active'
                      AND COALESCE(p.is_primary_user, 0) = 0
                      AND i.primary_date IS NOT NULL
                      AND substr(i.primary_date, 1, 4) = ?
                      AND {where_sql}
                    GROUP BY p.id
                    ORDER BY cnt DESC, lower(p.display_name) ASC
                    LIMIT 6
                    """,
                    [yr_str, *params],
                ).fetchall()
            ]

            # 3. Top Places in this year
            top_places = [
                {
                    "city": r["city"] or "",
                    "country": r["country"] or "",
                    "label": ", ".join(x for x in (r["city"], r["country"]) if x),
                    "count": int(r["cnt"]),
                }
                for r in conn.execute(
                    f"""
                    SELECT l.city, l.country, COUNT(*) AS cnt
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE (COALESCE(l.city, '') != '' OR COALESCE(l.country, '') != '')
                      AND substr(COALESCE(l.date_day, l.visited_at, i.primary_date), 1, 4) = ?
                      AND {where_sql}
                    GROUP BY COALESCE(l.city, ''), COALESCE(l.country, '')
                    ORDER BY cnt DESC
                    LIMIT 6
                    """,
                    [yr_str, *params],
                ).fetchall()
            ]

            # 4. Top Tags in this year
            top_tags = [
                {"concept_id": r["concept_id"], "label": r["label"], "count": int(r["cnt"])}
                for r in conn.execute(
                    f"""
                    SELECT c.id AS concept_id, c.pref_label AS label, COUNT(DISTINCT ic.item_id) AS cnt
                    FROM item_concepts ic
                    JOIN concepts c ON c.id = ic.concept_id
                    JOIN items i ON i.id = ic.item_id
                    WHERE c.status IN ('canonical', 'unreviewed')
                      AND i.primary_date IS NOT NULL
                      AND substr(i.primary_date, 1, 4) = ?
                      AND {where_sql}
                    GROUP BY c.id
                    ORDER BY cnt DESC, lower(c.pref_label) ASC
                    LIMIT 6
                    """,
                    [yr_str, *params],
                ).fetchall()
            ]

            # 5. Photo Highlights from this year (up to 6 evenly spread / most recent)
            photo_rows = conn.execute(
                f"""
                SELECT i.id, i.title, i.primary_date,
                       (SELECT COALESCE(NULLIF(l.city, ''), NULLIF(l.place_label, ''), NULLIF(l.country, ''))
                        FROM item_locations l WHERE l.item_id = i.id LIMIT 1) AS place
                FROM items i
                WHERE i.content_type = 'photo'
                  AND i.availability = 'available'
                  AND i.primary_date IS NOT NULL
                  AND substr(i.primary_date, 1, 4) = ?
                  AND {where_sql}
                ORDER BY i.primary_date DESC
                LIMIT 6
                """,
                [yr_str, *params],
            ).fetchall()
            photo_highlights = [
                {
                    "id": r["id"],
                    "title": r["title"],
                    "primary_date": r["primary_date"],
                    "place": r["place"] or "",
                }
                for r in photo_rows
            ]

            # 6. Health Summary for this year
            h_row = conn.execute(
                """
                SELECT
                    COUNT(DISTINCT date_day) AS active_days,
                    AVG(steps) AS avg_steps,
                    AVG(sleep_total_min) AS avg_sleep_min,
                    AVG(rhr_bpm) AS avg_rhr
                FROM health_daily_metrics
                WHERE year = ?
                """,
                (year,),
            ).fetchone()
            h_workouts = int(
                conn.execute(
                    "SELECT COUNT(*) FROM health_workouts WHERE date_day BETWEEN ? AND ?",
                    (y_start, y_end),
                ).fetchone()[0]
                or 0
            )
            h_clinical = int(
                conn.execute(
                    "SELECT COUNT(*) FROM health_clinical_records WHERE year = ?",
                    (year,),
                ).fetchone()[0]
                or 0
            )
            health_summary = None
            if (h_row and int(h_row["active_days"] or 0) > 0) or h_workouts > 0 or h_clinical > 0:
                health_summary = {
                    "active_days": int(h_row["active_days"] or 0) if h_row else 0,
                    "avg_steps": round(float(h_row["avg_steps"])) if h_row and h_row["avg_steps"] is not None else None,
                    "avg_sleep_min": round(float(h_row["avg_sleep_min"]), 1) if h_row and h_row["avg_sleep_min"] is not None else None,
                    "avg_rhr": round(float(h_row["avg_rhr"])) if h_row and h_row["avg_rhr"] is not None else None,
                    "workouts_count": h_workouts,
                    "clinical_count": h_clinical,
                }

            # 7. Finance Summary for this year
            f_row = conn.execute(
                """
                SELECT
                    COUNT(*) AS tx_count,
                    COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0) AS total_spend,
                    COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS total_income
                FROM financial_transactions
                WHERE is_transfer = 0 AND tx_year = ?
                """,
                (year,),
            ).fetchone()
            finance_summary = None
            if f_row and int(f_row["tx_count"] or 0) > 0:
                finance_summary = {
                    "transactions_count": int(f_row["tx_count"]),
                    "total_spend": round(float(f_row["total_spend"] or 0.0), 2),
                    "total_income": round(float(f_row["total_income"] or 0.0), 2),
                }

            # 8. Exact-year Family Milestones
            family_events: list[dict[str, Any]] = []
            for g in conn.execute(
                """
                SELECT gi.id, gi.display_name, gi.given_name, gi.surname, gi.married_surname,
                       gi.kinship_label, gi.person_id,
                       COALESCE(NULLIF(gi.birth_date, ''), NULLIF(p.birth_date, '')) AS eff_birth_date,
                       COALESCE(NULLIF(gi.birth_place, ''), NULLIF(p.birth_place, '')) AS eff_birth_place,
                       gi.death_date, gi.death_place
                FROM genealogy_individuals gi
                LEFT JOIN people p ON p.id = gi.person_id
                WHERE substr(COALESCE(NULLIF(gi.birth_date, ''), NULLIF(p.birth_date, '')), 1, 4) = ?
                   OR substr(gi.death_date, 1, 4) = ?
                """,
                (yr_str, yr_str),
            ).fetchall():
                given = (g["given_name"] or "").strip()
                surn = (g["surname"] or "").strip()
                married = (g["married_surname"] or "").strip()
                card_name = (
                    f"{given} {married}".strip()
                    if given and married and married.lower() != surn.lower()
                    else (g["display_name"] or "").strip()
                )
                if (g["eff_birth_date"] or "").startswith(yr_str):
                    family_events.append(
                        {
                            "id": f"ybirt_{g['id']}",
                            "event_type": "birth",
                            "display_name": card_name,
                            "kinship_label": g["kinship_label"] or "Family",
                            "date": (g["eff_birth_date"] or "")[:10],
                            "place": g["eff_birth_place"] or "",
                            "individual_id": g["id"],
                            "person_id": g["person_id"],
                        }
                    )
                if (g["death_date"] or "").startswith(yr_str):
                    family_events.append(
                        {
                            "id": f"ydeat_{g['id']}",
                            "event_type": "death",
                            "display_name": card_name,
                            "kinship_label": g["kinship_label"] or "Family",
                            "date": (g["death_date"] or "")[:10],
                            "place": g["death_place"] or "",
                            "individual_id": g["id"],
                            "person_id": g["person_id"],
                        }
                    )

            for fam in conn.execute(
                """
                SELECT f.id, f.marriage_date, f.marriage_place,
                       h.display_name AS husband_name, w.display_name AS wife_name
                FROM genealogy_families f
                LEFT JOIN genealogy_individuals h ON h.item_id = f.item_id AND h.xref = f.husband_xref
                LEFT JOIN genealogy_individuals w ON w.item_id = f.item_id AND w.xref = f.wife_xref
                WHERE f.marriage_date IS NOT NULL AND substr(f.marriage_date, 1, 4) = ?
                """,
                (yr_str,),
            ).fetchall():
                couple = " & ".join(n for n in (fam["husband_name"], fam["wife_name"]) if n) or "Family Marriage"
                family_events.append(
                    {
                        "id": f"ymarr_{fam['id']}",
                        "event_type": "marriage",
                        "display_name": couple,
                        "kinship_label": "Marriage",
                        "date": str(fam["marriage_date"])[:10],
                        "place": fam["marriage_place"] or "",
                        "individual_id": None,
                        "person_id": None,
                    }
                )
            family_events.sort(key=lambda e: (e["date"], e["display_name"].lower()))

        return {
            "year": year,
            "total_items": total_items,
            "total_words": total_words,
            "active_days_count": len(active_days),
            "monthly_series": [month_buckets[m] for m in range(1, 13)],
            "top_people": top_people,
            "top_places": top_places,
            "top_tags": top_tags,
            "photo_highlights": photo_highlights,
            "health": health_summary,
            "finance": finance_summary,
            "family_events": family_events,
        }

    def timeline_on_this_day(
        self,
        *,
        month_day: str | None = None,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        limit_per_year: int = 12,
    ) -> dict[str, Any]:
        """Dedicated multi-year 'On This Day' explorer grouped by year for a given MM-DD."""
        mm_dd = month_day or datetime.now().strftime("%m-%d")
        where_sql, params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            country=country,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        exclude_finance_sql = (
            ""
            if (domain or "").strip().lower() == "finance" or (content_type or "").strip().lower() == "financial_record"
            else "AND i.content_type != 'financial_record'"
        )

        with self.db.read() as conn:
            rows = conn.execute(
                f"""
                SELECT
                    i.id, i.title, i.content_type, i.source_platform, i.domain,
                    i.primary_date, i.extension, i.availability, i.word_count,
                    CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr,
                    (SELECT COALESCE(NULLIF(l.city, ''), NULLIF(l.place_label, ''), NULLIF(l.country, ''))
                     FROM item_locations l WHERE l.item_id = i.id LIMIT 1) AS place
                FROM items i
                WHERE i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 10
                  AND substr(i.primary_date, 6, 5) = ?
                  AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                  AND i.content_type != 'location_history'
                  {exclude_finance_sql}
                  AND {where_sql}
                ORDER BY
                    yr DESC,
                    CASE
                        WHEN i.content_type = 'photo' THEN 0
                        WHEN i.content_type IN ('blog_post', 'note', 'document') THEN 1
                        WHEN i.content_type = 'social_post' THEN 2
                        WHEN i.content_type IN ('email', 'chat_log', 'sms_log', 'call_log', 'voicemail') THEN 3
                        ELSE 4
                    END ASC,
                    i.primary_date ASC
                LIMIT 600
                """,
                [mm_dd, *params],
            ).fetchall()

            total_items = len(rows)
            by_year: dict[int, list[dict[str, Any]]] = defaultdict(list)
            year_total_counts: Counter[int] = Counter()
            year_places: dict[int, list[str]] = defaultdict(list)
            picked_item_ids: list[str] = []

            for r in rows:
                yr = int(r["yr"])
                year_total_counts[yr] += 1
                place = (r["place"] or "").strip()
                if place and place not in year_places[yr] and len(year_places[yr]) < 4:
                    year_places[yr].append(place)
                if len(by_year[yr]) >= limit_per_year:
                    continue
                ext = str(r["extension"] or "").lower()
                has_thumb = (r["content_type"] == "photo" or ext in _PHOTO_EXTS) and r["availability"] == "available"
                item_obj = {
                    "id": r["id"],
                    "title": r["title"],
                    "content_type": r["content_type"],
                    "source_platform": r["source_platform"] or "",
                    "domain": r["domain"],
                    "primary_date": r["primary_date"],
                    "year": yr,
                    "has_thumbnail": has_thumb,
                    "word_count": int(r["word_count"] or 0),
                    "place": place,
                    "snippet": None,
                    "people": [],
                }
                by_year[yr].append(item_obj)
                picked_item_ids.append(r["id"])

            # Batch-fetch snippets and people for picked items
            snippets_map: dict[str, str] = {}
            people_map: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for offset in range(0, len(picked_item_ids), 400):
                batch = picked_item_ids[offset : offset + 400]
                ph = ",".join("?" for _ in batch)
                for cr in conn.execute(
                    f"SELECT item_id, substr(text, 1, 240) AS snippet FROM chunks WHERE chunk_index = 0 AND item_id IN ({ph})",
                    batch,
                ).fetchall():
                    cleaned = _clean_snippet(cr["snippet"], max_len=160)
                    if cleaned:
                        snippets_map[cr["item_id"]] = cleaned
                for pr in conn.execute(
                    f"""
                    SELECT ip.item_id, p.id AS person_id, p.display_name
                    FROM item_people ip
                    JOIN people p ON p.id = ip.person_id
                    WHERE p.status = 'active' AND COALESCE(p.is_primary_user, 0) = 0 AND ip.item_id IN ({ph})
                    ORDER BY lower(p.display_name) ASC
                    """,
                    batch,
                ).fetchall():
                    lst = people_map[pr["item_id"]]
                    if len(lst) < 4 and not any(x["person_id"] == pr["person_id"] for x in lst):
                        lst.append({"person_id": pr["person_id"], "display_name": pr["display_name"]})

            for items_list in by_year.values():
                for it in items_list:
                    if it["id"] in snippets_map and it["content_type"] not in ("photo", "video"):
                        it["snippet"] = snippets_map[it["id"]]
                    if it["id"] in people_map:
                        it["people"] = people_map[it["id"]]

            # Family birthdays, marriages & passings on this MM-DD
            family_events: list[dict[str, Any]] = []
            seen_fam: set[tuple[str, str]] = set()
            for g in conn.execute(
                """
                SELECT gi.id, gi.display_name, gi.given_name, gi.surname, gi.married_surname,
                       gi.kinship_label, gi.is_deceased, gi.person_id,
                       COALESCE(NULLIF(gi.birth_date, ''), NULLIF(p.birth_date, '')) AS eff_birth_date,
                       COALESCE(NULLIF(gi.birth_place, ''), NULLIF(p.birth_place, '')) AS eff_birth_place,
                       gi.death_date, gi.death_place
                FROM genealogy_individuals gi
                LEFT JOIN people p ON p.id = gi.person_id
                """
            ).fetchall():
                given = (g["given_name"] or "").strip()
                surn = (g["surname"] or "").strip()
                married = (g["married_surname"] or "").strip()
                card_name = (
                    f"{given} {married}".strip()
                    if given and married and married.lower() != surn.lower()
                    else (g["display_name"] or "").strip()
                )
                for ev_type, raw_d, raw_p in (
                    ("birth", g["eff_birth_date"], g["eff_birth_place"]),
                    ("death", g["death_date"], g["death_place"]),
                ):
                    s = (raw_d or "").strip()
                    matched = (len(s) >= 10 and s[5:10] == mm_dd) or (s.startswith("--") and len(s) >= 7 and s[2:7] == mm_dd)
                    if matched:
                        key = (ev_type, g["person_id"] or g["id"])
                        if key not in seen_fam:
                            seen_fam.add(key)
                            yr = int(s[:4]) if len(s) >= 4 and s[:4].isdigit() else None
                            family_events.append(
                                {
                                    "id": f"otd_{ev_type}_{g['id']}",
                                    "event_type": ev_type,
                                    "display_name": card_name,
                                    "kinship_label": g["kinship_label"] or "Family",
                                    "year": yr,
                                    "place": raw_p or "",
                                    "is_deceased": bool(g["is_deceased"]) or ev_type == "death",
                                    "individual_id": g["id"],
                                    "person_id": g["person_id"],
                                }
                            )

            for fam in conn.execute(
                """
                SELECT f.id, f.marriage_date, f.marriage_place,
                       h.display_name AS husband_name, w.display_name AS wife_name
                FROM genealogy_families f
                LEFT JOIN genealogy_individuals h ON h.item_id = f.item_id AND h.xref = f.husband_xref
                LEFT JOIN genealogy_individuals w ON w.item_id = f.item_id AND w.xref = f.wife_xref
                WHERE f.marriage_date IS NOT NULL AND length(f.marriage_date) >= 10 AND substr(f.marriage_date, 6, 5) = ?
                """,
                (mm_dd,),
            ).fetchall():
                couple = " & ".join(n for n in (fam["husband_name"], fam["wife_name"]) if n) or "Family Marriage"
                yr = int(str(fam["marriage_date"])[:4]) if str(fam["marriage_date"])[:4].isdigit() else None
                family_events.append(
                    {
                        "id": f"otd_marr_{fam['id']}",
                        "event_type": "marriage",
                        "display_name": couple,
                        "kinship_label": "Marriage",
                        "year": yr,
                        "place": fam["marriage_place"] or "",
                        "is_deceased": False,
                        "individual_id": None,
                        "person_id": None,
                    }
                )
            family_events.sort(key=lambda ev: (0 if ev["event_type"] == "birth" else 1 if ev["event_type"] == "marriage" else 2, -(ev["year"] or 0)))

        years_out = [
            {
                "year": yr,
                "date": f"{yr}-{mm_dd}",
                "total_count": year_total_counts[yr],
                "places": year_places[yr],
                "items": by_year[yr],
            }
            for yr in sorted(by_year.keys(), reverse=True)
        ]

        return {
            "month_day": mm_dd,
            "total_items": total_items,
            "distinct_years": len(years_out),
            "family_events": family_events,
            "years": years_out,
        }

    def map_facets(self) -> dict[str, Any]:
        """Return only domains, content types, platforms, countries, people, and tags that have >= 1 geolocated point."""
        with self.db.read() as conn:
            def _counts(sql: str) -> list[dict[str, Any]]:
                return [
                    {"value": r[0], "count": int(r[1])}
                    for r in conn.execute(sql).fetchall()
                    if r[0] is not None and str(r[0]) != ""
                ]

            people_rows = conn.execute(
                f"""
                SELECT p.id, p.display_name, COUNT(DISTINCT ip.item_id) AS cnt
                FROM item_people ip
                JOIN people p ON p.id = ip.person_id
                WHERE p.status != 'merged'
                  AND ip.item_id IN (
                      SELECT DISTINCT l.item_id
                      FROM item_locations l
                      JOIN items i ON i.id = l.item_id
                      WHERE {_EXCLUDE_GEOLOCATED_PARENT_SQL}
                  )
                GROUP BY p.id, p.display_name
                ORDER BY cnt DESC, p.display_name ASC
                LIMIT 100
                """
            ).fetchall()

            concept_rows = conn.execute(
                f"""
                SELECT c.id, c.pref_label, COUNT(DISTINCT ic.item_id) AS cnt
                FROM item_concepts ic
                JOIN concepts c ON c.id = ic.concept_id
                WHERE c.status != 'merged'
                  AND ic.item_id IN (
                      SELECT DISTINCT l.item_id
                      FROM item_locations l
                      JOIN items i ON i.id = l.item_id
                      WHERE {_EXCLUDE_GEOLOCATED_PARENT_SQL}
                  )
                GROUP BY c.id, c.pref_label
                ORDER BY cnt DESC, c.pref_label ASC
                LIMIT 100
                """
            ).fetchall()

            return {
                "domains": _counts(
                    f"""
                    SELECT i.domain, COUNT(*) AS cnt
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE {_EXCLUDE_GEOLOCATED_PARENT_SQL}
                    GROUP BY i.domain
                    ORDER BY cnt DESC, i.domain ASC
                    """
                ),
                "content_types": _counts(
                    f"""
                    SELECT i.content_type, COUNT(*) AS cnt
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE {_EXCLUDE_GEOLOCATED_PARENT_SQL}
                    GROUP BY i.content_type
                    ORDER BY cnt DESC, i.content_type ASC
                    """
                ),
                "source_platforms": _counts(
                    f"""
                    SELECT i.source_platform, COUNT(*) AS cnt
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE i.source_platform IS NOT NULL AND i.source_platform != ''
                      AND {_EXCLUDE_GEOLOCATED_PARENT_SQL}
                    GROUP BY i.source_platform
                    ORDER BY cnt DESC, i.source_platform ASC
                    """
                ),
                "countries": _counts(
                    f"""
                    SELECT l.country, COUNT(*) AS cnt
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE l.country IS NOT NULL AND l.country != ''
                      AND {_EXCLUDE_GEOLOCATED_PARENT_SQL}
                    GROUP BY l.country
                    ORDER BY cnt DESC, l.country ASC
                    LIMIT 100
                    """
                ),
                "people": [
                    {"id": str(r[0]), "label": str(r[1]), "count": int(r[2])}
                    for r in people_rows
                    if r[1]
                ],
                "concepts": [
                    {"id": str(r[0]), "label": str(r[1]), "count": int(r[2])}
                    for r in concept_rows
                    if r[1]
                ],
            }

    def travel_map(
        self,
        *,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        time_from: str | None = None,
        time_to: str | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        bbox: str | None = None,
    ) -> dict[str, Any]:
        """Viz 2: Clustered geographic pins + flights + mobility/yearly stats + country/region/city tables + media strip."""
        base_where, base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        if country:
            base_where = f"{base_where} AND lower(l.country) = lower(?)"
            base_params = [*base_params, country]
        base_where = f"{base_where} AND {_EXCLUDE_GEOLOCATED_PARENT_SQL}"
        parsed_bbox = _parse_bbox(bbox)
        d_from = date_from.strip()[:10] if date_from and date_from.strip() else None
        d_to = date_to.strip()[:10] if date_to and date_to.strip() else None
        t_from = time_from.strip()[:5] if time_from and time_from.strip() else None
        t_to = time_to.strip()[:5] if time_to and time_to.strip() else None

        with self.db.read() as conn:
            bound_row = conn.execute(
                f"""
                SELECT
                    MIN(CAST(substr(COALESCE(l.visited_at, i.primary_date), 1, 4) AS INTEGER)) AS min_yr,
                    MAX(CAST(substr(COALESCE(l.visited_at, i.primary_date), 1, 4) AS INTEGER)) AS max_yr,
                    MIN(COALESCE(l.date_day, CASE WHEN length(i.primary_date) >= 10 THEN substr(i.primary_date, 1, 10) END)) AS min_day,
                    MAX(COALESCE(l.date_day, CASE WHEN length(i.primary_date) >= 10 THEN substr(i.primary_date, 1, 10) END)) AS max_day
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE COALESCE(l.visited_at, i.primary_date) IS NOT NULL
                  AND length(COALESCE(l.visited_at, i.primary_date)) >= 4
                  AND {base_where}
                """,
                base_params,
            ).fetchone()

            track_count_row = conn.execute("SELECT COUNT(*) FROM location_track_points").fetchone()
            track_points_count = int(track_count_row[0]) if track_count_row else 0

            loc_clauses = [base_where]
            loc_params = list(base_params)
            if d_from:
                loc_clauses.append("COALESCE(l.date_day, substr(COALESCE(l.visited_at, i.primary_date), 1, 10)) >= ?")
                loc_params.append(d_from)
            if d_to:
                loc_clauses.append("COALESCE(l.date_day, substr(COALESCE(l.visited_at, i.primary_date), 1, 10)) <= ?")
                loc_params.append(d_to)
            if parsed_bbox:
                loc_clauses.append("l.latitude BETWEEN ? AND ? AND l.longitude BETWEEN ? AND ?")
                loc_params.extend([parsed_bbox[0], parsed_bbox[2], parsed_bbox[1], parsed_bbox[3]])

            loc_rows = conn.execute(
                f"""
                SELECT l.id, l.item_id, l.latitude, l.longitude, l.end_latitude, l.end_longitude,
                       l.country, l.region, l.city,
                       l.place_label, l.visited_at, l.visited_end_at, l.date_day, l.start_ts, l.end_ts,
                       l.location_kind, l.activity_type, l.distance_meters, l.metadata_json, l.source, l.verified,
                       i.title, i.primary_date, i.content_type, i.source_platform,
                       i.extension, i.availability
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE {' AND '.join(loc_clauses)}
                """,
                loc_params,
            ).fetchall()

        clusters: dict[tuple[Any, ...], dict[str, Any]] = {}
        country_items: dict[str, set[str]] = defaultdict(set)
        country_points: Counter[str] = Counter()
        country_days: dict[str, set[str]] = defaultdict(set)
        country_years: dict[str, set[int]] = defaultdict(set)
        country_coord_sums: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])

        region_items: dict[tuple[str, str], set[str]] = defaultdict(set)
        region_points: Counter[tuple[str, str]] = Counter()
        region_days: dict[tuple[str, str], set[str]] = defaultdict(set)
        region_years: dict[tuple[str, str], set[int]] = defaultdict(set)
        region_coord_sums: dict[tuple[str, str], list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])

        city_items: dict[tuple[str, str, str], set[str]] = defaultdict(set)
        city_points: Counter[tuple[str, str, str]] = Counter()
        city_days: dict[tuple[str, str, str], set[str]] = defaultdict(set)
        city_coords: dict[tuple[str, str, str], tuple[float, float]] = {}

        tracked_days: set[str] = set()
        total_distance_m = 0.0
        flights: list[dict[str, Any]] = []
        flights_km = 0.0
        photos_videos_items: set[str] = set()
        social_post_items: set[str] = set()
        media_items_map: dict[str, dict[str, Any]] = {}

        mobility_acc: dict[str, dict[str, float]] = defaultdict(lambda: {"trips": 0.0, "distance_m": 0.0, "duration_sec": 0.0})
        yearly_acc: dict[int, dict[str, Any]] = defaultdict(
            lambda: {
                "days": set(),
                "countries": set(),
                "cities": set(),
                "points": 0,
                "flights": 0,
                "distance_m": 0.0,
                "media_items": set(),
            }
        )
        venue_acc: dict[tuple[str, str, str], dict[str, Any]] = {}
        source_acc: dict[tuple[str, str], dict[str, Any]] = defaultdict(lambda: {"points": 0, "items": set()})

        total_points = 0
        distinct_items: set[str] = set()

        for r in loc_rows:
            utc_offset_min = _extract_utc_offset_minutes(r["metadata_json"])
            raw_dt_str = r["visited_at"] or r["primary_date"]
            dt_str = _localize_iso(raw_dt_str, utc_offset_min)
            end_dt_str = _localize_iso(r["visited_end_at"], utc_offset_min)
            yr: int | None = None
            if dt_str and len(dt_str) >= 4 and dt_str[:4].isdigit():
                yr_val = int(dt_str[:4])
                if 1800 <= yr_val <= 2100:
                    yr = yr_val

            if (year_from is not None or year_to is not None) and yr is None:
                continue
            if year_from is not None and yr is not None and yr < year_from:
                continue
            if year_to is not None and yr is not None and yr > year_to:
                continue

            if t_from or t_to:
                hhmm = _extract_local_hhmm(dt_str)
                if not hhmm:
                    continue
                if t_from and hhmm < t_from:
                    continue
                if t_to and hhmm > t_to:
                    continue

            total_points += 1
            distinct_items.add(r["item_id"])
            d_day = r["date_day"] or (dt_str[:10] if dt_str and len(dt_str) >= 10 else None)
            if d_day:
                tracked_days.add(d_day)

            ct = r["content_type"] or "other"
            plat = r["source_platform"] or r["source"] or "unknown"
            src_entry = source_acc[(plat, r["source"] or "unknown")]
            src_entry["points"] += 1
            src_entry["items"].add(r["item_id"])

            if ct in ("photo", "video"):
                photos_videos_items.add(r["item_id"])
            elif ct == "social_post":
                social_post_items.add(r["item_id"])

            c_name = (r["country"] or "").strip()
            city_name = (r["city"] or "").strip()
            reg_name = (r["region"] or "").strip()

            if yr is not None:
                ya = yearly_acc[yr]
                ya["points"] += 1
                if d_day:
                    ya["days"].add(d_day)
                if c_name:
                    ya["countries"].add(c_name)
                if city_name:
                    ya["cities"].add((city_name, c_name))
                if ct in ("photo", "video"):
                    ya["media_items"].add(r["item_id"])

            if c_name:
                country_items[c_name].add(r["item_id"])
                country_points[c_name] += 1
                if d_day:
                    country_days[c_name].add(d_day)
                if yr is not None:
                    country_years[c_name].add(yr)
                if r["latitude"] is not None and r["longitude"] is not None:
                    cs = country_coord_sums[c_name]
                    cs[0] += float(r["latitude"])
                    cs[1] += float(r["longitude"])
                    cs[2] += 1.0

            if reg_name and c_name:
                rk = (reg_name, c_name)
                region_items[rk].add(r["item_id"])
                region_points[rk] += 1
                if d_day:
                    region_days[rk].add(d_day)
                if yr is not None:
                    region_years[rk].add(yr)
                if r["latitude"] is not None and r["longitude"] is not None:
                    rs = region_coord_sums[rk]
                    rs[0] += float(r["latitude"])
                    rs[1] += float(r["longitude"])
                    rs[2] += 1.0

            if city_name:
                ck = (city_name, reg_name, c_name)
                city_items[ck].add(r["item_id"])
                city_points[ck] += 1
                if d_day:
                    city_days[ck].add(d_day)
                if r["latitude"] is not None and r["longitude"] is not None and ck not in city_coords:
                    city_coords[ck] = (float(r["latitude"]), float(r["longitude"]))

            loc_kind = r["location_kind"] or "point"
            dist_m = float(r["distance_meters"]) if r["distance_meters"] is not None and float(r["distance_meters"]) > 0 else 0.0
            dur_sec = (
                int(r["end_ts"] - r["start_ts"])
                if r["start_ts"] is not None and r["end_ts"] is not None and r["end_ts"] >= r["start_ts"]
                else 0
            )

            if loc_kind == "activity":
                mode = _normalize_mobility_mode(r["activity_type"])
                m_acc = mobility_acc[mode]
                m_acc["trips"] += 1
                m_acc["distance_m"] += dist_m
                m_acc["duration_sec"] += dur_sec
                total_distance_m += dist_m
                if yr is not None:
                    yearly_acc[yr]["distance_m"] += dist_m
                if (r["activity_type"] or "").upper() == "FLYING":
                    if yr is not None:
                        yearly_acc[yr]["flights"] += 1
                    flights_km += dist_m / 1000.0
                    if (
                        r["latitude"] is not None
                        and r["longitude"] is not None
                        and r["end_latitude"] is not None
                        and r["end_longitude"] is not None
                    ):
                        flights.append(
                            {
                                "id": int(r["id"]),
                                "date_day": d_day,
                                "visited_at": dt_str,
                                "from_lat": round(float(r["latitude"]), 5),
                                "from_lon": round(float(r["longitude"]), 5),
                                "to_lat": round(float(r["end_latitude"]), 5),
                                "to_lon": round(float(r["end_longitude"]), 5),
                                "from_city": city_name or None,
                                "from_country": c_name or None,
                                "distance_km": round(
                                    dist_m / 1000.0
                                    if dist_m > 0
                                    else _haversine_km(
                                        float(r["latitude"]),
                                        float(r["longitude"]),
                                        float(r["end_latitude"]),
                                        float(r["end_longitude"]),
                                    ),
                                    1,
                                ),
                                "duration_seconds": dur_sec if dur_sec > 0 else None,
                            }
                        )
            elif loc_kind == "visit":
                pl_raw = (r["place_label"] or "").strip()
                pl_upper = pl_raw.upper()
                sem_type = ""
                if r["metadata_json"] and r["metadata_json"] != "{}":
                    try:
                        sem_type = str(json.loads(r["metadata_json"]).get("semantic_type") or "").strip().upper()
                    except (ValueError, TypeError):
                        sem_type = ""
                is_hw = sem_type in ("HOME", "INFERRED_HOME", "WORK", "INFERRED_WORK") or pl_upper in (
                    "HOME",
                    "INFERRED_HOME",
                    "WORK",
                    "INFERRED_WORK",
                )
                if pl_raw and pl_upper not in ("UNKNOWN", "UNKNOWN_ACTIVITY_TYPE", "SEARCHED_ADDRESS"):
                    vk = (pl_raw, city_name, c_name)
                    va = venue_acc.get(vk)
                    if va is None:
                        va = {
                            "place_label": pl_raw,
                            "city": city_name or None,
                            "region": reg_name or None,
                            "country": c_name or None,
                            "visits": 0,
                            "days": set(),
                            "duration_sec": 0,
                            "latitude": float(r["latitude"]) if r["latitude"] is not None else None,
                            "longitude": float(r["longitude"]) if r["longitude"] is not None else None,
                            "semantic_type": sem_type or None,
                            "is_home_or_work": is_hw,
                        }
                        venue_acc[vk] = va
                    va["visits"] += 1
                    if d_day:
                        va["days"].add(d_day)
                    va["duration_sec"] += dur_sec
                    if is_hw:
                        va["is_home_or_work"] = True

            ext = (r["extension"] or "").lower()
            has_thumb = ext in _PHOTO_EXTS and r["availability"] == "available"
            if (
                ct in ("photo", "video")
                and has_thumb
                and r["latitude"] is not None
                and r["longitude"] is not None
                and r["item_id"] not in media_items_map
            ):
                media_items_map[r["item_id"]] = {
                    "item_id": r["item_id"],
                    "title": r["title"],
                    "content_type": ct,
                    "source_platform": r["source_platform"],
                    "date_day": d_day,
                    "visited_at": dt_str,
                    "latitude": round(float(r["latitude"]), 5),
                    "longitude": round(float(r["longitude"]), 5),
                    "city": city_name or None,
                    "country": c_name or None,
                    "place_label": (r["place_label"] or "").strip() or None,
                    "has_thumbnail": True,
                }

            if r["latitude"] is not None and r["longitude"] is not None:
                lat = float(r["latitude"])
                lon = float(r["longitude"])
                # Cluster within ~10km grid cell (0.1 deg) or exact city+country
                cluster_key = (city_name or round(lat, 1), c_name or round(lon, 1))
                cl = clusters.get(cluster_key)
                if cl is None:
                    label = (
                        ", ".join(filter(None, [city_name, reg_name if c_name == "United States of America" else "", c_name]))
                        or r["place_label"]
                        or f"{lat:.2f}, {lon:.2f}"
                    )
                    cl = {
                        "id": f"{cluster_key[0]}:{cluster_key[1]}",
                        "latitude_sum": 0.0,
                        "longitude_sum": 0.0,
                        "point_count": 0,
                        "item_ids": set(),
                        "country": c_name or None,
                        "region": reg_name or None,
                        "city": city_name or None,
                        "label": label,
                        "sources": set(),
                        "type_counts": Counter(),
                        "years": set(),
                        "first_visited_at": None,
                        "last_visited_at": None,
                        "visits": [],
                        "sample_titles": [],
                    }
                    clusters[cluster_key] = cl
                cl["latitude_sum"] += lat
                cl["longitude_sum"] += lon
                cl["point_count"] += 1
                cl["item_ids"].add(r["item_id"])
                cl["sources"].add(r["source"])
                cl["type_counts"][ct] += 1
                if yr is not None:
                    cl["years"].add(yr)
                if dt_str:
                    if cl["first_visited_at"] is None or dt_str < cl["first_visited_at"]:
                        cl["first_visited_at"] = dt_str
                    if cl["last_visited_at"] is None or dt_str > cl["last_visited_at"]:
                        cl["last_visited_at"] = dt_str
                cl["visits"].append(
                    {
                        "item_id": r["item_id"],
                        "visited_at": dt_str,
                        "visited_end_at": end_dt_str,
                        "date_day": d_day,
                        "location_kind": loc_kind,
                        "activity_type": r["activity_type"],
                        "place_label": r["place_label"],
                        "title": r["title"],
                        "source": r["source"],
                        "content_type": ct,
                        "source_platform": r["source_platform"],
                        "has_thumbnail": has_thumb,
                        "snippet": None,
                        "_sort_ts": r["start_ts"] if r["start_ts"] is not None else 0,
                    }
                )
                if len(cl["sample_titles"]) < 4 and r["title"] not in cl["sample_titles"]:
                    cl["sample_titles"].append(r["title"])

        pins = []
        for cl in clusters.values():
            cnt = cl["point_count"]
            yrs = sorted(cl["years"])
            raw_visits = cl["visits"]
            raw_visits.sort(key=lambda v: (v["_sort_ts"], v["visited_at"] or ""), reverse=True)
            capped_visits = [{k: v for k, v in item.items() if k != "_sort_ts"} for item in raw_visits[:100]]
            if len(raw_visits) <= 100:
                capped_visits.reverse()
            pins.append(
                {
                    "id": cl["id"],
                    "latitude": round(cl["latitude_sum"] / cnt, 5),
                    "longitude": round(cl["longitude_sum"] / cnt, 5),
                    "point_count": cnt,
                    "item_count": len(cl["item_ids"]),
                    "country": cl["country"],
                    "region": cl["region"],
                    "city": cl["city"],
                    "label": cl["label"],
                    "sources": sorted(cl["sources"]),
                    "type_counts": dict(cl["type_counts"].most_common()),
                    "min_year": yrs[0] if yrs else None,
                    "max_year": yrs[-1] if yrs else None,
                    "first_visited_at": cl["first_visited_at"],
                    "last_visited_at": cl["last_visited_at"],
                    "visits": capped_visits,
                    "sample_titles": cl["sample_titles"],
                }
            )
        pins.sort(key=lambda p: (-p["point_count"], p["label"]))
        top_pins = pins[:1000]

        # Batch-attach short text snippets for non-location_history items shown in returned pins
        snippet_item_ids: list[str] = sorted(
            {
                v["item_id"]
                for p in top_pins
                for v in p["visits"]
                if v["content_type"] not in ("location_history", "photo", "video")
            }
        )
        if snippet_item_ids:
            snippets_by_item: dict[str, str] = {}
            with self.db.read() as conn:
                for offset in range(0, len(snippet_item_ids), 400):
                    batch = snippet_item_ids[offset : offset + 400]
                    placeholders = ",".join("?" for _ in batch)
                    for cr in conn.execute(
                        f"""
                        SELECT item_id, substr(text, 1, 240) AS snippet
                        FROM chunks
                        WHERE chunk_index = 0 AND item_id IN ({placeholders})
                        """,
                        batch,
                    ).fetchall():
                        cleaned = _clean_snippet(cr["snippet"])
                        if cleaned:
                            snippets_by_item[cr["item_id"]] = cleaned
            for p in top_pins:
                for v in p["visits"]:
                    if v["item_id"] in snippets_by_item:
                        v["snippet"] = snippets_by_item[v["item_id"]]

        countries = []
        for c, ids in country_items.items():
            cs = country_coord_sums.get(c)
            countries.append(
                {
                    "country": c,
                    "item_count": len(ids),
                    "point_count": country_points[c],
                    "days_count": len(country_days[c]),
                    "min_year": min(country_years[c]) if country_years[c] else None,
                    "max_year": max(country_years[c]) if country_years[c] else None,
                    "latitude": round(cs[0] / cs[2], 5) if cs and cs[2] > 0 else None,
                    "longitude": round(cs[1] / cs[2], 5) if cs and cs[2] > 0 else None,
                }
            )
        countries.sort(key=lambda x: (-x["days_count"], -x["point_count"], x["country"]))

        regions = []
        us_states_count = 0
        for rk, ids in region_items.items():
            reg_name, c_name = rk
            if c_name == "United States of America":
                us_states_count += 1
            rs = region_coord_sums.get(rk)
            regions.append(
                {
                    "region": reg_name,
                    "country": c_name,
                    "item_count": len(ids),
                    "point_count": region_points[rk],
                    "days_count": len(region_days[rk]),
                    "min_year": min(region_years[rk]) if region_years[rk] else None,
                    "max_year": max(region_years[rk]) if region_years[rk] else None,
                    "latitude": round(rs[0] / rs[2], 5) if rs and rs[2] > 0 else None,
                    "longitude": round(rs[1] / rs[2], 5) if rs and rs[2] > 0 else None,
                }
            )
        regions.sort(key=lambda x: (-x["days_count"], -x["point_count"], x["region"]))

        cities = [
            {
                "city": ck[0],
                "region": ck[1] or None,
                "country": ck[2] or None,
                "item_count": len(ids),
                "point_count": city_points[ck],
                "days_count": len(city_days[ck]),
                "latitude": round(city_coords[ck][0], 5) if ck in city_coords else None,
                "longitude": round(city_coords[ck][1], 5) if ck in city_coords else None,
            }
            for ck, ids in city_items.items()
        ]
        cities.sort(key=lambda x: (-x["days_count"], -x["point_count"], x["city"]))

        flights.sort(key=lambda f: f["visited_at"] or "", reverse=True)

        mobility_modes = [
            {
                "mode": mode,
                "trips": int(vals["trips"]),
                "distance_km": round(vals["distance_m"] / 1000.0, 1),
                "duration_hours": round(vals["duration_sec"] / 3600.0, 1),
            }
            for mode, vals in mobility_acc.items()
            if vals["trips"] > 0
        ]
        mobility_modes.sort(key=lambda m: (-m["distance_km"], -m["trips"]))

        yearly_stats = [
            {
                "year": yr,
                "days": len(vals["days"]),
                "countries": len(vals["countries"]),
                "cities": len(vals["cities"]),
                "points": int(vals["points"]),
                "flights": int(vals["flights"]),
                "distance_km": round(vals["distance_m"] / 1000.0, 1),
                "media_items": len(vals["media_items"]),
            }
            for yr, vals in sorted(yearly_acc.items())
        ]

        top_places = [
            {
                "place_label": v["place_label"],
                "city": v["city"],
                "region": v["region"],
                "country": v["country"],
                "visits": int(v["visits"]),
                "days": len(v["days"]),
                "hours": round(v["duration_sec"] / 3600.0, 1),
                "latitude": round(v["latitude"], 5) if v["latitude"] is not None else None,
                "longitude": round(v["longitude"], 5) if v["longitude"] is not None else None,
                "semantic_type": v["semantic_type"],
                "is_home_or_work": bool(v["is_home_or_work"]),
            }
            for v in venue_acc.values()
        ]
        top_places.sort(key=lambda p: (-p["visits"], -p["hours"], p["place_label"]))

        source_breakdown = [
            {
                "source_platform": plat,
                "source": src,
                "points": int(vals["points"]),
                "items": len(vals["items"]),
            }
            for (plat, src), vals in source_acc.items()
        ]
        source_breakdown.sort(key=lambda s: (-s["points"], -s["items"]))

        media_items = sorted(
            media_items_map.values(),
            key=lambda m: m["visited_at"] or m["date_day"] or "",
            reverse=True,
        )[:60]

        min_b = int(bound_row["min_yr"]) if bound_row and bound_row["min_yr"] is not None else None
        max_b = int(bound_row["max_yr"]) if bound_row and bound_row["max_yr"] is not None else None
        min_day = str(bound_row["min_day"]) if bound_row and bound_row["min_day"] else None
        max_day = str(bound_row["max_day"]) if bound_row and bound_row["max_day"] else None

        return {
            "total_points": total_points,
            "geotagged_items": len(distinct_items),
            "countries_count": len(countries),
            "cities_count": len(cities),
            "regions_count": len(regions),
            "us_states_count": us_states_count,
            "year_bounds": {"min_year": min_b, "max_year": max_b},
            "date_bounds": {"min_date": min_day, "max_date": max_day},
            "kpi_summary": {
                "tracked_days": len(tracked_days),
                "total_distance_km": round(total_distance_m / 1000.0, 1),
                "flights_count": len(flights),
                "flights_km": round(flights_km, 1),
                "photos_videos_count": len(photos_videos_items),
                "social_posts_count": len(social_post_items),
                "us_states_count": us_states_count,
                "regions_count": len(regions),
                "track_points_count": track_points_count,
            },
            "pins": top_pins,
            "flights": flights[:300],
            "countries": countries,
            "regions": regions[:150],
            "cities": cities[:200],
            "mobility_modes": mobility_modes,
            "yearly_stats": yearly_stats,
            "top_places": top_places[:50],
            "source_breakdown": source_breakdown,
            "media_items": media_items,
        }

    def map_detail(
        self,
        *,
        date_from: str | None = None,
        date_to: str | None = None,
        time_from: str | None = None,
        time_to: str | None = None,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        bbox: str | None = None,
        include_tracks: bool = True,
        max_events: int = 2000,
        max_track_points: int = 10000,
    ) -> dict[str, Any]:
        """Universal detail map payload for a specific day or date/time range across ALL geolocated data types."""
        base_where, base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            country=country,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        loc_base_where, loc_base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        if country:
            loc_base_where = f"{loc_base_where} AND lower(l.country) = lower(?)"
            loc_base_params = [*loc_base_params, country]
        loc_base_where = f"{loc_base_where} AND {_EXCLUDE_GEOLOCATED_PARENT_SQL}"
        parsed_bbox = _parse_bbox(bbox)
        d_from = date_from.strip()[:10] if date_from and date_from.strip() else None
        d_to = (date_to.strip()[:10] if date_to and date_to.strip() else None) or d_from
        t_from = time_from.strip()[:5] if time_from and time_from.strip() else None
        t_to = time_to.strip()[:5] if time_to and time_to.strip() else None

        with self.db.read() as conn:
            if not d_from:
                latest_row = conn.execute(
                    f"""
                    SELECT MAX(COALESCE(l.date_day, substr(COALESCE(l.visited_at, i.primary_date), 1, 10))) AS max_day
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE {loc_base_where}
                      AND length(COALESCE(l.date_day, COALESCE(l.visited_at, i.primary_date))) >= 10
                    """,
                    loc_base_params,
                ).fetchone()
                d_from = str(latest_row["max_day"]) if latest_row and latest_row["max_day"] else None
                d_to = d_from

            if not d_from:
                return {
                    "date_from": None,
                    "date_to": None,
                    "events": [],
                    "tracks": [],
                    "summary": {
                        "total_events": 0,
                        "visits": 0,
                        "activities": 0,
                        "media_points": 0,
                        "track_points": 0,
                        "earliest_at": None,
                        "latest_at": None,
                    },
                }

            clauses = [
                loc_base_where,
                "l.latitude IS NOT NULL AND l.longitude IS NOT NULL",
                "COALESCE(l.date_day, substr(COALESCE(l.visited_at, i.primary_date), 1, 10)) >= ?",
                "COALESCE(l.date_day, substr(COALESCE(l.visited_at, i.primary_date), 1, 10)) <= ?",
            ]
            params: list[Any] = [*loc_base_params, d_from, d_to]
            if parsed_bbox:
                clauses.append("l.latitude BETWEEN ? AND ? AND l.longitude BETWEEN ? AND ?")
                params.extend([parsed_bbox[0], parsed_bbox[2], parsed_bbox[1], parsed_bbox[3]])

            rows = conn.execute(
                f"""
                SELECT l.id, l.item_id, l.latitude, l.longitude, l.end_latitude, l.end_longitude,
                       l.country, l.region, l.city, l.place_label,
                       l.visited_at, l.visited_end_at, l.date_day, l.start_ts, l.end_ts,
                       l.location_kind, l.activity_type, l.distance_meters, l.metadata_json,
                       l.source, l.verified,
                       i.title, i.content_type, i.domain, i.source_platform, i.extension,
                       i.availability, i.primary_date
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE {' AND '.join(clauses)}
                ORDER BY COALESCE(l.start_ts, 0) ASC, COALESCE(l.visited_at, i.primary_date) ASC, l.id ASC
                LIMIT ?
                """,
                [*params, max(1, min(max_events, 5000))],
            ).fetchall()

            events: list[dict[str, Any]] = []
            visits_cnt = 0
            activities_cnt = 0
            media_cnt = 0
            timestamps: list[str] = []
            offset_by_item_day: dict[tuple[str, str], int] = {}
            offset_by_day: dict[str, int] = {}
            fallback_offset: int | None = None

            for r in rows:
                meta = json.loads(r["metadata_json"] or "{}")
                utc_offset_min = _extract_utc_offset_minutes(meta)
                if utc_offset_min is not None:
                    fallback_offset = utc_offset_min
                    if r["date_day"]:
                        offset_by_item_day[(r["item_id"], str(r["date_day"]))] = utc_offset_min
                        offset_by_day[str(r["date_day"])] = utc_offset_min
                dt_str = _localize_iso(r["visited_at"] or r["primary_date"], utc_offset_min)
                end_dt_str = _localize_iso(r["visited_end_at"], utc_offset_min)
                if t_from or t_to:
                    hhmm = _extract_local_hhmm(dt_str)
                    if not hhmm:
                        continue
                    if t_from and hhmm < t_from:
                        continue
                    if t_to and hhmm > t_to:
                        continue

                kind = r["location_kind"] or "point"
                if kind == "visit":
                    visits_cnt += 1
                elif kind == "activity":
                    activities_cnt += 1
                elif r["content_type"] in ("photo", "video"):
                    media_cnt += 1

                if dt_str:
                    timestamps.append(str(dt_str))

                duration_sec: int | None = None
                if r["start_ts"] is not None and r["end_ts"] is not None and r["end_ts"] >= r["start_ts"]:
                    duration_sec = int(r["end_ts"] - r["start_ts"])

                ext = (r["extension"] or "").lower()
                events.append(
                    {
                        "id": r["id"],
                        "item_id": r["item_id"],
                        "title": r["title"],
                        "content_type": r["content_type"],
                        "domain": r["domain"],
                        "source_platform": r["source_platform"],
                        "location_kind": kind,
                        "latitude": r["latitude"],
                        "longitude": r["longitude"],
                        "end_latitude": r["end_latitude"],
                        "end_longitude": r["end_longitude"],
                        "country": r["country"],
                        "region": r["region"],
                        "city": r["city"],
                        "place_label": r["place_label"],
                        "visited_at": dt_str,
                        "visited_end_at": end_dt_str,
                        "date_day": r["date_day"] or (dt_str[:10] if dt_str and len(dt_str) >= 10 else None),
                        "start_ts": r["start_ts"],
                        "end_ts": r["end_ts"],
                        "duration_seconds": duration_sec,
                        "activity_type": r["activity_type"],
                        "distance_meters": r["distance_meters"],
                        "metadata": meta,
                        "source": r["source"],
                        "verified": bool(r["verified"]),
                        "has_thumbnail": ext in _PHOTO_EXTS and r["availability"] == "available",
                    }
                )

            tracks: list[dict[str, Any]] = []
            track_pts_total = 0
            if include_tracks:
                tp_clauses = [base_where, "tp.date_day >= ?", "tp.date_day <= ?"]
                tp_params: list[Any] = [*base_params, d_from, d_to]
                if parsed_bbox:
                    tp_clauses.append("tp.latitude BETWEEN ? AND ? AND tp.longitude BETWEEN ? AND ?")
                    tp_params.extend([parsed_bbox[0], parsed_bbox[2], parsed_bbox[1], parsed_bbox[3]])

                tp_rows = conn.execute(
                    f"""
                    SELECT tp.item_id, tp.track_index, tp.latitude, tp.longitude, tp.altitude,
                           tp.recorded_at, tp.recorded_ts, tp.date_day, tp.source
                    FROM location_track_points tp
                    JOIN items i ON i.id = tp.item_id
                    WHERE {' AND '.join(tp_clauses)}
                    ORDER BY tp.item_id ASC, tp.track_index ASC, COALESCE(tp.recorded_ts, 0) ASC, tp.id ASC
                    LIMIT ?
                    """,
                    [*tp_params, max(1, min(max_track_points, 25000))],
                ).fetchall()

                grouped: dict[tuple[str, int, str], list[dict[str, Any]]] = defaultdict(list)
                for tp in tp_rows:
                    tp_day = str(tp["date_day"]) if tp["date_day"] else ""
                    tp_offset = (
                        offset_by_item_day.get((tp["item_id"], tp_day))
                        if tp_day
                        else None
                    )
                    if tp_offset is None and tp_day:
                        tp_offset = offset_by_day.get(tp_day)
                    if tp_offset is None:
                        tp_offset = fallback_offset
                    rec_at = _localize_iso(tp["recorded_at"], tp_offset)
                    if t_from or t_to:
                        hhmm = _extract_local_hhmm(rec_at)
                        if not hhmm:
                            continue
                        if t_from and hhmm < t_from:
                            continue
                        if t_to and hhmm > t_to:
                            continue
                    grouped[(tp["item_id"], int(tp["track_index"]), tp["source"])].append(
                        {
                            "lat": tp["latitude"],
                            "lon": tp["longitude"],
                            "recorded_at": rec_at,
                            "recorded_ts": tp["recorded_ts"],
                            "altitude": tp["altitude"],
                        }
                    )
                    track_pts_total += 1
                    if rec_at:
                        timestamps.append(str(rec_at))

                for (t_item_id, t_idx, t_src), pts in grouped.items():
                    if pts:
                        tracks.append(
                            {
                                "item_id": t_item_id,
                                "track_index": t_idx,
                                "source": t_src,
                                "points": pts,
                            }
                        )

        # Cross-domain Day/Range Context (Health, Finance, Social/Media distance summary)
        social_posts_cnt = sum(1 for ev in events if ev["content_type"] == "social_post")
        total_dist_km = round(
            sum(
                float(ev["distance_meters"])
                for ev in events
                if ev.get("distance_meters") and float(ev["distance_meters"]) > 0
            )
            / 1000.0,
            1,
        )
        health_ctx: dict[str, Any] = {
            "days": 0,
            "total_steps": 0,
            "avg_steps": None,
            "avg_sleep_min": None,
            "workouts_count": 0,
            "workout_types": [],
        }
        finance_ctx: dict[str, Any] = {
            "tx_count": 0,
            "total_spend": 0.0,
        }
        with self.db.read() as conn:
            h_row = conn.execute(
                """
                SELECT COUNT(DISTINCT date_day) AS days,
                       COALESCE(SUM(steps), 0) AS total_steps,
                       AVG(CASE WHEN steps > 0 THEN steps END) AS avg_steps,
                       AVG(CASE WHEN sleep_total_min > 0 THEN sleep_total_min END) AS avg_sleep_min
                FROM health_daily_metrics
                WHERE date_day >= ? AND date_day <= ?
                """,
                (d_from, d_to),
            ).fetchone()
            if h_row:
                health_ctx["days"] = int(h_row["days"] or 0)
                health_ctx["total_steps"] = int(h_row["total_steps"] or 0)
                health_ctx["avg_steps"] = round(float(h_row["avg_steps"])) if h_row["avg_steps"] is not None else None
                health_ctx["avg_sleep_min"] = (
                    round(float(h_row["avg_sleep_min"]), 1) if h_row["avg_sleep_min"] is not None else None
                )
            w_rows = conn.execute(
                """
                SELECT activity_type, COUNT(*) AS cnt
                FROM health_workouts
                WHERE date_day >= ? AND date_day <= ?
                GROUP BY activity_type
                ORDER BY cnt DESC
                """,
                (d_from, d_to),
            ).fetchall()
            health_ctx["workouts_count"] = sum(int(r["cnt"]) for r in w_rows)
            health_ctx["workout_types"] = [str(r["activity_type"]) for r in w_rows if r["activity_type"]][:5]

            f_row = conn.execute(
                """
                SELECT COUNT(*) AS cnt,
                       COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0.0) AS spend
                FROM financial_transactions
                WHERE tx_date >= ? AND tx_date <= ? AND is_transfer = 0
                """,
                (d_from, d_to),
            ).fetchone()
            if f_row:
                finance_ctx["tx_count"] = int(f_row["cnt"] or 0)
                finance_ctx["total_spend"] = round(float(f_row["spend"] or 0.0), 2)

        timestamps.sort()
        return {
            "date_from": d_from,
            "date_to": d_to,
            "events": events,
            "tracks": tracks,
            "summary": {
                "total_events": len(events),
                "visits": visits_cnt,
                "activities": activities_cnt,
                "media_points": media_cnt,
                "social_posts": social_posts_cnt,
                "total_distance_km": total_dist_km,
                "track_points": track_pts_total,
                "earliest_at": timestamps[0] if timestamps else None,
                "latest_at": timestamps[-1] if timestamps else None,
            },
            "day_context": {
                "health": health_ctx,
                "finance": finance_ctx,
            },
        }

    def map_trips(
        self,
        *,
        year: int | None = None,
        category: str | None = None,
        min_distance_km: float = 90.0,
    ) -> dict[str, Any]:
        """Automatically detect away-from-home trips (international, domestic, day trips) from geolocated history."""
        with self.db.read() as conn:
            # 1. Determine home base (prefer Google Timeline HOME semantic visits, fallback to most-visited city)
            home_rows = conn.execute(
                """
                SELECT latitude, longitude, city, region, country
                FROM item_locations
                WHERE location_kind = 'visit'
                  AND latitude IS NOT NULL AND longitude IS NOT NULL
                  AND json_extract(metadata_json, '$.semantic_type') IN ('HOME', 'INFERRED_HOME')
                """
            ).fetchall()

            home_lat: float | None = None
            home_lon: float | None = None
            home_city: str | None = None
            home_region: str | None = None
            home_country: str | None = None

            if home_rows:
                # Use median lat/lon and most frequent city/country among HOME visits
                lats = sorted(float(r["latitude"]) for r in home_rows)
                lons = sorted(float(r["longitude"]) for r in home_rows)
                home_lat = lats[len(lats) // 2]
                home_lon = lons[len(lons) // 2]
                city_counts = Counter((r["city"] or "", r["region"] or "", r["country"] or "") for r in home_rows if r["city"])
                if city_counts:
                    home_city, home_region, home_country = city_counts.most_common(1)[0][0]
            else:
                top_row = conn.execute(
                    """
                    SELECT city, region, country, AVG(latitude) AS lat, AVG(longitude) AS lon,
                           COUNT(DISTINCT date_day) AS days
                    FROM item_locations
                    WHERE city IS NOT NULL AND city != ''
                      AND latitude IS NOT NULL AND longitude IS NOT NULL
                    GROUP BY city, region, country
                    ORDER BY days DESC
                    LIMIT 1
                    """
                ).fetchone()
                if top_row:
                    home_city = top_row["city"]
                    home_region = top_row["region"]
                    home_country = top_row["country"]
                    home_lat = float(top_row["lat"])
                    home_lon = float(top_row["lon"])

            if home_lat is None or home_lon is None:
                return {"home_base": None, "trips": [], "available_years": []}

            loc_rows = conn.execute(
                f"""
                SELECT l.item_id, l.latitude, l.longitude, l.country, l.region, l.city,
                       l.date_day, l.visited_at, l.location_kind, l.activity_type, l.distance_meters,
                       i.content_type, i.extension, i.availability, i.primary_date
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE l.latitude IS NOT NULL AND l.longitude IS NOT NULL
                  AND COALESCE(l.date_day, CASE WHEN length(i.primary_date) >= 10 THEN substr(i.primary_date, 1, 10) END) IS NOT NULL
                  AND {_EXCLUDE_GEOLOCATED_PARENT_SQL}
                ORDER BY COALESCE(l.date_day, substr(i.primary_date, 1, 10)) ASC
                """
            ).fetchall()

        # 2. Aggregate per day
        day_buckets: dict[str, dict[str, Any]] = {}
        for r in loc_rows:
            d_day = r["date_day"] or (str(r["primary_date"])[:10] if r["primary_date"] else None)
            if not d_day or len(d_day) < 10:
                continue
            lat = float(r["latitude"])
            lon = float(r["longitude"])
            dist_home = _haversine_km(home_lat, home_lon, lat, lon)
            c_name = (r["country"] or "").strip()
            reg_name = (r["region"] or "").strip()
            city_name = (r["city"] or "").strip()
            is_foreign = bool(c_name and home_country and c_name.lower() != home_country.lower())
            is_away_point = is_foreign or dist_home >= min_distance_km

            b = day_buckets.get(d_day)
            if b is None:
                b = {
                    "date": d_day,
                    "is_away": False,
                    "is_foreign": False,
                    "max_dist_home": 0.0,
                    "away_countries": Counter(),
                    "away_regions": Counter(),
                    "away_cities": Counter(),
                    "away_lats": [],
                    "away_lons": [],
                    "flights": 0,
                    "distance_m": 0.0,
                    "visits": 0,
                    "social_items": set(),
                    "photo_items": [],
                    "photo_seen": set(),
                }
                day_buckets[d_day] = b

            if dist_home > b["max_dist_home"]:
                b["max_dist_home"] = dist_home
            if is_away_point:
                b["is_away"] = True
                if is_foreign:
                    b["is_foreign"] = True
                if c_name:
                    b["away_countries"][c_name] += 1
                if reg_name:
                    b["away_regions"][reg_name] += 1
                if city_name:
                    b["away_cities"][city_name] += 1
                b["away_lats"].append(lat)
                b["away_lons"].append(lon)

                if r["location_kind"] == "visit":
                    b["visits"] += 1
                elif r["location_kind"] == "activity":
                    if (r["activity_type"] or "").upper() == "FLYING":
                        b["flights"] += 1
                    if r["distance_meters"] and float(r["distance_meters"]) > 0:
                        b["distance_m"] += float(r["distance_meters"])
                if r["content_type"] == "social_post":
                    b["social_items"].add(r["item_id"])
                ext = (r["extension"] or "").lower()
                if (
                    r["content_type"] == "photo"
                    and ext in _PHOTO_EXTS
                    and r["availability"] == "available"
                    and r["item_id"] not in b["photo_seen"]
                ):
                    b["photo_seen"].add(r["item_id"])
                    b["photo_items"].append(r["item_id"])
            elif (r["location_kind"] == "activity") and (r["activity_type"] or "").upper() == "FLYING":
                # Capture departure flight starting from home airport
                b["flights"] += 1
                if r["distance_meters"] and float(r["distance_meters"]) > 0:
                    b["distance_m"] += float(r["distance_meters"])

        away_days = [b for _, b in sorted(day_buckets.items()) if b["is_away"]]

        # 3. Group consecutive away days (allow 1-day gap if sharing an away country/region)
        raw_trips: list[list[dict[str, Any]]] = []
        for dbkt in away_days:
            if not raw_trips:
                raw_trips.append([dbkt])
                continue
            prev_trip = raw_trips[-1]
            prev_day = prev_trip[-1]["date"]
            try:
                gap = (datetime.strptime(dbkt["date"], "%Y-%m-%d") - datetime.strptime(prev_day, "%Y-%m-%d")).days
            except ValueError:
                gap = 999
            if gap <= 1:
                prev_trip.append(dbkt)
            elif gap == 2:
                prev_countries = set(prev_trip[-1]["away_countries"].keys())
                cur_countries = set(dbkt["away_countries"].keys())
                if prev_countries and cur_countries and (prev_countries & cur_countries):
                    prev_trip.append(dbkt)
                else:
                    raw_trips.append([dbkt])
            else:
                raw_trips.append([dbkt])

        # 4. Build structured trip summaries
        trips_out: list[dict[str, Any]] = []
        years_set: set[int] = set()

        for grp in raw_trips:
            d_from = grp[0]["date"]
            d_to = grp[-1]["date"]
            try:
                span_days = (datetime.strptime(d_to, "%Y-%m-%d") - datetime.strptime(d_from, "%Y-%m-%d")).days + 1
            except ValueError:
                span_days = len(grp)
            yr = int(d_from[:4]) if d_from[:4].isdigit() else 0

            c_counter: Counter[str] = Counter()
            r_counter: Counter[str] = Counter()
            city_counter: Counter[str] = Counter()
            lats: list[float] = []
            lons: list[float] = []
            flights_cnt = 0
            dist_m = 0.0
            visits_cnt = 0
            social_set: set[str] = set()
            photos: list[str] = []
            max_dist_home = 0.0
            is_foreign = False

            for b in grp:
                c_counter.update(b["away_countries"])
                r_counter.update(b["away_regions"])
                city_counter.update(b["away_cities"])
                lats.extend(b["away_lats"])
                lons.extend(b["away_lons"])
                flights_cnt += b["flights"]
                dist_m += b["distance_m"]
                visits_cnt += b["visits"]
                social_set.update(b["social_items"])
                for pid in b["photo_items"]:
                    if pid not in photos:
                        photos.append(pid)
                if b["max_dist_home"] > max_dist_home:
                    max_dist_home = b["max_dist_home"]
                if b["is_foreign"]:
                    is_foreign = True

            # Skip minor 1-day transient blips unless they are far away, foreign, have flights, or photos
            if span_days == 1 and not is_foreign and flights_cnt == 0 and max_dist_home < 140.0 and len(photos) < 2:
                continue

            foreign_countries = [c for c, _ in c_counter.most_common() if not home_country or c.lower() != home_country.lower()]
            top_countries = [c for c, _ in c_counter.most_common(4)]
            top_regions = [rg for rg, _ in r_counter.most_common(4)]
            top_cities = [ct for ct, _ in city_counter.most_common(5)]

            if is_foreign:
                trip_cat = "international"
                if len(foreign_countries) == 1:
                    title = foreign_countries[0]
                    if top_cities and top_cities[0].lower() != foreign_countries[0].lower():
                        title = f"{foreign_countries[0]} · {top_cities[0]}"
                else:
                    title = " & ".join(foreign_countries[:2]) + (f" +{len(foreign_countries) - 2}" if len(foreign_countries) > 2 else "")
            elif span_days >= 2:
                trip_cat = "domestic"
                if top_cities and top_regions:
                    title = f"{top_cities[0]}, {top_regions[0]}"
                elif top_cities:
                    title = top_cities[0]
                elif top_regions:
                    title = top_regions[0]
                else:
                    title = "Domestic Trip"
            else:
                trip_cat = "day_trip"
                if top_cities:
                    title = f"{top_cities[0]} Day Trip"
                elif top_regions:
                    title = f"{top_regions[0]} Day Trip"
                else:
                    title = "Day Trip"

            if yr:
                years_set.add(yr)
            if year is not None and yr != year:
                continue
            if category and category != "all" and trip_cat != category:
                continue

            min_lat, max_lat = min(lats), max(lats)
            min_lon, max_lon = min(lons), max(lons)

            trips_out.append(
                {
                    "id": f"{d_from}_{d_to}",
                    "title": title,
                    "date_from": d_from,
                    "date_to": d_to,
                    "days_count": span_days,
                    "year": yr,
                    "category": trip_cat,
                    "countries": top_countries,
                    "regions": top_regions,
                    "cities": top_cities,
                    "center_lat": round(sum(lats) / len(lats), 5),
                    "center_lon": round(sum(lons) / len(lons), 5),
                    "bbox": [round(min_lat, 5), round(min_lon, 5), round(max_lat, 5), round(max_lon, 5)],
                    "max_distance_from_home_km": round(max_dist_home, 1),
                    "flights_count": flights_cnt,
                    "distance_km": round(dist_m / 1000.0, 1),
                    "visits_count": visits_cnt,
                    "media_count": len(photos),
                    "social_count": len(social_set),
                    "cover_photo_id": photos[0] if photos else None,
                    "sample_photos": photos[:4],
                }
            )

        trips_out.sort(key=lambda t: t["date_from"], reverse=True)
        return {
            "home_base": {
                "city": home_city,
                "region": home_region,
                "country": home_country,
                "latitude": round(home_lat, 5),
                "longitude": round(home_lon, 5),
            },
            "trips": trips_out,
            "available_years": sorted(years_set, reverse=True),
        }

    def map_trip_dossier(
        self,
        *,
        date_from: str,
        date_to: str,
        title: str | None = None,
        places: list[str] | None = None,
    ) -> dict[str, Any]:
        """Gather a cross-domain 'Trip with a Paper Trail' dossier separating Planned, Recorded, and Related evidence."""
        d_from = date_from[:10]
        d_to = date_to[:10]
        if d_from > d_to:
            d_from, d_to = d_to, d_from

        try:
            dt_from = datetime.strptime(d_from, "%Y-%m-%d").date()
            dt_to = datetime.strptime(d_to, "%Y-%m-%d").date()
            days_count = max(1, (dt_to - dt_from).days + 1)
            pre_booking_from = (dt_from - timedelta(days=90)).isoformat()
            pre_tx_from = (dt_from - timedelta(days=60)).isoformat()
        except ValueError:
            days_count = 1
            pre_booking_from = d_from
            pre_tx_from = d_from

        place_tokens = [
            p.strip().lower()
            for p in (places or [])
            if p and len(p.strip()) >= 3
        ]
        # Also include meaningful words from trip title if places list is sparse
        if title and not place_tokens:
            for tok in re.findall(r"[A-Za-z]{4,}", title):
                low = tok.lower()
                if low not in ("trip", "domestic", "international", "vacation", "visit"):
                    place_tokens.append(low)

        booking_re = re.compile(
            r"\b(flight|airline|boarding|hotel|airbnb|vrbo|resort|itinerary|reservation|"
            r"car rental|rental car|amtrak|ferry|cruise|confirmation|e-?ticket|receipt|"
            r"booking|expedia|kayak|marriott|hilton|hyatt|delta|united|southwest)\b",
            re.IGNORECASE,
        )

        def _mentions_destination(text: str) -> bool:
            if not place_tokens or not text:
                return False
            low = text.lower()
            return any(tok in low for tok in place_tokens)

        with self.db.read() as conn:
            # 1. All items during the trip window [d_from, d_to]
            trip_items = conn.execute(
                """
                SELECT
                    id, title, domain, content_type, source_platform,
                    primary_date, metadata_json, word_count
                FROM items
                WHERE primary_date IS NOT NULL
                  AND substr(primary_date, 1, 10) BETWEEN ? AND ?
                ORDER BY primary_date ASC, title ASC
                LIMIT 1500
                """,
                (d_from, d_to),
            ).fetchall()

            # 2. Pre-trip booking candidates [pre_booking_from, d_from)
            pre_items = conn.execute(
                """
                SELECT
                    id, title, domain, content_type, source_platform,
                    primary_date, metadata_json, word_count
                FROM items
                WHERE primary_date IS NOT NULL
                  AND substr(primary_date, 1, 10) >= ?
                  AND substr(primary_date, 1, 10) < ?
                  AND (
                      source_platform = 'ics_calendar'
                      OR content_type IN ('email', 'document', 'note', 'financial_record')
                  )
                ORDER BY primary_date ASC
                LIMIT 1200
                """,
                (pre_booking_from, d_from),
            ).fetchall()

            planned_bookings: list[dict[str, Any]] = []
            planned_item_ids: set[str] = set()
            recorded_media: list[dict[str, Any]] = []
            recorded_tracks: list[dict[str, Any]] = []
            recorded_track_ids: set[str] = set()
            related_items: list[dict[str, Any]] = []

            def _is_planned_booking(row: Any, *, is_pre_trip: bool) -> tuple[bool, str]:
                t_str = row["title"] or ""
                plat = (row["source_platform"] or "").lower()
                ctype = (row["content_type"] or "").lower()
                meta_raw = row["metadata_json"] or "{}"
                is_ics_travel = '"is_travel_booking": true' in meta_raw.lower() or '"is_travel_booking":true' in meta_raw.lower()

                if plat == "ics_calendar":
                    if not is_pre_trip:
                        return True, "Calendar itinerary" if is_ics_travel else "Calendar event"
                    if is_ics_travel and _mentions_destination(f"{t_str} {meta_raw}"):
                        return True, "Pre-trip calendar itinerary"
                    return False, ""

                has_booking_kw = bool(booking_re.search(t_str))
                if not is_pre_trip:
                    if has_booking_kw and ctype in ("email", "document", "note", "financial_record"):
                        return True, "Booking / receipt"
                    return False, ""
                # Pre-trip non-ICS items require BOTH booking keyword AND destination mention
                if has_booking_kw and _mentions_destination(t_str):
                    return True, "Pre-trip booking"
                return False, ""

            for r in pre_items:
                ok, reason = _is_planned_booking(r, is_pre_trip=True)
                if ok and r["id"] not in planned_item_ids:
                    planned_item_ids.add(r["id"])
                    planned_bookings.append(
                        {
                            "id": r["id"],
                            "title": r["title"],
                            "primary_date": r["primary_date"],
                            "content_type": r["content_type"],
                            "source_platform": r["source_platform"],
                            "domain": r["domain"],
                            "match_reason": reason,
                            "is_pre_trip": True,
                        }
                    )

            for r in trip_items:
                iid = r["id"]
                ctype = (r["content_type"] or "").lower()
                plat = (r["source_platform"] or "").lower()

                ok, reason = _is_planned_booking(r, is_pre_trip=False)
                if ok:
                    if iid not in planned_item_ids:
                        planned_item_ids.add(iid)
                        planned_bookings.append(
                            {
                                "id": iid,
                                "title": r["title"],
                                "primary_date": r["primary_date"],
                                "content_type": r["content_type"],
                                "source_platform": r["source_platform"],
                                "domain": r["domain"],
                                "match_reason": reason,
                                "is_pre_trip": False,
                            }
                        )
                    continue

                if ctype in ("photo", "video"):
                    recorded_media.append(
                        {
                            "id": iid,
                            "title": r["title"],
                            "primary_date": r["primary_date"],
                            "content_type": r["content_type"],
                            "source_platform": r["source_platform"],
                        }
                    )
                elif ctype == "location_history" or plat in ("gpx", "google_timeline"):
                    if iid not in recorded_track_ids:
                        recorded_track_ids.add(iid)
                        recorded_tracks.append(
                            {
                                "id": iid,
                                "title": r["title"],
                                "primary_date": r["primary_date"],
                                "content_type": r["content_type"],
                                "source_platform": r["source_platform"],
                            }
                        )
                elif ctype != "financial_record":
                    related_items.append(
                        {
                            "id": iid,
                            "title": r["title"],
                            "primary_date": r["primary_date"],
                            "content_type": r["content_type"],
                            "source_platform": r["source_platform"],
                            "domain": r["domain"],
                            "word_count": int(r["word_count"] or 0),
                        }
                    )

            # 3. Recorded places, visits, flights & GPX/KML activities from item_locations
            loc_rows = conn.execute(
                """
                SELECT
                    l.id,
                    l.item_id,
                    l.latitude,
                    l.longitude,
                    l.country,
                    l.region,
                    l.city,
                    l.place_label,
                    COALESCE(l.visited_at, i.primary_date) AS eff_date,
                    l.visited_end_at,
                    l.location_kind,
                    l.activity_type,
                    l.distance_meters,
                    l.source,
                    i.title AS item_title,
                    i.content_type AS item_content_type,
                    i.source_platform AS item_platform
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE COALESCE(l.visited_at, i.primary_date) IS NOT NULL
                  AND substr(COALESCE(l.visited_at, i.primary_date), 1, 10) BETWEEN ? AND ?
                ORDER BY eff_date ASC
                LIMIT 600
                """,
                (d_from, d_to),
            ).fetchall()

            recorded_visits: list[dict[str, Any]] = []
            seen_visit_keys: set[tuple[str, str, str]] = set()
            for lr in loc_rows:
                day = (lr["eff_date"] or "")[:10]
                label = (lr["place_label"] or lr["city"] or lr["country"] or "").strip()
                kind = (lr["location_kind"] or "visit").strip()
                # Also surface parent track files whose primary_date was outside the trip window
                if (lr["item_content_type"] == "location_history" or lr["source"] in ("gpx", "kml", "google_timeline")) and lr["item_id"] not in recorded_track_ids:
                    recorded_track_ids.add(lr["item_id"])
                    recorded_tracks.append(
                        {
                            "id": lr["item_id"],
                            "title": lr["item_title"],
                            "primary_date": lr["eff_date"],
                            "content_type": lr["item_content_type"],
                            "source_platform": lr["item_platform"],
                        }
                    )
                if not label:
                    continue
                vkey = (day, label.lower(), kind)
                if vkey in seen_visit_keys:
                    continue
                seen_visit_keys.add(vkey)
                recorded_visits.append(
                    {
                        "item_id": lr["item_id"],
                        "visited_at": lr["eff_date"],
                        "visited_end_at": lr["visited_end_at"],
                        "place_label": label,
                        "city": lr["city"] or "",
                        "region": lr["region"] or "",
                        "country": lr["country"] or "",
                        "location_kind": kind,
                        "activity_type": lr["activity_type"] or "",
                        "distance_meters": float(lr["distance_meters"]) if lr["distance_meters"] is not None else None,
                        "source": lr["source"] or "",
                    }
                )

            # 4. Planned / Financial trail (transactions during trip + pre-trip destination/travel bookings)
            tx_rows = conn.execute(
                """
                SELECT
                    id, item_id, tx_date, account_name, payee, category, top_category, amount
                FROM financial_transactions
                WHERE is_transfer = 0
                  AND is_investment = 0
                  AND tx_date BETWEEN ? AND ?
                ORDER BY tx_date ASC, ABS(amount) DESC
                LIMIT 500
                """,
                (pre_tx_from, d_to),
            ).fetchall()

            planned_transactions: list[dict[str, Any]] = []
            total_spent = 0.0
            for tr in tx_rows:
                tx_d = tr["tx_date"] or ""
                is_during = d_from <= tx_d <= d_to
                payee = tr["payee"] or ""
                cat = tr["category"] or ""
                top_cat = tr["top_category"] or ""
                is_travel_cat = "travel" in f"{cat} {top_cat}".lower() or bool(booking_re.search(payee))
                if not is_during:
                    if not (is_travel_cat and _mentions_destination(f"{payee} {cat}")):
                        continue
                amt = float(tr["amount"] or 0.0)
                if amt < 0:
                    total_spent += abs(amt)
                planned_transactions.append(
                    {
                        "id": tr["id"],
                        "item_id": tr["item_id"],
                        "tx_date": tx_d,
                        "account_name": tr["account_name"] or "",
                        "payee": payee,
                        "category": cat or top_cat,
                        "amount": round(amt, 2),
                        "is_pre_trip": not is_during,
                    }
                )

            # 5. Travel companions (canonical people appearing during the trip window)
            comp_rows = conn.execute(
                """
                SELECT
                    p.id AS person_id,
                    p.display_name,
                    p.relationship,
                    COUNT(DISTINCT ip.item_id) AS item_count
                FROM item_people ip
                JOIN people p ON p.id = ip.person_id
                WHERE p.status = 'active'
                  AND COALESCE(p.is_primary_user, 0) = 0
                  AND ip.item_id IN (
                      SELECT id FROM items
                      WHERE primary_date IS NOT NULL
                        AND substr(primary_date, 1, 10) BETWEEN ? AND ?
                  )
                GROUP BY p.id
                ORDER BY item_count DESC, p.display_name ASC
                LIMIT 20
                """,
                (d_from, d_to),
            ).fetchall()

            companions = [
                {
                    "person_id": cr["person_id"],
                    "display_name": cr["display_name"],
                    "relationship": cr["relationship"] or "",
                    "item_count": int(cr["item_count"] or 0),
                }
                for cr in comp_rows
            ]

        return {
            "trip": {
                "title": title or f"Trip ({d_from} – {d_to})",
                "date_from": d_from,
                "date_to": d_to,
                "days_count": days_count,
                "places": places or [],
            },
            "summary": {
                "planned_bookings_count": len(planned_bookings),
                "planned_transactions_count": len(planned_transactions),
                "planned_total_spent": round(total_spent, 2),
                "recorded_visits_count": len(recorded_visits),
                "recorded_tracks_count": len(recorded_tracks),
                "recorded_media_count": len(recorded_media),
                "related_items_count": len(related_items),
                "companions_count": len(companions),
            },
            "planned": {
                "bookings": planned_bookings[:100],
                "transactions": planned_transactions[:120],
                "total_spent": round(total_spent, 2),
            },
            "recorded": {
                "visits": recorded_visits[:150],
                "tracks": recorded_tracks[:40],
                "media": recorded_media[:60],
                "total_media": len(recorded_media),
            },
            "related": {
                "items": related_items[:120],
                "companions": companions,
            },
        }

    def chronological_feed(
        self,
        *,
        date_from: str | None = None,
        date_to: str | None = None,
        time_from: str | None = None,
        time_to: str | None = None,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        include_items: bool = True,
        include_locations: bool = True,
        include_health: bool = True,
        include_finance: bool = False,
        include_family: bool = True,
        sort: str = "asc",
        limit: int = 500,
    ) -> dict[str, Any]:
        """Universal day-by-day chronological feed interleaving archive items, places, health, finance, and family."""
        base_where, base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            country=country,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        loc_base_where, loc_base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        if country:
            loc_base_where = f"{loc_base_where} AND lower(l.country) = lower(?)"
            loc_base_params = [*loc_base_params, country]
        d_from = date_from.strip()[:10] if date_from and date_from.strip() else None
        d_to = (date_to.strip()[:10] if date_to and date_to.strip() else None) or d_from
        t_from = time_from.strip()[:5] if time_from and time_from.strip() else None
        t_to = time_to.strip()[:5] if time_to and time_to.strip() else None
        order_desc = sort.lower() == "desc"
        exclude_finance_sql = (
            ""
            if (domain or "").strip().lower() == "finance" or (content_type or "").strip().lower() == "financial_record"
            else "AND i.content_type != 'financial_record'"
        )

        # Structured layer eligibility respecting active filters
        dom_low = (domain or "").strip().lower()
        ct_low = (content_type or "").strip().lower()
        allow_health_layer = (
            include_health
            and (not dom_low or dom_low == "health")
            and (not ct_low or ct_low == "health_record")
            and not person_id
            and not concept_id
            and not country
            and not tag
            and not source_platform
        )
        allow_finance_layer = (
            (include_finance or dom_low == "finance")
            and (not dom_low or dom_low == "finance")
            and (not ct_low or ct_low == "financial_record")
            and not person_id
            and not concept_id
            and not country
            and not tag
            and not source_platform
        )
        allow_family_layer = (
            include_family
            and (not dom_low or dom_low == "genealogy")
            and (not ct_low or ct_low == "genealogy")
            and not concept_id
            and not country
            and not tag
            and not source_platform
        )

        with self.db.read() as conn:
            if not d_from:
                r1 = conn.execute(
                    f"""
                    SELECT MAX(substr(i.primary_date, 1, 10)) AS d
                    FROM items i
                    WHERE {base_where} {exclude_finance_sql} AND i.primary_date IS NOT NULL AND length(i.primary_date) >= 10
                    """,
                    base_params,
                ).fetchone()
                r2 = conn.execute(
                    f"""
                    SELECT MAX(l.date_day) AS d
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE {loc_base_where} AND l.date_day IS NOT NULL
                    """,
                    loc_base_params,
                ).fetchone()
                candidates = [x for x in (r1["d"] if r1 else None, r2["d"] if r2 else None) if x]
                d_from = max(candidates) if candidates else None
                d_to = d_from

            if not d_from:
                return {
                    "date_from": None,
                    "date_to": None,
                    "prev_active_day": None,
                    "next_active_day": None,
                    "total_entries": 0,
                    "days": [],
                }

            # Find nearest populated days before d_from and after d_to (respecting active filters)
            prev_item_row = conn.execute(
                f"""
                SELECT MAX(substr(i.primary_date, 1, 10)) AS d
                FROM items i
                WHERE {base_where}
                  AND i.content_type != 'location_history'
                  {exclude_finance_sql}
                  AND i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 10
                  AND substr(i.primary_date, 1, 10) < ?
                """,
                [*base_params, d_from],
            ).fetchone()
            prev_loc_row = conn.execute(
                f"""
                SELECT MAX(l.date_day) AS d
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE {loc_base_where}
                  AND i.content_type = 'location_history'
                  AND l.date_day IS NOT NULL
                  AND l.date_day < ?
                """,
                [*loc_base_params, d_from],
            ).fetchone()
            prev_candidates = [
                x for x in (prev_item_row["d"] if prev_item_row else None, prev_loc_row["d"] if prev_loc_row else None) if x
            ]
            prev_active_day = max(prev_candidates) if prev_candidates else None

            next_item_row = conn.execute(
                f"""
                SELECT MIN(substr(i.primary_date, 1, 10)) AS d
                FROM items i
                WHERE {base_where}
                  AND i.content_type != 'location_history'
                  {exclude_finance_sql}
                  AND i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 10
                  AND substr(i.primary_date, 1, 10) > ?
                """,
                [*base_params, d_to],
            ).fetchone()
            next_loc_row = conn.execute(
                f"""
                SELECT MIN(l.date_day) AS d
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE {loc_base_where}
                  AND i.content_type = 'location_history'
                  AND l.date_day IS NOT NULL
                  AND l.date_day > ?
                """,
                [*loc_base_params, d_to],
            ).fetchone()
            next_candidates = [
                x for x in (next_item_row["d"] if next_item_row else None, next_loc_row["d"] if next_loc_row else None) if x
            ]
            next_active_day = min(next_candidates) if next_candidates else None

            entries_by_day: dict[str, dict[str, list[dict[str, Any]]]] = defaultdict(
                lambda: {"timed": [], "all_day": []}
            )

            item_rows = (
                conn.execute(
                    f"""
                    SELECT i.id, i.title, i.domain, i.content_type, i.source_platform,
                           i.primary_date, i.primary_date_type, i.extension, i.availability,
                           i.word_count, i.duration_seconds, i.canonical_path,
                           (SELECT l.latitude FROM item_locations l WHERE l.item_id = i.id AND l.latitude IS NOT NULL LIMIT 1) AS lat,
                           (SELECT l.longitude FROM item_locations l WHERE l.item_id = i.id AND l.longitude IS NOT NULL LIMIT 1) AS lon,
                           (SELECT l.place_label FROM item_locations l WHERE l.item_id = i.id AND l.place_label IS NOT NULL LIMIT 1) AS place_label,
                           (SELECT l.city FROM item_locations l WHERE l.item_id = i.id AND l.city IS NOT NULL LIMIT 1) AS city,
                           (SELECT l.country FROM item_locations l WHERE l.item_id = i.id AND l.country IS NOT NULL LIMIT 1) AS country
                    FROM items i
                    WHERE {base_where}
                      AND i.content_type != 'location_history'
                      {exclude_finance_sql}
                      AND i.primary_date IS NOT NULL
                      AND length(i.primary_date) >= 10
                      AND substr(i.primary_date, 1, 10) >= ?
                      AND substr(i.primary_date, 1, 10) <= ?
                    ORDER BY i.primary_date {'DESC' if order_desc else 'ASC'}
                    LIMIT ?
                    """,
                    [*base_params, d_from, d_to, max(1, min(limit, 2000))],
                ).fetchall()
                if include_items
                else []
            )

            raw_item_entries: list[tuple[str, bool, str, dict[str, Any]]] = []
            social_post_by_tweet_id: dict[str, dict[str, Any]] = {}
            social_post_by_platform_ts: dict[tuple[str, str], dict[str, Any]] = {}
            group_social_media = not content_type

            for r in item_rows:
                p_date = str(r["primary_date"])
                day = p_date[:10]
                hhmm = _extract_local_hhmm(p_date)
                if (t_from or t_to) and hhmm:
                    if t_from and hhmm < t_from:
                        continue
                    if t_to and hhmm > t_to:
                        continue
                elif (t_from or t_to) and not hhmm:
                    continue

                ext = (r["extension"] or "").lower()
                cpath = str(r["canonical_path"] or "")
                entry = {
                    "entry_type": "item",
                    "item_id": r["id"],
                    "title": r["title"],
                    "domain": r["domain"],
                    "content_type": r["content_type"],
                    "source_platform": r["source_platform"],
                    "timestamp": p_date,
                    "end_timestamp": None,
                    "local_time": hhmm,
                    "latitude": r["lat"],
                    "longitude": r["lon"],
                    "place_label": r["place_label"],
                    "city": r["city"],
                    "country": r["country"],
                    "has_thumbnail": ext in _PHOTO_EXTS and r["availability"] == "available",
                    "duration_seconds": r["duration_seconds"],
                    "word_count": r["word_count"],
                }
                if group_social_media and r["content_type"] == "social_post":
                    plat = str(r["source_platform"] or "").lower()
                    if plat in {"twitter", "instagram", "threads"}:
                        if "#tweet:" in cpath:
                            tid = cpath.rsplit("#tweet:", 1)[1].strip()
                            if tid:
                                social_post_by_tweet_id.setdefault(tid, entry)
                        if len(p_date) >= 19:
                            social_post_by_platform_ts.setdefault((plat, p_date), entry)
                raw_item_entries.append((day, bool(hhmm), cpath, entry))

            for day, is_timed, cpath, entry in raw_item_entries:
                if group_social_media and entry["content_type"] in ("photo", "video"):
                    plat = str(entry["source_platform"] or "").lower()
                    if plat in {"twitter", "instagram", "threads"}:
                        parent_post: dict[str, Any] | None = None
                        if plat == "twitter" and ("tweets_media" in cpath.lower() or "community_tweet_media" in cpath.lower()):
                            fname = cpath.replace("\\", "/").rsplit("/", 1)[-1]
                            tid = fname.split("-", 1)[0].strip()
                            if tid:
                                parent_post = social_post_by_tweet_id.get(tid)
                        if parent_post is None and len(entry["timestamp"] or "") >= 19:
                            parent_post = social_post_by_platform_ts.get((plat, entry["timestamp"]))
                        if parent_post is not None:
                            parent_post.setdefault("attachments", []).append(
                                {
                                    "item_id": entry["item_id"],
                                    "content_type": entry["content_type"],
                                    "title": entry["title"],
                                    "has_thumbnail": entry["has_thumbnail"],
                                    "duration_seconds": entry["duration_seconds"],
                                    "word_count": entry["word_count"],
                                }
                            )
                            if parent_post["latitude"] is None and entry["latitude"] is not None:
                                parent_post["latitude"] = entry["latitude"]
                                parent_post["longitude"] = entry["longitude"]
                                parent_post["place_label"] = entry["place_label"]
                                parent_post["city"] = entry["city"]
                                parent_post["country"] = entry["country"]
                            continue
                if is_timed:
                    entries_by_day[day]["timed"].append(entry)
                else:
                    entries_by_day[day]["all_day"].append(entry)

            loc_rows = (
                conn.execute(
                    f"""
                    SELECT l.id, l.item_id, l.latitude, l.longitude, l.end_latitude, l.end_longitude,
                           l.country, l.region, l.city, l.place_label,
                           l.visited_at, l.visited_end_at, l.date_day, l.start_ts, l.end_ts,
                           l.location_kind, l.activity_type, l.distance_meters, l.metadata_json, l.source,
                           i.title, i.domain, i.content_type, i.source_platform
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE {loc_base_where}
                      AND i.content_type = 'location_history'
                      AND l.date_day >= ?
                      AND l.date_day <= ?
                    ORDER BY COALESCE(l.start_ts, 0) {'DESC' if order_desc else 'ASC'}, l.id {'DESC' if order_desc else 'ASC'}
                    LIMIT ?
                    """,
                    [*loc_base_params, d_from, d_to, max(1, min(limit, 2000))],
                ).fetchall()
                if include_locations
                else []
            )

            for r in loc_rows:
                day = r["date_day"]
                if not day:
                    continue
                meta = json.loads(r["metadata_json"] or "{}")
                utc_offset_min = _extract_utc_offset_minutes(meta)
                v_at = _localize_iso(r["visited_at"], utc_offset_min) or day
                v_end_at = _localize_iso(r["visited_end_at"], utc_offset_min)
                hhmm = _extract_local_hhmm(v_at)
                if t_from or t_to:
                    if not hhmm:
                        continue
                    if t_from and hhmm < t_from:
                        continue
                    if t_to and hhmm > t_to:
                        continue

                duration_sec: int | None = None
                if r["start_ts"] is not None and r["end_ts"] is not None and r["end_ts"] >= r["start_ts"]:
                    duration_sec = int(r["end_ts"] - r["start_ts"])

                entry = {
                    "entry_type": "location_event",
                    "location_id": r["id"],
                    "item_id": r["item_id"],
                    "title": r["place_label"] or r["activity_type"] or r["city"] or r["title"],
                    "domain": r["domain"],
                    "content_type": r["content_type"],
                    "source_platform": r["source_platform"],
                    "location_kind": r["location_kind"] or "visit",
                    "timestamp": v_at,
                    "end_timestamp": v_end_at,
                    "local_time": hhmm,
                    "duration_seconds": duration_sec,
                    "latitude": r["latitude"],
                    "longitude": r["longitude"],
                    "end_latitude": r["end_latitude"],
                    "end_longitude": r["end_longitude"],
                    "place_label": r["place_label"],
                    "city": r["city"],
                    "region": r["region"],
                    "country": r["country"],
                    "activity_type": r["activity_type"],
                    "distance_meters": r["distance_meters"],
                    "metadata": meta,
                    "source": r["source"],
                    "has_thumbnail": False,
                }
                if hhmm:
                    entries_by_day[day]["timed"].append(entry)
                else:
                    entries_by_day[day]["all_day"].append(entry)

            # Interleaved Structured Layer 1: Health Workouts & Clinical Records
            if allow_health_layer:
                for wr in conn.execute(
                    f"""
                    SELECT id, item_id, date_day, started_at, ended_at, activity_type,
                           duration_sec, distance_m, calories, steps, avg_hr, peak_hr,
                           elevation_gain_m, source_platform
                    FROM health_workouts
                    WHERE date_day >= ? AND date_day <= ?
                    ORDER BY date_day {'DESC' if order_desc else 'ASC'}, started_at {'DESC' if order_desc else 'ASC'}
                    LIMIT 300
                    """,
                    (d_from, d_to),
                ).fetchall():
                    day = wr["date_day"]
                    ts = wr["started_at"] or day
                    hhmm = _extract_local_hhmm(ts)
                    if t_from or t_to:
                        if not hhmm or (t_from and hhmm < t_from) or (t_to and hhmm > t_to):
                            continue
                    w_entry = {
                        "entry_type": "health_workout",
                        "record_id": wr["id"],
                        "item_id": wr["item_id"],
                        "title": wr["activity_type"] or "Workout",
                        "domain": "Health",
                        "content_type": "health_record",
                        "source_platform": wr["source_platform"] or "",
                        "timestamp": ts,
                        "end_timestamp": wr["ended_at"] or None,
                        "local_time": hhmm,
                        "duration_seconds": int(round(float(wr["duration_sec"]))) if wr["duration_sec"] is not None else None,
                        "distance_meters": round(float(wr["distance_m"]), 1) if wr["distance_m"] is not None else None,
                        "activity_type": wr["activity_type"] or "Workout",
                        "calories": round(float(wr["calories"])) if wr["calories"] is not None else None,
                        "avg_hr": round(float(wr["avg_hr"])) if wr["avg_hr"] is not None else None,
                        "peak_hr": round(float(wr["peak_hr"])) if wr["peak_hr"] is not None else None,
                        "latitude": None,
                        "longitude": None,
                        "place_label": None,
                        "city": None,
                        "country": None,
                        "has_thumbnail": False,
                    }
                    if hhmm:
                        entries_by_day[day]["timed"].append(w_entry)
                    else:
                        entries_by_day[day]["all_day"].append(w_entry)

                for cr in conn.execute(
                    f"""
                    SELECT id, item_id, record_type, recorded_at, date_day, name,
                           value_num, value_text, unit, abnormal_flag, status,
                           provider, institution, source_platform
                    FROM health_clinical_records
                    WHERE date_day >= ? AND date_day <= ?
                    ORDER BY date_day {'DESC' if order_desc else 'ASC'}, recorded_at {'DESC' if order_desc else 'ASC'}, id ASC
                    LIMIT 300
                    """,
                    (d_from, d_to),
                ).fetchall():
                    day = cr["date_day"]
                    ts = cr["recorded_at"] or day
                    hhmm = _extract_local_hhmm(ts)
                    if t_from or t_to:
                        if not hhmm or (t_from and hhmm < t_from) or (t_to and hhmm > t_to):
                            continue
                    val_str = ""
                    if cr["value_num"] is not None:
                        val_str = f"{cr['value_num']:g}" + (f" {cr['unit']}" if cr["unit"] else "")
                    elif cr["value_text"]:
                        val_str = str(cr["value_text"])
                    c_entry = {
                        "entry_type": "health_clinical",
                        "record_id": cr["id"],
                        "item_id": cr["item_id"],
                        "title": cr["name"] or cr["record_type"] or "Clinical Record",
                        "domain": "Health",
                        "content_type": "health_record",
                        "source_platform": cr["source_platform"] or "",
                        "record_type": cr["record_type"] or "record",
                        "value_display": val_str or None,
                        "abnormal_flag": cr["abnormal_flag"] or "",
                        "provider": cr["provider"] or "",
                        "institution": cr["institution"] or "",
                        "timestamp": ts,
                        "end_timestamp": None,
                        "local_time": hhmm,
                        "duration_seconds": None,
                        "latitude": None,
                        "longitude": None,
                        "place_label": cr["institution"] or None,
                        "city": None,
                        "country": None,
                        "has_thumbnail": False,
                    }
                    if hhmm:
                        entries_by_day[day]["timed"].append(c_entry)
                    else:
                        entries_by_day[day]["all_day"].append(c_entry)

            # Interleaved Structured Layer 2: Financial Transactions (opt-in or Finance domain)
            if allow_finance_layer and not (t_from or t_to):
                for fr in conn.execute(
                    f"""
                    SELECT id, item_id, tx_date, account_name, account_type, payee,
                           category, top_category, amount, is_investment, symbol,
                           trade_action, memo, source_platform
                    FROM financial_transactions
                    WHERE is_transfer = 0 AND tx_date >= ? AND tx_date <= ?
                    ORDER BY tx_date {'DESC' if order_desc else 'ASC'}, ABS(amount) DESC, id ASC
                    LIMIT 400
                    """,
                    (d_from, d_to),
                ).fetchall():
                    day = fr["tx_date"]
                    f_entry = {
                        "entry_type": "finance_transaction",
                        "record_id": fr["id"],
                        "item_id": fr["item_id"],
                        "title": fr["payee"] or fr["symbol"] or fr["category"] or "Transaction",
                        "domain": "Finance",
                        "content_type": "financial_record",
                        "source_platform": fr["source_platform"] or "",
                        "timestamp": day,
                        "end_timestamp": None,
                        "local_time": None,
                        "duration_seconds": None,
                        "latitude": None,
                        "longitude": None,
                        "place_label": None,
                        "city": None,
                        "country": None,
                        "has_thumbnail": False,
                        "amount": round(float(fr["amount"] or 0.0), 2),
                        "account_name": fr["account_name"] or "",
                        "category": fr["category"] or fr["top_category"] or "",
                        "memo": fr["memo"] or "",
                        "symbol": fr["symbol"] or "",
                        "trade_action": fr["trade_action"] or "",
                    }
                    entries_by_day[day]["all_day"].append(f_entry)

            # Interleaved Structured Layer 3: Exact-Date Family Milestones (Births, Marriages, Passings)
            if allow_family_layer and not (t_from or t_to):
                person_filter_sql = "AND gi.person_id = ?" if person_id else ""
                person_filter_params: list[Any] = [person_id] if person_id else []
                for g in conn.execute(
                    f"""
                    SELECT gi.id, gi.item_id, gi.display_name, gi.given_name, gi.surname,
                           gi.married_surname, gi.kinship_label, gi.person_id,
                           COALESCE(NULLIF(gi.birth_date, ''), NULLIF(p.birth_date, '')) AS eff_birth_date,
                           COALESCE(NULLIF(gi.birth_place, ''), NULLIF(p.birth_place, '')) AS eff_birth_place,
                           gi.death_date, gi.death_place
                    FROM genealogy_individuals gi
                    LEFT JOIN people p ON p.id = gi.person_id
                    WHERE (
                        (COALESCE(NULLIF(gi.birth_date, ''), NULLIF(p.birth_date, '')) >= ?
                         AND COALESCE(NULLIF(gi.birth_date, ''), NULLIF(p.birth_date, '')) <= ?)
                        OR (gi.death_date >= ? AND gi.death_date <= ?)
                    ) {person_filter_sql}
                    """,
                    [d_from, d_to, d_from, d_to, *person_filter_params],
                ).fetchall():
                    given = (g["given_name"] or "").strip()
                    surn = (g["surname"] or "").strip()
                    married = (g["married_surname"] or "").strip()
                    card_name = (
                        f"{given} {married}".strip()
                        if given and married and married.lower() != surn.lower()
                        else (g["display_name"] or "").strip()
                    )
                    bdate = (g["eff_birth_date"] or "")[:10]
                    if len(bdate) == 10 and d_from <= bdate <= d_to:
                        entries_by_day[bdate]["all_day"].append(
                            {
                                "entry_type": "family_event",
                                "item_id": g["item_id"],
                                "individual_id": g["id"],
                                "person_id": g["person_id"],
                                "event_type": "birth",
                                "title": f"Birth of {card_name}",
                                "kinship_label": g["kinship_label"] or "Family",
                                "domain": "Genealogy",
                                "content_type": "genealogy",
                                "source_platform": "",
                                "timestamp": bdate,
                                "end_timestamp": None,
                                "local_time": None,
                                "duration_seconds": None,
                                "latitude": None,
                                "longitude": None,
                                "place_label": g["eff_birth_place"] or None,
                                "city": None,
                                "country": None,
                                "has_thumbnail": False,
                            }
                        )
                    ddate = (g["death_date"] or "")[:10]
                    if len(ddate) == 10 and d_from <= ddate <= d_to:
                        entries_by_day[ddate]["all_day"].append(
                            {
                                "entry_type": "family_event",
                                "item_id": g["item_id"],
                                "individual_id": g["id"],
                                "person_id": g["person_id"],
                                "event_type": "death",
                                "title": f"Passing of {card_name}",
                                "kinship_label": g["kinship_label"] or "Family",
                                "domain": "Genealogy",
                                "content_type": "genealogy",
                                "source_platform": "",
                                "timestamp": ddate,
                                "end_timestamp": None,
                                "local_time": None,
                                "duration_seconds": None,
                                "latitude": None,
                                "longitude": None,
                                "place_label": g["death_place"] or None,
                                "city": None,
                                "country": None,
                                "has_thumbnail": False,
                            }
                        )

                if not person_id:
                    for fam in conn.execute(
                        """
                        SELECT f.id, f.item_id, f.marriage_date, f.marriage_place,
                               h.display_name AS husband_name, w.display_name AS wife_name
                        FROM genealogy_families f
                        LEFT JOIN genealogy_individuals h ON h.item_id = f.item_id AND h.xref = f.husband_xref
                        LEFT JOIN genealogy_individuals w ON w.item_id = f.item_id AND w.xref = f.wife_xref
                        WHERE f.marriage_date IS NOT NULL
                          AND substr(f.marriage_date, 1, 10) >= ?
                          AND substr(f.marriage_date, 1, 10) <= ?
                        """,
                        (d_from, d_to),
                    ).fetchall():
                        mdate = str(fam["marriage_date"])[:10]
                        if len(mdate) == 10 and d_from <= mdate <= d_to:
                            couple = " & ".join(
                                n for n in (fam["husband_name"], fam["wife_name"]) if n
                            ) or "Family Marriage"
                            entries_by_day[mdate]["all_day"].append(
                                {
                                    "entry_type": "family_event",
                                    "item_id": fam["item_id"],
                                    "individual_id": None,
                                    "person_id": None,
                                    "event_type": "marriage",
                                    "title": f"Marriage: {couple}",
                                    "kinship_label": "Marriage",
                                    "domain": "Genealogy",
                                    "content_type": "genealogy",
                                    "source_platform": "",
                                    "timestamp": mdate,
                                    "end_timestamp": None,
                                    "local_time": None,
                                    "duration_seconds": None,
                                    "latitude": None,
                                    "longitude": None,
                                    "place_label": fam["marriage_place"] or None,
                                    "city": None,
                                    "country": None,
                                    "has_thumbnail": False,
                                }
                            )

            sorted_days = sorted(entries_by_day.keys(), reverse=order_desc)

            # Batch-enrich item entries with snippets, canonical people, and tags/concepts
            all_item_entries: list[dict[str, Any]] = []
            for day in sorted_days:
                for bucket_name in ("timed", "all_day"):
                    for ent in entries_by_day[day][bucket_name]:
                        if ent["entry_type"] == "item":
                            all_item_entries.append(ent)

            unique_item_ids = sorted({ent["item_id"] for ent in all_item_entries})
            snippet_item_ids = sorted(
                {
                    ent["item_id"]
                    for ent in all_item_entries
                    if ent["content_type"] not in ("photo", "video", "location_history")
                }
            )

            snippets_by_item: dict[str, str] = {}
            for offset in range(0, len(snippet_item_ids), 400):
                batch = snippet_item_ids[offset : offset + 400]
                ph = ",".join("?" for _ in batch)
                for cr in conn.execute(
                    f"""
                    SELECT item_id, substr(text, 1, 280) AS snippet
                    FROM chunks
                    WHERE chunk_index = 0 AND item_id IN ({ph})
                    """,
                    batch,
                ).fetchall():
                    cleaned = _clean_snippet(cr["snippet"], max_len=180)
                    if cleaned:
                        snippets_by_item[cr["item_id"]] = cleaned

            people_by_item: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for offset in range(0, len(unique_item_ids), 400):
                batch = unique_item_ids[offset : offset + 400]
                ph = ",".join("?" for _ in batch)
                for pr in conn.execute(
                    f"""
                    SELECT ip.item_id, p.id AS person_id, p.display_name, p.is_primary_user
                    FROM item_people ip
                    JOIN people p ON p.id = ip.person_id
                    WHERE p.status = 'active' AND ip.item_id IN ({ph})
                    ORDER BY COALESCE(p.is_primary_user, 0) ASC, lower(p.display_name) ASC
                    """,
                    batch,
                ).fetchall():
                    lst = people_by_item[pr["item_id"]]
                    if len(lst) < 6 and not any(x["person_id"] == pr["person_id"] for x in lst):
                        lst.append(
                            {
                                "person_id": pr["person_id"],
                                "display_name": pr["display_name"],
                                "is_primary_user": bool(pr["is_primary_user"]),
                            }
                        )

            tags_by_item: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for offset in range(0, len(unique_item_ids), 400):
                batch = unique_item_ids[offset : offset + 400]
                ph = ",".join("?" for _ in batch)
                for tr in conn.execute(
                    f"""
                    SELECT ic.item_id, c.id AS concept_id, c.pref_label AS label
                    FROM item_concepts ic
                    JOIN concepts c ON c.id = ic.concept_id
                    WHERE c.status IN ('canonical', 'unreviewed') AND ic.item_id IN ({ph})
                    ORDER BY lower(c.pref_label) ASC
                    """,
                    batch,
                ).fetchall():
                    lst = tags_by_item[tr["item_id"]]
                    if len(lst) < 5 and not any(x["concept_id"] == tr["concept_id"] for x in lst):
                        lst.append({"concept_id": tr["concept_id"], "label": tr["label"]})

            for ent in all_item_entries:
                iid = ent["item_id"]
                if iid in snippets_by_item:
                    ent["snippet"] = snippets_by_item[iid]
                if iid in people_by_item:
                    ent["people"] = people_by_item[iid]
                if iid in tags_by_item:
                    ent["tags"] = tags_by_item[iid]

            # Per-day Health, Finance, and Family Milestone snapshots (batch-fetched for sorted_days)
            health_by_day: dict[str, dict[str, Any]] = {}
            finance_by_day: dict[str, dict[str, Any]] = {}
            family_by_mmdd: dict[str, list[dict[str, Any]]] = defaultdict(list)

            if sorted_days:
                for offset in range(0, len(sorted_days), 400):
                    batch = sorted_days[offset : offset + 400]
                    ph = ",".join("?" for _ in batch)
                    for hr in conn.execute(
                        f"""
                        SELECT
                            date_day,
                            MAX(steps) AS steps,
                            MAX(sleep_total_min) AS sleep_total_min,
                            MAX(sleep_score) AS sleep_score,
                            AVG(rhr_bpm) AS rhr_bpm,
                            AVG(hrv_rmssd) AS hrv_rmssd,
                            MAX(readiness_score) AS readiness_score,
                            AVG(weight_kg) AS weight_kg
                        FROM health_daily_metrics
                        WHERE date_day IN ({ph})
                        GROUP BY date_day
                        """,
                        batch,
                    ).fetchall():
                        health_by_day[hr["date_day"]] = {
                            "steps": int(hr["steps"]) if hr["steps"] is not None else None,
                            "sleep_total_min": round(float(hr["sleep_total_min"]), 1) if hr["sleep_total_min"] is not None else None,
                            "sleep_score": round(float(hr["sleep_score"])) if hr["sleep_score"] is not None else None,
                            "rhr_bpm": round(float(hr["rhr_bpm"])) if hr["rhr_bpm"] is not None else None,
                            "hrv_rmssd": round(float(hr["hrv_rmssd"])) if hr["hrv_rmssd"] is not None else None,
                            "readiness_score": round(float(hr["readiness_score"])) if hr["readiness_score"] is not None else None,
                            "weight_kg": round(float(hr["weight_kg"]), 1) if hr["weight_kg"] is not None else None,
                            "workouts_count": 0,
                            "workout_minutes": 0,
                            "workout_types": [],
                        }

                    for wr in conn.execute(
                        f"""
                        SELECT
                            date_day,
                            COUNT(*) AS cnt,
                            COALESCE(SUM(duration_sec), 0) AS total_sec,
                            GROUP_CONCAT(DISTINCT NULLIF(activity_type, '')) AS types_csv
                        FROM health_workouts
                        WHERE date_day IN ({ph})
                        GROUP BY date_day
                        """,
                        batch,
                    ).fetchall():
                        hd = health_by_day.setdefault(
                            wr["date_day"],
                            {
                                "steps": None,
                                "sleep_total_min": None,
                                "sleep_score": None,
                                "rhr_bpm": None,
                                "hrv_rmssd": None,
                                "readiness_score": None,
                                "weight_kg": None,
                                "workouts_count": 0,
                                "workout_minutes": 0,
                                "workout_types": [],
                            },
                        )
                        hd["workouts_count"] = int(wr["cnt"] or 0)
                        hd["workout_minutes"] = int(round(float(wr["total_sec"] or 0) / 60.0))
                        hd["workout_types"] = sorted(
                            {t.strip() for t in (wr["types_csv"] or "").split(",") if t.strip()}
                        )[:4]

                    for fr in conn.execute(
                        f"""
                        SELECT
                            tx_date,
                            COUNT(*) AS cnt,
                            COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0) AS total_spend,
                            COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS total_income
                        FROM financial_transactions
                        WHERE is_transfer = 0 AND tx_date IN ({ph})
                        GROUP BY tx_date
                        """,
                        batch,
                    ).fetchall():
                        finance_by_day[fr["tx_date"]] = {
                            "transactions_count": int(fr["cnt"] or 0),
                            "total_spend": round(float(fr["total_spend"] or 0.0), 2),
                            "total_income": round(float(fr["total_income"] or 0.0), 2),
                        }

                # Family milestones matching the MM-DD of returned days
                mmdds = {d[5:10] for d in sorted_days if len(d) >= 10}
                if mmdds:
                    seen_fam_keys: set[tuple[str, str, str]] = set()
                    linked_pids_seen: set[str] = set()

                    def _extract_mmdd_yr(date_str: str | None) -> tuple[str | None, int | None]:
                        s = (date_str or "").strip()
                        if len(s) >= 10 and s[4] == "-" and s[7] == "-":
                            yr = int(s[:4]) if s[:4].isdigit() else None
                            return s[5:10], yr
                        if s.startswith("--") and len(s) >= 7:
                            return s[2:7], None
                        return None, None

                    for g in conn.execute(
                        """
                        SELECT
                            gi.id,
                            gi.display_name,
                            gi.given_name,
                            gi.surname,
                            gi.married_surname,
                            gi.kinship_label,
                            gi.is_deceased,
                            gi.person_id,
                            COALESCE(NULLIF(gi.birth_date, ''), NULLIF(p.birth_date, '')) AS eff_birth_date,
                            COALESCE(NULLIF(gi.birth_place, ''), NULLIF(p.birth_place, '')) AS eff_birth_place,
                            gi.death_date,
                            gi.death_place
                        FROM genealogy_individuals gi
                        LEFT JOIN people p ON p.id = gi.person_id
                        """
                    ).fetchall():
                        pid = g["person_id"]
                        if pid:
                            linked_pids_seen.add(pid)
                        given = (g["given_name"] or "").strip()
                        surn = (g["surname"] or "").strip()
                        married = (g["married_surname"] or "").strip()
                        card_name = (
                            f"{given} {married}".strip()
                            if given and married and married.lower() != surn.lower()
                            else (g["display_name"] or "").strip()
                        )
                        b_mmdd, b_yr = _extract_mmdd_yr(g["eff_birth_date"])
                        if b_mmdd and b_mmdd in mmdds:
                            k = (b_mmdd, "birth", pid or g["id"])
                            if k not in seen_fam_keys:
                                seen_fam_keys.add(k)
                                family_by_mmdd[b_mmdd].append(
                                    {
                                        "id": f"birt_{g['id']}",
                                        "event_type": "birth",
                                        "display_name": card_name,
                                        "kinship_label": g["kinship_label"] or "Family",
                                        "year": b_yr,
                                        "place": g["eff_birth_place"] or "",
                                        "is_deceased": bool(g["is_deceased"]),
                                        "individual_id": g["id"],
                                        "person_id": pid,
                                    }
                                )
                        d_mmdd, d_yr = _extract_mmdd_yr(g["death_date"])
                        if d_mmdd and d_mmdd in mmdds:
                            k = (d_mmdd, "death", pid or g["id"])
                            if k not in seen_fam_keys:
                                seen_fam_keys.add(k)
                                family_by_mmdd[d_mmdd].append(
                                    {
                                        "id": f"deat_{g['id']}",
                                        "event_type": "death",
                                        "display_name": card_name,
                                        "kinship_label": g["kinship_label"] or "Family",
                                        "year": d_yr,
                                        "place": g["death_place"] or "",
                                        "is_deceased": True,
                                        "individual_id": g["id"],
                                        "person_id": pid,
                                    }
                                )

                    rel_labels = {
                        "spouse": "Spouse",
                        "parent": "Parent",
                        "child": "Child",
                        "sibling": "Sibling",
                        "family": "Family",
                    }
                    for p in conn.execute(
                        """
                        SELECT id, display_name, preferred_name, is_primary_user, relationship, birth_date, birth_place
                        FROM people
                        WHERE status = 'active'
                          AND COALESCE(birth_date, '') != ''
                          AND (is_primary_user = 1 OR relationship IN ('spouse', 'parent', 'child', 'sibling', 'family'))
                        """
                    ).fetchall():
                        if p["id"] in linked_pids_seen:
                            continue
                        b_mmdd, b_yr = _extract_mmdd_yr(p["birth_date"])
                        if not b_mmdd or b_mmdd not in mmdds:
                            continue
                        k = (b_mmdd, "birth", p["id"])
                        if k in seen_fam_keys:
                            continue
                        seen_fam_keys.add(k)
                        label = "Self" if p["is_primary_user"] else rel_labels.get(p["relationship"] or "", "Family")
                        family_by_mmdd[b_mmdd].append(
                            {
                                "id": f"pbirt_{p['id']}",
                                "event_type": "birth",
                                "display_name": (p["preferred_name"] or p["display_name"] or "").strip(),
                                "kinship_label": label,
                                "year": b_yr,
                                "place": p["birth_place"] or "",
                                "is_deceased": False,
                                "individual_id": None,
                                "person_id": p["id"],
                            }
                        )

        days_out: list[dict[str, Any]] = []
        total_entries = 0
        comm_types = {"email", "chat_log", "sms_log", "call_log", "voicemail"}

        for day in sorted_days:
            timed = entries_by_day[day]["timed"]
            timed.sort(key=lambda e: (e["local_time"] or "", e["timestamp"] or ""), reverse=order_desc)
            all_day = entries_by_day[day]["all_day"]
            all_day_entries = [*timed, *all_day]
            total_entries += len(all_day_entries)

            # Build Day-at-a-Glance summary
            places_seen: list[str] = []
            places_norm: set[str] = set()
            total_distance = 0.0
            photos_cnt = 0
            visits_cnt = 0
            comms_cnt = 0
            day_people_counts: Counter[str] = Counter()
            day_people_names: dict[str, str] = {}

            for ent in all_day_entries:
                if ent["entry_type"] == "location_event":
                    if ent.get("location_kind") == "activity":
                        if ent.get("distance_meters"):
                            total_distance += float(ent["distance_meters"])
                    else:
                        visits_cnt += 1
                else:
                    ct = ent.get("content_type")
                    if ct == "photo":
                        photos_cnt += 1
                    elif ct in comm_types:
                        comms_cnt += 1
                    for att in ent.get("attachments") or []:
                        if att.get("content_type") == "photo":
                            photos_cnt += 1

                place_parts = [ent.get("city"), ent.get("country")]
                place_str = ", ".join(str(p).strip() for p in place_parts if p and str(p).strip())
                if not place_str and ent.get("place_label"):
                    place_str = str(ent["place_label"]).strip()
                if place_str:
                    p_key = place_str.lower()
                    if p_key not in places_norm and len(places_seen) < 5:
                        places_norm.add(p_key)
                        places_seen.append(place_str)

                for person in ent.get("people") or []:
                    if not person.get("is_primary_user"):
                        pid = person["person_id"]
                        day_people_counts[pid] += 1
                        day_people_names[pid] = person["display_name"]

            day_people = [
                {"person_id": pid, "display_name": day_people_names[pid], "count": cnt}
                for pid, cnt in day_people_counts.most_common(8)
            ]

            day_yr = int(day[:4]) if len(day) >= 4 and day[:4].isdigit() else None
            day_mmdd = day[5:10] if len(day) >= 10 else ""
            raw_fam = family_by_mmdd.get(day_mmdd, [])
            # Only include family events whose birth/death year is <= this day's year (or undated)
            day_fam = [
                {
                    **ev,
                    "is_exact_year": bool(day_yr is not None and ev["year"] == day_yr),
                }
                for ev in raw_fam
                if ev["year"] is None or day_yr is None or ev["year"] <= day_yr
            ]

            days_out.append(
                {
                    "date": day,
                    "count": len(all_day_entries),
                    "timed": timed,
                    "all_day": all_day,
                    "summary": {
                        "places": places_seen,
                        "total_distance_meters": round(total_distance, 1) if total_distance > 0 else None,
                        "photos_count": photos_cnt,
                        "visits_count": visits_cnt,
                        "comms_count": comms_cnt,
                        "people": day_people,
                        "health": health_by_day.get(day),
                        "finance": finance_by_day.get(day),
                        "family_events": day_fam,
                    },
                }
            )

        return {
            "date_from": d_from,
            "date_to": d_to,
            "prev_active_day": prev_active_day,
            "next_active_day": next_active_day,
            "total_entries": total_entries,
            "days": days_out,
        }

    def timeline_activity(
        self,
        *,
        year: int | None = None,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
    ) -> dict[str, Any]:
        """Daily activity counts for a calendar year heatmap + available years & busiest days."""
        base_where, base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            country=country,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        loc_base_where, loc_base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        if country:
            loc_base_where = f"{loc_base_where} AND lower(l.country) = lower(?)"
            loc_base_params = [*loc_base_params, country]
        exclude_finance_sql = (
            ""
            if (domain or "").strip().lower() == "finance" or (content_type or "").strip().lower() == "financial_record"
            else "AND i.content_type != 'financial_record'"
        )

        with self.db.read() as conn:
            year_counts: Counter[int] = Counter()
            for r in conn.execute(
                f"""
                SELECT CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr, COUNT(*) AS cnt
                FROM items i
                WHERE {base_where}
                  AND i.content_type != 'location_history'
                  {exclude_finance_sql}
                  AND i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 10
                  AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                GROUP BY yr
                """,
                base_params,
            ).fetchall():
                year_counts[int(r["yr"])] += int(r["cnt"])

            for r in conn.execute(
                f"""
                SELECT CAST(substr(l.date_day, 1, 4) AS INTEGER) AS yr, COUNT(*) AS cnt
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE {loc_base_where}
                  AND i.content_type = 'location_history'
                  AND l.date_day IS NOT NULL
                  AND length(l.date_day) >= 10
                  AND CAST(substr(l.date_day, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                GROUP BY yr
                """,
                loc_base_params,
            ).fetchall():
                year_counts[int(r["yr"])] += int(r["cnt"])

            available_years = [
                {"year": yr, "count": cnt}
                for yr, cnt in sorted(year_counts.items(), key=lambda x: x[0], reverse=True)
            ]

            target_year = year if year is not None else (available_years[0]["year"] if available_years else None)
            if target_year is None:
                return {
                    "year": None,
                    "total_entries": 0,
                    "active_days_count": 0,
                    "max_day_count": 0,
                    "available_years": [],
                    "days": [],
                    "busiest_days": [],
                }

            y_start = f"{target_year}-01-01"
            y_end = f"{target_year}-12-31"
            day_counts: Counter[str] = Counter()

            for r in conn.execute(
                f"""
                SELECT substr(i.primary_date, 1, 10) AS d, COUNT(*) AS cnt
                FROM items i
                WHERE {base_where}
                  AND i.content_type != 'location_history'
                  {exclude_finance_sql}
                  AND i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 10
                  AND substr(i.primary_date, 1, 10) BETWEEN ? AND ?
                GROUP BY d
                """,
                [*base_params, y_start, y_end],
            ).fetchall():
                day_counts[str(r["d"])] += int(r["cnt"])

            for r in conn.execute(
                f"""
                SELECT l.date_day AS d, COUNT(*) AS cnt
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE {loc_base_where}
                  AND i.content_type = 'location_history'
                  AND l.date_day IS NOT NULL
                  AND l.date_day BETWEEN ? AND ?
                GROUP BY d
                """,
                [*loc_base_params, y_start, y_end],
            ).fetchall():
                day_counts[str(r["d"])] += int(r["cnt"])

        days_list = [{"date": d, "count": c} for d, c in sorted(day_counts.items())]
        busiest = [{"date": d, "count": c} for d, c in day_counts.most_common(5)]
        max_cnt = busiest[0]["count"] if busiest else 0

        return {
            "year": target_year,
            "total_entries": sum(day_counts.values()),
            "active_days_count": len(day_counts),
            "max_day_count": max_cnt,
            "available_years": available_years,
            "days": days_list,
            "busiest_days": busiest,
        }

    def domains_breakdown(
        self,
        *,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        metric: str = "items",
    ) -> dict[str, Any]:
        """Viz 3: Life Domains, platforms, lifelines, structured pillars, classification provenance, content types, extensions, and over-time series."""
        where_sql, params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            year_from=year_from,
            year_to=year_to,
            country=country,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        safe_metric = metric if metric in ("items", "words", "bytes", "records") else "items"
        metric_expr = {
            "items": "COUNT(*)",
            "records": "COUNT(*)",
            "words": "COALESCE(SUM(i.word_count), 0)",
            "bytes": "COALESCE(SUM(i.file_size), 0)",
        }[safe_metric]

        # Platform -> suggested default Life Domain for Unclassified triage guidance
        _SUGGESTED_DOMAIN_BY_PLATFORM: dict[str, str] = {
            "digsby": "Communication",
            "icq": "Communication",
            "trillian": "Communication",
            "outlook": "Communication",
            "gmail": "Communication",
            "google_voice": "Communication",
            "sms_backup": "Communication",
            "whatsapp": "Communication",
            "imessage": "Communication",
            "camera_exif": "Personal & Family",
            "apple_photos": "Personal & Family",
            "google_photos": "Personal & Family",
            "twitter": "Social Media",
            "facebook": "Social Media",
            "instagram": "Social Media",
            "threads": "Social Media",
            "wordpress": "Creative & Publishing",
            "schwab": "Finance",
            "mint": "Finance",
            "quicken": "Finance",
            "simplifi": "Finance",
            "kaiser": "Health",
            "oura": "Health",
            "withings": "Health",
            "wyze": "Health",
            "google_health": "Health",
            "myheritage": "Genealogy",
            "google_timeline": "Travel & Places",
        }

        with self.db.read() as conn:
            domain_rows = conn.execute(
                f"""
                SELECT i.domain,
                       COUNT(*) AS item_count,
                       COALESCE(SUM(i.word_count), 0) AS word_count,
                       COALESCE(SUM(i.file_size), 0) AS total_bytes,
                       SUM(CASE WHEN i.primary_date IS NOT NULL THEN 1 ELSE 0 END) AS dated_count,
                       SUM(CASE WHEN i.content_type = 'photo' THEN 1 ELSE 0 END) AS photo_count,
                       MIN(CASE WHEN i.primary_date IS NOT NULL AND length(i.primary_date) >= 4
                                AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                           THEN CAST(substr(i.primary_date, 1, 4) AS INTEGER) END) AS min_year,
                       MAX(CASE WHEN i.primary_date IS NOT NULL AND length(i.primary_date) >= 4
                                AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                           THEN CAST(substr(i.primary_date, 1, 4) AS INTEGER) END) AS max_year,
                       COALESCE(SUM(CASE WHEN i.duration_seconds > 0 THEN i.duration_seconds ELSE 0 END), 0) AS duration_seconds
                FROM items i
                WHERE {where_sql}
                GROUP BY i.domain
                ORDER BY item_count DESC, i.domain ASC
                """,
                params,
            ).fetchall()

            # Top platforms per domain
            dom_plat_rows = conn.execute(
                f"""
                SELECT i.domain, i.source_platform, COUNT(*) AS cnt
                FROM items i
                WHERE i.source_platform IS NOT NULL AND i.source_platform != '' AND {where_sql}
                GROUP BY i.domain, i.source_platform
                ORDER BY i.domain ASC, cnt DESC
                """,
                params,
            ).fetchall()
            top_plats_by_domain: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for r in dom_plat_rows:
                if len(top_plats_by_domain[r["domain"]]) < 4:
                    top_plats_by_domain[r["domain"]].append(
                        {"source_platform": r["source_platform"], "item_count": int(r["cnt"])}
                    )

            # Structured domain record counts & rich pillar summaries (filter-aware)
            structured_by_domain: dict[str, dict[str, Any]] = {}

            fin_pillar_row = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS tx_count,
                    COUNT(DISTINCT ft.account_name) AS accounts_count,
                    COUNT(DISTINCT NULLIF(ft.source_platform, '')) AS platforms_count,
                    MIN(CASE WHEN ft.tx_year BETWEEN 1800 AND 2100 THEN ft.tx_year END) AS min_year,
                    MAX(CASE WHEN ft.tx_year BETWEEN 1800 AND 2100 THEN ft.tx_year END) AS max_year
                FROM financial_transactions ft
                JOIN items i ON i.id = ft.item_id
                WHERE {where_sql}
                """,
                params,
            ).fetchone()
            fin_cnt = int(fin_pillar_row["tx_count"] or 0)
            if fin_cnt > 0:
                structured_by_domain["Finance"] = {"count": fin_cnt, "label": "transactions"}

            health_daily_row = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS rows_cnt,
                    COUNT(DISTINCT hm.date_day) AS daily_days,
                    MIN(CASE WHEN hm.year BETWEEN 1800 AND 2100 THEN hm.year END) AS min_year,
                    MAX(CASE WHEN hm.year BETWEEN 1800 AND 2100 THEN hm.year END) AS max_year
                FROM health_daily_metrics hm
                JOIN items i ON i.id = hm.item_id
                WHERE {where_sql}
                """,
                params,
            ).fetchone()
            health_metrics_cnt = int(health_daily_row["rows_cnt"] or 0)
            health_workouts_cnt = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM health_workouts hw JOIN items i ON i.id = hw.item_id WHERE {where_sql}",
                    params,
                ).fetchone()[0]
                or 0
            )
            health_clinical_cnt = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM health_clinical_records hc JOIN items i ON i.id = hc.item_id WHERE {where_sql}",
                    params,
                ).fetchone()[0]
                or 0
            )
            health_total = health_metrics_cnt + health_workouts_cnt + health_clinical_cnt
            if health_total > 0:
                structured_by_domain["Health"] = {"count": health_total, "label": "health records"}

            travel_pillar_row = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS loc_points,
                    COUNT(DISTINCT NULLIF(l.country, '')) AS countries_count,
                    COUNT(DISTINCT CASE WHEN l.city IS NOT NULL AND l.city != '' THEN l.city || ',' || COALESCE(l.country, '') END) AS cities_count
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE i.domain = 'Travel & Places' AND {where_sql}
                """,
                params,
            ).fetchone()
            travel_cnt = int(travel_pillar_row["loc_points"] or 0)
            if travel_cnt > 0:
                structured_by_domain["Travel & Places"] = {"count": travel_cnt, "label": "location points"}

            travel_track_cnt = int(
                conn.execute(
                    f"""
                    SELECT COUNT(*) FROM location_track_points tp
                    JOIN items i ON i.id = tp.item_id
                    WHERE {where_sql}
                    """,
                    params,
                ).fetchone()[0]
                or 0
            )

            gen_pillar_row = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS individuals_count,
                    COUNT(DISTINCT NULLIF(gi.birth_place, '')) AS places_count
                FROM genealogy_individuals gi
                JOIN items i ON i.id = gi.item_id
                WHERE {where_sql}
                """,
                params,
            ).fetchone()
            gen_cnt = int(gen_pillar_row["individuals_count"] or 0)
            if gen_cnt > 0:
                structured_by_domain["Genealogy"] = {"count": gen_cnt, "label": "family members"}
            gen_fam_cnt = int(conn.execute("SELECT COUNT(*) FROM genealogy_families").fetchone()[0] or 0)
            has_dna = bool(
                conn.execute(
                    f"SELECT 1 FROM items i WHERE i.source_platform = '23andme' AND {where_sql} LIMIT 1",
                    params,
                ).fetchone()
            )

            pillars = {
                "finance": {
                    "transactions": fin_cnt,
                    "accounts": int(fin_pillar_row["accounts_count"] or 0),
                    "platforms": int(fin_pillar_row["platforms_count"] or 0),
                    "min_year": int(fin_pillar_row["min_year"]) if fin_pillar_row["min_year"] is not None else None,
                    "max_year": int(fin_pillar_row["max_year"]) if fin_pillar_row["max_year"] is not None else None,
                },
                "health": {
                    "daily_days": int(health_daily_row["daily_days"] or 0),
                    "workouts": health_workouts_cnt,
                    "clinical_records": health_clinical_cnt,
                    "total_records": health_total,
                    "min_year": int(health_daily_row["min_year"]) if health_daily_row["min_year"] is not None else None,
                    "max_year": int(health_daily_row["max_year"]) if health_daily_row["max_year"] is not None else None,
                },
                "genealogy": {
                    "individuals": gen_cnt,
                    "families": gen_fam_cnt if gen_cnt > 0 else 0,
                    "places_count": int(gen_pillar_row["places_count"] or 0),
                    "has_dna": has_dna,
                },
                "travel": {
                    "location_points": travel_cnt,
                    "track_points": travel_track_cnt,
                    "countries_count": int(travel_pillar_row["countries_count"] or 0),
                    "cities_count": int(travel_pillar_row["cities_count"] or 0),
                },
            }

            domains = []
            for r in domain_rows:
                dom_name = r["domain"]
                ic = int(r["item_count"])
                sr = structured_by_domain.get(dom_name)
                sr_cnt = int(sr["count"]) if sr else 0
                domains.append(
                    {
                        "domain": dom_name,
                        "item_count": ic,
                        "record_count": ic + sr_cnt,
                        "word_count": int(r["word_count"]),
                        "total_bytes": int(r["total_bytes"]),
                        "dated_count": int(r["dated_count"]),
                        "photo_count": int(r["photo_count"] or 0),
                        "min_year": int(r["min_year"]) if r["min_year"] is not None else None,
                        "max_year": int(r["max_year"]) if r["max_year"] is not None else None,
                        "duration_seconds": round(float(r["duration_seconds"] or 0), 1),
                        "top_platforms": top_plats_by_domain.get(dom_name, []),
                        "structured_records": sr,
                    }
                )

            # Source platforms breakdown + platform x content_type mix
            plat_rows = conn.execute(
                f"""
                SELECT COALESCE(NULLIF(i.source_platform, ''), 'local_file') AS source_platform,
                       COUNT(*) AS item_count,
                       COALESCE(SUM(i.word_count), 0) AS word_count,
                       COALESCE(SUM(i.file_size), 0) AS total_bytes,
                       SUM(CASE WHEN i.primary_date IS NOT NULL THEN 1 ELSE 0 END) AS dated_count,
                       MIN(CASE WHEN i.primary_date IS NOT NULL AND length(i.primary_date) >= 4
                                AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                           THEN CAST(substr(i.primary_date, 1, 4) AS INTEGER) END) AS min_year,
                       MAX(CASE WHEN i.primary_date IS NOT NULL AND length(i.primary_date) >= 4
                                AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                           THEN CAST(substr(i.primary_date, 1, 4) AS INTEGER) END) AS max_year,
                       COALESCE(SUM(CASE WHEN i.duration_seconds > 0 THEN i.duration_seconds ELSE 0 END), 0) AS duration_seconds,
                       GROUP_CONCAT(DISTINCT i.domain) AS domains_csv
                FROM items i
                WHERE {where_sql}
                GROUP BY COALESCE(NULLIF(i.source_platform, ''), 'local_file')
                ORDER BY item_count DESC, source_platform ASC
                """,
                params,
            ).fetchall()

            plat_ct_rows = conn.execute(
                f"""
                SELECT COALESCE(NULLIF(i.source_platform, ''), 'local_file') AS source_platform,
                       i.content_type,
                       COUNT(*) AS cnt
                FROM items i
                WHERE {where_sql}
                GROUP BY COALESCE(NULLIF(i.source_platform, ''), 'local_file'), i.content_type
                ORDER BY source_platform ASC, cnt DESC
                """,
                params,
            ).fetchall()
            plat_ct_map: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for r in plat_ct_rows:
                plat_ct_map[r["source_platform"]].append(
                    {"content_type": r["content_type"], "item_count": int(r["cnt"])}
                )

            platforms = [
                {
                    "source_platform": r["source_platform"],
                    "item_count": int(r["item_count"]),
                    "word_count": int(r["word_count"]),
                    "total_bytes": int(r["total_bytes"]),
                    "dated_count": int(r["dated_count"]),
                    "min_year": int(r["min_year"]) if r["min_year"] is not None else None,
                    "max_year": int(r["max_year"]) if r["max_year"] is not None else None,
                    "duration_seconds": round(float(r["duration_seconds"] or 0), 1),
                    "domains": sorted(d for d in (r["domains_csv"] or "").split(",") if d),
                    "content_types": plat_ct_map.get(r["source_platform"], []),
                }
                for r in plat_rows
            ]

            content_types = [
                {
                    "content_type": r["content_type"],
                    "item_count": int(r["item_count"]),
                    "word_count": int(r["word_count"]),
                    "total_bytes": int(r["total_bytes"]),
                    "duration_seconds": round(float(r["duration_seconds"] or 0), 1),
                }
                for r in conn.execute(
                    f"""
                    SELECT i.content_type,
                           COUNT(*) AS item_count,
                           COALESCE(SUM(i.word_count), 0) AS word_count,
                           COALESCE(SUM(i.file_size), 0) AS total_bytes,
                           COALESCE(SUM(CASE WHEN i.duration_seconds > 0 THEN i.duration_seconds ELSE 0 END), 0) AS duration_seconds
                    FROM items i
                    WHERE {where_sql}
                    GROUP BY i.content_type
                    ORDER BY item_count DESC, i.content_type ASC
                    """,
                    params,
                ).fetchall()
            ]

            extensions = [
                {
                    "extension": r["extension"] or "(none)",
                    "item_count": int(r["item_count"]),
                    "total_bytes": int(r["total_bytes"]),
                }
                for r in conn.execute(
                    f"""
                    SELECT i.extension,
                           COUNT(*) AS item_count,
                           COALESCE(SUM(i.file_size), 0) AS total_bytes
                    FROM items i
                    WHERE i.parent_item_id IS NULL AND {where_sql}
                    GROUP BY i.extension
                    ORDER BY item_count DESC, i.extension ASC
                    LIMIT 25
                    """,
                    params,
                ).fetchall()
            ]

            # Summary KPIs (reactive to active filters)
            sources_count = int(
                conn.execute(
                    f"SELECT COUNT(DISTINCT i.source_id) FROM items i WHERE {where_sql}",
                    params,
                ).fetchone()[0]
                or 0
            )
            canonical_domain_names = [
                r["name"]
                for r in conn.execute("SELECT name FROM life_domains ORDER BY lower(name) ASC").fetchall()
            ]
            active_domain_set = {d["domain"] for d in domains}
            empty_canonical_domains = [
                n for n in canonical_domain_names if n not in active_domain_set and n != "Unclassified"
            ]

            total_items = sum(d["item_count"] for d in domains)
            total_structured_records = sum(
                int(d["structured_records"]["count"]) for d in domains if d["structured_records"]
            )
            total_words = sum(d["word_count"] for d in domains)
            total_bytes = sum(d["total_bytes"] for d in domains)
            dated_count = sum(d["dated_count"] for d in domains)
            unclassified_count = sum(
                d["item_count"] for d in domains if d["domain"] in ("Unclassified", "Misc")
            )
            classified_count = max(0, total_items - unclassified_count)
            total_duration_seconds = round(sum(d["duration_seconds"] for d in domains), 1)
            valid_min_years = [d["min_year"] for d in domains if d["min_year"] is not None]
            valid_max_years = [d["max_year"] for d in domains if d["max_year"] is not None]

            summary = {
                "active_domains": len(domains),
                "total_canonical_domains": len(canonical_domain_names),
                "platforms_count": len(platforms),
                "sources_count": sources_count,
                "total_items": total_items,
                "total_structured_records": total_structured_records,
                "total_records": total_items + total_structured_records,
                "total_words": total_words,
                "total_bytes": total_bytes,
                "dated_count": dated_count,
                "dated_pct": round(100.0 * dated_count / total_items, 1) if total_items else 0.0,
                "classified_count": classified_count,
                "unclassified_count": unclassified_count,
                "classified_pct": round(100.0 * classified_count / total_items, 1) if total_items else 0.0,
                "total_duration_seconds": total_duration_seconds,
                "min_year": min(valid_min_years) if valid_min_years else None,
                "max_year": max(valid_max_years) if valid_max_years else None,
            }

            # Classification provenance & Unclassified triage breakdown
            prov_rows = conn.execute(
                f"""
                SELECT COALESCE(NULLIF(i.domain_source, ''), 'auto') AS domain_source,
                       COUNT(*) AS cnt
                FROM items i
                WHERE {where_sql}
                GROUP BY COALESCE(NULLIF(i.domain_source, ''), 'auto')
                ORDER BY cnt DESC
                """,
                params,
            ).fetchall()

            unclass_plat_rows = conn.execute(
                f"""
                SELECT COALESCE(NULLIF(i.source_platform, ''), 'local_file') AS source_platform,
                       COUNT(*) AS item_count,
                       COALESCE(SUM(i.word_count), 0) AS word_count,
                       COALESCE(SUM(i.file_size), 0) AS total_bytes
                FROM items i
                WHERE i.domain IN ('Unclassified', 'Misc') AND {where_sql}
                GROUP BY COALESCE(NULLIF(i.source_platform, ''), 'local_file')
                ORDER BY item_count DESC
                LIMIT 10
                """,
                params,
            ).fetchall()

            classification_provenance = {
                "by_source": [
                    {"domain_source": r["domain_source"], "count": int(r["cnt"])}
                    for r in prov_rows
                ],
                "unclassified_by_platform": [
                    {
                        "source_platform": r["source_platform"],
                        "item_count": int(r["item_count"]),
                        "word_count": int(r["word_count"]),
                        "total_bytes": int(r["total_bytes"]),
                        "suggested_domain": _SUGGESTED_DOMAIN_BY_PLATFORM.get(
                            str(r["source_platform"]).lower(), "Personal & Family"
                        ),
                    }
                    for r in unclass_plat_rows
                ],
                "empty_canonical_domains": empty_canonical_domains,
            }

            # Helper to pivot (year, key, val) rows into stacked series for top N keys + Other
            def _build_over_time(
                rows_in: list[Any],
                top_keys: list[str],
                key_col: str,
            ) -> tuple[list[str], list[dict[str, Any]]]:
                by_yr: dict[int, dict[str, Any]] = {}
                for rr in rows_in:
                    yr = int(rr["yr"])
                    k = rr[key_col]
                    bucket = k if k in top_keys else "Other"
                    row_d = by_yr.setdefault(yr, {"year": yr, **{tk: 0 for tk in top_keys}, "Other": 0})
                    row_d[bucket] += int(rr["val"] or 0)
                s_keys = list(top_keys)
                if any(v.get("Other", 0) > 0 for v in by_yr.values()):
                    s_keys.append("Other")
                return s_keys, [by_yr[y] for y in sorted(by_yr.keys())]

            metric_field = {
                "items": "item_count",
                "records": "record_count",
                "words": "word_count",
                "bytes": "total_bytes",
            }[safe_metric]

            top_domain_names = [
                d["domain"] for d in sorted(domains, key=lambda x: (-x[metric_field], x["domain"]))[:7]
            ]
            yr_dom_rows = list(
                conn.execute(
                    f"""
                    SELECT CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr,
                           i.domain AS k,
                           {metric_expr} AS val
                    FROM items i
                    WHERE i.primary_date IS NOT NULL
                      AND length(i.primary_date) >= 4
                      AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                      AND {where_sql}
                    GROUP BY yr, i.domain
                    ORDER BY yr ASC
                    """,
                    params,
                ).fetchall()
            )

            # When metric == 'records', enrich yearly domain series with structured records!
            if safe_metric == "records":
                extra_dom_rows: list[dict[str, Any]] = []
                for rr in conn.execute(
                    f"""
                    SELECT ft.tx_year AS yr, COUNT(*) AS val
                    FROM financial_transactions ft
                    JOIN items i ON i.id = ft.item_id
                    WHERE ft.tx_year BETWEEN 1800 AND 2100 AND {where_sql}
                    GROUP BY ft.tx_year
                    """,
                    params,
                ).fetchall():
                    extra_dom_rows.append({"yr": rr["yr"], "k": "Finance", "val": rr["val"]})

                for rr in conn.execute(
                    f"""
                    SELECT hm.year AS yr, COUNT(*) AS val
                    FROM health_daily_metrics hm
                    JOIN items i ON i.id = hm.item_id
                    WHERE hm.year BETWEEN 1800 AND 2100 AND {where_sql}
                    GROUP BY hm.year
                    """,
                    params,
                ).fetchall():
                    extra_dom_rows.append({"yr": rr["yr"], "k": "Health", "val": rr["val"]})

                for rr in conn.execute(
                    f"""
                    SELECT CAST(substr(hw.date_day, 1, 4) AS INTEGER) AS yr, COUNT(*) AS val
                    FROM health_workouts hw
                    JOIN items i ON i.id = hw.item_id
                    WHERE length(hw.date_day) >= 4
                      AND CAST(substr(hw.date_day, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                      AND {where_sql}
                    GROUP BY yr
                    """,
                    params,
                ).fetchall():
                    extra_dom_rows.append({"yr": rr["yr"], "k": "Health", "val": rr["val"]})

                for rr in conn.execute(
                    f"""
                    SELECT hc.year AS yr, COUNT(*) AS val
                    FROM health_clinical_records hc
                    JOIN items i ON i.id = hc.item_id
                    WHERE hc.year BETWEEN 1800 AND 2100 AND {where_sql}
                    GROUP BY hc.year
                    """,
                    params,
                ).fetchall():
                    extra_dom_rows.append({"yr": rr["yr"], "k": "Health", "val": rr["val"]})

                for rr in conn.execute(
                    f"""
                    SELECT CAST(substr(COALESCE(NULLIF(l.visited_at, ''), i.primary_date), 1, 4) AS INTEGER) AS yr,
                           COUNT(*) AS val
                    FROM item_locations l
                    JOIN items i ON i.id = l.item_id
                    WHERE i.domain = 'Travel & Places'
                      AND COALESCE(NULLIF(l.visited_at, ''), i.primary_date) IS NOT NULL
                      AND length(COALESCE(NULLIF(l.visited_at, ''), i.primary_date)) >= 4
                      AND CAST(substr(COALESCE(NULLIF(l.visited_at, ''), i.primary_date), 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                      AND {where_sql}
                    GROUP BY yr
                    """,
                    params,
                ).fetchall():
                    extra_dom_rows.append({"yr": rr["yr"], "k": "Travel & Places", "val": rr["val"]})

                yr_dom_rows.extend(extra_dom_rows)

            plat_metric_field = "item_count" if safe_metric == "records" else metric_field
            top_platform_names = [
                p["source_platform"] for p in sorted(platforms, key=lambda x: (-x[plat_metric_field], x["source_platform"]))[:8]
            ]
            yr_plat_rows = conn.execute(
                f"""
                SELECT CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr,
                       COALESCE(NULLIF(i.source_platform, ''), 'local_file') AS k,
                       {metric_expr} AS val
                FROM items i
                WHERE i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 4
                  AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                  AND {where_sql}
                GROUP BY yr, k
                ORDER BY yr ASC
                """,
                params,
            ).fetchall()

            # Platform Lifelines (yearly item counts per platform for chronological Gantt)
            lifeline_yearly_map: dict[str, list[dict[str, int]]] = defaultdict(list)
            for rr in conn.execute(
                f"""
                SELECT COALESCE(NULLIF(i.source_platform, ''), 'local_file') AS sp,
                       CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr,
                       COUNT(*) AS cnt
                FROM items i
                WHERE i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 4
                  AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1970 AND 2100
                  AND {where_sql}
                GROUP BY sp, yr
                ORDER BY sp ASC, yr ASC
                """,
                params,
            ).fetchall():
                lifeline_yearly_map[rr["sp"]].append({"year": int(rr["yr"]), "count": int(rr["cnt"])})

            platform_lifelines = []
            for p in platforms:
                yr_list = lifeline_yearly_map.get(p["source_platform"], [])
                if not yr_list:
                    continue
                platform_lifelines.append(
                    {
                        "source_platform": p["source_platform"],
                        "item_count": p["item_count"],
                        "min_year": yr_list[0]["year"],
                        "max_year": yr_list[-1]["year"],
                        "domains": p["domains"],
                        "yearly": yr_list,
                    }
                )
            platform_lifelines.sort(key=lambda x: (x["min_year"], -x["item_count"], x["source_platform"]))

            top_ct_names = [
                c["content_type"] for c in sorted(content_types, key=lambda x: (-x[plat_metric_field], x["content_type"]))[:8]
            ]
            yr_ct_rows = conn.execute(
                f"""
                SELECT CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr,
                       i.content_type AS k,
                       {metric_expr} AS val
                FROM items i
                WHERE i.primary_date IS NOT NULL
                  AND length(i.primary_date) >= 4
                  AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1800 AND 2100
                  AND {where_sql}
                GROUP BY yr, i.content_type
                ORDER BY yr ASC
                """,
                params,
            ).fetchall()

            # Spotlight photo highlights when a specific domain or platform is focused
            spotlight_photos: list[dict[str, Any]] = []
            if domain or source_platform:
                photo_rows = conn.execute(
                    f"""
                    SELECT i.id, i.title, i.primary_date,
                           (
                               SELECT COALESCE(
                                   NULLIF(TRIM(COALESCE(l.city, '') || CASE WHEN l.city != '' AND l.country != '' THEN ', ' ELSE '' END || COALESCE(l.country, '')), ''),
                                   l.place_label
                               )
                               FROM item_locations l
                               WHERE l.item_id = i.id
                               LIMIT 1
                           ) AS place
                    FROM items i
                    WHERE i.content_type = 'photo'
                      AND i.availability = 'available'
                      AND {where_sql}
                    ORDER BY i.primary_date DESC NULLS LAST, i.imported_at DESC
                    LIMIT 6
                    """,
                    params,
                ).fetchall()
                for pr in photo_rows:
                    pdate = pr["primary_date"] or ""
                    pyr = int(pdate[:4]) if len(pdate) >= 4 and pdate[:4].isdigit() else None
                    spotlight_photos.append(
                        {
                            "id": pr["id"],
                            "title": pr["title"],
                            "primary_date": pdate or None,
                            "year": pyr,
                            "place": pr["place"] or None,
                        }
                    )

        domain_series_keys, domains_over_time = _build_over_time(yr_dom_rows, top_domain_names, "k")
        platform_series_keys, platforms_over_time = _build_over_time(yr_plat_rows, top_platform_names, "k")
        content_type_series_keys, content_types_over_time = _build_over_time(yr_ct_rows, top_ct_names, "k")

        return {
            "metric": safe_metric,
            "summary": summary,
            "pillars": pillars,
            "domains": domains,
            "platforms": platforms,
            "platform_lifelines": platform_lifelines[:28],
            "content_types": content_types,
            "extensions": extensions,
            "classification_provenance": classification_provenance,
            "spotlight_photos": spotlight_photos,
            "domain_series_keys": domain_series_keys,
            "domains_over_time": domains_over_time,
            "platform_series_keys": platform_series_keys,
            "platforms_over_time": platforms_over_time,
            "content_type_series_keys": content_type_series_keys,
            "content_types_over_time": content_types_over_time,
        }

    def archive_health(
        self,
        *,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        country: str | None = None,
        tag: str | None = None,
    ) -> dict[str, Any]:
        """Viz 4: Actionable Archive Health & Coverage KPIs and drill-down lists."""
        where_sql, params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            year_from=year_from,
            year_to=year_to,
            country=country,
            tag=tag,
        )
        with self.db.read() as conn:
            summary_row = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS total_items,
                    SUM(CASE WHEN i.availability = 'missing' THEN 1 ELSE 0 END) AS missing_count,
                    SUM(CASE WHEN i.availability = 'offline' THEN 1 ELSE 0 END) AS offline_count,
                    SUM(CASE WHEN i.extraction_status = 'unsupported' THEN 1 ELSE 0 END) AS unsupported_count,
                    SUM(CASE WHEN i.extraction_status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
                    SUM(CASE WHEN i.extension = '.pdf' AND (i.metadata_json LIKE '%"needs_ocr": true%' OR i.extraction_status = 'metadata_only') THEN 1 ELSE 0 END) AS pdfs_needing_ocr_count,
                    SUM(CASE WHEN i.domain IN ('Unclassified', 'Misc') THEN 1 ELSE 0 END) AS unclassified_count,
                    SUM(CASE WHEN i.primary_date IS NULL THEN 1 ELSE 0 END) AS missing_date_count,
                    SUM(CASE WHEN i.content_type IN ('photo', 'video') AND NOT EXISTS (SELECT 1 FROM item_locations l WHERE l.item_id = i.id) THEN 1 ELSE 0 END) AS media_missing_gps_count
                FROM items i
                WHERE {where_sql}
                """,
                params,
            ).fetchone()

            # Duplicate content hashes (top-level non-empty files)
            dup_hashes = conn.execute(
                f"""
                SELECT i.content_hash, COUNT(*) AS copy_count, MAX(i.file_size) AS unit_size
                FROM items i
                WHERE i.parent_item_id IS NULL AND i.file_size > 0 AND {where_sql}
                GROUP BY i.content_hash
                HAVING COUNT(*) > 1
                ORDER BY (COUNT(*) - 1) * MAX(i.file_size) DESC, copy_count DESC
                LIMIT 100
                """,
                params,
            ).fetchall()

            duplicate_groups: list[dict[str, Any]] = []
            total_dup_files = 0
            reclaimable_bytes = 0
            for dh in dup_hashes:
                copies = [
                    dict(r)
                    for r in conn.execute(
                        """
                        SELECT i.id, i.title, i.canonical_path, i.domain, i.file_size, i.availability, s.name AS source_name
                        FROM items i
                        JOIN sources s ON s.id = i.source_id
                        WHERE i.content_hash = ? AND i.parent_item_id IS NULL
                        ORDER BY i.canonical_path ASC
                        """,
                        (dh["content_hash"],),
                    ).fetchall()
                ]
                extra = int(dh["copy_count"]) - 1
                total_dup_files += extra
                reclaimable_bytes += extra * int(dh["unit_size"] or 0)
                duplicate_groups.append(
                    {
                        "content_hash": dh["content_hash"],
                        "copy_count": int(dh["copy_count"]),
                        "file_size": int(dh["unit_size"] or 0),
                        "reclaimable_bytes": extra * int(dh["unit_size"] or 0),
                        "items": copies,
                    }
                )

            missing_offline_items = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT i.id, i.title, i.canonical_path, i.domain, i.availability, i.file_size,
                           i.updated_at, s.name AS source_name, s.id AS source_id
                    FROM items i
                    JOIN sources s ON s.id = i.source_id
                    WHERE i.availability IN ('missing', 'offline') AND {where_sql}
                    ORDER BY i.updated_at DESC
                    LIMIT 100
                    """,
                    params,
                ).fetchall()
            ]

            unsupported_by_ext = [
                {
                    "extension": r["extension"] or "(no ext)",
                    "count": int(r["cnt"]),
                    "total_bytes": int(r["total_bytes"]),
                    "sample_warning": r["sample_warning"],
                }
                for r in conn.execute(
                    f"""
                    SELECT i.extension,
                           COUNT(*) AS cnt,
                           COALESCE(SUM(i.file_size), 0) AS total_bytes,
                           MAX(i.warning) AS sample_warning
                    FROM items i
                    WHERE i.extraction_status = 'unsupported' AND {where_sql}
                    GROUP BY i.extension
                    ORDER BY cnt DESC
                    """,
                    params,
                ).fetchall()
            ]

            pdfs_needing_ocr = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT i.id, i.title, i.canonical_path, i.domain, i.file_size, i.warning
                    FROM items i
                    WHERE i.extension = '.pdf'
                      AND (i.metadata_json LIKE '%"needs_ocr": true%' OR i.extraction_status = 'metadata_only')
                      AND {where_sql}
                    ORDER BY i.file_size DESC
                    LIMIT 100
                    """,
                    params,
                ).fetchall()
            ]

            unclassified_items = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT i.id, i.title, i.canonical_path, i.domain, i.content_type, i.extension, i.file_size
                    FROM items i
                    WHERE i.domain IN ('Unclassified', 'Misc') AND {where_sql}
                    ORDER BY i.updated_at DESC
                    LIMIT 100
                    """,
                    params,
                ).fetchall()
            ]

        total_items = int(summary_row["total_items"] or 0)
        dated_pct = (
            round(100.0 * (total_items - int(summary_row["missing_date_count"] or 0)) / total_items, 1)
            if total_items
            else 0.0
        )

        return {
            "kpis": {
                "total_items": total_items,
                "duplicate_groups": len(duplicate_groups),
                "duplicate_extra_files": total_dup_files,
                "reclaimable_bytes": reclaimable_bytes,
                "missing_count": int(summary_row["missing_count"] or 0),
                "offline_count": int(summary_row["offline_count"] or 0),
                "unsupported_count": int(summary_row["unsupported_count"] or 0),
                "failed_count": int(summary_row["failed_count"] or 0),
                "pdfs_needing_ocr_count": int(summary_row["pdfs_needing_ocr_count"] or 0),
                "unclassified_count": int(summary_row["unclassified_count"] or 0),
                "missing_date_count": int(summary_row["missing_date_count"] or 0),
                "dated_coverage_pct": dated_pct,
                "media_missing_gps_count": int(summary_row["media_missing_gps_count"] or 0),
            },
            "duplicate_groups": duplicate_groups,
            "missing_offline_items": missing_offline_items,
            "unsupported_by_ext": unsupported_by_ext,
            "pdfs_needing_ocr": pdfs_needing_ocr,
            "unclassified_items": unclassified_items,
        }

    def top_mentions(
        self,
        *,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        country: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        include_self: bool = False,
        canonical_only: bool = False,
        limit: int = 25,
    ) -> dict[str, Any]:
        """Viz 5: LLM-free frequency rankings & yearly sparklines for people, places, canonical concepts, organizations, and recurring terms."""
        where_sql, params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            year_from=year_from,
            year_to=year_to,
            country=country,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        loc_where_sql, loc_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            year_from=year_from,
            year_to=year_to,
            tag=tag,
            person_id=person_id,
            concept_id=concept_id,
        )
        if country:
            loc_where_sql = f"{loc_where_sql} AND lower(l.country) = lower(?)"
            loc_params = [*loc_params, country]

        self_filter_sql = "" if include_self else "AND COALESCE(p.is_primary_user, 0) = 0"
        concept_status_sql = "c.status = 'canonical'" if canonical_only else "c.status IN ('canonical', 'unreviewed')"

        with self.db.read() as conn:
            active_person_norms = {
                r[0]
                for r in conn.execute(
                    """
                    SELECT lower(trim(display_name)) FROM people WHERE status = 'active'
                    UNION
                    SELECT pi.normalized_value
                    FROM person_identities pi
                    JOIN people p ON p.id = pi.person_id
                    WHERE p.status = 'active'
                      AND pi.identifier_type IN ('name', 'xmp_face', 'alias')
                    """
                ).fetchall()
                if r[0]
            }

            person_rows = conn.execute(
                f"""
                SELECT p.id AS person_id, p.display_name, p.is_primary_user,
                       ip.verified, ip.source,
                       i.id AS item_id, i.primary_date
                FROM item_people ip
                JOIN people p ON p.id = ip.person_id
                JOIN items i ON i.id = ip.item_id
                WHERE p.status = 'active' {self_filter_sql} AND {where_sql}
                """,
                params,
            ).fetchall()

            concept_rows = conn.execute(
                f"""
                SELECT c.id AS concept_id, c.pref_label, c.normalized_label, c.concept_kind, c.status,
                       ic.verified, ic.source,
                       i.id AS item_id, i.primary_date
                FROM item_concepts ic
                JOIN concepts c ON c.id = ic.concept_id
                JOIN items i ON i.id = ic.item_id
                WHERE {concept_status_sql}
                  AND {where_sql}
                """,
                params,
            ).fetchall()

            place_tag_rows = conn.execute(
                f"""
                SELECT t.value, t.normalized_value,
                       i.id AS item_id, i.primary_date
                FROM item_tags t
                JOIN items i ON i.id = t.item_id
                WHERE t.tag_type = 'place' AND {where_sql}
                """,
                params,
            ).fetchall()

            loc_rows = conn.execute(
                f"""
                SELECT l.country, l.city, l.place_label, l.visited_at,
                       i.id AS item_id, i.primary_date
                FROM item_locations l
                JOIN items i ON i.id = l.item_id
                WHERE {loc_where_sql}
                """,
                loc_params,
            ).fetchall()

            title_rows = conn.execute(
                f"""
                SELECT i.id, i.title, i.primary_date
                FROM items i
                WHERE {where_sql}
                LIMIT 10000
                """,
                params,
            ).fetchall()

        def _extract_year(dt_val: str | None) -> int | None:
            if dt_val and len(dt_val) >= 4 and dt_val[:4].isdigit():
                y = int(dt_val[:4])
                if 1800 <= y <= 2100:
                    return y
            return None

        # Aggregate canonical people (consolidating all aliases and excluding ignored/merged records)
        people_map: dict[str, dict[str, Any]] = {}
        for r in person_rows:
            pid = r["person_id"]
            entry = people_map.get(pid)
            if entry is None:
                entry = {
                    "person_id": pid,
                    "value": r["display_name"],
                    "tag_type": "person",
                    "is_primary_user": bool(r["is_primary_user"]),
                    "item_ids": set(),
                    "verified": False,
                    "sources": set(),
                    "by_year": defaultdict(set),
                }
                people_map[pid] = entry
            entry["item_ids"].add(r["item_id"])
            if r["verified"]:
                entry["verified"] = True
            if r["source"]:
                entry["sources"].add(r["source"])
            yr = _extract_year(r["primary_date"])
            if yr is not None:
                entry["by_year"][yr].add(r["item_id"])

        # Aggregate canonical concepts (excluding ignored/merged and people names/aliases)
        keyword_map: dict[str, dict[str, Any]] = {}
        org_map: dict[str, dict[str, Any]] = {}

        for r in concept_rows:
            cid = r["concept_id"]
            ckind = r["concept_kind"] or "topic"
            if ckind == "place":
                continue
            if r["normalized_label"] in active_person_norms:
                continue
            target_map = org_map if ckind == "organization" else keyword_map
            entry = target_map.get(cid)
            if entry is None:
                entry = {
                    "concept_id": cid,
                    "value": r["pref_label"],
                    "tag_type": ckind,
                    "verified": r["status"] == "canonical",
                    "item_ids": set(),
                    "sources": set(),
                    "by_year": defaultdict(set),
                }
                target_map[cid] = entry
            entry["item_ids"].add(r["item_id"])
            if r["verified"]:
                entry["verified"] = True
            if r["source"]:
                entry["sources"].add(r["source"])
            yr = _extract_year(r["primary_date"])
            if yr is not None:
                entry["by_year"][yr].add(r["item_id"])

        # Places (combined from item_locations city/country + manual place tags)
        places_map: dict[str, dict[str, Any]] = {}
        for r in loc_rows:
            label = ", ".join(filter(None, [r["city"], r["country"]])) or (r["country"] or r["place_label"] or "")
            label = label.strip()
            if not label:
                continue
            key = label.lower()
            entry = places_map.get(key)
            if entry is None:
                entry = {
                    "value": label,
                    "country": r["country"],
                    "city": r["city"],
                    "item_ids": set(),
                    "by_year": defaultdict(set),
                }
                places_map[key] = entry
            entry["item_ids"].add(r["item_id"])
            yr = _extract_year(r["visited_at"] or r["primary_date"])
            if yr is not None:
                entry["by_year"][yr].add(r["item_id"])

        for r in place_tag_rows:
            key = r["normalized_value"]
            entry = places_map.get(key)
            if entry is None:
                entry = {
                    "value": r["value"],
                    "country": None,
                    "city": None,
                    "item_ids": set(),
                    "by_year": defaultdict(set),
                }
                places_map[key] = entry
            entry["item_ids"].add(r["item_id"])
            yr = _extract_year(r["primary_date"])
            if yr is not None:
                entry["by_year"][yr].add(r["item_id"])

        # Recurring document terms (titles) with yearly trends
        term_map: dict[str, dict[str, Any]] = {}
        for r in title_rows:
            tokens = {t.lower() for t in _TOKEN_RE.findall(r["title"] or "") if t.lower() not in _STOPWORDS and len(t) >= 3}
            yr = _extract_year(r["primary_date"])
            for tok in tokens:
                entry = term_map.get(tok)
                if entry is None:
                    entry = {"value": tok, "item_ids": set(), "by_year": defaultdict(set)}
                    term_map[tok] = entry
                entry["item_ids"].add(r["id"])
                if yr is not None:
                    entry["by_year"][yr].add(r["id"])

        def _finalize(
            mapping: dict[str, dict[str, Any]],
            *,
            min_count: int = 1,
            extra_fields: tuple[str, ...] = (),
        ) -> list[dict[str, Any]]:
            rows_out = []
            for entry in mapping.values():
                cnt = len(entry["item_ids"])
                if cnt < min_count:
                    continue
                trend = [{"year": y, "count": len(ids)} for y, ids in sorted(entry["by_year"].items())]
                item: dict[str, Any] = {
                    "value": entry["value"],
                    "item_count": cnt,
                    "yearly_trend": trend,
                }
                for f in extra_fields:
                    val = entry.get(f)
                    item[f] = sorted(val) if isinstance(val, set) else val
                rows_out.append(item)
            rows_out.sort(key=lambda x: (-x["item_count"], x["value"].lower()))
            return rows_out[:limit]

        return {
            "people": _finalize(people_map, extra_fields=("person_id", "tag_type", "verified", "sources", "is_primary_user")),
            "places": _finalize(places_map, extra_fields=("country", "city")),
            "keywords": _finalize(keyword_map, extra_fields=("concept_id", "tag_type", "verified", "sources")),
            "organizations": _finalize(org_map, extra_fields=("concept_id", "tag_type", "verified", "sources")),
            "recurring_terms": _finalize(term_map, min_count=2),
        }
