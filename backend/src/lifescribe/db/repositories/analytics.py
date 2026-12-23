"""LLM-free SQLite analytics aggregations for all five Phase 2 visualizations."""

from __future__ import annotations

import json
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

# Timeline stacked buckets mapping content_type -> friendly series key
TIMELINE_BUCKETS = (
    "documents",
    "blog_posts",
    "communications",
    "transcripts",
    "photos_videos",
    "other",
)


def _timeline_bucket(content_type: str) -> str:
    if content_type in ("document", "spreadsheet", "presentation", "note", "health_record", "financial_record", "genealogy"):
        return "documents"
    if content_type in ("blog_post", "web_archive", "bookmark", "social_post"):
        return "blog_posts"
    if content_type in ("email", "chat_log", "sms_log", "call_log", "voicemail"):
        return "communications"
    if content_type == "transcript":
        return "transcripts"
    if content_type in ("photo", "video", "audio", "location_history"):
        return "photos_videos"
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
            f"EXISTS (SELECT 1 FROM item_tags t WHERE t.item_id = {alias}.id AND t.normalized_value = ?)"
        )
        params.append(normalize_tag(tag))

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
                    WHERE p.status = 'active' AND {where_sql}
                    GROUP BY p.id
                    ORDER BY cnt DESC, lower(p.display_name) ASC
                    LIMIT 8
                    """,
                    params,
                ).fetchall()
            ]

            year_spark = [
                {"year": int(r["yr"]), "count": int(r["cnt"])}
                for r in conn.execute(
                    f"""
                    SELECT CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr, COUNT(*) AS cnt
                    FROM items i
                    WHERE i.primary_date IS NOT NULL
                      AND length(i.primary_date) >= 4
                      AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1900 AND 2100
                      AND {where_sql}
                    GROUP BY yr
                    ORDER BY yr ASC
                    """,
                    params,
                ).fetchall()
            ]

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
            "top_domains": top_domains,
            "top_countries": top_countries,
            "top_people": top_people,
            "timeline_sparkline": year_spark,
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
        )
        with self.db.read() as conn:
            rows = conn.execute(
                f"""
                SELECT i.primary_date, i.content_type
                FROM items i
                WHERE {where_sql}
                """,
                params,
            ).fetchall()

        buckets: dict[str, dict[str, Any]] = {}
        undated_count = 0
        dated_count = 0

        for r in rows:
            pdate = r["primary_date"]
            ctype = r["content_type"] or "other"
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
                    **{b: 0 for b in TIMELINE_BUCKETS},
                }
                buckets[period] = entry
            bkey = _timeline_bucket(ctype)
            entry[bkey] += 1
            entry["total"] += 1

        series = [buckets[k] for k in sorted(buckets.keys())]
        return {
            "granularity": granularity,
            "dated_items": dated_count,
            "undated_items": undated_count,
            "series": series,
        }

    def map_facets(self) -> dict[str, Any]:
        """Return only domains, content types, and countries that have >= 1 geolocated point, with point counts."""
        with self.db.read() as conn:
            def _counts(sql: str) -> list[dict[str, Any]]:
                return [
                    {"value": r[0], "count": int(r[1])}
                    for r in conn.execute(sql).fetchall()
                    if r[0] is not None and str(r[0]) != ""
                ]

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
            }

    def travel_map(
        self,
        *,
        domain: str | None = None,
        content_type: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        time_from: str | None = None,
        time_to: str | None = None,
        country: str | None = None,
        tag: str | None = None,
        bbox: str | None = None,
    ) -> dict[str, Any]:
        """Viz 2: Clustered geographic pins + country/city summary tables + year & date range bounds."""
        base_where, base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            tag=tag,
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
                SELECT l.item_id, l.latitude, l.longitude, l.country, l.region, l.city,
                       l.place_label, l.visited_at, l.visited_end_at, l.date_day, l.start_ts,
                       l.location_kind, l.activity_type, l.metadata_json, l.source, l.verified,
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
        country_years: dict[str, set[int]] = defaultdict(set)
        city_items: dict[tuple[str, str, str], set[str]] = defaultdict(set)
        city_coords: dict[tuple[str, str, str], tuple[float, float]] = {}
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

            c_name = (r["country"] or "").strip()
            city_name = (r["city"] or "").strip()
            reg_name = (r["region"] or "").strip()
            if c_name:
                country_items[c_name].add(r["item_id"])
                country_points[c_name] += 1
                if yr is not None:
                    country_years[c_name].add(yr)
            if city_name:
                ck = (city_name, reg_name, c_name)
                city_items[ck].add(r["item_id"])
                if r["latitude"] is not None and r["longitude"] is not None and ck not in city_coords:
                    city_coords[ck] = (float(r["latitude"]), float(r["longitude"]))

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
                cl["type_counts"][r["content_type"] or "other"] += 1
                if yr is not None:
                    cl["years"].add(yr)
                if dt_str:
                    if cl["first_visited_at"] is None or dt_str < cl["first_visited_at"]:
                        cl["first_visited_at"] = dt_str
                    if cl["last_visited_at"] is None or dt_str > cl["last_visited_at"]:
                        cl["last_visited_at"] = dt_str
                d_day = r["date_day"] or (dt_str[:10] if dt_str and len(dt_str) >= 10 else None)
                ext = (r["extension"] or "").lower()
                cl["visits"].append(
                    {
                        "item_id": r["item_id"],
                        "visited_at": dt_str,
                        "visited_end_at": end_dt_str,
                        "date_day": d_day,
                        "location_kind": r["location_kind"] or "point",
                        "activity_type": r["activity_type"],
                        "place_label": r["place_label"],
                        "title": r["title"],
                        "source": r["source"],
                        "content_type": r["content_type"],
                        "source_platform": r["source_platform"],
                        "has_thumbnail": ext in _PHOTO_EXTS and r["availability"] == "available",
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

        countries = [
            {
                "country": c,
                "item_count": len(ids),
                "point_count": country_points[c],
                "min_year": min(country_years[c]) if country_years[c] else None,
                "max_year": max(country_years[c]) if country_years[c] else None,
            }
            for c, ids in country_items.items()
        ]
        countries.sort(key=lambda x: (-x["item_count"], -x["point_count"], x["country"]))

        cities = [
            {
                "city": ck[0],
                "region": ck[1] or None,
                "country": ck[2] or None,
                "item_count": len(ids),
                "latitude": round(city_coords[ck][0], 5) if ck in city_coords else None,
                "longitude": round(city_coords[ck][1], 5) if ck in city_coords else None,
            }
            for ck, ids in city_items.items()
        ]
        cities.sort(key=lambda x: (-x["item_count"], x["city"]))

        min_b = int(bound_row["min_yr"]) if bound_row and bound_row["min_yr"] is not None else None
        max_b = int(bound_row["max_yr"]) if bound_row and bound_row["max_yr"] is not None else None
        min_day = str(bound_row["min_day"]) if bound_row and bound_row["min_day"] else None
        max_day = str(bound_row["max_day"]) if bound_row and bound_row["max_day"] else None

        return {
            "total_points": total_points,
            "geotagged_items": len(distinct_items),
            "countries_count": len(countries),
            "cities_count": len(cities),
            "year_bounds": {"min_year": min_b, "max_year": max_b},
            "date_bounds": {"min_date": min_day, "max_date": max_day},
            "pins": top_pins,
            "countries": countries,
            "cities": cities[:100],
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
        country: str | None = None,
        tag: str | None = None,
        bbox: str | None = None,
        include_tracks: bool = True,
        max_events: int = 2000,
        max_track_points: int = 10000,
    ) -> dict[str, Any]:
        """Universal detail map payload for a specific day or date/time range across ALL geolocated data types."""
        base_where, base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            country=country,
            tag=tag,
        )
        loc_base_where, loc_base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            tag=tag,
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
                "track_points": track_pts_total,
                "earliest_at": timestamps[0] if timestamps else None,
                "latest_at": timestamps[-1] if timestamps else None,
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
        sort: str = "asc",
        limit: int = 500,
    ) -> dict[str, Any]:
        """Universal day-by-day chronological feed interleaving ALL dated archive items and location events."""
        base_where, base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            country=country,
            tag=tag,
        )
        loc_base_where, loc_base_params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            tag=tag,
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
                return {"date_from": None, "date_to": None, "total_entries": 0, "days": []}

            entries_by_day: dict[str, dict[str, list[dict[str, Any]]]] = defaultdict(
                lambda: {"timed": [], "all_day": []}
            )

            item_rows = conn.execute(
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

            loc_rows = conn.execute(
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

        sorted_days = sorted(entries_by_day.keys(), reverse=order_desc)
        days_out: list[dict[str, Any]] = []
        total_entries = 0
        for day in sorted_days:
            timed = entries_by_day[day]["timed"]
            timed.sort(key=lambda e: (e["local_time"] or "", e["timestamp"] or ""), reverse=order_desc)
            all_day = entries_by_day[day]["all_day"]
            total_entries += len(timed) + len(all_day)
            days_out.append(
                {
                    "date": day,
                    "count": len(timed) + len(all_day),
                    "timed": timed,
                    "all_day": all_day,
                }
            )

        return {
            "date_from": d_from,
            "date_to": d_to,
            "total_entries": total_entries,
            "days": days_out,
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
        metric: str = "items",
    ) -> dict[str, Any]:
        """Viz 3: Life Domains, platforms, content types, extensions, word counts, disk footprint, and over-time series."""
        where_sql, params = _build_global_where(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            year_from=year_from,
            year_to=year_to,
            country=country,
            tag=tag,
        )
        safe_metric = metric if metric in ("items", "words", "bytes") else "items"
        metric_expr = {
            "items": "COUNT(*)",
            "words": "COALESCE(SUM(i.word_count), 0)",
            "bytes": "COALESCE(SUM(i.file_size), 0)",
        }[safe_metric]

        with self.db.read() as conn:
            domain_rows = conn.execute(
                f"""
                SELECT i.domain,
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

            # Structured domain record counts (Finance transactions, Health records, Travel locations, Genealogy people)
            structured_by_domain: dict[str, dict[str, Any]] = {}
            fin_cnt = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM financial_transactions ft JOIN items i ON i.id = ft.item_id WHERE {where_sql}",
                    params,
                ).fetchone()[0]
                or 0
            )
            if fin_cnt > 0:
                structured_by_domain["Finance"] = {"count": fin_cnt, "label": "transactions"}

            health_metrics_cnt = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM health_daily_metrics hm JOIN items i ON i.id = hm.item_id WHERE {where_sql}",
                    params,
                ).fetchone()[0]
                or 0
            )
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

            travel_cnt = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM item_locations l JOIN items i ON i.id = l.item_id WHERE i.domain = 'Travel & Places' AND {where_sql}",
                    params,
                ).fetchone()[0]
                or 0
            )
            if travel_cnt > 0:
                structured_by_domain["Travel & Places"] = {"count": travel_cnt, "label": "location points"}

            gen_cnt = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM genealogy_individuals gi JOIN items i ON i.id = gi.item_id WHERE {where_sql}",
                    params,
                ).fetchone()[0]
                or 0
            )
            if gen_cnt > 0:
                structured_by_domain["Genealogy"] = {"count": gen_cnt, "label": "family members"}

            domains = [
                {
                    "domain": r["domain"],
                    "item_count": int(r["item_count"]),
                    "word_count": int(r["word_count"]),
                    "total_bytes": int(r["total_bytes"]),
                    "dated_count": int(r["dated_count"]),
                    "min_year": int(r["min_year"]) if r["min_year"] is not None else None,
                    "max_year": int(r["max_year"]) if r["max_year"] is not None else None,
                    "duration_seconds": round(float(r["duration_seconds"] or 0), 1),
                    "top_platforms": top_plats_by_domain.get(r["domain"], []),
                    "structured_records": structured_by_domain.get(r["domain"]),
                }
                for r in domain_rows
            ]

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
                    LIMIT 20
                    """,
                    params,
                ).fetchall()
            ]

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

            metric_field = {"items": "item_count", "words": "word_count", "bytes": "total_bytes"}[safe_metric]

            top_domain_names = [
                d["domain"] for d in sorted(domains, key=lambda x: (-x[metric_field], x["domain"]))[:7]
            ]
            yr_dom_rows = conn.execute(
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

            top_platform_names = [
                p["source_platform"] for p in sorted(platforms, key=lambda x: (-x[metric_field], x["source_platform"]))[:8]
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

            top_ct_names = [
                c["content_type"] for c in sorted(content_types, key=lambda x: (-x[metric_field], x["content_type"]))[:8]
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

        domain_series_keys, domains_over_time = _build_over_time(yr_dom_rows, top_domain_names, "k")
        platform_series_keys, platforms_over_time = _build_over_time(yr_plat_rows, top_platform_names, "k")
        content_type_series_keys, content_types_over_time = _build_over_time(yr_ct_rows, top_ct_names, "k")

        return {
            "metric": safe_metric,
            "domains": domains,
            "platforms": platforms,
            "content_types": content_types,
            "extensions": extensions,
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
                WHERE p.status = 'active' AND {where_sql}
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
                WHERE c.status IN ('canonical', 'unreviewed')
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
