"""Structured Instagram & Threads JSON export parser with companion media metadata enrichment."""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any

from lifescribe.extractors.geo import resolve_coordinates
from lifescribe.extractors.social_exports import (
    _extract_hashtags_and_mentions,
    _iso_from_ts,
    fix_facebook_mojibake,
)
from lifescribe.extractors.text_office import decode_bytes, read_bounded_bytes
from lifescribe.extractors.types import (
    BaseExtractor,
    ExtractedChunk,
    ExtractedDate,
    ExtractedLocation,
    ExtractedSubItem,
    ExtractedTag,
    ExtractionResult,
)

# Per-export-root cache: {root_str: (signature, {rel_posix_uri: context_dict})}
_MEDIA_CONTEXT_CACHE: dict[str, tuple[tuple[tuple[str, int], ...], dict[str, dict[str, Any]]]] = {}
_POSTS_FILE_RE = re.compile(r"^posts_\d+\.json$", re.IGNORECASE)


def find_instagram_export_root(path: Path) -> Path | None:
    """Walk up from a file inside an Instagram export to locate the export root containing your_instagram_activity/."""
    try:
        cur = path.resolve().parent
    except OSError:
        cur = path.parent
    for _ in range(7):
        if (cur / "your_instagram_activity").is_dir():
            return cur
        if cur.parent == cur:
            break
        cur = cur.parent
    return None


def _extract_gps_from_media_item(item: dict[str, Any]) -> tuple[float, float] | None:
    """Pull valid (lat, lon) from Instagram media_metadata photo/video exif_data."""
    md = item.get("media_metadata")
    if not isinstance(md, dict):
        return None
    for key in ("photo_metadata", "video_metadata"):
        sub = md.get(key)
        if not isinstance(sub, dict):
            continue
        for ex in sub.get("exif_data") or []:
            if not isinstance(ex, dict):
                continue
            lat = ex.get("latitude")
            lon = ex.get("longitude")
            if lat is None or lon is None:
                continue
            try:
                lat_f, lon_f = float(lat), float(lon)
            except (TypeError, ValueError):
                continue
            if -90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0 and (abs(lat_f) > 1e-6 or abs(lon_f) > 1e-6):
                return round(lat_f, 6), round(lon_f, 6)
    return None


def _extract_subtitle_uri(item: dict[str, Any]) -> str | None:
    md = item.get("media_metadata")
    if not isinstance(md, dict):
        return None
    vm = md.get("video_metadata")
    if not isinstance(vm, dict):
        return None
    sub = vm.get("subtitles")
    if isinstance(sub, dict) and isinstance(sub.get("uri"), str) and sub["uri"].strip():
        return sub["uri"].replace("\\", "/").strip()
    return None


