"""Repository for indexed items, path history, facets, chunks, FTS5 search, and manual annotations."""

from __future__ import annotations

import json
import re
import sqlite3
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from lifescribe.config import utc_now_iso
from lifescribe.db.connection import Database
from lifescribe.db.repositories.genealogy import resolve_gedcom_metadata_in_tx
from lifescribe.db.repositories.people import (
    resolve_contacts_metadata_in_tx,
    resolve_icq_metadata_in_tx,
    resolve_person_in_tx,
)
from lifescribe.db.repositories.taxonomy import resolve_concept_in_tx

VALID_PRIVACY_LABELS = ("private", "shareable", "publishable", "restricted")
_DATE_YEAR_MONTH_RE = re.compile(r"^(\d{4})(?:-(\d{2}))?")
_DATE_DAY_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})")


def normalize_tag(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip()).lower()


def parse_date_parts(date_value: str | None) -> tuple[int | None, int | None]:
    if not date_value:
        return None, None
    m = _DATE_YEAR_MONTH_RE.match(date_value.strip())
    if not m:
        return None, None
    year = int(m.group(1))
    month = int(m.group(2)) if m.group(2) else None
    if year < 1000 or year > 2999:
        return None, None
    if month is not None and not (1 <= month <= 12):
        month = None
    return year, month


def parse_temporal_fields(date_value: str | None) -> tuple[str | None, int | None]:
    """Extract (YYYY-MM-DD local date_day, Unix epoch seconds if time is present) from an ISO-8601 string."""
    if not date_value:
        return None, None
    s = str(date_value).strip()
    if not s:
        return None, None
    m = _DATE_DAY_RE.match(s)
    date_day = m.group(1) if m else None
    epoch_ts: int | None = None
    if len(s) >= 16 and ("T" in s or " " in s):
        try:
            iso = s.replace(" ", "T", 1)
            if iso.endswith("Z"):
                iso = iso[:-1] + "+00:00"
            dt = datetime.fromisoformat(iso)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=UTC)
            epoch_ts = int(dt.timestamp())
        except ValueError:
            epoch_ts = None
    return date_day, epoch_ts


def build_fts_query(raw_query: str) -> str:
    """Convert arbitrary user search text into a safe FTS5 MATCH query."""
    cleaned = raw_query.strip()
    if not cleaned:
        return ""
    # Extract quoted phrases and bare word tokens safely so FTS5 syntax chars cannot crash MATCH.
    tokens: list[str] = []
    for match in re.finditer(r'"([^"]+)"|([^\s"]+)', cleaned):
        phrase, word = match.group(1), match.group(2)
        if phrase:
            safe_phrase = re.sub(r"[^\w\s'-]", " ", phrase, flags=re.UNICODE).strip()
            if safe_phrase:
                tokens.append(f'"{safe_phrase}"')
        elif word:
            # Strip punctuation that breaks FTS5 syntax; keep alphanumeric/underscore terms.
            parts = re.findall(r"[\w]+", word, flags=re.UNICODE)
            for p in parts:
                if len(p) >= 2:
                    tokens.append(f'"{p}"*')
                else:
                    tokens.append(f'"{p}"')
    return " AND ".join(tokens)


def rebuild_item_fts(conn: sqlite3.Connection, item_id: str, *, is_new: bool = False) -> None:
    """Rebuild all FTS5 rows for a single item from its current chunks, title, domain, and tags.

    Pass ``is_new=True`` for newly inserted items to skip the unindexed ``DELETE FROM chunks_fts``
    full-table scan (which otherwise becomes O(N^2) during large initial imports).
    """
    if not is_new:
        conn.execute("DELETE FROM chunks_fts WHERE item_id = ?", (item_id,))
    item = conn.execute(
        "SELECT id, title, domain, content_type, canonical_path, user_notes FROM items WHERE id = ?",
        (item_id,),
    ).fetchone()
    if not item:
        return
    tag_rows = conn.execute("SELECT value FROM item_tags WHERE item_id = ?", (item_id,)).fetchall()
    loc_rows = conn.execute(
        "SELECT country, region, city, place_label FROM item_locations WHERE item_id = ?",
        (item_id,),
    ).fetchall()
    tag_parts = [r["value"] for r in tag_rows]
    for lr in loc_rows:
        for col in ("country", "region", "city", "place_label"):
            if lr[col]:
                tag_parts.append(str(lr[col]))
    tags_text = " ".join(dict.fromkeys(tag_parts))

    chunk_rows = conn.execute(
        "SELECT id, text FROM chunks WHERE item_id = ? ORDER BY chunk_index ASC",
        (item_id,),
    ).fetchall()

    if chunk_rows:
        for idx, ch in enumerate(chunk_rows):
            text_val = ch["text"]
            if idx == 0 and item["user_notes"]:
                text_val = f"{text_val}\n{item['user_notes']}"
            conn.execute(
                """
                INSERT INTO chunks_fts (text, title, domain, content_type, tags_text, item_id, chunk_id)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    text_val,
                    item["title"],
                    item["domain"],
                    item["content_type"],
                    tags_text,
                    item["id"],
                    ch["id"],
                ),
            )
    else:
        fallback_text = " ".join(filter(None, [item["title"], item["user_notes"], tags_text, item["canonical_path"]]))
        conn.execute(
            """
            INSERT INTO chunks_fts (text, title, domain, content_type, tags_text, item_id, chunk_id)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                fallback_text,
                item["title"],
                item["domain"],
                item["content_type"],
                tags_text,
                item["id"],
                0,
            ),
        )


def _append_date_range_clauses(
    where_clauses: list[str],
    params: list[Any],
    date_from: str | None,
    date_to: str | None,
) -> None:
    """Append indexed day-level date_from/date_to clauses matching primary_date or item_dates.date_day."""
    d_from = date_from.strip()[:10] if date_from and date_from.strip() else None
    d_to = date_to.strip()[:10] if date_to and date_to.strip() else None
    if d_from and d_to:
        where_clauses.append(
            """
            (
                (i.primary_date IS NOT NULL AND length(i.primary_date) >= 10
                 AND substr(i.primary_date, 1, 10) >= ? AND substr(i.primary_date, 1, 10) <= ?)
                OR EXISTS (
                    SELECT 1 FROM item_dates d
                    WHERE d.item_id = i.id AND d.date_day IS NOT NULL
                      AND d.date_day >= ? AND d.date_day <= ?
                )
            )
            """
        )
        params.extend([d_from, d_to, d_from, d_to])
    elif d_from:
        where_clauses.append(
            """
            (
                (i.primary_date IS NOT NULL AND length(i.primary_date) >= 10
                 AND substr(i.primary_date, 1, 10) >= ?)
                OR EXISTS (
                    SELECT 1 FROM item_dates d
                    WHERE d.item_id = i.id AND d.date_day IS NOT NULL AND d.date_day >= ?
                )
            )
            """
        )
        params.extend([d_from, d_from])
    elif d_to:
        where_clauses.append(
            """
            (
                (i.primary_date IS NOT NULL AND length(i.primary_date) >= 10
                 AND substr(i.primary_date, 1, 10) <= ?)
                OR EXISTS (
                    SELECT 1 FROM item_dates d
                    WHERE d.item_id = i.id AND d.date_day IS NOT NULL AND d.date_day <= ?
                )
            )
            """
        )
        params.extend([d_to, d_to])


def _row_to_item_summary(row: Any) -> dict[str, Any]:
    d = dict(row)
    if "metadata_json" in d:
        try:
            d["metadata"] = json.loads(d.pop("metadata_json") or "{}")
        except json.JSONDecodeError:
            d["metadata"] = {}
    return d


class ItemsRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def get_by_source_and_path(self, source_id: str, canonical_path: str) -> dict[str, Any] | None:
        with self.db.read() as conn:
            row = conn.execute(
                """
                SELECT * FROM items
                WHERE source_id = ? AND canonical_path = ? AND parent_item_id IS NULL
                """,
                (source_id, canonical_path),
            ).fetchone()
            return _row_to_item_summary(row) if row else None

    def list_top_level_for_source(self, source_id: str) -> list[dict[str, Any]]:
        with self.db.read() as conn:
            rows = conn.execute(
                """
                SELECT id, source_id, content_hash, sidecar_hash, canonical_path,
                       file_size, file_mtime, file_dev, file_ino, media_fingerprint,
                       availability, missing_since, domain, domain_source,
                       privacy_label, user_notes, content_type, extension,
                       extractor_name, extraction_status
                FROM items
                WHERE source_id = ? AND parent_item_id IS NULL
                """,
                (source_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def list_relink_candidates(self) -> list[dict[str, Any]]:
        """List missing/offline top-level items across all sources for cross-source move relinking."""
        with self.db.read() as conn:
            rows = conn.execute(
                """
                SELECT id, source_id, content_hash, sidecar_hash, canonical_path,
                       file_size, file_mtime, file_dev, file_ino, media_fingerprint,
                       availability, missing_since, domain, domain_source,
                       privacy_label, user_notes, content_type, extension,
                       extractor_name, extraction_status
                FROM items
                WHERE parent_item_id IS NULL AND availability IN ('missing', 'offline')
                ORDER BY updated_at DESC
                """
            ).fetchall()
            return [dict(r) for r in rows]

    def list_missing_ids(self, source_id: str | None = None) -> list[str]:
        """Return IDs of top-level items currently marked 'missing' (never 'offline')."""
        with self.db.read() as conn:
            if source_id:
                rows = conn.execute(
                    "SELECT id FROM items WHERE source_id = ? AND parent_item_id IS NULL AND availability = 'missing'",
                    (source_id,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id FROM items WHERE parent_item_id IS NULL AND availability = 'missing'"
                ).fetchall()
            return [r["id"] for r in rows]

    def find_missing_by_hash(self, source_id: str, content_hash: str) -> dict[str, Any] | None:
        """Find a missing/offline top-level item with the same content_hash for move relinking."""
        with self.db.read() as conn:
            row = conn.execute(
                """
                SELECT * FROM items
                WHERE source_id = ? AND content_hash = ? AND parent_item_id IS NULL
                  AND availability IN ('missing', 'offline')
                ORDER BY updated_at DESC
                LIMIT 1
                """,
                (source_id, content_hash),
            ).fetchone()
            return _row_to_item_summary(row) if row else None

    def upsert_scanned_item(
        self,
        *,
        existing_item_id: str | None,
        source_id: str,
        parent_item_id: str | None,
        content_hash: str,
        sidecar_hash: str,
        canonical_path: str,
        title: str,
        extension: str,
        mime_type: str,
        file_size: int,
        file_mtime: float | None,
        file_dev: int | None = None,
        file_ino: int | None = None,
        media_fingerprint: str = "",
        extraction_status: str,
        extractor_name: str,
        warning: str,
        domain: str,
        domain_source: str,
        content_type: str,
        source_platform: str,
        privacy_label: str,
        primary_date: str | None,
        primary_date_type: str | None,
        word_count: int,
        duration_seconds: float | None,
        metadata: dict[str, Any],
        dates: list[dict[str, Any]],
        locations: list[dict[str, Any]],
        tags: list[dict[str, Any]],
        chunks: list[dict[str, Any]],
        track_points: list[dict[str, Any]] | None = None,
    ) -> str:
        """Insert or update an indexed item while preserving manual annotations, manual dates, and photo OCR chunks."""
        now = utc_now_iso()
        item_id = existing_item_id or uuid.uuid4().hex
        with self.db.write() as conn:
            existing = None
            preserved_ocr_chunks: list[dict[str, Any]] = []
            if existing_item_id:
                existing = conn.execute("SELECT * FROM items WHERE id = ?", (existing_item_id,)).fetchone()
                # Preserve existing Image OCR chunks on photo metadata refreshes when pixel content hasn't changed
                if existing and content_type == "photo":
                    old_fp = str(existing["media_fingerprint"] or "")
                    same_visual = (not old_fp) or (not media_fingerprint) or (old_fp == media_fingerprint)
                    if same_visual:
                        ocr_rows = conn.execute(
                            "SELECT locator, text, start_time_sec, end_time_sec FROM chunks WHERE item_id = ? AND lower(locator) LIKE '%ocr%' ORDER BY chunk_index ASC",
                            (existing_item_id,),
                        ).fetchall()
                        preserved_ocr_chunks = [dict(r) for r in ocr_rows]

            final_chunks = list(chunks)
            final_extraction_status = extraction_status
            final_word_count = word_count
            if preserved_ocr_chunks:
                final_chunks.extend(preserved_ocr_chunks)
                if final_extraction_status == "metadata_only":
                    final_extraction_status = "ready"
                final_word_count = sum(len(str(c.get("text", "")).split()) for c in final_chunks)

            if existing:
                # Preserve manual domain, privacy_label, user_notes, and manual primary_date!
                final_domain = existing["domain"] if existing["domain_source"] == "manual" else domain
                final_domain_source = "manual" if existing["domain_source"] == "manual" else domain_source
                final_privacy = existing["privacy_label"] or privacy_label
                manual_date_row = conn.execute(
                    "SELECT date_value, date_type FROM item_dates WHERE item_id = ? AND source = 'manual' ORDER BY id ASC LIMIT 1",
                    (item_id,),
                ).fetchone()
                final_primary_date = manual_date_row["date_value"] if manual_date_row else primary_date
                final_primary_date_type = manual_date_row["date_type"] if manual_date_row else primary_date_type
                final_fp = media_fingerprint or str(existing["media_fingerprint"] or "")

                # Clean old chunk_vectors for chunks that are about to be replaced
                has_vec = bool(
                    conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chunk_vectors'").fetchone()
                )
                if has_vec:
                    old_cids = [r["id"] for r in conn.execute("SELECT id FROM chunks WHERE item_id = ?", (item_id,)).fetchall()]
                    if old_cids:
                        ph = ",".join("?" for _ in old_cids)
                        conn.execute(f"DELETE FROM chunk_vectors WHERE chunk_id IN ({ph})", old_cids)

                conn.execute(
                    """
                    UPDATE items
                    SET source_id = ?, content_hash = ?, sidecar_hash = ?, canonical_path = ?, title = ?,
                        extension = ?, mime_type = ?, file_size = ?, file_mtime = ?,
                        file_dev = ?, file_ino = ?, media_fingerprint = ?,
                        availability = 'available', missing_since = NULL,
                        extraction_status = ?, extractor_name = ?,
                        warning = ?, domain = ?, domain_source = ?, content_type = ?,
                        source_platform = ?, privacy_label = ?, primary_date = ?,
                        primary_date_type = ?, word_count = ?, duration_seconds = ?,
                        metadata_json = ?, embedding_status = 'pending', updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        source_id,
                        content_hash,
                        sidecar_hash,
                        canonical_path,
                        title,
                        extension,
                        mime_type,
                        file_size,
                        file_mtime,
                        file_dev,
                        file_ino,
                        final_fp,
                        final_extraction_status,
                        extractor_name,
                        warning,
                        final_domain,
                        final_domain_source,
                        content_type,
                        source_platform,
                        final_privacy,
                        final_primary_date,
                        final_primary_date_type,
                        final_word_count,
                        duration_seconds,
                        json.dumps(metadata, ensure_ascii=False, default=str),
                        now,
                        item_id,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO items (
                        id, source_id, parent_item_id, content_hash, sidecar_hash,
                        canonical_path, title, extension, mime_type, file_size, file_mtime,
                        file_dev, file_ino, media_fingerprint,
                        availability, missing_since, extraction_status, extractor_name, warning,
                        domain, domain_source, content_type, source_platform, privacy_label,
                        primary_date, primary_date_type, word_count, duration_seconds,
                        metadata_json, user_notes, embedding_status, imported_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'pending', ?, ?)
                    """,
                    (
                        item_id,
                        source_id,
                        parent_item_id,
                        content_hash,
                        sidecar_hash,
                        canonical_path,
                        title,
                        extension,
                        mime_type,
                        file_size,
                        file_mtime,
                        file_dev,
                        file_ino,
                        media_fingerprint,
                        final_extraction_status,
                        extractor_name,
                        warning,
                        domain,
                        domain_source,
                        content_type,
                        source_platform,
                        privacy_label,
                        primary_date,
                        primary_date_type,
                        final_word_count,
                        duration_seconds,
                        json.dumps(metadata, ensure_ascii=False, default=str),
                        now,
                        now,
                    ),
                )

            # Record current path in item_paths
            conn.execute(
                "UPDATE item_paths SET is_current = 0 WHERE item_id = ? AND path != ?",
                (item_id, canonical_path),
            )
            conn.execute(
                """
                INSERT INTO item_paths (item_id, path, source_id, is_current, first_seen_at, last_seen_at)
                VALUES (?, ?, ?, 1, ?, ?)
                ON CONFLICT(item_id, path) DO UPDATE SET is_current = 1, source_id = excluded.source_id, last_seen_at = excluded.last_seen_at
                """,
                (item_id, canonical_path, source_id, now, now),
            )

            # Replace auto-extracted dates, locations, tracks, tags (STRICTLY preserving source = 'manual')
            conn.execute("DELETE FROM item_dates WHERE item_id = ? AND source != 'manual'", (item_id,))
            date_rows: list[tuple[Any, ...]] = []
            for dt in dates:
                d_val = str(dt["date_value"]).strip()
                if not d_val:
                    continue
                yr, mo = parse_date_parts(d_val)
                d_day, _ = parse_temporal_fields(d_val)
                date_rows.append(
                    (item_id, d_val, yr, mo, d_day, dt.get("date_type", "document_date"), dt.get("source", "document"))
                )
            if date_rows:
                conn.executemany(
                    """
                    INSERT INTO item_dates (item_id, date_value, date_year, date_month, date_day, date_type, source)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    date_rows,
                )

            conn.execute("DELETE FROM item_locations WHERE item_id = ? AND source != 'manual'", (item_id,))
            loc_rows: list[tuple[Any, ...]] = []
            for loc in locations:
                v_at = loc.get("visited_at") or primary_date
                v_end = loc.get("visited_end_at")
                d_day, start_ts = parse_temporal_fields(v_at)
                _, end_ts = parse_temporal_fields(v_end)
                meta_obj = loc.get("metadata")
                meta_json = json.dumps(meta_obj, ensure_ascii=False) if isinstance(meta_obj, dict) and meta_obj else "{}"
                loc_rows.append(
                    (
                        item_id,
                        loc.get("latitude"),
                        loc.get("longitude"),
                        loc.get("country"),
                        loc.get("region"),
                        loc.get("city"),
                        loc.get("place_label"),
                        loc.get("visited_at"),
                        v_end,
                        loc.get("location_kind") or "point",
                        d_day,
                        start_ts,
                        end_ts,
                        loc.get("end_latitude"),
                        loc.get("end_longitude"),
                        loc.get("activity_type"),
                        loc.get("distance_meters"),
                        meta_json,
                        loc.get("source", "exif_gps"),
                        1 if loc.get("verified") else 0,
                    )
                )
            if loc_rows:
                conn.executemany(
                    """
                    INSERT INTO item_locations (
                        item_id, latitude, longitude, country, region, city,
                        place_label, visited_at, visited_end_at, location_kind,
                        date_day, start_ts, end_ts, end_latitude, end_longitude,
                        activity_type, distance_meters, metadata_json, source, verified
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    loc_rows,
                )

            conn.execute("DELETE FROM location_track_points WHERE item_id = ?", (item_id,))
            if track_points:
                tp_rows: list[tuple[Any, ...]] = []
                for tp in track_points:
                    rec_at = tp.get("recorded_at")
                    tp_day, tp_ts = parse_temporal_fields(rec_at)
                    tp_rows.append(
                        (
                            item_id,
                            int(tp.get("track_index") or 0),
                            float(tp["latitude"]),
                            float(tp["longitude"]),
                            tp.get("altitude"),
                            rec_at,
                            tp_day,
                            tp_ts,
                            tp.get("source", "google_timeline"),
                        )
                    )
                conn.executemany(
                    """
                    INSERT INTO location_track_points (
                        item_id, track_index, latitude, longitude, altitude,
                        recorded_at, date_day, recorded_ts, source
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    tp_rows,
                )

            conn.execute("DELETE FROM item_tags WHERE item_id = ? AND source != 'manual'", (item_id,))
            conn.execute("DELETE FROM item_people WHERE item_id = ? AND source != 'manual'", (item_id,))
            conn.execute("DELETE FROM item_concepts WHERE item_id = ? AND source != 'manual'", (item_id,))
            src_pol_row = conn.execute(
                "SELECT tag_import_policy FROM sources WHERE id = ?",
                (source_id,),
            ).fetchone()
            tag_import_policy = str(src_pol_row["tag_import_policy"]) if src_pol_row else "auto_clean"
            if source_platform == "icq" and metadata:
                resolve_icq_metadata_in_tx(conn, item_id=item_id, metadata=metadata)
            elif source_platform == "google_contacts" and metadata:
                resolve_contacts_metadata_in_tx(conn, item_id=item_id, metadata=metadata)
            elif source_platform in ("myheritage", "gedcom") and metadata:
                resolve_gedcom_metadata_in_tx(conn, item_id=item_id, metadata=metadata)
            for tag in tags:
                raw_val = str(tag.get("value", "")).strip()
                if not raw_val:
                    continue
                norm = normalize_tag(raw_val)
                ttype = tag.get("tag_type", "keyword")
                tsource = tag.get("source", "export")
                tver = bool(tag.get("verified"))
                conn.execute(
                    """
                    INSERT OR IGNORE INTO item_tags (
                        item_id, tag_type, value, normalized_value, source, verified
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        item_id,
                        ttype,
                        raw_val,
                        norm,
                        tsource,
                        1 if tver else 0,
                    ),
                )
                if ttype == "person":
                    resolve_person_in_tx(
                        conn,
                        item_id=item_id,
                        raw_label=raw_val,
                        source=tsource,
                        verified=tver,
                        source_platform=source_platform,
                    )
                else:
                    resolve_concept_in_tx(
                        conn,
                        item_id=item_id,
                        raw_label=raw_val,
                        tag_type=ttype,
                        source=tsource,
                        verified=tver,
                        source_platform=source_platform,
                        tag_import_policy=tag_import_policy,
                    )

            # Replace chunks and refresh FTS5
            conn.execute("DELETE FROM chunks WHERE item_id = ?", (item_id,))
            for idx, ch in enumerate(final_chunks):
                text = str(ch.get("text", "")).strip()
                if not text:
                    continue
                conn.execute(
                    """
                    INSERT INTO chunks (item_id, chunk_index, locator, text, start_time_sec, end_time_sec)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        item_id,
                        idx,
                        str(ch.get("locator", f"Chunk {idx + 1}")),
                        text,
                        ch.get("start_time_sec"),
                        ch.get("end_time_sec"),
                    ),
                )

            rebuild_item_fts(conn, item_id, is_new=(existing_item_id is None))
        return item_id

    def delete_auto_children(self, parent_item_id: str) -> None:
        """Remove old auto-extracted child items before re-extracting a bundle (e.g. WordPress WXR, Outlook PST)."""
        with self.db.write() as conn:
            child_ids = [
                r["id"]
                for r in conn.execute("SELECT id FROM items WHERE parent_item_id = ?", (parent_item_id,)).fetchall()
            ]
            has_vec = bool(
                conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chunk_vectors'").fetchone()
            )
            for i in range(0, len(child_ids), 500):
                batch_ids = child_ids[i : i + 500]
                ph = ",".join("?" for _ in batch_ids)
                if has_vec:
                    cids = [
                        r["id"]
                        for r in conn.execute(f"SELECT id FROM chunks WHERE item_id IN ({ph})", batch_ids).fetchall()
                    ]
                    for j in range(0, len(cids), 500):
                        cb = cids[j : j + 500]
                        ph_c = ",".join("?" for _ in cb)
                        conn.execute(f"DELETE FROM chunk_vectors WHERE chunk_id IN ({ph_c})", cb)
                conn.execute(f"DELETE FROM chunks_fts WHERE item_id IN ({ph})", batch_ids)
            conn.execute("DELETE FROM items WHERE parent_item_id = ?", (parent_item_id,))

    def insert_auto_children_batch(
        self,
        children: list[dict[str, Any]],
        *,
        batch_size: int = 400,
    ) -> int:
        """Insert auto-extracted child records in chunked transactions for fast PST/WXR ingestion."""
        if not children:
            return 0
        now = utc_now_iso()
        inserted = 0
        for start in range(0, len(children), batch_size):
            batch = children[start : start + batch_size]
            with self.db.write() as conn:
                for ch in batch:
                    item_id = uuid.uuid4().hex
                    conn.execute(
                        """
                        INSERT INTO items (
                            id, source_id, parent_item_id, content_hash, sidecar_hash,
                            canonical_path, title, extension, mime_type, file_size, file_mtime,
                            file_dev, file_ino, media_fingerprint,
                            availability, missing_since, extraction_status, extractor_name, warning,
                            domain, domain_source, content_type, source_platform, privacy_label,
                            primary_date, primary_date_type, word_count, duration_seconds,
                            metadata_json, user_notes, embedding_status, imported_at, updated_at
                        ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, 0, ?, NULL, NULL, '', 'available', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, '', 'pending', ?, ?)
                        """,
                        (
                            item_id,
                            ch["source_id"],
                            ch["parent_item_id"],
                            ch["content_hash"],
                            ch["canonical_path"],
                            ch["title"],
                            ch["extension"],
                            ch["mime_type"],
                            ch.get("file_mtime"),
                            ch["extraction_status"],
                            ch["extractor_name"],
                            ch.get("warning", ""),
                            ch["domain"],
                            ch["domain_source"],
                            ch["content_type"],
                            ch["source_platform"],
                            ch["privacy_label"],
                            ch.get("primary_date"),
                            ch.get("primary_date_type"),
                            ch.get("word_count", 0),
                            json.dumps(ch.get("metadata") or {}, ensure_ascii=False, default=str),
                            now,
                            now,
                        ),
                    )
                    conn.execute(
                        """
                        INSERT INTO item_paths (item_id, path, source_id, is_current, first_seen_at, last_seen_at)
                        VALUES (?, ?, ?, 1, ?, ?)
                        ON CONFLICT(item_id, path) DO UPDATE SET is_current = 1, last_seen_at = excluded.last_seen_at
                        """,
                        (item_id, ch["canonical_path"], ch["source_id"], now, now),
                    )
                    for dt in ch.get("dates") or []:
                        d_val = str(dt["date_value"]).strip()
                        if not d_val:
                            continue
                        yr, mo = parse_date_parts(d_val)
                        d_day, _ = parse_temporal_fields(d_val)
                        conn.execute(
                            """
                            INSERT INTO item_dates (item_id, date_value, date_year, date_month, date_day, date_type, source)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            """,
                            (item_id, d_val, yr, mo, d_day, dt.get("date_type", "document_date"), dt.get("source", "export")),
                        )
                    for loc in ch.get("locations") or []:
                        v_at = loc.get("visited_at") or ch.get("primary_date")
                        v_end = loc.get("visited_end_at")
                        d_day, start_ts = parse_temporal_fields(v_at)
                        _, end_ts = parse_temporal_fields(v_end)
                        meta_obj = loc.get("metadata")
                        meta_json = json.dumps(meta_obj, ensure_ascii=False) if isinstance(meta_obj, dict) and meta_obj else "{}"
                        conn.execute(
                            """
                            INSERT INTO item_locations (
                                item_id, latitude, longitude, country, region, city,
                                place_label, visited_at, visited_end_at, location_kind,
                                date_day, start_ts, end_ts, end_latitude, end_longitude,
                                activity_type, distance_meters, metadata_json, source, verified
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                item_id,
                                loc.get("latitude"),
                                loc.get("longitude"),
                                loc.get("country"),
                                loc.get("region"),
                                loc.get("city"),
                                loc.get("place_label"),
                                loc.get("visited_at"),
                                v_end,
                                loc.get("location_kind") or "point",
                                d_day,
                                start_ts,
                                end_ts,
                                loc.get("end_latitude"),
                                loc.get("end_longitude"),
                                loc.get("activity_type"),
                                loc.get("distance_meters"),
                                meta_json,
                                loc.get("source", "export"),
                                1 if loc.get("verified") else 0,
                            ),
                        )
                    if ch.get("source_platform") == "icq" and ch.get("metadata"):
                        resolve_icq_metadata_in_tx(conn, item_id=item_id, metadata=ch.get("metadata"))
                    for tag in ch.get("tags") or []:
                        raw_val = str(tag.get("value", "")).strip()
                        if not raw_val:
                            continue
                        ttype = tag.get("tag_type", "keyword")
                        tsource = tag.get("source", "export")
                        tver = bool(tag.get("verified"))
                        conn.execute(
                            """
                            INSERT OR IGNORE INTO item_tags (
                                item_id, tag_type, value, normalized_value, source, verified
                            ) VALUES (?, ?, ?, ?, ?, ?)
                            """,
                            (
                                item_id,
                                ttype,
                                raw_val,
                                normalize_tag(raw_val),
                                tsource,
                                1 if tver else 0,
                            ),
                        )
                        if ttype == "person":
                            resolve_person_in_tx(
                                conn,
                                item_id=item_id,
                                raw_label=raw_val,
                                source=tsource,
                                verified=tver,
                                source_platform=ch.get("source_platform", "local_file"),
                            )
                        else:
                            resolve_concept_in_tx(
                                conn,
                                item_id=item_id,
                                raw_label=raw_val,
                                tag_type=ttype,
                                source=tsource,
                                verified=tver,
                                source_platform=ch.get("source_platform", "local_file"),
                                tag_import_policy="auto_clean",
                            )
                    for idx, chunk in enumerate(ch.get("chunks") or []):
                        text = str(chunk.get("text", "")).strip()
                        if not text:
                            continue
                        conn.execute(
                            """
                            INSERT INTO chunks (item_id, chunk_index, locator, text, start_time_sec, end_time_sec)
                            VALUES (?, ?, ?, ?, ?, ?)
                            """,
                            (
                                item_id,
                                idx,
                                str(chunk.get("locator", f"Chunk {idx + 1}")),
                                text,
                                chunk.get("start_time_sec"),
                                chunk.get("end_time_sec"),
                            ),
                        )
                    rebuild_item_fts(conn, item_id, is_new=True)
                    inserted += 1
        return inserted

    def delete_items(self, item_ids: list[str], *, thumbnails_dir: Path | None = None) -> dict[str, Any]:
        """Completely delete items and all imported data (children, FTS5, vectors, tags/dates/locations, orphan thumbnails)."""
        unique_ids = list(dict.fromkeys(iid for iid in item_ids if iid))
        if not unique_ids:
            return {"deleted": 0, "children_deleted": 0, "thumbnails_removed": 0}

        hashes_to_check: set[str] = set()
        deleted_count = 0
        children_deleted = 0

        with self.db.write() as conn:
            ph = ",".join("?" for _ in unique_ids)
            top_rows = conn.execute(
                f"SELECT id, content_hash FROM items WHERE id IN ({ph})",
                unique_ids,
            ).fetchall()
            if not top_rows:
                return {"deleted": 0, "children_deleted": 0, "thumbnails_removed": 0}

            existing_top_ids = [r["id"] for r in top_rows]
            for r in top_rows:
                if r["content_hash"]:
                    hashes_to_check.add(str(r["content_hash"]))

            ph_top = ",".join("?" for _ in existing_top_ids)
            child_rows = conn.execute(
                f"SELECT id, content_hash FROM items WHERE parent_item_id IN ({ph_top})",
                existing_top_ids,
            ).fetchall()
            child_ids = [r["id"] for r in child_rows]
            children_deleted = len(child_ids)

            all_ids = existing_top_ids + child_ids
            ph_all = ",".join("?" for _ in all_ids)

            # 1. Remove vectors from sqlite-vec virtual table if present
            has_vec = bool(
                conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chunk_vectors'").fetchone()
            )
            if has_vec:
                chunk_ids = [
                    r["id"]
                    for r in conn.execute(f"SELECT id FROM chunks WHERE item_id IN ({ph_all})", all_ids).fetchall()
                ]
                for i in range(0, len(chunk_ids), 500):
                    batch = chunk_ids[i : i + 500]
                    ph_b = ",".join("?" for _ in batch)
                    conn.execute(f"DELETE FROM chunk_vectors WHERE chunk_id IN ({ph_b})", batch)

            # 2. Remove lexical FTS5 rows
            conn.execute(f"DELETE FROM chunks_fts WHERE item_id IN ({ph_all})", all_ids)

            # 3. Delete top-level items (FK ON DELETE CASCADE clears children, chunks, item_paths, item_dates, item_locations, item_tags, ai_suggestions)
            cur = conn.execute(f"DELETE FROM items WHERE id IN ({ph_top})", existing_top_ids)
            deleted_count = cur.rowcount

            # 4. Identify content hashes no longer referenced by any remaining item
            orphan_hashes: list[str] = []
            for h in hashes_to_check:
                still_used = conn.execute("SELECT 1 FROM items WHERE content_hash = ? LIMIT 1", (h,)).fetchone()
                if not still_used:
                    orphan_hashes.append(h)

        # 5. Remove orphan cached thumbnails outside the SQLite write lock
        thumbs_removed = 0
        if thumbnails_dir is not None and orphan_hashes:
            for h in orphan_hashes:
                thumb = thumbnails_dir / f"{h.replace(':', '_')}.jpg"
                try:
                    if thumb.is_file():
                        thumb.unlink(missing_ok=True)
                        thumbs_removed += 1
                except OSError:
                    continue

        return {
            "deleted": deleted_count,
            "children_deleted": children_deleted,
            "thumbnails_removed": thumbs_removed,
        }

    def relink_moved_item(
        self,
        *,
        item_id: str,
        source_id: str,
        new_path: str,
        new_title: str,
        file_size: int,
        file_mtime: float | None,
        sidecar_hash: str,
        file_dev: int | None = None,
        file_ino: int | None = None,
    ) -> None:
        """Re-link a moved/renamed file (same or cross-source) to its existing item_id, recording path history."""
        now = utc_now_iso()
        with self.db.write() as conn:
            old_row = conn.execute("SELECT canonical_path FROM items WHERE id = ?", (item_id,)).fetchone()
            old_path = old_row["canonical_path"] if old_row else ""
            conn.execute(
                """
                UPDATE items
                SET source_id = ?, canonical_path = ?, title = ?, file_size = ?, file_mtime = ?,
                    file_dev = COALESCE(?, file_dev), file_ino = COALESCE(?, file_ino),
                    sidecar_hash = ?, availability = 'available', missing_since = NULL, updated_at = ?
                WHERE id = ?
                """,
                (source_id, new_path, new_title, file_size, file_mtime, file_dev, file_ino, sidecar_hash, now, item_id),
            )
            # Also update child items' source_id, canonical_path prefix & availability if any
            children = conn.execute(
                "SELECT id, canonical_path FROM items WHERE parent_item_id = ?",
                (item_id,),
            ).fetchall()
            for ch in children:
                ch_path = str(ch["canonical_path"] or "")
                if old_path and ch_path.startswith(old_path + "#"):
                    new_ch_path = new_path + ch_path[len(old_path) :]
                else:
                    new_ch_path = ch_path
                conn.execute(
                    "UPDATE items SET source_id = ?, canonical_path = ?, availability = 'available', missing_since = NULL, updated_at = ? WHERE id = ?",
                    (source_id, new_ch_path, now, ch["id"]),
                )
            conn.execute(
                "UPDATE item_paths SET is_current = 0 WHERE item_id = ? AND path != ?",
                (item_id, new_path),
            )
            conn.execute(
                """
                INSERT INTO item_paths (item_id, path, source_id, is_current, first_seen_at, last_seen_at)
                VALUES (?, ?, ?, 1, ?, ?)
                ON CONFLICT(item_id, path) DO UPDATE SET is_current = 1, source_id = excluded.source_id, last_seen_at = excluded.last_seen_at
                """,
                (item_id, new_path, source_id, now, now),
            )
            rebuild_item_fts(conn, item_id)

    def relink_moved_directory(
        self,
        *,
        source_id: str,
        old_dir: str,
        new_dir: str,
    ) -> int:
        """Atomically relink all indexed items under a moved/renamed directory to their new paths."""
        old_prefix = old_dir.rstrip("\\/")
        new_prefix = new_dir.rstrip("\\/")
        if not old_prefix or not new_prefix or old_prefix == new_prefix:
            return 0
        now = utc_now_iso()
        relinked = 0
        with self.db.write() as conn:
            rows = conn.execute(
                """
                SELECT id, canonical_path FROM items
                WHERE source_id = ? AND parent_item_id IS NULL
                  AND (canonical_path LIKE ? OR canonical_path LIKE ?)
                """,
                (source_id, old_prefix + "\\%", old_prefix + "/%"),
            ).fetchall()
            for row in rows:
                old_p = str(row["canonical_path"])
                suffix = old_p[len(old_prefix) :]
                new_p = new_prefix + suffix
                new_p_resolved = str(Path(new_p))
                conn.execute(
                    """
                    UPDATE items
                    SET canonical_path = ?, availability = 'available', missing_since = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (new_p_resolved, now, row["id"]),
                )
                # Update child paths too (e.g. WXR posts)
                children = conn.execute(
                    "SELECT id, canonical_path FROM items WHERE parent_item_id = ?",
                    (row["id"],),
                ).fetchall()
                for ch in children:
                    ch_p = str(ch["canonical_path"] or "")
                    if ch_p.startswith(old_p + "#"):
                        conn.execute(
                            "UPDATE items SET canonical_path = ?, availability = 'available', missing_since = NULL, updated_at = ? WHERE id = ?",
                            (new_p_resolved + ch_p[len(old_p) :], now, ch["id"]),
                        )
                conn.execute(
                    "UPDATE item_paths SET is_current = 0 WHERE item_id = ? AND path != ?",
                    (row["id"], new_p_resolved),
                )
                conn.execute(
                    """
                    INSERT INTO item_paths (item_id, path, source_id, is_current, first_seen_at, last_seen_at)
                    VALUES (?, ?, ?, 1, ?, ?)
                    ON CONFLICT(item_id, path) DO UPDATE SET is_current = 1, last_seen_at = excluded.last_seen_at
                    """,
                    (row["id"], new_p_resolved, source_id, now, now),
                )
                rebuild_item_fts(conn, row["id"])
                relinked += 1
        return relinked

    def mark_availability(self, item_ids: list[str], availability: str) -> int:
        if not item_ids:
            return 0
        if availability not in ("available", "missing", "offline"):
            raise ValueError(f"Invalid availability: {availability}")
        now = utc_now_iso()
        with self.db.write() as conn:
            placeholders = ",".join("?" for _ in item_ids)
            if availability == "missing":
                cur = conn.execute(
                    f"UPDATE items SET availability = ?, missing_since = COALESCE(missing_since, ?), updated_at = ? WHERE id IN ({placeholders}) OR parent_item_id IN ({placeholders})",
                    [availability, now, now, *item_ids, *item_ids],
                )
            elif availability == "available":
                cur = conn.execute(
                    f"UPDATE items SET availability = ?, missing_since = NULL, updated_at = ? WHERE id IN ({placeholders}) OR parent_item_id IN ({placeholders})",
                    [availability, now, *item_ids, *item_ids],
                )
            else:
                cur = conn.execute(
                    f"UPDATE items SET availability = ?, updated_at = ? WHERE id IN ({placeholders}) OR parent_item_id IN ({placeholders})",
                    [availability, now, *item_ids, *item_ids],
                )
            if availability in ("missing", "offline"):
                conn.execute(
                    f"UPDATE item_paths SET is_current = 0 WHERE item_id IN ({placeholders})",
                    item_ids,
                )
            return cur.rowcount

    def mark_source_offline(self, source_id: str) -> int:
        now = utc_now_iso()
        with self.db.write() as conn:
            cur = conn.execute(
                "UPDATE items SET availability = 'offline', updated_at = ? WHERE source_id = ? AND availability != 'offline'",
                (now, source_id),
            )
            return cur.rowcount

    def get_detail(
        self,
        item_id: str,
        *,
        chunk_offset: int = 0,
        chunk_limit: int = 200,
        around_chunk_id: int | None = None,
        match_query: str | None = None,
        child_offset: int = 0,
        child_limit: int = 200,
    ) -> dict[str, Any] | None:
        with self.db.read() as conn:
            row = conn.execute(
                """
                SELECT i.*, s.name AS source_name, s.root_path AS source_root_path, s.mode AS source_mode
                FROM items i
                JOIN sources s ON s.id = i.source_id
                WHERE i.id = ?
                """,
                (item_id,),
            ).fetchone()
            if not row:
                return None
            item = _row_to_item_summary(row)
            item["paths"] = [
                dict(r)
                for r in conn.execute(
                    "SELECT path, source_id, is_current, first_seen_at, last_seen_at FROM item_paths WHERE item_id = ? ORDER BY is_current DESC, last_seen_at DESC",
                    (item_id,),
                ).fetchall()
            ]
            item["dates"] = [
                dict(r)
                for r in conn.execute(
                    "SELECT id, date_value, date_year, date_month, date_type, source FROM item_dates WHERE item_id = ? ORDER BY date_value ASC",
                    (item_id,),
                ).fetchall()
            ]
            item["locations_total"] = int(
                conn.execute("SELECT COUNT(*) FROM item_locations WHERE item_id = ?", (item_id,)).fetchone()[0]
            )
            item["track_points_total"] = int(
                conn.execute("SELECT COUNT(*) FROM location_track_points WHERE item_id = ?", (item_id,)).fetchone()[0]
            )
            item["locations"] = [
                {
                    **dict(r),
                    "metadata": json.loads(r["metadata_json"] or "{}"),
                }
                for r in conn.execute(
                    """
                    SELECT id, latitude, longitude, country, region, city, place_label,
                           visited_at, visited_end_at, location_kind, date_day, start_ts, end_ts,
                           end_latitude, end_longitude, activity_type, distance_meters,
                           metadata_json, source, verified
                    FROM item_locations
                    WHERE item_id = ?
                    ORDER BY COALESCE(start_ts, 0) ASC, visited_at ASC, id ASC
                    LIMIT 200
                    """,
                    (item_id,),
                ).fetchall()
            ]
            item["tags"] = [
                dict(r)
                for r in conn.execute(
                    "SELECT id, tag_type, value, normalized_value, source, verified FROM item_tags WHERE item_id = ? ORDER BY source = 'manual' DESC, tag_type ASC, value ASC",
                    (item_id,),
                ).fetchall()
            ]
            item["people"] = [
                {
                    "person_id": r["person_id"],
                    "display_name": r["display_name"],
                    "is_primary_user": bool(r["is_primary_user"]),
                }
                for r in conn.execute(
                    """
                    SELECT DISTINCT p.id AS person_id, p.display_name, p.is_primary_user
                    FROM item_people ip
                    JOIN people p ON p.id = ip.person_id
                    WHERE ip.item_id = ? AND p.status = 'active'
                    ORDER BY p.is_primary_user ASC, lower(p.display_name) ASC
                    """,
                    (item_id,),
                ).fetchall()
            ]
            chunks_total = int(
                conn.execute("SELECT COUNT(*) FROM chunks WHERE item_id = ?", (item_id,)).fetchone()[0]
            )
            matched_chunk_id: int | None = None
            matched_chunk_index: int | None = None

            if around_chunk_id is not None and around_chunk_id > 0:
                crow = conn.execute(
                    "SELECT id, chunk_index FROM chunks WHERE id = ? AND item_id = ?",
                    (around_chunk_id, item_id),
                ).fetchone()
                if crow:
                    matched_chunk_id = int(crow["id"])
                    matched_chunk_index = int(crow["chunk_index"])
            elif match_query and match_query.strip():
                fts_q = build_fts_query(match_query)
                if fts_q:
                    mrow = conn.execute(
                        """
                        SELECT c.id, c.chunk_index
                        FROM chunks_fts f
                        JOIN chunks c ON c.id = f.chunk_id
                        WHERE chunks_fts MATCH ? AND f.item_id = ?
                        ORDER BY bm25(chunks_fts, 1.0, 2.5, 1.5, 1.2, 2.0) ASC, c.chunk_index ASC
                        LIMIT 1
                        """,
                        (fts_q, item_id),
                    ).fetchone()
                    if mrow:
                        matched_chunk_id = int(mrow["id"])
                        matched_chunk_index = int(mrow["chunk_index"])

            eff_chunk_limit = max(1, min(int(chunk_limit), 1000))
            eff_chunk_offset = max(0, int(chunk_offset))
            if matched_chunk_index is not None and chunks_total > eff_chunk_limit and chunk_offset == 0:
                # Center window around the matched chunk while keeping valid bounds
                target_pos = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM chunks WHERE item_id = ? AND chunk_index < ?",
                        (item_id, matched_chunk_index),
                    ).fetchone()[0]
                )
                eff_chunk_offset = max(0, min(target_pos - (eff_chunk_limit // 2), max(0, chunks_total - eff_chunk_limit)))

            item["chunks"] = [
                dict(r)
                for r in conn.execute(
                    "SELECT id, chunk_index, locator, text, start_time_sec, end_time_sec FROM chunks WHERE item_id = ? ORDER BY chunk_index ASC LIMIT ? OFFSET ?",
                    (item_id, eff_chunk_limit, eff_chunk_offset),
                ).fetchall()
            ]
            item["chunks_total"] = chunks_total
            item["chunks_offset"] = eff_chunk_offset
            item["chunks_has_prev"] = eff_chunk_offset > 0
            item["chunks_has_more"] = (eff_chunk_offset + len(item["chunks"])) < chunks_total
            item["matched_chunk_id"] = matched_chunk_id
            item["matched_chunk_index"] = matched_chunk_index

            children_total = int(
                conn.execute("SELECT COUNT(*) FROM items WHERE parent_item_id = ?", (item_id,)).fetchone()[0]
            )
            eff_child_limit = max(1, min(int(child_limit), 1000))
            eff_child_offset = max(0, int(child_offset))
            item["children"] = [
                dict(r)
                for r in conn.execute(
                    "SELECT id, title, content_type, primary_date, word_count FROM items WHERE parent_item_id = ? ORDER BY primary_date DESC, title ASC, id ASC LIMIT ? OFFSET ?",
                    (item_id, eff_child_limit, eff_child_offset),
                ).fetchall()
            ]
            item["children_total"] = children_total
            item["children_offset"] = eff_child_offset
            item["children_has_more"] = (eff_child_offset + len(item["children"])) < children_total
            ab_row = conn.execute(
                """
                SELECT format, site_url, wordpress_id, markdown_body, comments_json, embeds_json,
                       links_json, media_map_json, body_sha256, text_sha256, comments_sha256,
                       source_html_sha256, file_sha256, local_checksum_mismatch, updated_at
                FROM article_bodies
                WHERE item_id = ?
                """,
                (item_id,),
            ).fetchone()
            if ab_row:
                def _parse_json_list(raw: Any) -> list[Any]:
                    try:
                        val = json.loads(raw or "[]")
                        return val if isinstance(val, list) else []
                    except (TypeError, json.JSONDecodeError):
                        return []

                links_ids = _parse_json_list(ab_row["links_json"])
                resolved_links: dict[str, dict[str, Any]] = {}
                site_u = ab_row["site_url"] or ""
                if site_u and links_ids:
                    int_ids = [int(x) for x in links_ids if str(x).isdigit()]
                    if int_ids:
                        ph = ",".join("?" for _ in int_ids)
                        for lr in conn.execute(
                            f"""
                            SELECT ab.wordpress_id, i.id AS item_id, i.title, i.primary_date
                            FROM article_bodies ab
                            JOIN items i ON i.id = ab.item_id
                            WHERE ab.site_url = ? AND ab.wordpress_id IN ({ph})
                            """,
                            [site_u, *int_ids],
                        ).fetchall():
                            resolved_links[str(lr["wordpress_id"])] = {
                                "item_id": lr["item_id"],
                                "title": lr["title"],
                                "primary_date": lr["primary_date"],
                            }
                item["article_body"] = {
                    "format": ab_row["format"],
                    "site_url": site_u,
                    "wordpress_id": ab_row["wordpress_id"],
                    "markdown_body": ab_row["markdown_body"],
                    "comments": _parse_json_list(ab_row["comments_json"]),
                    "embeds": _parse_json_list(ab_row["embeds_json"]),
                    "links": links_ids,
                    "resolved_links": resolved_links,
                    "media_map": _parse_json_list(ab_row["media_map_json"]),
                    "body_sha256": ab_row["body_sha256"],
                    "text_sha256": ab_row["text_sha256"],
                    "comments_sha256": ab_row["comments_sha256"],
                    "source_html_sha256": ab_row["source_html_sha256"],
                    "file_sha256": ab_row["file_sha256"],
                    "local_checksum_mismatch": bool(ab_row["local_checksum_mismatch"]),
                    "updated_at": ab_row["updated_at"],
                }
            else:
                item["article_body"] = None
            return item

    def get_item_chunks(
        self,
        item_id: str,
        *,
        offset: int = 0,
        limit: int = 200,
        around_chunk_id: int | None = None,
        match_query: str | None = None,
    ) -> dict[str, Any] | None:
        """Paginated chunk loader for large documents, transcripts, and chat logs."""
        with self.db.read() as conn:
            exists = conn.execute("SELECT 1 FROM items WHERE id = ?", (item_id,)).fetchone()
            if not exists:
                return None
            total = int(conn.execute("SELECT COUNT(*) FROM chunks WHERE item_id = ?", (item_id,)).fetchone()[0])
            matched_chunk_id: int | None = None
            matched_chunk_index: int | None = None
            if around_chunk_id is not None and around_chunk_id > 0:
                crow = conn.execute(
                    "SELECT id, chunk_index FROM chunks WHERE id = ? AND item_id = ?",
                    (around_chunk_id, item_id),
                ).fetchone()
                if crow:
                    matched_chunk_id = int(crow["id"])
                    matched_chunk_index = int(crow["chunk_index"])
            elif match_query and match_query.strip():
                fts_q = build_fts_query(match_query)
                if fts_q:
                    mrow = conn.execute(
                        """
                        SELECT c.id, c.chunk_index
                        FROM chunks_fts f
                        JOIN chunks c ON c.id = f.chunk_id
                        WHERE chunks_fts MATCH ? AND f.item_id = ?
                        ORDER BY bm25(chunks_fts, 1.0, 2.5, 1.5, 1.2, 2.0) ASC, c.chunk_index ASC
                        LIMIT 1
                        """,
                        (fts_q, item_id),
                    ).fetchone()
                    if mrow:
                        matched_chunk_id = int(mrow["id"])
                        matched_chunk_index = int(mrow["chunk_index"])

            eff_limit = max(1, min(int(limit), 1000))
            eff_offset = max(0, int(offset))
            if matched_chunk_index is not None and total > eff_limit and offset == 0:
                target_pos = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM chunks WHERE item_id = ? AND chunk_index < ?",
                        (item_id, matched_chunk_index),
                    ).fetchone()[0]
                )
                eff_offset = max(0, min(target_pos - (eff_limit // 2), max(0, total - eff_limit)))

            rows = conn.execute(
                "SELECT id, chunk_index, locator, text, start_time_sec, end_time_sec FROM chunks WHERE item_id = ? ORDER BY chunk_index ASC LIMIT ? OFFSET ?",
                (item_id, eff_limit, eff_offset),
            ).fetchall()
            chunks = [dict(r) for r in rows]
            return {
                "item_id": item_id,
                "total": total,
                "offset": eff_offset,
                "limit": eff_limit,
                "has_prev": eff_offset > 0,
                "has_more": (eff_offset + len(chunks)) < total,
                "matched_chunk_id": matched_chunk_id,
                "matched_chunk_index": matched_chunk_index,
                "chunks": chunks,
            }

    def get_item_children(
        self,
        item_id: str,
        *,
        offset: int = 0,
        limit: int = 200,
    ) -> dict[str, Any] | None:
        """Paginated child-item loader for large container exports (PST, WXR, etc.)."""
        with self.db.read() as conn:
            exists = conn.execute("SELECT 1 FROM items WHERE id = ?", (item_id,)).fetchone()
            if not exists:
                return None
            total = int(conn.execute("SELECT COUNT(*) FROM items WHERE parent_item_id = ?", (item_id,)).fetchone()[0])
            eff_limit = max(1, min(int(limit), 1000))
            eff_offset = max(0, int(offset))
            rows = conn.execute(
                "SELECT id, title, content_type, primary_date, word_count FROM items WHERE parent_item_id = ? ORDER BY primary_date DESC, title ASC, id ASC LIMIT ? OFFSET ?",
                (item_id, eff_limit, eff_offset),
            ).fetchall()
            children = [dict(r) for r in rows]
            return {
                "item_id": item_id,
                "total": total,
                "offset": eff_offset,
                "limit": eff_limit,
                "has_more": (eff_offset + len(children)) < total,
                "children": children,
            }

    def upsert_article_body(
        self,
        item_id: str,
        *,
        format: str,
        site_url: str,
        wordpress_id: int,
        markdown_body: str,
        comments: list[dict[str, Any]],
        embeds: list[dict[str, Any]],
        links: list[int],
        media_map: list[dict[str, Any]],
        body_sha256: str = "",
        text_sha256: str = "",
        comments_sha256: str = "",
        source_html_sha256: str = "",
        file_sha256: str = "",
        local_checksum_mismatch: bool = False,
    ) -> None:
        now = utc_now_iso()
        with self.db.write() as conn:
            conn.execute(
                """
                INSERT INTO article_bodies (
                    item_id, format, site_url, wordpress_id, markdown_body, comments_json,
                    embeds_json, links_json, media_map_json, body_sha256, text_sha256,
                    comments_sha256, source_html_sha256, file_sha256, local_checksum_mismatch, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(item_id) DO UPDATE SET
                    format = excluded.format,
                    site_url = excluded.site_url,
                    wordpress_id = excluded.wordpress_id,
                    markdown_body = excluded.markdown_body,
                    comments_json = excluded.comments_json,
                    embeds_json = excluded.embeds_json,
                    links_json = excluded.links_json,
                    media_map_json = excluded.media_map_json,
                    body_sha256 = excluded.body_sha256,
                    text_sha256 = excluded.text_sha256,
                    comments_sha256 = excluded.comments_sha256,
                    source_html_sha256 = excluded.source_html_sha256,
                    file_sha256 = excluded.file_sha256,
                    local_checksum_mismatch = excluded.local_checksum_mismatch,
                    updated_at = excluded.updated_at
                """,
                (
                    item_id,
                    format,
                    site_url,
                    wordpress_id,
                    markdown_body,
                    json.dumps(comments, ensure_ascii=False),
                    json.dumps(embeds, ensure_ascii=False),
                    json.dumps(links),
                    json.dumps(media_map, ensure_ascii=False),
                    body_sha256,
                    text_sha256,
                    comments_sha256,
                    source_html_sha256,
                    file_sha256,
                    1 if local_checksum_mismatch else 0,
                    now,
                ),
            )

    def list_wp_archive_items_by_source(self, source_id: str) -> dict[tuple[str, int], dict[str, Any]]:
        """Return existing WordPress archive items for a source keyed by ``(site_url, wordpress_id)``."""
        with self.db.read() as conn:
            rows = conn.execute(
                """
                SELECT i.id, i.content_hash, i.canonical_path, i.domain, i.domain_source,
                       i.privacy_label, i.user_notes, i.availability,
                       ab.site_url, ab.wordpress_id, ab.text_sha256, ab.body_sha256, ab.comments_sha256
                FROM items i
                JOIN article_bodies ab ON ab.item_id = i.id
                WHERE i.source_id = ? AND ab.wordpress_id IS NOT NULL
                """,
                (source_id,),
            ).fetchall()
            out: dict[tuple[str, int], dict[str, Any]] = {}
            for r in rows:
                out[(str(r["site_url"] or ""), int(r["wordpress_id"]))] = dict(r)
            return out

    def update_manual_annotations(
        self,
        item_id: str,
        *,
        domain: str | None = None,
        privacy_label: str | None = None,
        user_notes: str | None = None,
        manual_tags: list[dict[str, str]] | None = None,
        manual_dates: list[dict[str, str]] | None = None,
        manual_locations: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any] | None:
        if privacy_label is not None and privacy_label not in VALID_PRIVACY_LABELS:
            raise ValueError(f"Invalid privacy_label: {privacy_label}")
        now = utc_now_iso()
        with self.db.write() as conn:
            row = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
            if not row:
                return None

            new_domain = row["domain"]
            new_domain_source = row["domain_source"]
            if domain is not None and domain.strip():
                new_domain = domain.strip()
                new_domain_source = "manual"

            new_privacy = privacy_label if privacy_label is not None else row["privacy_label"]
            new_notes = user_notes if user_notes is not None else row["user_notes"]

            conn.execute(
                """
                UPDATE items
                SET domain = ?, domain_source = ?, privacy_label = ?, user_notes = ?, updated_at = ?
                WHERE id = ?
                """,
                (new_domain, new_domain_source, new_privacy, new_notes, now, item_id),
            )

            if manual_tags is not None:
                conn.execute("DELETE FROM item_tags WHERE item_id = ? AND source = 'manual'", (item_id,))
                for tag in manual_tags:
                    val = str(tag.get("value", "")).strip()
                    if not val:
                        continue
                    tag_type = str(tag.get("tag_type", "keyword")).strip() or "keyword"
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO item_tags (item_id, tag_type, value, normalized_value, source, verified)
                        VALUES (?, ?, ?, ?, 'manual', 1)
                        """,
                        (item_id, tag_type, val, normalize_tag(val)),
                    )

            if manual_dates is not None:
                conn.execute("DELETE FROM item_dates WHERE item_id = ? AND source = 'manual'", (item_id,))
                first_manual_date: tuple[str, str] | None = None
                for dt in manual_dates:
                    d_val = str(dt.get("date_value", "")).strip()
                    if not d_val:
                        continue
                    d_type = str(dt.get("date_type", "document_date")).strip() or "document_date"
                    yr, mo = parse_date_parts(d_val)
                    d_day, _ = parse_temporal_fields(d_val)
                    conn.execute(
                        """
                        INSERT INTO item_dates (item_id, date_value, date_year, date_month, date_day, date_type, source)
                        VALUES (?, ?, ?, ?, ?, ?, 'manual')
                        """,
                        (item_id, d_val, yr, mo, d_day, d_type),
                    )
                    if first_manual_date is None:
                        first_manual_date = (d_val, d_type)
                if first_manual_date:
                    conn.execute(
                        "UPDATE items SET primary_date = ?, primary_date_type = ? WHERE id = ?",
                        (first_manual_date[0], first_manual_date[1], item_id),
                    )

            if manual_locations is not None:
                conn.execute("DELETE FROM item_locations WHERE item_id = ? AND source = 'manual'", (item_id,))
                for loc in manual_locations:
                    v_at = loc.get("visited_at")
                    d_day, start_ts = parse_temporal_fields(v_at)
                    conn.execute(
                        """
                        INSERT INTO item_locations (
                            item_id, latitude, longitude, country, region, city,
                            place_label, visited_at, location_kind, date_day, start_ts, source, verified
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, 'manual', 1)
                        """,
                        (
                            item_id,
                            loc.get("latitude"),
                            loc.get("longitude"),
                            loc.get("country"),
                            loc.get("region"),
                            loc.get("city"),
                            loc.get("place_label"),
                            v_at,
                            d_day,
                            start_ts,
                        ),
                    )

            rebuild_item_fts(conn, item_id)
        return self.get_detail(item_id)

    def bulk_triage(
        self,
        item_ids: list[str],
        *,
        domain: str | None = None,
        privacy_label: str | None = None,
        add_tags: list[dict[str, str]] | None = None,
        remove_tags: list[str] | None = None,
    ) -> int:
        if not item_ids:
            return 0
        if privacy_label is not None and privacy_label not in VALID_PRIVACY_LABELS:
            raise ValueError(f"Invalid privacy_label: {privacy_label}")
        now = utc_now_iso()
        updated = 0
        with self.db.write() as conn:
            for item_id in dict.fromkeys(item_ids):
                exists = conn.execute("SELECT id FROM items WHERE id = ?", (item_id,)).fetchone()
                if not exists:
                    continue
                if domain is not None and domain.strip():
                    conn.execute(
                        "UPDATE items SET domain = ?, domain_source = 'manual', updated_at = ? WHERE id = ?",
                        (domain.strip(), now, item_id),
                    )
                if privacy_label is not None:
                    conn.execute(
                        "UPDATE items SET privacy_label = ?, updated_at = ? WHERE id = ?",
                        (privacy_label, now, item_id),
                    )
                if add_tags:
                    for tag in add_tags:
                        val = str(tag.get("value", "")).strip()
                        if not val:
                            continue
                        tag_type = str(tag.get("tag_type", "keyword")).strip() or "keyword"
                        conn.execute(
                            """
                            INSERT OR IGNORE INTO item_tags (item_id, tag_type, value, normalized_value, source, verified)
                            VALUES (?, ?, ?, ?, 'manual', 1)
                            """,
                            (item_id, tag_type, val, normalize_tag(val)),
                        )
                        if tag_type != "person":
                            resolve_concept_in_tx(
                                conn,
                                item_id=item_id,
                                raw_label=val,
                                tag_type=tag_type,
                                source="manual",
                                verified=True,
                                default_status="canonical",
                            )
                if remove_tags:
                    for raw in remove_tags:
                        norm = normalize_tag(raw)
                        if norm:
                            conn.execute(
                                "DELETE FROM item_tags WHERE item_id = ? AND normalized_value = ? AND source = 'manual'",
                                (item_id, norm),
                            )
                rebuild_item_fts(conn, item_id)
                updated += 1
        return updated

    def _build_search_where(
        self,
        *,
        domain: str | None = None,
        content_type: str | None = None,
        content_types: list[str] | None = None,
        source_platform: str | None = None,
        extension: str | None = None,
        extraction_status: str | None = None,
        availability: str | None = None,
        source_id: str | None = None,
        privacy_label: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        month_day: str | None = None,
        country: str | None = None,
        city: str | None = None,
        tag: str | None = None,
        tag_type: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        unclassified_only: bool = False,
        include_children: bool = True,
        exclude_containers: bool = False,
        has_text: bool = False,
        has_notes: bool = False,
        has_location: bool = False,
    ) -> tuple[list[str], list[Any]]:
        where_clauses: list[str] = []
        params: list[Any] = []

        if not include_children:
            where_clauses.append("i.parent_item_id IS NULL")
        if exclude_containers:
            where_clauses.append("NOT EXISTS (SELECT 1 FROM items child WHERE child.parent_item_id = i.id)")
        if has_text:
            where_clauses.append("(i.word_count > 0 OR EXISTS (SELECT 1 FROM chunks ch WHERE ch.item_id = i.id))")
        if has_notes:
            where_clauses.append("trim(COALESCE(i.user_notes, '')) != ''")
        if has_location:
            where_clauses.append("i.id IN (SELECT DISTINCT l_hl.item_id FROM item_locations l_hl)")
        if domain:
            where_clauses.append("i.domain = ?")
            params.append(domain)
        if unclassified_only:
            where_clauses.append("i.domain IN ('Unclassified', 'Misc')")
        if content_type:
            where_clauses.append("i.content_type = ?")
            params.append(content_type)
        elif content_types:
            cleaned_types = [ct.strip() for ct in content_types if ct and ct.strip()]
            if cleaned_types:
                ph_ct = ",".join("?" for _ in cleaned_types)
                where_clauses.append(f"i.content_type IN ({ph_ct})")
                params.extend(cleaned_types)
        if source_platform:
            where_clauses.append("i.source_platform = ?")
            params.append(source_platform)
        if extension is not None and extension != "":
            if extension == "(none)":
                where_clauses.append("(i.extension IS NULL OR i.extension = '')")
            else:
                where_clauses.append("lower(i.extension) = lower(?)")
                params.append(extension)
        if extraction_status:
            where_clauses.append("i.extraction_status = ?")
            params.append(extraction_status)
        if availability:
            where_clauses.append("i.availability = ?")
            params.append(availability)
        if source_id:
            where_clauses.append("i.source_id = ?")
            params.append(source_id)
        if privacy_label:
            where_clauses.append("i.privacy_label = ?")
            params.append(privacy_label)
        if year_from is not None:
            where_clauses.append(
                """
                (
                    (i.primary_date IS NOT NULL AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) >= ?)
                    OR i.id IN (SELECT DISTINCT d.item_id FROM item_dates d WHERE d.date_year >= ?)
                )
                """
            )
            params.extend([year_from, year_from])
        if year_to is not None:
            where_clauses.append(
                """
                (
                    (i.primary_date IS NOT NULL AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) <= ?)
                    OR i.id IN (SELECT DISTINCT d.item_id FROM item_dates d WHERE d.date_year <= ?)
                )
                """
            )
            params.extend([year_to, year_to])
        _append_date_range_clauses(where_clauses, params, date_from, date_to)
        if month_day and len(month_day.strip()) == 5:
            md = month_day.strip()
            where_clauses.append(
                "(i.primary_date IS NOT NULL AND length(i.primary_date) >= 10 AND substr(i.primary_date, 6, 5) = ?)"
            )
            params.append(md)
        if country:
            where_clauses.append(
                "i.id IN (SELECT DISTINCT l_c.item_id FROM item_locations l_c WHERE lower(l_c.country) = lower(?))"
            )
            params.append(country)
        if city:
            where_clauses.append(
                "i.id IN (SELECT DISTINCT l_c.item_id FROM item_locations l_c WHERE lower(l_c.city) = lower(?))"
            )
            params.append(city)
        if person_id:
            where_clauses.append(
                "i.id IN (SELECT DISTINCT ip.item_id FROM item_people ip WHERE ip.person_id = ?)"
            )
            params.append(person_id)
        if concept_id:
            where_clauses.append(
                """i.id IN (
                    SELECT DISTINCT ic.item_id FROM item_concepts ic
                    WHERE ic.concept_id IN (
                        WITH RECURSIVE tree(id) AS (
                            SELECT ?
                            UNION ALL
                            SELECT c.id FROM concepts c JOIN tree t ON c.parent_id = t.id
                        )
                        SELECT id FROM tree
                    )
                )"""
            )
            params.append(concept_id)
        if tag:
            if tag_type:
                where_clauses.append(
                    "i.id IN (SELECT DISTINCT t.item_id FROM item_tags t WHERE t.tag_type = ? AND t.normalized_value = ?)"
                )
                params.extend([tag_type, normalize_tag(tag)])
            else:
                where_clauses.append(
                    "i.id IN (SELECT DISTINCT t.item_id FROM item_tags t WHERE t.normalized_value = ?)"
                )
                params.append(normalize_tag(tag))

        return where_clauses, params

    def _hydrate_summaries(
        self,
        conn: Any,
        items: list[dict[str, Any]],
        *,
        include_preview: bool = False,
    ) -> list[dict[str, Any]]:
        if not items:
            return items
        ids = [it["id"] for it in items]
        placeholders = ",".join("?" for _ in ids)
        tag_rows = conn.execute(
            f"SELECT item_id, tag_type, value, source, verified FROM item_tags WHERE item_id IN ({placeholders}) ORDER BY source = 'manual' DESC, value ASC",
            ids,
        ).fetchall()
        loc_rows = conn.execute(
            f"SELECT item_id, country, city, place_label FROM item_locations WHERE item_id IN ({placeholders})",
            ids,
        ).fetchall()
        tags_by_item: dict[str, list[dict[str, Any]]] = {iid: [] for iid in ids}
        for tr in tag_rows:
            tags_by_item[tr["item_id"]].append(dict(tr))
        locs_by_item: dict[str, list[dict[str, Any]]] = {iid: [] for iid in ids}
        for lr in loc_rows:
            locs_by_item[lr["item_id"]].append(dict(lr))
        for it in items:
            it["tags"] = tags_by_item[it["id"]][:12]
            seen_places: list[str] = []
            for loc in locs_by_item[it["id"]]:
                label = ", ".join(filter(None, [loc["city"], loc["country"]])) or loc["place_label"]
                if label and label not in seen_places:
                    seen_places.append(label)
            it["places"] = seen_places[:4]

        if include_preview:
            preview_rows = conn.execute(
                f"""
                SELECT c.item_id, substr(c.text, 1, 320) AS preview_text
                FROM chunks c
                WHERE c.item_id IN ({placeholders})
                  AND c.chunk_index = (
                      SELECT MIN(c2.chunk_index) FROM chunks c2 WHERE c2.item_id = c.item_id
                  )
                """,
                ids,
            ).fetchall()
            previews_by_item = {r["item_id"]: str(r["preview_text"] or "") for r in preview_rows}
            for it in items:
                it["preview_text"] = previews_by_item.get(it["id"], "")
        return items

    def hydrate_items_by_ids(
        self,
        item_ids: list[str],
        *,
        include_preview: bool = False,
        snippets: dict[str, str] | None = None,
        match_sources: dict[str, list[str]] | None = None,
        match_chunk_ids: dict[str, int] | None = None,
    ) -> list[dict[str, Any]]:
        """Hydrate an ordered list of item IDs into full ItemSummary dictionaries."""
        if not item_ids:
            return []
        unique_ids = list(dict.fromkeys(item_ids))
        placeholders = ",".join("?" for _ in unique_ids)
        with self.db.read() as conn:
            rows = conn.execute(
                f"""
                SELECT i.id, i.source_id, i.parent_item_id, i.content_hash, i.canonical_path,
                       i.title, i.extension, i.mime_type, i.file_size, i.availability,
                       i.extraction_status, i.extractor_name, i.warning, i.domain, i.domain_source,
                       i.content_type, i.source_platform, i.privacy_label, i.primary_date,
                       i.primary_date_type, i.word_count, i.duration_seconds, i.user_notes,
                       i.imported_at, i.updated_at
                FROM items i
                WHERE i.id IN ({placeholders})
                """,
                unique_ids,
            ).fetchall()
            by_id = {r["id"]: dict(r) for r in rows}
            ordered = [by_id[iid] for iid in unique_ids if iid in by_id]
            self._hydrate_summaries(conn, ordered, include_preview=include_preview)
            for it in ordered:
                iid = it["id"]
                if snippets and iid in snippets:
                    it["match_snippet"] = snippets[iid]
                if match_sources and iid in match_sources:
                    it["match_sources"] = match_sources[iid]
                if match_chunk_ids and iid in match_chunk_ids:
                    it["match_chunk_id"] = match_chunk_ids[iid]
            return ordered

    def search_items(
        self,
        *,
        q: str = "",
        domain: str | None = None,
        content_type: str | None = None,
        content_types: list[str] | None = None,
        source_platform: str | None = None,
        extension: str | None = None,
        extraction_status: str | None = None,
        availability: str | None = None,
        source_id: str | None = None,
        privacy_label: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        month_day: str | None = None,
        country: str | None = None,
        city: str | None = None,
        tag: str | None = None,
        tag_type: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        unclassified_only: bool = False,
        include_children: bool = True,
        exclude_containers: bool = False,
        has_text: bool = False,
        has_notes: bool = False,
        has_location: bool = False,
        include_preview: bool = False,
        sort: str = "relevance",
        offset: int = 0,
        limit: int = 50,
    ) -> dict[str, Any]:
        where_clauses, params = self._build_search_where(
            domain=domain,
            content_type=content_type,
            content_types=content_types,
            source_platform=source_platform,
            extension=extension,
            extraction_status=extraction_status,
            availability=availability,
            source_id=source_id,
            privacy_label=privacy_label,
            year_from=year_from,
            year_to=year_to,
            date_from=date_from,
            date_to=date_to,
            month_day=month_day,
            country=country,
            city=city,
            tag=tag,
            tag_type=tag_type,
            person_id=person_id,
            concept_id=concept_id,
            unclassified_only=unclassified_only,
            include_children=include_children,
            exclude_containers=exclude_containers,
            has_text=has_text,
            has_notes=has_notes,
            has_location=has_location,
        )

        fts_query = build_fts_query(q)
        with self.db.read() as conn:
            if fts_query:
                where_sql = (" AND " + " AND ".join(where_clauses)) if where_clauses else ""
                order_sql = self._order_clause(sort, has_fts=True)
                count_sql = f"""
                    WITH fts_hits AS (
                        SELECT DISTINCT item_id
                        FROM chunks_fts
                        WHERE chunks_fts MATCH ?
                    )
                    SELECT COUNT(*)
                    FROM fts_hits f
                    JOIN items i ON i.id = f.item_id
                    WHERE 1=1 {where_sql}
                """
                total = int(conn.execute(count_sql, [fts_query, *params]).fetchone()[0])

                if sort == "relevance":
                    data_sql = f"""
                        WITH raw_hits AS MATERIALIZED (
                            SELECT rowid AS fts_rowid,
                                   item_id,
                                   chunk_id,
                                   bm25(chunks_fts, 1.0, 2.5, 1.5, 1.2, 2.0) AS rank
                            FROM chunks_fts
                            WHERE chunks_fts MATCH ?
                        ),
                        fts_hits AS (
                            SELECT item_id,
                                   MIN(rank) AS rank,
                                   chunk_id AS match_chunk_id,
                                   fts_rowid
                            FROM raw_hits
                            GROUP BY item_id
                        )
                        SELECT i.id, i.source_id, i.parent_item_id, i.content_hash, i.canonical_path,
                               i.title, i.extension, i.mime_type, i.file_size, i.availability,
                               i.extraction_status, i.extractor_name, i.warning, i.domain, i.domain_source,
                               i.content_type, i.source_platform, i.privacy_label, i.primary_date,
                               i.primary_date_type, i.word_count, i.duration_seconds, i.user_notes,
                               i.imported_at, i.updated_at, f.rank AS match_rank,
                               f.match_chunk_id AS match_chunk_id, f.fts_rowid AS _fts_rowid
                        FROM fts_hits f
                        JOIN items i ON i.id = f.item_id
                        WHERE 1=1 {where_sql}
                        ORDER BY {order_sql}
                        LIMIT ? OFFSET ?
                    """
                else:
                    data_sql = f"""
                        WITH fts_hits AS (
                            SELECT item_id,
                                   chunk_id AS match_chunk_id,
                                   rowid AS fts_rowid
                            FROM chunks_fts
                            WHERE chunks_fts MATCH ?
                            GROUP BY item_id
                        )
                        SELECT i.id, i.source_id, i.parent_item_id, i.content_hash, i.canonical_path,
                               i.title, i.extension, i.mime_type, i.file_size, i.availability,
                               i.extraction_status, i.extractor_name, i.warning, i.domain, i.domain_source,
                               i.content_type, i.source_platform, i.privacy_label, i.primary_date,
                               i.primary_date_type, i.word_count, i.duration_seconds, i.user_notes,
                               i.imported_at, i.updated_at, NULL AS match_rank,
                               f.match_chunk_id AS match_chunk_id, f.fts_rowid AS _fts_rowid
                        FROM fts_hits f
                        JOIN items i ON i.id = f.item_id
                        WHERE 1=1 {where_sql}
                        ORDER BY {order_sql}
                        LIMIT ? OFFSET ?
                    """
                rows = conn.execute(data_sql, [fts_query, *params, limit, offset]).fetchall()
                items = [dict(r) for r in rows]
                if items:
                    # Compute FTS5 snippets ONLY for the paginated winning chunk rowids (avoids scanning all matches)
                    win_rowids = [int(it["_fts_rowid"]) for it in items if it.get("_fts_rowid") is not None]
                    snip_map: dict[int, str] = {}
                    if win_rowids:
                        ph_rw = ",".join("?" for _ in win_rowids)
                        for sr in conn.execute(
                            f"""
                            SELECT rowid, snippet(chunks_fts, 0, '[', ']', '...', 24) AS snippet
                            FROM chunks_fts
                            WHERE chunks_fts MATCH ? AND rowid IN ({ph_rw})
                            """,
                            [fts_query, *win_rowids],
                        ).fetchall():
                            snip_map[int(sr["rowid"])] = str(sr["snippet"] or "")
                    for it in items:
                        rw = it.pop("_fts_rowid", None)
                        it["match_snippet"] = snip_map.get(int(rw), "") if rw is not None else None
            else:
                where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""
                order_sql = self._order_clause(sort, has_fts=False)
                total = int(conn.execute(f"SELECT COUNT(*) FROM items i {where_sql}", params).fetchone()[0])
                data_sql = f"""
                    SELECT i.id, i.source_id, i.parent_item_id, i.content_hash, i.canonical_path,
                           i.title, i.extension, i.mime_type, i.file_size, i.availability,
                           i.extraction_status, i.extractor_name, i.warning, i.domain, i.domain_source,
                           i.content_type, i.source_platform, i.privacy_label, i.primary_date,
                           i.primary_date_type, i.word_count, i.duration_seconds, i.user_notes,
                           i.imported_at, i.updated_at, NULL AS match_snippet, NULL AS match_rank,
                           NULL AS match_chunk_id
                    FROM items i
                    {where_sql}
                    ORDER BY {order_sql}
                    LIMIT ? OFFSET ?
                """
                rows = conn.execute(data_sql, [*params, limit, offset]).fetchall()
                items = [dict(r) for r in rows]

            if items:
                ids = [it["id"] for it in items]
                placeholders = ",".join("?" for _ in ids)
                tag_rows = conn.execute(
                    f"SELECT item_id, tag_type, value, source, verified FROM item_tags WHERE item_id IN ({placeholders}) ORDER BY source = 'manual' DESC, value ASC",
                    ids,
                ).fetchall()
                loc_rows = conn.execute(
                    f"SELECT item_id, country, city, place_label FROM item_locations WHERE item_id IN ({placeholders})",
                    ids,
                ).fetchall()
                tags_by_item: dict[str, list[dict[str, Any]]] = {iid: [] for iid in ids}
                for tr in tag_rows:
                    tags_by_item[tr["item_id"]].append(dict(tr))
                locs_by_item: dict[str, list[dict[str, Any]]] = {iid: [] for iid in ids}
                for lr in loc_rows:
                    locs_by_item[lr["item_id"]].append(dict(lr))
                for it in items:
                    it["tags"] = tags_by_item[it["id"]][:12]
                    # Compact unique place labels
                    seen_places: list[str] = []
                    for loc in locs_by_item[it["id"]]:
                        label = ", ".join(filter(None, [loc["city"], loc["country"]])) or loc["place_label"]
                        if label and label not in seen_places:
                            seen_places.append(label)
                    it["places"] = seen_places[:4]

                if include_preview:
                    preview_rows = conn.execute(
                        f"""
                        SELECT c.item_id, substr(c.text, 1, 320) AS preview_text
                        FROM chunks c
                        WHERE c.item_id IN ({placeholders})
                          AND c.chunk_index = (
                              SELECT MIN(c2.chunk_index) FROM chunks c2 WHERE c2.item_id = c.item_id
                          )
                        """,
                        ids,
                    ).fetchall()
                    previews_by_item = {r["item_id"]: str(r["preview_text"] or "") for r in preview_rows}
                    for it in items:
                        it["preview_text"] = previews_by_item.get(it["id"], "")

        return {
            "total": total,
            "offset": offset,
            "limit": limit,
            "items": items,
        }

    def list_people(
        self,
        *,
        q: str = "",
        content_types: list[str] | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        relationship: str | None = None,
        sort: str = "count_desc",
        exclude_containers: bool = True,
        has_text: bool = True,
        offset: int = 0,
        limit: int = 100,
    ) -> dict[str, Any]:
        """List canonical active people with item counts, date spans, and source/type breakdowns."""
        where_clauses: list[str] = ["p.status = 'active'"]
        params: list[Any] = []

        if exclude_containers:
            where_clauses.append("NOT EXISTS (SELECT 1 FROM items child WHERE child.parent_item_id = i.id)")
        if has_text:
            where_clauses.append("(i.word_count > 0 OR EXISTS (SELECT 1 FROM chunks ch WHERE ch.item_id = i.id))")
        if relationship:
            where_clauses.append("lower(COALESCE(p.relationship, '')) = lower(?)")
            params.append(relationship.strip())
        if content_types:
            cleaned = [ct.strip() for ct in content_types if ct and ct.strip()]
            if cleaned:
                ph = ",".join("?" for _ in cleaned)
                where_clauses.append(f"i.content_type IN ({ph})")
                params.extend(cleaned)
        _append_date_range_clauses(where_clauses, params, date_from, date_to)
        if q and q.strip():
            like_val = f"%{q.strip().lower()}%"
            where_clauses.append(
                """(
                    lower(p.display_name) LIKE ?
                    OR lower(COALESCE(p.preferred_name, '')) LIKE ?
                    OR EXISTS (
                        SELECT 1 FROM person_identities pi
                        WHERE pi.person_id = p.id
                          AND (pi.normalized_value LIKE ? OR lower(pi.raw_value) LIKE ?)
                    )
                )"""
            )
            params.extend([like_val, like_val, like_val, like_val])

        if sort == "recent_desc":
            order_sql = "CASE WHEN date_max IS NULL THEN 1 ELSE 0 END ASC, date_max DESC, item_count DESC, lower(p.display_name) ASC"
        elif sort == "alpha_asc":
            order_sql = "lower(p.display_name) ASC"
        else:
            order_sql = "item_count DESC, lower(p.display_name) ASC"

        where_sql = " AND ".join(where_clauses)
        with self.db.read() as conn:
            total = int(
                conn.execute(
                    f"""
                    SELECT COUNT(*) FROM (
                        SELECT p.id
                        FROM item_people ip
                        JOIN people p ON p.id = ip.person_id
                        JOIN items i ON i.id = ip.item_id
                        WHERE {where_sql}
                        GROUP BY p.id
                    )
                    """,
                    params,
                ).fetchone()[0]
            )

            rows = conn.execute(
                f"""
                SELECT
                    p.id AS person_id,
                    p.display_name AS name,
                    lower(p.display_name) AS normalized_value,
                    p.is_primary_user AS is_primary_user,
                    COALESCE(p.relationship, '') AS relationship,
                    COUNT(DISTINCT i.id) AS item_count,
                    MIN(CASE WHEN i.primary_date IS NOT NULL AND i.primary_date != '' THEN i.primary_date END) AS date_min,
                    MAX(CASE WHEN i.primary_date IS NOT NULL AND i.primary_date != '' THEN i.primary_date END) AS date_max
                FROM item_people ip
                JOIN people p ON p.id = ip.person_id
                JOIN items i ON i.id = ip.item_id
                WHERE {where_sql}
                GROUP BY p.id
                ORDER BY {order_sql}
                LIMIT ? OFFSET ?
                """,
                [*params, limit, offset],
            ).fetchall()

            people = [dict(r) for r in rows]
            if people:
                person_ids = [p["person_id"] for p in people]
                ph_p = ",".join("?" for _ in person_ids)
                ct_rows = conn.execute(
                    f"""
                    SELECT p.id AS person_id, i.content_type, COUNT(DISTINCT i.id) AS cnt
                    FROM item_people ip
                    JOIN people p ON p.id = ip.person_id
                    JOIN items i ON i.id = ip.item_id
                    WHERE {where_sql} AND p.id IN ({ph_p})
                    GROUP BY p.id, i.content_type
                    ORDER BY cnt DESC, i.content_type ASC
                    """,
                    [*params, *person_ids],
                ).fetchall()
                plat_rows = conn.execute(
                    f"""
                    SELECT DISTINCT p.id AS person_id, i.source_platform
                    FROM item_people ip
                    JOIN people p ON p.id = ip.person_id
                    JOIN items i ON i.id = ip.item_id
                    WHERE {where_sql} AND p.id IN ({ph_p})
                      AND i.source_platform IS NOT NULL AND i.source_platform != ''
                    ORDER BY i.source_platform ASC
                    """,
                    [*params, *person_ids],
                ).fetchall()

                ct_map: dict[str, list[dict[str, Any]]] = {pid: [] for pid in person_ids}
                for r in ct_rows:
                    ct_map[r["person_id"]].append(
                        {"content_type": r["content_type"], "count": int(r["cnt"])}
                    )
                plat_map: dict[str, list[str]] = {pid: [] for pid in person_ids}
                for r in plat_rows:
                    plat_map[r["person_id"]].append(str(r["source_platform"]))

                for p in people:
                    pid = p["person_id"]
                    p["is_primary_user"] = bool(p["is_primary_user"])
                    p["item_count"] = int(p["item_count"])
                    p["content_types"] = ct_map.get(pid, [])
                    p["platforms"] = plat_map.get(pid, [])

        return {
            "total": total,
            "offset": offset,
            "limit": limit,
            "people": people,
        }

    def _order_clause(self, sort: str, *, has_fts: bool) -> str:
        if sort == "relevance" and has_fts:
            return "f.rank ASC, i.primary_date DESC, i.updated_at DESC, i.id ASC"
        if sort == "date_asc":
            return "CASE WHEN i.primary_date IS NULL THEN 1 ELSE 0 END ASC, i.primary_date ASC, i.title ASC, i.id ASC"
        if sort == "date_desc":
            return "CASE WHEN i.primary_date IS NULL THEN 1 ELSE 0 END ASC, i.primary_date DESC, i.title ASC, i.id ASC"
        if sort == "title_asc":
            return "lower(i.title) ASC, i.id ASC"
        if sort == "size_desc":
            return "i.file_size DESC, i.title ASC, i.id ASC"
        return "i.updated_at DESC, i.title ASC, i.id ASC"

    def get_totals(self) -> dict[str, int]:
        with self.db.read() as conn:
            return {
                "items": int(conn.execute("SELECT COUNT(*) FROM items").fetchone()[0]),
                "chunks": int(conn.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]),
                "sources": int(conn.execute("SELECT COUNT(*) FROM sources").fetchone()[0]),
            }

    def get_histogram(
        self,
        *,
        q: str = "",
        domain: str | None = None,
        content_type: str | None = None,
        content_types: list[str] | None = None,
        source_platform: str | None = None,
        extension: str | None = None,
        extraction_status: str | None = None,
        availability: str | None = None,
        source_id: str | None = None,
        privacy_label: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        month_day: str | None = None,
        country: str | None = None,
        city: str | None = None,
        tag: str | None = None,
        tag_type: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        unclassified_only: bool = False,
        include_children: bool = True,
        exclude_containers: bool = False,
        has_text: bool = False,
        has_notes: bool = False,
        has_location: bool = False,
    ) -> dict[str, Any]:
        """Return yearly item counts for the active search/filter combination."""
        where_clauses, params = self._build_search_where(
            domain=domain,
            content_type=content_type,
            content_types=content_types,
            source_platform=source_platform,
            extension=extension,
            extraction_status=extraction_status,
            availability=availability,
            source_id=source_id,
            privacy_label=privacy_label,
            year_from=year_from,
            year_to=year_to,
            date_from=date_from,
            date_to=date_to,
            month_day=month_day,
            country=country,
            city=city,
            tag=tag,
            tag_type=tag_type,
            person_id=person_id,
            concept_id=concept_id,
            unclassified_only=unclassified_only,
            include_children=include_children,
            exclude_containers=exclude_containers,
            has_text=has_text,
            has_notes=has_notes,
            has_location=has_location,
        )
        fts_query = build_fts_query(q)
        with self.db.read() as conn:
            if fts_query:
                where_sql = (" AND " + " AND ".join(where_clauses)) if where_clauses else ""
                sql = f"""
                    WITH fts_hits AS (
                        SELECT DISTINCT item_id FROM chunks_fts WHERE chunks_fts MATCH ?
                    )
                    SELECT CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr, COUNT(*) AS cnt
                    FROM fts_hits f
                    JOIN items i ON i.id = f.item_id
                    WHERE i.primary_date IS NOT NULL
                      AND length(i.primary_date) >= 4
                      AND CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1850 AND 2100
                      {where_sql}
                    GROUP BY yr
                    ORDER BY yr ASC
                """
                rows = conn.execute(sql, [fts_query, *params]).fetchall()
            else:
                base_conds = [
                    "i.primary_date IS NOT NULL",
                    "length(i.primary_date) >= 4",
                    "CAST(substr(i.primary_date, 1, 4) AS INTEGER) BETWEEN 1850 AND 2100",
                    *where_clauses,
                ]
                where_sql = "WHERE " + " AND ".join(base_conds)
                sql = f"""
                    SELECT CAST(substr(i.primary_date, 1, 4) AS INTEGER) AS yr, COUNT(*) AS cnt
                    FROM items i
                    {where_sql}
                    GROUP BY yr
                    ORDER BY yr ASC
                """
                rows = conn.execute(sql, params).fetchall()
        years = [{"year": int(r["yr"]), "count": int(r["cnt"])} for r in rows if r["yr"] is not None]
        return {"years": years}

    def get_facets(
        self,
        *,
        q: str = "",
        domain: str | None = None,
        content_type: str | None = None,
        content_types: list[str] | None = None,
        source_platform: str | None = None,
        extension: str | None = None,
        extraction_status: str | None = None,
        availability: str | None = None,
        source_id: str | None = None,
        privacy_label: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        month_day: str | None = None,
        country: str | None = None,
        city: str | None = None,
        tag: str | None = None,
        tag_type: str | None = None,
        person_id: str | None = None,
        concept_id: str | None = None,
        unclassified_only: bool = False,
        include_children: bool = True,
        exclude_containers: bool = False,
        has_text: bool = False,
        has_notes: bool = False,
        has_location: bool = False,
    ) -> dict[str, Any]:
        where_clauses, params = self._build_search_where(
            domain=domain,
            content_type=content_type,
            content_types=content_types,
            source_platform=source_platform,
            extension=extension,
            extraction_status=extraction_status,
            availability=availability,
            source_id=source_id,
            privacy_label=privacy_label,
            year_from=year_from,
            year_to=year_to,
            date_from=date_from,
            date_to=date_to,
            month_day=month_day,
            country=country,
            city=city,
            tag=tag,
            tag_type=tag_type,
            person_id=person_id,
            concept_id=concept_id,
            unclassified_only=unclassified_only,
            include_children=include_children,
            exclude_containers=exclude_containers,
            has_text=has_text,
            has_notes=has_notes,
            has_location=has_location,
        )
        fts_query = build_fts_query(q)
        is_filtered = bool(fts_query or where_clauses)

        with self.db.read() as conn:
            total_items = int(conn.execute("SELECT COUNT(*) FROM items").fetchone()[0])
            total_chunks = int(conn.execute("SELECT COUNT(*) FROM chunks").fetchone()[0])
            total_sources = int(conn.execute("SELECT COUNT(*) FROM sources").fetchone()[0])

            if not is_filtered:
                def counts(sql: str) -> list[dict[str, Any]]:
                    return [{"value": r[0], "count": int(r[1])} for r in conn.execute(sql).fetchall() if r[0] is not None]

                return {
                    "filtered": False,
                    "totals": {
                        "items": total_items,
                        "chunks": total_chunks,
                        "sources": total_sources,
                    },
                    "domains": counts("SELECT domain, COUNT(*) FROM items GROUP BY domain ORDER BY COUNT(*) DESC, domain ASC"),
                    "sources": [
                        {"value": r[0], "label": r[1], "count": int(r[2])}
                        for r in conn.execute(
                            """
                            SELECT i.source_id, COALESCE(s.name, i.source_id) AS label, COUNT(*) AS cnt
                            FROM items i
                            LEFT JOIN sources s ON s.id = i.source_id
                            WHERE i.source_id IS NOT NULL
                            GROUP BY i.source_id
                            ORDER BY cnt DESC, label ASC
                            """
                        ).fetchall()
                    ],
                    "content_types": counts(
                        "SELECT content_type, COUNT(*) FROM items GROUP BY content_type ORDER BY COUNT(*) DESC, content_type ASC"
                    ),
                    "source_platforms": counts(
                        "SELECT source_platform, COUNT(*) FROM items GROUP BY source_platform ORDER BY COUNT(*) DESC, source_platform ASC"
                    ),
                    "extraction_statuses": counts(
                        "SELECT extraction_status, COUNT(*) FROM items GROUP BY extraction_status ORDER BY COUNT(*) DESC"
                    ),
                    "availability": counts(
                        "SELECT availability, COUNT(*) FROM items GROUP BY availability ORDER BY COUNT(*) DESC"
                    ),
                    "privacy_labels": counts(
                        "SELECT privacy_label, COUNT(*) FROM items WHERE privacy_label IS NOT NULL AND privacy_label != '' GROUP BY privacy_label ORDER BY COUNT(*) DESC"
                    ),
                    "countries": counts(
                        "SELECT country, COUNT(DISTINCT item_id) FROM item_locations WHERE country IS NOT NULL AND country != '' GROUP BY country ORDER BY COUNT(DISTINCT item_id) DESC, country ASC LIMIT 50"
                    ),
                    "years": counts(
                        "SELECT date_year, COUNT(DISTINCT item_id) FROM item_dates WHERE date_year IS NOT NULL GROUP BY date_year ORDER BY date_year DESC"
                    ),
                    "top_people": [
                        {
                            "person_id": r["person_id"],
                            "value": r["label"],
                            "count": int(r["cnt"]),
                            "is_primary_user": bool(r["is_primary_user"]),
                        }
                        for r in conn.execute(
                            """
                            SELECT
                                p.id AS person_id,
                                p.display_name AS label,
                                p.is_primary_user AS is_primary_user,
                                COUNT(DISTINCT ip.item_id) AS cnt
                            FROM item_people ip
                            JOIN people p ON p.id = ip.person_id
                            WHERE p.status = 'active'
                            GROUP BY p.id
                            ORDER BY cnt DESC, lower(p.display_name) ASC
                            LIMIT 40
                            """
                        ).fetchall()
                    ],
                    "top_concepts": [
                        {
                            "concept_id": r["concept_id"],
                            "label": r["label"],
                            "kind": r["kind"],
                            "count": int(r["cnt"]),
                        }
                        for r in conn.execute(
                            """
                            SELECT
                                c.id AS concept_id,
                                c.pref_label AS label,
                                c.concept_kind AS kind,
                                COUNT(DISTINCT ic.item_id) AS cnt
                            FROM item_concepts ic
                            JOIN concepts c ON c.id = ic.concept_id
                            WHERE c.status IN ('canonical', 'unreviewed')
                            GROUP BY c.id
                            ORDER BY cnt DESC, lower(c.pref_label) ASC
                            LIMIT 40
                            """
                        ).fetchall()
                    ],
                    "top_tags": [
                        {"tag_type": r[0], "value": r[1], "count": int(r[2])}
                        for r in conn.execute(
                            """
                            SELECT MIN(t.tag_type) AS tag_type, MIN(t.value) AS label, COUNT(DISTINCT t.item_id) AS cnt
                            FROM item_tags t
                            WHERE t.tag_type != 'person'
                              AND t.normalized_value NOT IN (
                                  SELECT lower(p.display_name)
                                  FROM people p
                                  WHERE p.status = 'active'
                              )
                              AND t.normalized_value NOT IN (
                                  SELECT pi.normalized_value
                                  FROM person_identities pi
                                  JOIN people p ON p.id = pi.person_id
                                  WHERE p.status = 'active'
                                    AND pi.identifier_type IN ('name', 'xmp_face', 'alias', 'email')
                              )
                            GROUP BY t.normalized_value
                            ORDER BY cnt DESC, label ASC
                            LIMIT 40
                            """
                        ).fetchall()
                    ],
                }

            # Filtered facets: materialize the filtered item set ONCE in a single unified statement
            if fts_query:
                where_sql = (" AND " + " AND ".join(where_clauses)) if where_clauses else ""
                cte_sql = f"""
                    WITH fts_hits AS (
                        SELECT DISTINCT item_id FROM chunks_fts WHERE chunks_fts MATCH ?
                    ),
                    fi AS MATERIALIZED (
                        SELECT i.id, i.domain, i.source_id, i.content_type, i.source_platform,
                               i.extraction_status, i.availability, i.privacy_label, i.primary_date
                        FROM fts_hits f
                        JOIN items i ON i.id = f.item_id
                        WHERE 1=1 {where_sql}
                    )
                """
                cte_params: list[Any] = [fts_query, *params]
            else:
                where_sql = "WHERE " + " AND ".join(where_clauses)
                cte_sql = f"""
                    WITH fi AS MATERIALIZED (
                        SELECT i.id, i.domain, i.source_id, i.content_type, i.source_platform,
                               i.extraction_status, i.availability, i.privacy_label, i.primary_date
                        FROM items i
                        {where_sql}
                    )
                """
                cte_params = list(params)

            union_sql = f"""
                {cte_sql}
                SELECT 'domain' AS kind, domain AS val, NULL AS extra1, NULL AS extra2, COUNT(*) AS cnt
                FROM fi WHERE domain IS NOT NULL GROUP BY domain
                UNION ALL
                SELECT 'source', fi.source_id, COALESCE(s.name, fi.source_id), NULL, COUNT(*)
                FROM fi LEFT JOIN sources s ON s.id = fi.source_id
                WHERE fi.source_id IS NOT NULL GROUP BY fi.source_id
                UNION ALL
                SELECT 'content_type', content_type, NULL, NULL, COUNT(*)
                FROM fi WHERE content_type IS NOT NULL GROUP BY content_type
                UNION ALL
                SELECT 'source_platform', source_platform, NULL, NULL, COUNT(*)
                FROM fi WHERE source_platform IS NOT NULL GROUP BY source_platform
                UNION ALL
                SELECT 'extraction_status', extraction_status, NULL, NULL, COUNT(*)
                FROM fi WHERE extraction_status IS NOT NULL GROUP BY extraction_status
                UNION ALL
                SELECT 'availability', availability, NULL, NULL, COUNT(*)
                FROM fi WHERE availability IS NOT NULL GROUP BY availability
                UNION ALL
                SELECT 'privacy_label', privacy_label, NULL, NULL, COUNT(*)
                FROM fi WHERE privacy_label IS NOT NULL AND privacy_label != '' GROUP BY privacy_label
                UNION ALL
                SELECT 'year', CAST(substr(primary_date, 1, 4) AS INTEGER), NULL, NULL, COUNT(*)
                FROM fi
                WHERE primary_date IS NOT NULL AND length(primary_date) >= 4
                  AND CAST(substr(primary_date, 1, 4) AS INTEGER) BETWEEN 1850 AND 2100
                GROUP BY CAST(substr(primary_date, 1, 4) AS INTEGER)
                UNION ALL
                SELECT 'country', country, NULL, NULL, cnt FROM (
                    SELECT l.country AS country, COUNT(DISTINCT l.item_id) AS cnt
                    FROM item_locations l
                    JOIN fi ON fi.id = l.item_id
                    WHERE l.country IS NOT NULL AND l.country != ''
                    GROUP BY l.country
                    ORDER BY cnt DESC, l.country ASC
                    LIMIT 50
                )
                UNION ALL
                SELECT 'person', person_id, label, is_primary_user, cnt FROM (
                    SELECT p.id AS person_id, p.display_name AS label, p.is_primary_user AS is_primary_user,
                           COUNT(DISTINCT ip.item_id) AS cnt
                    FROM item_people ip
                    JOIN fi ON fi.id = ip.item_id
                    JOIN people p ON p.id = ip.person_id
                    WHERE p.status = 'active'
                    GROUP BY p.id
                    ORDER BY cnt DESC, lower(p.display_name) ASC
                    LIMIT 40
                )
                UNION ALL
                SELECT 'concept', concept_id, label, ckind, cnt FROM (
                    SELECT c.id AS concept_id, c.pref_label AS label, c.concept_kind AS ckind,
                           COUNT(DISTINCT ic.item_id) AS cnt
                    FROM item_concepts ic
                    JOIN fi ON fi.id = ic.item_id
                    JOIN concepts c ON c.id = ic.concept_id
                    WHERE c.status IN ('canonical', 'unreviewed')
                    GROUP BY c.id
                    ORDER BY cnt DESC, lower(c.pref_label) ASC
                    LIMIT 40
                )
            """
            rows = conn.execute(union_sql, cte_params).fetchall()

            domains_list: list[dict[str, Any]] = []
            sources_list: list[dict[str, Any]] = []
            content_types_list: list[dict[str, Any]] = []
            source_platforms_list: list[dict[str, Any]] = []
            extraction_statuses_list: list[dict[str, Any]] = []
            availability_list: list[dict[str, Any]] = []
            privacy_labels_list: list[dict[str, Any]] = []
            countries_list: list[dict[str, Any]] = []
            years_list: list[dict[str, Any]] = []
            top_people_list: list[dict[str, Any]] = []
            top_concepts_list: list[dict[str, Any]] = []

            for r in rows:
                kind = r[0]
                val = r[1]
                extra1 = r[2]
                extra2 = r[3]
                cnt = int(r[4])
                if kind == "domain":
                    domains_list.append({"value": val, "count": cnt})
                elif kind == "source":
                    sources_list.append({"value": val, "label": extra1, "count": cnt})
                elif kind == "content_type":
                    content_types_list.append({"value": val, "count": cnt})
                elif kind == "source_platform":
                    source_platforms_list.append({"value": val, "count": cnt})
                elif kind == "extraction_status":
                    extraction_statuses_list.append({"value": val, "count": cnt})
                elif kind == "availability":
                    availability_list.append({"value": val, "count": cnt})
                elif kind == "privacy_label":
                    privacy_labels_list.append({"value": val, "count": cnt})
                elif kind == "country":
                    countries_list.append({"value": val, "count": cnt})
                elif kind == "year":
                    years_list.append({"value": int(val), "count": cnt})
                elif kind == "person":
                    top_people_list.append(
                        {
                            "person_id": val,
                            "value": extra1,
                            "count": cnt,
                            "is_primary_user": bool(extra2),
                        }
                    )
                elif kind == "concept":
                    top_concepts_list.append(
                        {
                            "concept_id": val,
                            "label": extra1,
                            "kind": extra2,
                            "count": cnt,
                        }
                    )

            domains_list.sort(key=lambda x: (-x["count"], str(x["value"])))
            sources_list.sort(key=lambda x: (-x["count"], str(x["label"])))
            content_types_list.sort(key=lambda x: (-x["count"], str(x["value"])))
            source_platforms_list.sort(key=lambda x: (-x["count"], str(x["value"])))
            extraction_statuses_list.sort(key=lambda x: (-x["count"], str(x["value"])))
            availability_list.sort(key=lambda x: (-x["count"], str(x["value"])))
            privacy_labels_list.sort(key=lambda x: (-x["count"], str(x["value"])))
            years_list.sort(key=lambda x: -x["value"])

            return {
                "filtered": True,
                "totals": {
                    "items": total_items,
                    "chunks": total_chunks,
                    "sources": total_sources,
                },
                "domains": domains_list,
                "sources": sources_list,
                "content_types": content_types_list,
                "source_platforms": source_platforms_list,
                "extraction_statuses": extraction_statuses_list,
                "availability": availability_list,
                "privacy_labels": privacy_labels_list,
                "countries": countries_list,
                "years": years_list,
                "top_people": top_people_list,
                "top_concepts": top_concepts_list,
                "top_tags": [],
            }