def _build_media_context_index(export_root: Path) -> dict[str, dict[str, Any]]:
    """Index Instagram/Threads JSON metadata by relative media URI for photo/video enrichment."""
    activity_dir = export_root / "your_instagram_activity"
    candidate_files: list[Path] = []
    media_json_dir = activity_dir / "media"
    if media_json_dir.is_dir():
        for p in sorted(media_json_dir.iterdir(), key=lambda x: x.name.lower()):
            if p.is_file() and (_POSTS_FILE_RE.match(p.name) or p.name.lower() in {"stories.json", "reels.json"}):
                candidate_files.append(p)
    threads_json = activity_dir / "threads" / "threads_and_replies.json"
    if threads_json.is_file():
        candidate_files.append(threads_json)
    inbox_dir = activity_dir / "messages" / "inbox"
    if inbox_dir.is_dir():
        for p in sorted(inbox_dir.rglob("message_*.json")):
            if p.is_file():
                candidate_files.append(p)

    sig_parts: list[tuple[str, int]] = []
    for f in candidate_files:
        try:
            sig_parts.append((str(f), f.stat().st_mtime_ns))
        except OSError:
            continue
    sig = tuple(sig_parts)
    root_key = str(export_root.resolve())
    cached = _MEDIA_CONTEXT_CACHE.get(root_key)
    if cached is not None and cached[0] == sig:
        return cached[1]

    index: dict[str, dict[str, Any]] = {}

    def _merge(uri: str, entry: dict[str, Any]) -> None:
        norm = uri.replace("\\", "/").lstrip("/")
        if not norm:
            return
        existing = index.get(norm)
        if existing is None:
            index[norm] = entry
            return
        # Prefer richer metadata (caption, GPS, subtitle)
        for k in ("caption", "timestamp", "gps", "subtitle_path"):
            if not existing.get(k) and entry.get(k):
                existing[k] = entry[k]

    for f in candidate_files:
        try:
            data = json.loads(decode_bytes(read_bounded_bytes(f, limit=64_000_000)))
        except Exception:
            continue

        fname = f.name.lower()

        # Posts (posts_1.json, ...)
        if _POSTS_FILE_RE.match(fname) and isinstance(data, list):
            for post in data:
                if not isinstance(post, dict):
                    continue
                post_caption = fix_facebook_mojibake(str(post.get("title") or "")).strip()
                post_ts = _iso_from_ts(post.get("creation_timestamp"))
                for m in post.get("media") or []:
                    if not isinstance(m, dict) or not m.get("uri"):
                        continue
                    cap = fix_facebook_mojibake(str(m.get("title") or "")).strip() or post_caption
                    ts = _iso_from_ts(m.get("creation_timestamp")) or post_ts
                    gps = _extract_gps_from_media_item(m)
                    sub_uri = _extract_subtitle_uri(m)
                    sub_path = (export_root / sub_uri) if sub_uri else None
                    _merge(
                        str(m["uri"]),
                        {
                            "platform": "instagram",
                            "post_type": "post",
                            "caption": cap,
                            "timestamp": ts,
                            "gps": gps,
                            "subtitle_path": sub_path if (sub_path and sub_path.is_file()) else None,
                        },
                    )

        # Stories (stories.json)
        elif fname == "stories.json" and isinstance(data, dict) and isinstance(data.get("ig_stories"), list):
            for st in data["ig_stories"]:
                if not isinstance(st, dict) or not st.get("uri"):
                    continue
                cap = fix_facebook_mojibake(str(st.get("title") or "")).strip()
                ts = _iso_from_ts(st.get("creation_timestamp"))
                gps = _extract_gps_from_media_item(st)
                _merge(
                    str(st["uri"]),
                    {
                        "platform": "instagram",
                        "post_type": "story",
                        "caption": cap,
                        "timestamp": ts,
                        "gps": gps,
                        "subtitle_path": None,
                    },
                )

        # Reels (reels.json)
        elif fname == "reels.json" and isinstance(data, dict) and isinstance(data.get("ig_reels_media"), list):
            for entry in data["ig_reels_media"]:
                if not isinstance(entry, dict):
                    continue
                for m in entry.get("media") or []:
                    if not isinstance(m, dict) or not m.get("uri"):
                        continue
                    cap = fix_facebook_mojibake(str(m.get("title") or "")).strip()
                    ts = _iso_from_ts(m.get("creation_timestamp"))
                    gps = _extract_gps_from_media_item(m)
                    sub_uri = _extract_subtitle_uri(m)
                    sub_path = (export_root / sub_uri) if sub_uri else None
                    _merge(
                        str(m["uri"]),
                        {
                            "platform": "instagram",
                            "post_type": "reel",
                            "caption": cap,
                            "timestamp": ts,
                            "gps": gps,
                            "subtitle_path": sub_path if (sub_path and sub_path.is_file()) else None,
                        },
                    )

        # Threads (threads_and_replies.json)
        elif (
            fname == "threads_and_replies.json"
            and isinstance(data, dict)
            and isinstance(data.get("text_post_app_text_posts"), list)
        ):
            for entry in data["text_post_app_text_posts"]:
                if not isinstance(entry, dict):
                    continue
                for m in entry.get("media") or []:
                    if not isinstance(m, dict) or not m.get("uri"):
                        continue
                    cap = fix_facebook_mojibake(str(m.get("title") or "")).strip()
                    ts = _iso_from_ts(m.get("creation_timestamp"))
                    gps = _extract_gps_from_media_item(m)
                    _merge(
                        str(m["uri"]),
                        {
                            "platform": "threads",
                            "post_type": "thread",
                            "caption": cap,
                            "timestamp": ts,
                            "gps": gps,
                            "subtitle_path": None,
                        },
                    )

        # Inbox DM photos/videos
        elif fname.startswith("message_") and isinstance(data, dict) and isinstance(data.get("messages"), list):
            thread_title = fix_facebook_mojibake(str(data.get("title") or f.parent.name)).strip()
            for msg in data["messages"]:
                if not isinstance(msg, dict):
                    continue
                sender = fix_facebook_mojibake(str(msg.get("sender_name") or "")).strip()
                msg_ts = _iso_from_ts(msg.get("timestamp_ms"))
                for media_key in ("photos", "videos"):
                    for att in msg.get(media_key) or []:
                        if not isinstance(att, dict) or not att.get("uri"):
                            continue
                        ts = _iso_from_ts(att.get("creation_timestamp")) or msg_ts
                        cap = f"Instagram DM with {thread_title}" + (f" (sent by {sender})" if sender else "")
                        _merge(
                            str(att["uri"]),
                            {
                                "platform": "instagram",
                                "post_type": "dm_media",
                                "caption": cap,
                                "timestamp": ts,
                                "gps": None,
                                "subtitle_path": None,
                            },
                        )

    _MEDIA_CONTEXT_CACHE[root_key] = (sig, index)
    return index


def lookup_instagram_media_context(media_path: Path) -> dict[str, Any] | None:
    """Return Instagram/Threads companion metadata (caption, timestamp, GPS, subtitle_path) if media_path is in an export."""
    export_root = find_instagram_export_root(media_path)
    if export_root is None:
        return None
    try:
        rel_uri = media_path.resolve().relative_to(export_root.resolve()).as_posix()
    except (OSError, ValueError):
        return None
    index = _build_media_context_index(export_root)
    return index.get(rel_uri)


def _make_location(lat: float, lon: float, visited_at: str | None) -> ExtractedLocation:
    geo = resolve_coordinates(lat, lon)
    return ExtractedLocation(
        latitude=lat,
        longitude=lon,
        country=geo.country,
        region=geo.region,
        city=geo.city,
        place_label=geo.place_label,
        visited_at=visited_at,
        source="instagram_export",
        verified=False,
    )


def _shorten_title(text: str, fallback: str, max_len: int = 72) -> str:
    clean = " ".join(text.splitlines()).strip()
    if not clean:
        return fallback
    first_line = text.splitlines()[0].strip() or clean
    if len(first_line) <= max_len:
        return first_line
    return first_line[: max_len - 1].rstrip() + "…"


class InstagramExportExtractor(BaseExtractor):
    """Parses Instagram & Threads JSON exports (posts, stories, reels, comments, Threads, and DMs)."""

    name = "instagram_export"
    priority = 17  # Higher priority than FacebookExportExtractor (18) so Instagram DMs aren't misclassified as Facebook

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".json":
            return False
        head = sniff_bytes.decode("utf-8", errors="ignore")
        parts_lower = [p.lower() for p in path.parts]
        has_ig_activity = "your_instagram_activity" in parts_lower
        has_fb_activity = "your_facebook_activity" in parts_lower

        # Determine closest platform folder in path (so a Facebook folder inside a path mentioning Instagram stays Facebook)
        last_ig_idx = max((i for i, p in enumerate(parts_lower) if "instagram" in p), default=-1)
        last_fb_idx = max((i for i, p in enumerate(parts_lower) if "facebook" in p), default=-1)
        in_ig_tree = has_ig_activity or (not has_fb_activity and last_ig_idx > last_fb_idx)

        # 1. Instagram DM thread JSON (must be in an Instagram path so Facebook Messenger stays with facebook_export)
        if (
            in_ig_tree
            and '"participants"' in head
            and '"messages"' in head
            and ('"timestamp_ms"' in head or '"sender_name"' in head)
        ):
            return True

        # 2. Unambiguous Instagram/Threads top-level keys
        if any(
            marker in head
            for marker in (
                '"ig_stories"',
                '"ig_reels_media"',
                '"text_post_app_text_posts"',
                '"comments_story_comments"',
            )
        ):
            return True

        # 3. Instagram post_comments_1.json
        if '"string_map_data"' in head and '"Comment"' in head and '"Media Owner"' in head:
            return True

        # 4. Instagram posts_1.json (list of {"media": [{"uri": "media/posts/...", "creation_timestamp": ...}]})
        if '"media"' in head and '"creation_timestamp"' in head and ('"media/posts/' in head or in_ig_tree):
            if _POSTS_FILE_RE.match(path.name) or '"media/posts/' in head:
                return True

        return False

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=64_000_000))
        data = json.loads(raw)

        # Case 1: Instagram DM Thread
        if isinstance(data, dict) and isinstance(data.get("messages"), list) and "participants" in data:
            return self._extract_dm_thread(path, data)

        # Case 2: Instagram Stories
        if isinstance(data, dict) and isinstance(data.get("ig_stories"), list):
            return self._extract_stories(path, data["ig_stories"])

        # Case 3: Instagram Reels
        if isinstance(data, dict) and isinstance(data.get("ig_reels_media"), list):
            return self._extract_reels(path, data["ig_reels_media"])

        # Case 4: Threads Posts & Replies
        if isinstance(data, dict) and isinstance(data.get("text_post_app_text_posts"), list):
            return self._extract_threads(path, data["text_post_app_text_posts"])

        # Case 5: Story Comments (hype.json)
        if isinstance(data, dict) and isinstance(data.get("comments_story_comments"), list):
            return self._extract_comments(path, data["comments_story_comments"], target_kind="story")

        # Case 6: Post Comments (post_comments_1.json)
        if (
            isinstance(data, list)
            and data
            and isinstance(data[0], dict)
            and isinstance(data[0].get("string_map_data"), dict)
            and "Comment" in data[0]["string_map_data"]
        ):
            return self._extract_comments(path, data, target_kind="post")

        # Case 7: Instagram Posts (posts_1.json)
        if isinstance(data, list):
            return self._extract_posts(path, data)

        raise ValueError(f"Unrecognized Instagram export JSON structure in {path.name}")

    def _extract_dm_thread(self, path: Path, data: dict[str, Any]) -> ExtractionResult:
        thread_title = fix_facebook_mojibake(str(data.get("title") or path.parent.name or path.stem)).strip()
        participants = [
            fix_facebook_mojibake(str(p.get("name", "")).strip())
            for p in (data.get("participants") or [])
            if isinstance(p, dict) and p.get("name")
        ]
        tags = [
            ExtractedTag(tag_type="person", value=name, source="instagram_export", verified=False)
            for name in dict.fromkeys(participants)
            if name
        ]

        msgs = list(reversed(data.get("messages") or []))  # chronological order
        lines: list[str] = []
        dates: list[ExtractedDate] = []
        for m in msgs:
            if not isinstance(m, dict):
                continue
            sender = fix_facebook_mojibake(str(m.get("sender_name") or "Unknown")).strip()
            content = fix_facebook_mojibake(str(m.get("content") or "")).strip()
            ts = _iso_from_ts(m.get("timestamp_ms"))
            if ts:
                dates.append(ExtractedDate(date_value=ts, date_type="sent_date", source="instagram_export"))

            parts: list[str] = []
            if content:
                parts.append(content)
            share = m.get("share")
            if isinstance(share, dict):
                share_text = fix_facebook_mojibake(str(share.get("share_text") or "")).strip()
                share_link = str(share.get("link") or "").strip()
                if share_text:
                    parts.append(f"[Shared: {share_text}]")
                if share_link:
                    parts.append(f"[Link: {share_link}]")
            for photo in m.get("photos") or []:
                if isinstance(photo, dict) and photo.get("uri"):
                    parts.append(f"[Photo: {Path(str(photo['uri'])).name}]")
            for video in m.get("videos") or []:
                if isinstance(video, dict) and video.get("uri"):
                    parts.append(f"[Video: {Path(str(video['uri'])).name}]")
            for audio in m.get("audio_files") or []:
                if isinstance(audio, dict) and audio.get("uri"):
                    parts.append(f"[Audio: {Path(str(audio['uri'])).name}]")

            if parts:
                dt_prefix = ts[:16].replace("T", " ") if ts else ""
                lines.append(f"[{dt_prefix}] {sender}: {' '.join(parts)}")

        chunks: list[ExtractedChunk] = []
        batch_size = 40
        for idx in range(0, len(lines), batch_size):
            batch = lines[idx : idx + batch_size]
            chunks.append(
                ExtractedChunk(
                    locator=f"Messages {idx + 1}–{idx + len(batch)}",
                    text="\n".join(batch),
                )
            )
        if not chunks:
            chunks.append(ExtractedChunk(locator="Thread Summary", text=f"Instagram DM thread: {thread_title}"))

        sorted_dates = sorted({d.date_value for d in dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="chat_log",
            source_platform="instagram",
            suggested_domain="Social Media",
            title=f"Instagram DM — {thread_title}",
            primary_date=sorted_dates[0] if sorted_dates else None,
            primary_date_type="sent_date" if sorted_dates else None,
            chunks=chunks,
            dates=dates[:200],
            tags=tags,
            metadata={
                "message_count": len(msgs),
                "participants": participants,
                "thread_path": str(data.get("thread_path") or ""),
            },
        )

    def _extract_posts(self, path: Path, rows: list[Any]) -> ExtractionResult:
        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        all_locations: list[ExtractedLocation] = []
        summary_lines: list[str] = []

        for idx, post in enumerate(rows[:5000]):
            if not isinstance(post, dict):
                continue
            media_list = [m for m in (post.get("media") or []) if isinstance(m, dict)]
            caption = fix_facebook_mojibake(str(post.get("title") or "")).strip()
            if not caption:
                for m in media_list:
                    c = fix_facebook_mojibake(str(m.get("title") or "")).strip()
                    if c:
                        caption = c
                        break

            ts = _iso_from_ts(post.get("creation_timestamp"))
            if not ts:
                for m in media_list:
                    ts = _iso_from_ts(m.get("creation_timestamp"))
                    if ts:
                        break
            if ts:
                all_dates.append(ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export"))

            media_uris: list[str] = []
            post_locs: list[ExtractedLocation] = []
            seen_coords: set[tuple[float, float]] = set()
            for m in media_list:
                uri = str(m.get("uri") or "").replace("\\", "/").strip()
                if uri:
                    media_uris.append(uri)
                gps = _extract_gps_from_media_item(m)
                if gps and gps not in seen_coords:
                    seen_coords.add(gps)
                    loc = _make_location(gps[0], gps[1], ts)
                    post_locs.append(loc)
                    all_locations.append(loc)

            fallback_title = f"Instagram Post — {ts[:10]}" if ts else f"Instagram Post {idx + 1}"
            post_title = _shorten_title(caption, fallback_title)
            tags = _extract_hashtags_and_mentions(caption)

            body_lines: list[str] = []
            if caption:
                body_lines.append(caption)
            else:
                body_lines.append(fallback_title)
            if post_locs and post_locs[0].place_label:
                body_lines.append(f"Location: {post_locs[0].place_label}")
            if media_uris:
                media_names = ", ".join(Path(u).name for u in media_uris[:10])
                body_lines.append(f"Media ({len(media_uris)}): {media_names}")

            summary_lines.append(f"{ts[:10] if ts else 'Undated'} — {post_title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"ig_post:{ts or idx}:{idx}",
                    title=post_title,
                    content_type="social_post",
                    source_platform="instagram",
                    suggested_domain="Social Media",
                    primary_date=ts,
                    primary_date_type="published_date" if ts else None,
                    chunks=[ExtractedChunk(locator="Post", text="\n".join(body_lines))],
                    dates=[ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export")] if ts else [],
                    locations=post_locs,
                    tags=tags,
                    metadata={
                        "post_type": "post",
                        "media_uris": media_uris,
                        "media_count": len(media_uris),
                        "like_count": post.get("like_count"),
                    },
                )
            )

        sorted_dates = sorted({d.date_value for d in all_dates})
        summary_text = f"Instagram Posts ({len(sub_items)} posts):\n" + "\n".join(summary_lines[:100])
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="social_post",
            source_platform="instagram",
            suggested_domain="Social Media",
            title=f"Instagram Posts — {path.stem}",
            primary_date=sorted_dates[0] if sorted_dates else None,
            primary_date_type="published_date" if sorted_dates else None,
            chunks=[ExtractedChunk(locator="Instagram Posts Summary", text=summary_text)],
            dates=all_dates[:200],
            locations=all_locations[:200],
            metadata={"post_count": len(sub_items), "export_kind": "posts"},
            sub_items=sub_items,
        )

    def _extract_stories(self, path: Path, rows: list[Any]) -> ExtractionResult:
        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        all_locations: list[ExtractedLocation] = []
        summary_lines: list[str] = []

        for idx, st in enumerate(rows[:5000]):
            if not isinstance(st, dict):
                continue
            caption = fix_facebook_mojibake(str(st.get("title") or "")).strip()
            ts = _iso_from_ts(st.get("creation_timestamp"))
            if ts:
                all_dates.append(ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export"))
            uri = str(st.get("uri") or "").replace("\\", "/").strip()
            gps = _extract_gps_from_media_item(st)
            st_locs: list[ExtractedLocation] = []
            if gps:
                loc = _make_location(gps[0], gps[1], ts)
                st_locs.append(loc)
                all_locations.append(loc)

            fallback_title = f"Instagram Story — {ts[:10]}" if ts else f"Instagram Story {idx + 1}"
            st_title = _shorten_title(caption, fallback_title)
            tags = _extract_hashtags_and_mentions(caption)

            body_lines = [caption or fallback_title]
            if st_locs and st_locs[0].place_label:
                body_lines.append(f"Location: {st_locs[0].place_label}")
            if uri:
                body_lines.append(f"Media: {Path(uri).name}")

            summary_lines.append(f"{ts[:10] if ts else 'Undated'} — {st_title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"ig_story:{ts or idx}:{idx}",
                    title=st_title,
                    content_type="social_post",
                    source_platform="instagram",
                    suggested_domain="Social Media",
                    primary_date=ts,
                    primary_date_type="published_date" if ts else None,
                    chunks=[ExtractedChunk(locator="Story", text="\n".join(body_lines))],
                    dates=[ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export")] if ts else [],
                    locations=st_locs,
                    tags=tags,
                    metadata={"post_type": "story", "media_uris": [uri] if uri else []},
                )
            )

        sorted_dates = sorted({d.date_value for d in all_dates})
        summary_text = f"Instagram Stories ({len(sub_items)} stories):\n" + "\n".join(summary_lines[:100])
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="social_post",
            source_platform="instagram",
            suggested_domain="Social Media",
            title="Instagram Stories",
            primary_date=sorted_dates[0] if sorted_dates else None,
            primary_date_type="published_date" if sorted_dates else None,
            chunks=[ExtractedChunk(locator="Instagram Stories Summary", text=summary_text)],
            dates=all_dates[:200],
            locations=all_locations[:200],
            metadata={"story_count": len(sub_items), "export_kind": "stories"},
            sub_items=sub_items,
        )

    def _extract_reels(self, path: Path, rows: list[Any]) -> ExtractionResult:
        from lifescribe.extractors.media_metadata import parse_transcript_file

        export_root = find_instagram_export_root(path)
        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        all_locations: list[ExtractedLocation] = []
        summary_lines: list[str] = []

        for idx, entry in enumerate(rows[:2000]):
            if not isinstance(entry, dict):
                continue
            media_list = [m for m in (entry.get("media") or []) if isinstance(m, dict)]
            if not media_list:
                continue
            m = media_list[0]
            caption = fix_facebook_mojibake(str(m.get("title") or "")).strip()
            ts = _iso_from_ts(m.get("creation_timestamp"))
            if ts:
                all_dates.append(ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export"))
            uri = str(m.get("uri") or "").replace("\\", "/").strip()
            gps = _extract_gps_from_media_item(m)
            reel_locs: list[ExtractedLocation] = []
            if gps:
                loc = _make_location(gps[0], gps[1], ts)
                reel_locs.append(loc)
                all_locations.append(loc)

            fallback_title = f"Instagram Reel — {ts[:10]}" if ts else f"Instagram Reel {idx + 1}"
            reel_title = _shorten_title(caption, fallback_title)
            tags = _extract_hashtags_and_mentions(caption)

            body_lines = [caption or fallback_title]
            if uri:
                body_lines.append(f"Video: {Path(uri).name}")
            reel_chunks: list[ExtractedChunk] = [ExtractedChunk(locator="Reel", text="\n".join(body_lines))]

            sub_uri = _extract_subtitle_uri(m)
            has_subtitles = False
            if sub_uri and export_root is not None:
                sub_file = export_root / sub_uri
                if sub_file.is_file():
                    try:
                        t_chunks = parse_transcript_file(sub_file)
                        if t_chunks:
                            reel_chunks.extend(t_chunks)
                            has_subtitles = True
                    except (OSError, ValueError):
                        pass

            summary_lines.append(f"{ts[:10] if ts else 'Undated'} — {reel_title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"ig_reel:{ts or idx}:{idx}",
                    title=reel_title,
                    content_type="social_post",
                    source_platform="instagram",
                    suggested_domain="Social Media",
                    primary_date=ts,
                    primary_date_type="published_date" if ts else None,
                    chunks=reel_chunks,
                    dates=[ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export")] if ts else [],
                    locations=reel_locs,
                    tags=tags,
                    metadata={
                        "post_type": "reel",
                        "media_uris": [uri] if uri else [],
                        "subtitle_uri": sub_uri,
                        "has_transcript": has_subtitles,
                    },
                )
            )

        sorted_dates = sorted({d.date_value for d in all_dates})
        summary_text = f"Instagram Reels ({len(sub_items)} reels):\n" + "\n".join(summary_lines[:100])
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="social_post",
            source_platform="instagram",
            suggested_domain="Social Media",
            title="Instagram Reels",
            primary_date=sorted_dates[0] if sorted_dates else None,
            primary_date_type="published_date" if sorted_dates else None,
            chunks=[ExtractedChunk(locator="Instagram Reels Summary", text=summary_text)],
            dates=all_dates[:200],
            locations=all_locations[:200],
            metadata={"reel_count": len(sub_items), "export_kind": "reels"},
            sub_items=sub_items,
        )

    def _extract_comments(self, path: Path, rows: list[Any], *, target_kind: str = "post") -> ExtractionResult:
        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        summary_lines: list[str] = []

        for idx, entry in enumerate(rows[:5000]):
            if not isinstance(entry, dict):
                continue
            smap = entry.get("string_map_data")
            if not isinstance(smap, dict):
                continue
            comment_text = fix_facebook_mojibake(str((smap.get("Comment") or {}).get("value") or "")).strip()
            owner = fix_facebook_mojibake(str((smap.get("Media Owner") or {}).get("value") or "")).strip()
            ts = _iso_from_ts((smap.get("Time") or {}).get("timestamp"))
            if not comment_text:
                continue
            if ts:
                all_dates.append(ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export"))

            tags = _extract_hashtags_and_mentions(comment_text)
            if owner:
                owner_tag = f"@{owner.lstrip('@')}"
                if not any(t.tag_type == "person" and t.value.lower() == owner_tag.lower() for t in tags):
                    tags.append(ExtractedTag(tag_type="person", value=owner_tag, source="instagram_export", verified=False))

            prefix = f"Comment on @{owner}'s {target_kind}" if owner else f"Instagram {target_kind} comment"
            title = _shorten_title(f"{prefix}: {comment_text}", prefix)
            body = f"{prefix}\n\n{comment_text}"

            summary_lines.append(f"{ts[:10] if ts else 'Undated'} — {title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"ig_comment:{target_kind}:{ts or idx}:{idx}",
                    title=title,
                    content_type="social_post",
                    source_platform="instagram",
                    suggested_domain="Social Media",
                    primary_date=ts,
                    primary_date_type="published_date" if ts else None,
                    chunks=[ExtractedChunk(locator="Comment", text=body)],
                    dates=[ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export")] if ts else [],
                    tags=tags,
                    metadata={"post_type": f"{target_kind}_comment", "media_owner": owner},
                )
            )

        sorted_dates = sorted({d.date_value for d in all_dates})
        label = "Instagram Story Comments" if target_kind == "story" else "Instagram Post Comments"
        summary_text = f"{label} ({len(sub_items)} comments):\n" + "\n".join(summary_lines[:100])
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="social_post",
            source_platform="instagram",
            suggested_domain="Social Media",
            title=label,
            primary_date=sorted_dates[0] if sorted_dates else None,
            primary_date_type="published_date" if sorted_dates else None,
            chunks=[ExtractedChunk(locator=f"{label} Summary", text=summary_text)],
            dates=all_dates[:200],
            metadata={"comment_count": len(sub_items), "export_kind": f"{target_kind}_comments"},
            sub_items=sub_items,
        )

    def _build_ig_crosspost_fingerprints(self, export_root: Path | None) -> tuple[set[str], list[tuple[str, float]]]:
        """Build media SHA-256 hashes and (normalized_caption, unix_ts) pairs from sibling Instagram posts & reels."""
        if export_root is None:
            return set(), []
        media_dir = export_root / "your_instagram_activity" / "media"
        if not media_dir.is_dir():
            return set(), []

        media_hashes: set[str] = set()
        caption_ts: list[tuple[str, float]] = []

        def _file_sha256(rel_uri: str) -> str | None:
            fpath = export_root / rel_uri.replace("\\", "/").lstrip("/")
            if not fpath.is_file():
                return None
            try:
                h = hashlib.sha256()
                with fpath.open("rb") as fh:
                    while chunk := fh.read(1024 * 1024):
                        h.update(chunk)
                return h.hexdigest()
            except OSError:
                return None

        def _norm_cap(text: str) -> str:
            return re.sub(r"\s+", " ", text).strip().lower()

        for f in sorted(media_dir.iterdir(), key=lambda x: x.name.lower()):
            if not f.is_file():
                continue
            fname = f.name.lower()
            if not (_POSTS_FILE_RE.match(fname) or fname == "reels.json"):
                continue
            try:
                raw = json.loads(decode_bytes(read_bounded_bytes(f, limit=64_000_000)))
            except Exception:
                continue
            rows = raw if isinstance(raw, list) else (raw.get("ig_reels_media") if isinstance(raw, dict) else None)
            if not isinstance(rows, list):
                continue
            for item in rows:
                if not isinstance(item, dict):
                    continue
                mlist = [m for m in (item.get("media") or []) if isinstance(m, dict)]
                cap = fix_facebook_mojibake(str(item.get("title") or "")).strip()
                if not cap:
                    for m in mlist:
                        c = fix_facebook_mojibake(str(m.get("title") or "")).strip()
                        if c:
                            cap = c
                            break
                raw_ts = item.get("creation_timestamp")
                if raw_ts is None:
                    for m in mlist:
                        if m.get("creation_timestamp") is not None:
                            raw_ts = m["creation_timestamp"]
                            break
                if cap and raw_ts is not None:
                    try:
                        caption_ts.append((_norm_cap(cap), float(raw_ts)))
                    except (TypeError, ValueError):
                        pass
                for m in mlist:
                    uri = str(m.get("uri") or "").strip()
                    if uri:
                        digest = _file_sha256(uri)
                        if digest:
                            media_hashes.add(digest)

        return media_hashes, caption_ts

    def _extract_threads(self, path: Path, rows: list[Any]) -> ExtractionResult:
        export_root = find_instagram_export_root(path)
        ig_media_hashes, ig_caption_ts = self._build_ig_crosspost_fingerprints(export_root)

        def _file_sha256(rel_uri: str) -> str | None:
            if export_root is None:
                return None
            fpath = export_root / rel_uri.replace("\\", "/").lstrip("/")
            if not fpath.is_file():
                return None
            try:
                h = hashlib.sha256()
                with fpath.open("rb") as fh:
                    while chunk := fh.read(1024 * 1024):
                        h.update(chunk)
                return h.hexdigest()
            except OSError:
                return None

        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        all_locations: list[ExtractedLocation] = []
        summary_lines: list[str] = []
        skipped_crossposts = 0

        for idx, entry in enumerate(rows[:5000]):
            if not isinstance(entry, dict):
                continue
            media_list = [m for m in (entry.get("media") or []) if isinstance(m, dict)]
            caption = fix_facebook_mojibake(str(entry.get("title") or "")).strip()
            if not caption:
                for m in media_list:
                    c = fix_facebook_mojibake(str(m.get("title") or "")).strip()
                    if c:
                        caption = c
                        break
            raw_ts = entry.get("creation_timestamp")
            if raw_ts is None:
                for m in media_list:
                    if m.get("creation_timestamp") is not None:
                        raw_ts = m["creation_timestamp"]
                        break
            ts = _iso_from_ts(raw_ts)

            is_reply = False
            media_uris: list[str] = []
            for m in media_list:
                uri = str(m.get("uri") or "").replace("\\", "/").strip()
                if uri:
                    media_uris.append(uri)
                tapp = m.get("text_app_post")
                if isinstance(tapp, dict) and tapp.get("is_reply"):
                    is_reply = True

            # Skip Threads posts that are cross-posts of an existing Instagram Post or Reel
            if not is_reply and (ig_media_hashes or ig_caption_ts):
                is_crosspost = False
                for uri in media_uris:
                    digest = _file_sha256(uri)
                    if digest and digest in ig_media_hashes:
                        is_crosspost = True
                        break
                if not is_crosspost and caption and raw_ts is not None:
                    norm_cap = re.sub(r"\s+", " ", caption).strip().lower()
                    try:
                        ts_f = float(raw_ts)
                        if any(
                            ig_cap == norm_cap and abs(ts_f - ig_ts) <= 86400
                            for ig_cap, ig_ts in ig_caption_ts
                        ):
                            is_crosspost = True
                    except (TypeError, ValueError):
                        pass
                if is_crosspost:
                    skipped_crossposts += 1
                    continue

            if ts:
                all_dates.append(ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export"))

            thread_locs: list[ExtractedLocation] = []
            for m in media_list:
                gps = _extract_gps_from_media_item(m)
                if gps:
                    loc = _make_location(gps[0], gps[1], ts)
                    thread_locs.append(loc)
                    all_locations.append(loc)

            kind_label = "Threads Reply" if is_reply else "Threads Post"
            fallback_title = f"{kind_label} — {ts[:10]}" if ts else f"{kind_label} {idx + 1}"
            title = _shorten_title(caption, fallback_title)
            tags = _extract_hashtags_and_mentions(caption)

            body_lines = [caption or fallback_title]
            if media_uris:
                body_lines.append(f"Media ({len(media_uris)}): {', '.join(Path(u).name for u in media_uris[:10])}")

            summary_lines.append(f"{ts[:10] if ts else 'Undated'} — {title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"threads:{ts or idx}:{idx}",
                    title=title,
                    content_type="social_post",
                    source_platform="threads",
                    suggested_domain="Social Media",
                    primary_date=ts,
                    primary_date_type="published_date" if ts else None,
                    chunks=[ExtractedChunk(locator=kind_label, text="\n".join(body_lines))],
                    dates=[ExtractedDate(date_value=ts, date_type="published_date", source="instagram_export")] if ts else [],
                    locations=thread_locs,
                    tags=tags,
                    metadata={
                        "post_type": "thread_reply" if is_reply else "thread_post",
                        "is_reply": is_reply,
                        "media_uris": media_uris,
                    },
                )
            )

        sorted_dates = sorted({d.date_value for d in all_dates})
        skip_note = f", {skipped_crossposts} Instagram cross-posts skipped" if skipped_crossposts else ""
        summary_text = f"Threads Posts & Replies ({len(sub_items)} items{skip_note}):\n" + "\n".join(summary_lines[:100])
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="social_post",
            source_platform="threads",
            suggested_domain="Social Media",
            title="Threads Posts & Replies",
            primary_date=sorted_dates[0] if sorted_dates else None,
            primary_date_type="published_date" if sorted_dates else None,
            chunks=[ExtractedChunk(locator="Threads Summary", text=summary_text)],
            dates=all_dates[:200],
            locations=all_locations[:200],
            metadata={
                "thread_count": len(sub_items),
                "skipped_crossposts": skipped_crossposts,
                "export_kind": "threads",
            },
            sub_items=sub_items,
        )
