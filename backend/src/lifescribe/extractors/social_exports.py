"""Phase 4 structured export parsers: Facebook Takeout JSON and X/Twitter Archive JS/JSON."""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

from lifescribe.extractors.geo import resolve_coordinates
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

_HASHTAG_RE = re.compile(r"(?:^|\s)#([A-Za-z][A-Za-z0-9_-]{1,40})")
_MENTION_RE = re.compile(r"(?:^|\s)@([A-Za-z0-9_]{2,32})")
_YTD_PREFIX_RE = re.compile(r"^\s*window\.YTD\.[A-Za-z0-9_]+\.part\d+\s*=\s*", re.IGNORECASE)
_GRAILBIRD_PREFIX_RE = re.compile(r"^\s*Grailbird\.data\.tweets_[A-Za-z0-9_]+\s*=\s*", re.IGNORECASE)


def fix_facebook_mojibake(text: str) -> str:
    """Repair Facebook Takeout's Latin-1-encoded UTF-8 strings (e.g. '\\u00e2\\u0080\\u0099' -> '’')."""
    if not text:
        return ""
    try:
        return text.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return text


def _iso_from_ts(ts: int | float | str | None) -> str | None:
    if ts is None:
        return None
    try:
        val = float(ts)
        if val > 1e12:
            val /= 1000.0
        if val <= 0:
            return None
        return datetime.fromtimestamp(val, tz=UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    except (ValueError, TypeError, OSError):
        return None


def _clean_date(raw: Any) -> str | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        return _iso_from_ts(raw)
    s = str(raw).strip()
    if not s:
        return None
    if re.match(r"^\d{4}-\d{2}-\d{2}", s):
        return s[:19]
    if re.match(r"^\d{4}$", s):
        return s
    try:
        dt = parsedate_to_datetime(s)
        return dt.replace(microsecond=0).isoformat()
    except (TypeError, ValueError):
        return None


def _extract_hashtags_and_mentions(text: str) -> list[ExtractedTag]:
    tags: list[ExtractedTag] = []
    for ht in dict.fromkeys(_HASHTAG_RE.findall(text)):
        tags.append(ExtractedTag(tag_type="keyword", value=ht, source="export", verified=False))
    for mn in dict.fromkeys(_MENTION_RE.findall(text)):
        tags.append(ExtractedTag(tag_type="person", value=f"@{mn}", source="export", verified=False))
    return tags


# --- Facebook Export Root Detection & Ignore Rules ---

_FB_IGNORED_TOP_DIRS = frozenset(
    {
        "ads_information",
        "apps_and_websites_off_of_facebook",
        "logged_information",
        "preferences",
        "security_and_login_information",
    }
)

_FB_IGNORED_ACTIVITY_SUBDIRS = frozenset(
    {
        "pages",
        "facebook_marketplace",
        "facebook_payments",
        "fundraisers",
        "ai",
        "facebook_gaming",
        "navigation_bar",
        "facebook_support",
        "polls",
        "reels",
        "live_videos",
        "comments_and_reactions",
        "saved_items_and_collections",
        "stories",
        "activity_you're_tagged_in",
        "your_places",
    }
)

_FB_IGNORED_POSTS_FILES = frozenset(
    {
        "your_uncategorized_photos.json",
        "your_videos.json",
        "birthday_media.json",
        "facebook_editor.json",
        "media_used_for_memories.json",
        "shared_memories.json",
        "edits_you_made_to_posts.json",
        "items_sold.json",
        "places_you_have_been_tagged_in.json",
        "posts_on_other_pages_and_profiles.json",
        "check-ins.json",
    }
)

_FB_IGNORED_MESSAGE_SUBDIRS = frozenset(
    {
        "stickers_used",
        "filtered_threads",
        "message_requests",
        "e2ee_cutover_message_requests",
    }
)

_FB_KEPT_GROUP_FILES = frozenset(
    {
        "group_posts_and_comments.json",
    }
)

_FB_KEPT_EVENT_FILES = frozenset(
    {
        "your_events.json",
        "your_event_responses.json",
    }
)

_FB_KEPT_PROFILE_FILES = frozenset(
    {
        "profile_information.json",
    }
)


def find_facebook_export_root(path: Path) -> Path | None:
    """Walk up from a file inside a Facebook export to locate the root containing your_facebook_activity/."""
    try:
        cur = path.resolve().parent
    except OSError:
        cur = path.parent
    for _ in range(7):
        if (cur / "your_facebook_activity").is_dir():
            return cur
        if cur.parent == cur:
            break
        cur = cur.parent
    return None


def is_ignored_facebook_export_file(path: Path) -> bool:
    """Return True if path is a non-personal, telemetry, or redundant metadata file inside a Facebook export."""
    export_root = find_facebook_export_root(path)
    if export_root is None:
        return False
    try:
        rel = path.resolve().relative_to(export_root.resolve())
    except (OSError, ValueError):
        return False

    parts = [p.lower() for p in rel.parts]
    if not parts:
        return False

    top = parts[0]
    if top in _FB_IGNORED_TOP_DIRS:
        return True

    if top == "connections":
        if len(parts) >= 2 and parts[1] == "followers":
            return True
        if len(parts) >= 3 and parts[1] == "friends" and parts[2] != "your_friends.json":
            return True
        return False

    if top == "personal_information":
        if len(parts) >= 2 and parts[1] in {"meta_account", "other_personal_information"}:
            return True
        if len(parts) >= 3 and parts[1] == "profile_information" and parts[2] not in _FB_KEPT_PROFILE_FILES:
            return True
        return False

    if top == "your_facebook_activity" and len(parts) >= 2:
        sub = parts[1]
        if sub in _FB_IGNORED_ACTIVITY_SUBDIRS:
            return True
        if sub == "posts":
            if len(parts) >= 3 and parts[2] == "album" and path.suffix.lower() == ".json":
                return True
            if len(parts) == 3 and parts[2] in _FB_IGNORED_POSTS_FILES:
                return True
            if len(parts) >= 4 and parts[2] == "media" and parts[3] == "stickers_used":
                return True
        elif sub == "messages":
            if len(parts) >= 3 and parts[2] in _FB_IGNORED_MESSAGE_SUBDIRS:
                return True
            # Root-level JSONs in messages/ (ai_conversations.json, messaging_settings.json, etc.)
            if len(parts) == 3 and path.suffix.lower() == ".json":
                return True
        elif sub == "events":
            if len(parts) == 3 and parts[2] not in _FB_KEPT_EVENT_FILES:
                return True
        elif sub == "groups":
            if len(parts) == 3 and parts[2] not in _FB_KEPT_GROUP_FILES:
                return True
        elif sub == "saved_items_and_collections":
            if len(parts) == 3 and parts[2] != "your_saved_items.json":
                return True
        elif sub == "comments_and_reactions":
            if len(parts) == 3 and parts[2] != "comments.json":
                return True
        elif sub == "stories":
            if len(parts) == 3 and parts[2] != "archived_stories.json":
                return True
        elif sub == "other_activity":
            if len(parts) == 3 and parts[2] != "notes.json":
                return True

    return False


_FB_COLLECTION_KEYS: dict[str, tuple[str, str, str]] = {
    # json_key -> (post_type, content_type, display_label)
    "status_updates_v2": ("post", "social_post", "Facebook Posts"),
    "posts_v2": ("post", "social_post", "Facebook Posts"),
    "posts": ("post", "social_post", "Facebook Posts"),
    "comments_v2": ("comment", "social_post", "Facebook Comments"),
    "group_posts_v2": ("group_post", "social_post", "Facebook Group Posts"),
    "group_comments_v2": ("group_comment", "social_post", "Facebook Group Comments"),
    "archived_stories_v2": ("story", "social_post", "Facebook Archived Stories"),
    "saves_v2": ("saved_item", "bookmark", "Facebook Saved Items"),
    "profile_updates_v2": ("profile_update", "social_post", "Facebook Profile Updates"),
    "profile_books": ("book", "social_post", "Facebook Books"),
    "profile_movies_tv": ("movie_tv", "social_post", "Facebook Movies & TV"),
}


def _chunk_lines(lines: list[str], batch_size: int = 50, prefix: str = "Items") -> list[ExtractedChunk]:
    chunks: list[ExtractedChunk] = []
    for idx in range(0, len(lines), batch_size):
        batch = lines[idx : idx + batch_size]
        chunks.append(
            ExtractedChunk(
                locator=f"{prefix} {idx + 1}–{idx + len(batch)}",
                text="\n".join(batch),
            )
        )
    return chunks


def _chunk_long_text(text: str, max_chars: int = 2000, locator_prefix: str = "Section") -> list[ExtractedChunk]:
    cleaned = text.strip()
    if not cleaned:
        return []
    if len(cleaned) <= max_chars:
        return [ExtractedChunk(locator=locator_prefix, text=cleaned)]
    chunks: list[ExtractedChunk] = []
    paras = cleaned.split("\n\n")
    buf: list[str] = []
    buf_len = 0
    part = 1
    for para in paras:
        if buf and buf_len + len(para) + 2 > max_chars:
            chunks.append(ExtractedChunk(locator=f"{locator_prefix} {part}", text="\n\n".join(buf)))
            part += 1
            buf = [para]
            buf_len = len(para)
        else:
            buf.append(para)
            buf_len += len(para) + 2
    if buf:
        chunks.append(ExtractedChunk(locator=f"{locator_prefix} {part}", text="\n\n".join(buf)))
    return chunks


def _extract_label_values_fields(entry: dict[str, Any]) -> tuple[list[tuple[str, str]], list[str], list[str]]:
    """Parse Meta's newer label_values array into (pairs, urls, person_names)."""
    pairs: list[tuple[str, str]] = []
    urls: list[str] = []
    people: list[str] = []
    for lv in entry.get("label_values") or []:
        if not isinstance(lv, dict):
            continue
        label = fix_facebook_mojibake(str(lv.get("label") or "")).strip()
        if lv.get("vec") and isinstance(lv["vec"], list):
            vals = []
            for item in lv["vec"]:
                if isinstance(item, dict):
                    v = fix_facebook_mojibake(str(item.get("value") or "")).strip()
                    if v:
                        vals.append(v)
                elif isinstance(item, str) and item.strip():
                    vals.append(fix_facebook_mojibake(item.strip()))
            if vals:
                pairs.append((label or "Items", ", ".join(vals)))
            continue
        val = fix_facebook_mojibake(str(lv.get("value") or "")).strip()
        href = str(lv.get("href") or "").strip()
        ts_val = lv.get("timestamp_value")
        if val:
            pairs.append((label, val))
            if label.lower() == "name" and not val.startswith("http"):
                people.append(val)
        elif ts_val and isinstance(ts_val, (int, float)) and ts_val > 0:
            iso = _iso_from_ts(ts_val)
            if iso and label.lower() not in {"last modified", "update time"}:
                pairs.append((label, iso[:10]))
        if href and href not in urls:
            urls.append(href)
    return pairs, urls, people


class FacebookExportExtractor(BaseExtractor):
    """Parses Facebook Takeout JSON exports (posts, Messenger, Notes, comments, groups, events, stories, saved items, friends, profile, places, tags)."""

    name = "facebook_export"
    priority = 18

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".json":
            return False
        low_path = str(path).replace("\\", "/").lower()
        # Never hijack Instagram/Threads exports
        if "your_instagram_activity" in low_path:
            return False

        head = sniff_bytes.decode("utf-8", errors="ignore")

        # 1. Messenger thread JSON
        if '"participants"' in head and '"messages"' in head and ('"timestamp_ms"' in head or '"sender_name"' in head):
            return True

        # 2. Known Facebook top-level JSON keys
        known_markers = (
            '"status_updates_v2"',
            '"posts_v2"',
            '"comments_v2"',
            '"group_posts_v2"',
            '"group_comments_v2"',
            '"archived_stories_v2"',
            '"saves_v2"',
            '"profile_updates_v2"',
            '"profile_books"',
            '"profile_movies_tv"',
            '"notes_v2"',
            '"friends_v2"',
            '"profile_v2"',
            '"your_events_v2"',
            '"event_responses_v2"',
        )
        if any(m in head for m in known_markers):
            return True

        # 3. Bare post list JSON (your_posts__check_ins__photos_and_videos_1.json, your_posts_1.json)
        if '"timestamp"' in head and '"data"' in head and ('"post"' in head or '"attachments"' in head):
            low_name = path.name.lower()
            if "post" in low_name or "facebook" in low_path or "status" in low_name:
                return True

        # 4. Meta newer label_values JSON inside a Facebook export root
        if '"label_values"' in head and find_facebook_export_root(path) is not None:
            return True

        return False

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=64_000_000))
        data = json.loads(raw)

        # Case 1: Facebook Messenger thread JSON
        if isinstance(data, dict) and isinstance(data.get("messages"), list) and "participants" in data:
            return self._extract_messenger_thread(path, data)

        # Case 2: Facebook Notes (notes_v2)
        if isinstance(data, dict) and isinstance(data.get("notes_v2"), list):
            return self._extract_notes(path, data["notes_v2"])

        # Case 3: Friends list (friends_v2)
        if isinstance(data, dict) and isinstance(data.get("friends_v2"), list):
            return self._extract_friends(path, data["friends_v2"])

        # Case 4: Profile information (profile_v2)
        if isinstance(data, dict) and isinstance(data.get("profile_v2"), dict):
            return self._extract_profile(path, data["profile_v2"])

        # Case 5: Events created (your_events_v2)
        if isinstance(data, dict) and isinstance(data.get("your_events_v2"), list):
            return self._extract_your_events(path, data["your_events_v2"])

        # Case 6: Event responses (event_responses_v2)
        if isinstance(data, dict) and isinstance(data.get("event_responses_v2"), dict):
            return self._extract_event_responses(path, data["event_responses_v2"])

        # Case 7: Meta newer label_values format (wall posts, tagged photos/videos, places, check-ins, experiences, websites, tickets, hosted events)
        if (isinstance(data, dict) and "label_values" in data) or (
            isinstance(data, list) and data and isinstance(data[0], dict) and "label_values" in data[0]
        ):
            entries = [data] if isinstance(data, dict) else [e for e in data if isinstance(e, dict)]
            return self._extract_label_values_file(path, entries)

        # Case 8: Standard Facebook Posts / Comments / Group Posts / Stories / Saved Items / Profile Updates / Books / Movies
        return self._extract_posts_collection(path, data)

    def _extract_messenger_thread(self, path: Path, data: dict[str, Any]) -> ExtractionResult:
        thread_title = fix_facebook_mojibake(str(data.get("title") or path.stem))
        participants = [
            fix_facebook_mojibake(str(p.get("name", "")).strip())
            for p in (data.get("participants") or [])
            if isinstance(p, dict) and p.get("name")
        ]
        tags = [
            ExtractedTag(tag_type="person", value=name, source="export", verified=False)
            for name in dict.fromkeys(participants)
            if name
        ]
        msgs = list(reversed(data.get("messages") or []))  # chronological order
        lines: list[str] = []
        dates: list[ExtractedDate] = []
        for m in msgs:
            if not isinstance(m, dict):
                continue
            sender = fix_facebook_mojibake(str(m.get("sender_name") or "Unknown"))
            content = fix_facebook_mojibake(str(m.get("content") or "")).strip()
            ts = _iso_from_ts(m.get("timestamp_ms"))
            if ts:
                dates.append(ExtractedDate(date_value=ts, date_type="sent_date", source="export"))
            parts: list[str] = []
            if content:
                parts.append(content)
            for ph in m.get("photos") or []:
                if isinstance(ph, dict) and ph.get("uri"):
                    parts.append(f"[Photo: {Path(str(ph['uri'])).name}]")
            for vd in m.get("videos") or []:
                if isinstance(vd, dict) and vd.get("uri"):
                    parts.append(f"[Video: {Path(str(vd['uri'])).name}]")
            for au in m.get("audio_files") or []:
                if isinstance(au, dict) and au.get("uri"):
                    parts.append(f"[Audio: {Path(str(au['uri'])).name}]")
            for fl in m.get("files") or []:
                if isinstance(fl, dict) and fl.get("uri"):
                    parts.append(f"[File: {Path(str(fl['uri'])).name}]")
            share = m.get("share")
            if isinstance(share, dict) and share.get("link"):
                parts.append(f"[Link: {share['link']}]")
            if parts:
                dt_prefix = ts[:16].replace("T", " ") if ts else ""
                lines.append(f"[{dt_prefix}] {sender}: {' '.join(parts)}")

        chunks = _chunk_lines(lines, batch_size=40, prefix="Messages")
        if not chunks:
            chunks.append(ExtractedChunk(locator="Thread Summary", text=f"Facebook Messenger thread: {thread_title}"))

        date_vals = sorted({d.date_value for d in dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="chat_log",
            source_platform="facebook",
            suggested_domain="Social Media",
            title=f"Facebook Messenger — {thread_title}",
            primary_date=date_vals[0] if date_vals else None,
            primary_date_type="sent_date" if date_vals else None,
            chunks=chunks,
            dates=dates[:200],
            tags=tags,
            metadata={"message_count": len(msgs), "participants": participants},
        )

    def _extract_notes(self, path: Path, notes: list[Any]) -> ExtractionResult:
        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        summary_lines: list[str] = []

        for idx, note in enumerate(notes):
            if not isinstance(note, dict):
                continue
            title = fix_facebook_mojibake(str(note.get("title") or "")).strip() or f"Facebook Note {idx + 1}"
            body = fix_facebook_mojibake(str(note.get("text") or "")).strip()
            created = _iso_from_ts(note.get("created_timestamp"))
            updated = _iso_from_ts(note.get("updated_timestamp"))
            ts = created or updated
            if ts:
                all_dates.append(ExtractedDate(date_value=ts, date_type="created_date", source="export"))
            tags = _extract_hashtags_and_mentions(body)
            for tag_entry in note.get("tags") or []:
                tname = fix_facebook_mojibake(
                    str(tag_entry.get("name") if isinstance(tag_entry, dict) else tag_entry)
                ).strip()
                if tname:
                    tags.append(ExtractedTag(tag_type="person", value=tname, source="export", verified=False))

            note_chunks = _chunk_long_text(body or title, max_chars=2000, locator_prefix="Note")
            summary_lines.append(f"{ts[:10] if ts else 'Undated'} — {title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"fb-note:{ts or idx}:{idx}",
                    title=title,
                    content_type="note",
                    source_platform="facebook",
                    suggested_domain="Writing",
                    primary_date=ts,
                    primary_date_type="created_date" if ts else None,
                    chunks=note_chunks,
                    dates=[ExtractedDate(date_value=ts, date_type="created_date", source="export")] if ts else [],
                    tags=tags,
                    metadata={"created_timestamp": created, "updated_timestamp": updated},
                )
            )

        date_vals = sorted({d.date_value for d in all_dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="note",
            source_platform="facebook",
            suggested_domain="Writing",
            title=f"Facebook Notes ({len(sub_items)})",
            primary_date=date_vals[0] if date_vals else None,
            primary_date_type="created_date" if date_vals else None,
            chunks=_chunk_lines(summary_lines, batch_size=60, prefix="Notes Index")
            or [ExtractedChunk(locator="Notes Index", text="Facebook Notes (0 notes)")],
            dates=all_dates[:200],
            metadata={"note_count": len(sub_items)},
            sub_items=sub_items,
        )

    def _extract_friends(self, path: Path, friends: list[Any]) -> ExtractionResult:
        rows: list[tuple[str, str]] = []
        tags: list[ExtractedTag] = []
        dates: list[ExtractedDate] = []
        for entry in friends:
            if not isinstance(entry, dict):
                continue
            name = fix_facebook_mojibake(str(entry.get("name") or "")).strip()
            if not name:
                continue
            ts = _iso_from_ts(entry.get("timestamp"))
            rows.append((ts[:10] if ts else "Undated", name))
            tags.append(ExtractedTag(tag_type="person", value=name, source="export", verified=False))
            if ts:
                dates.append(ExtractedDate(date_value=ts, date_type="connected_date", source="export"))

        rows.sort(key=lambda r: (r[0], r[1].lower()))
        lines = [f"{dt} — {name}" for dt, name in rows]
        date_vals = sorted({d.date_value for d in dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="document",
            source_platform="facebook",
            suggested_domain="Social Media",
            title=f"Facebook Friends ({len(rows)})",
            primary_date=date_vals[0] if date_vals else None,
            primary_date_type="connected_date" if date_vals else None,
            chunks=_chunk_lines(lines, batch_size=80, prefix="Friends")
            or [ExtractedChunk(locator="Friends", text="Facebook Friends (0)")],
            dates=dates[:200],
            tags=tags,
            metadata={"friend_count": len(rows)},
        )

    def _extract_profile(self, path: Path, prof: dict[str, Any]) -> ExtractionResult:
        lines: list[str] = []
        tags: list[ExtractedTag] = []
        dates: list[ExtractedDate] = []

        name_obj = prof.get("name") if isinstance(prof.get("name"), dict) else {}
        full_name = fix_facebook_mojibake(str(name_obj.get("full_name") or "")).strip()
        if full_name:
            lines.append(f"Name: {full_name}")
            tags.append(ExtractedTag(tag_type="person", value=full_name, source="export", verified=False))

        bday = prof.get("birthday") if isinstance(prof.get("birthday"), dict) else {}
        if bday.get("year") and bday.get("month") and bday.get("day"):
            bday_str = f"{int(bday['year']):04d}-{int(bday['month']):02d}-{int(bday['day']):02d}"
            lines.append(f"Birthday: {bday_str}")
            dates.append(ExtractedDate(date_value=bday_str, date_type="birth_date", source="export"))

        for field, label in (("current_city", "Current City"), ("hometown", "Hometown")):
            obj = prof.get(field)
            if isinstance(obj, dict) and obj.get("name"):
                lines.append(f"{label}: {fix_facebook_mojibake(str(obj['name']))}")

        rel = prof.get("relationship")
        if isinstance(rel, dict) and rel.get("status"):
            partner = fix_facebook_mojibake(str(rel.get("partner") or "")).strip()
            ts = _iso_from_ts(rel.get("timestamp"))
            rel_line = f"Relationship: {fix_facebook_mojibake(str(rel['status']))}"
            if partner:
                rel_line += f" — {partner}"
                tags.append(ExtractedTag(tag_type="person", value=partner, source="export", verified=False))
            if ts:
                rel_line += f" ({ts[:10]})"
                dates.append(ExtractedDate(date_value=ts, date_type="milestone_date", source="export"))
            lines.append(rel_line)

        emails_obj = prof.get("emails") if isinstance(prof.get("emails"), dict) else {}
        all_emails = list(emails_obj.get("emails") or []) + list(emails_obj.get("previous_emails") or [])
        if all_emails:
            lines.append("Emails: " + ", ".join(str(e) for e in dict.fromkeys(all_emails) if e))

        fam = prof.get("family_members") or []
        if fam:
            lines.append("\nFamily Members:")
            for fm in fam:
                if not isinstance(fm, dict) or not fm.get("name"):
                    continue
                fname = fix_facebook_mojibake(str(fm["name"])).strip()
                relation = fix_facebook_mojibake(str(fm.get("relation") or "Family")).strip()
                lines.append(f"- {fname} ({relation})")
                tags.append(ExtractedTag(tag_type="person", value=fname, source="export", verified=False))

        work = prof.get("work_experiences") or []
        if work:
            lines.append("\nWork Experience:")
            for w in work:
                if not isinstance(w, dict):
                    continue
                emp = fix_facebook_mojibake(str(w.get("employer") or "")).strip()
                title = fix_facebook_mojibake(str(w.get("title") or "")).strip()
                desc = fix_facebook_mojibake(str(w.get("description") or "")).strip()
                st = _iso_from_ts(w.get("start_timestamp"))
                en = _iso_from_ts(w.get("end_timestamp"))
                span = f" ({st[:10] if st else '?'} to {en[:10] if en else 'Present'})" if (st or en) else ""
                row = " — ".join(p for p in (title, emp) if p) + span
                if desc:
                    row += f": {desc}"
                if row.strip():
                    lines.append(f"- {row}")
                if st:
                    dates.append(ExtractedDate(date_value=st, date_type="start_date", source="export"))

        edu = prof.get("education_experiences") or []
        if edu:
            lines.append("\nEducation:")
            for ed in edu:
                if not isinstance(ed, dict) or not ed.get("name"):
                    continue
                sname = fix_facebook_mojibake(str(ed["name"])).strip()
                stype = fix_facebook_mojibake(str(ed.get("school_type") or "")).strip()
                st = _iso_from_ts(ed.get("start_timestamp"))
                en = _iso_from_ts(ed.get("end_timestamp"))
                span = f" ({st[:10] if st else ''}{'–' + en[:10] if en else ''})" if (st or en) else ""
                lines.append(f"- {sname}{f' [{stype}]' if stype else ''}{span}")
                if st:
                    dates.append(ExtractedDate(date_value=st, date_type="start_date", source="export"))

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="document",
            source_platform="facebook",
            suggested_domain="Social Media",
            title=f"Facebook Profile — {full_name or path.stem}",
            primary_date=dates[0].date_value if dates else None,
            primary_date_type=dates[0].date_type if dates else None,
            chunks=[ExtractedChunk(locator="Profile", text="\n".join(lines) or "Facebook Profile")],
            dates=dates[:100],
            tags=tags,
            metadata={"full_name": full_name},
        )

    def _extract_your_events(self, path: Path, events: list[Any]) -> ExtractionResult:
        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        summary_lines: list[str] = []

        for idx, ev in enumerate(events):
            if not isinstance(ev, dict):
                continue
            name = fix_facebook_mojibake(str(ev.get("name") or "")).strip() or f"Facebook Event {idx + 1}"
            desc = fix_facebook_mojibake(str(ev.get("description") or "")).strip()
            place_obj = ev.get("place") if isinstance(ev.get("place"), dict) else {}
            place_name = fix_facebook_mojibake(str(place_obj.get("name") or "")).strip()
            start_ts = _iso_from_ts(ev.get("start_timestamp"))
            end_ts = _iso_from_ts(ev.get("end_timestamp"))
            if start_ts:
                all_dates.append(ExtractedDate(date_value=start_ts, date_type="event_date", source="export"))
            body_parts = [f"Event: {name}"]
            if start_ts:
                body_parts.append(f"Start: {start_ts[:16].replace('T', ' ')}")
            if end_ts:
                body_parts.append(f"End: {end_ts[:16].replace('T', ' ')}")
            if place_name:
                body_parts.append(f"Location: {place_name}")
            if desc:
                body_parts.append(f"\n{desc}")
            summary_lines.append(f"{start_ts[:10] if start_ts else 'Undated'} — {name}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"fb-event:{start_ts or idx}:{idx}",
                    title=name,
                    content_type="social_post",
                    source_platform="facebook",
                    suggested_domain="Social Media",
                    primary_date=start_ts,
                    primary_date_type="event_date" if start_ts else None,
                    chunks=[ExtractedChunk(locator="Event", text="\n".join(body_parts))],
                    dates=[ExtractedDate(date_value=start_ts, date_type="event_date", source="export")]
                    if start_ts
                    else [],
                    metadata={"event_type": "created", "place": place_name},
                )
            )

        date_vals = sorted({d.date_value for d in all_dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="social_post",
            source_platform="facebook",
            suggested_domain="Social Media",
            title=f"Facebook Events Created ({len(sub_items)})",
            primary_date=date_vals[0] if date_vals else None,
            primary_date_type="event_date" if date_vals else None,
            chunks=_chunk_lines(summary_lines, batch_size=50, prefix="Events")
            or [ExtractedChunk(locator="Events", text="Facebook Events (0)")],
            dates=all_dates[:200],
            metadata={"event_count": len(sub_items)},
            sub_items=sub_items,
        )

    def _extract_event_responses(self, path: Path, resp: dict[str, Any]) -> ExtractionResult:
        lines: list[str] = []
        dates: list[ExtractedDate] = []
        counts: dict[str, int] = {}

        for key, label in (
            ("events_joined", "Attended / Joined"),
            ("events_interested", "Interested"),
            ("events_declined", "Declined"),
        ):
            items = resp.get(key) or []
            if not isinstance(items, list):
                continue
            counts[key] = len(items)
            for ev in items:
                if not isinstance(ev, dict) or not ev.get("name"):
                    continue
                name = fix_facebook_mojibake(str(ev["name"])).strip()
                ts = _iso_from_ts(ev.get("start_timestamp")) or _iso_from_ts(ev.get("response_time"))
                if ts and key == "events_joined":
                    dates.append(ExtractedDate(date_value=ts, date_type="event_date", source="export"))
                lines.append(f"{ts[:10] if ts else 'Undated'} [{label}] — {name}")

        lines.sort()
        date_vals = sorted({d.date_value for d in dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="document",
            source_platform="facebook",
            suggested_domain="Social Media",
            title=f"Facebook Event Responses ({len(lines)})",
            primary_date=date_vals[0] if date_vals else None,
            primary_date_type="event_date" if date_vals else None,
            chunks=_chunk_lines(lines, batch_size=60, prefix="Event Responses")
            or [ExtractedChunk(locator="Event Responses", text="Facebook Event Responses (0)")],
            dates=dates[:200],
            metadata=counts,
        )

    def _extract_label_values_file(self, path: Path, entries: list[dict[str, Any]]) -> ExtractionResult:
        low_name = path.name.lower()
        is_wall_posts = "posts_on_other" in low_name
        is_places = any(k in low_name for k in ("check-in", "cities_you", "places_you"))

        sub_items: list[ExtractedSubItem] = []
        lines: list[str] = []
        all_dates: list[ExtractedDate] = []
        all_tags: list[ExtractedTag] = []

        for idx, entry in enumerate(entries):
            ts = _iso_from_ts(entry.get("timestamp"))
            if ts:
                all_dates.append(ExtractedDate(date_value=ts, date_type="published_date", source="export"))
            pairs, urls, people = _extract_label_values_fields(entry)
            if not pairs and not urls:
                continue

            for pname in dict.fromkeys(people):
                all_tags.append(ExtractedTag(tag_type="person", value=pname, source="export", verified=False))

            if is_wall_posts:
                msg_val = next((v for k, v in pairs if k.lower() == "message"), "")
                body = msg_val or "\n".join(f"{k}: {v}" if k else v for k, v in pairs)
                if urls:
                    body += "\n" + "\n".join(f"Link: {u}" for u in urls)
                title = (body[:72].splitlines()[0] if body else f"Wall Post {idx + 1}").strip()
                item_tags = _extract_hashtags_and_mentions(body) + [
                    ExtractedTag(tag_type="person", value=p, source="export", verified=False)
                    for p in dict.fromkeys(people)
                ]
                lines.append(f"{ts[:10] if ts else 'Undated'} — {title}")
                sub_items.append(
                    ExtractedSubItem(
                        sub_id=f"fb-wall:{ts or idx}:{idx}",
                        title=title,
                        content_type="social_post",
                        source_platform="facebook",
                        suggested_domain="Social Media",
                        primary_date=ts,
                        primary_date_type="published_date" if ts else None,
                        chunks=[ExtractedChunk(locator="Wall Post", text=body)],
                        dates=[ExtractedDate(date_value=ts, date_type="published_date", source="export")]
                        if ts
                        else [],
                        tags=item_tags,
                        metadata={"post_type": "wall_post"},
                    )
                )
            else:
                parts = [f"{k}: {v}" if k else v for k, v in pairs]
                for u in urls:
                    if not any(u in p for p in parts):
                        parts.append(u)
                dt_prefix = f"{ts[:10]} — " if ts else ""
                lines.append(dt_prefix + " | ".join(parts))

        date_vals = sorted({d.date_value for d in all_dates})
        pretty_stem = path.stem.replace("_", " ").replace("-", " ").title()
        content_type = "social_post" if is_wall_posts else ("location_history" if is_places else "document")
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type=content_type,
            source_platform="facebook",
            suggested_domain="Social Media",
            title=f"Facebook — {pretty_stem}",
            primary_date=date_vals[0] if date_vals else None,
            primary_date_type="published_date" if date_vals else None,
            chunks=_chunk_lines(lines, batch_size=50, prefix=pretty_stem)
            or [ExtractedChunk(locator=pretty_stem, text=f"Facebook {pretty_stem} (0 records)")],
            dates=all_dates[:200],
            tags=list({(t.tag_type, t.value): t for t in all_tags}.values())[:300],
            metadata={"record_count": len(lines)},
            sub_items=sub_items,
        )

    def _extract_posts_collection(self, path: Path, data: Any) -> ExtractionResult:
        posts: list[dict[str, Any]] = []
        post_type = "post"
        content_type = "social_post"
        display_label = f"Facebook Export — {path.stem}"

        if isinstance(data, list):
            posts = [p for p in data if isinstance(p, dict)]
            display_label = "Facebook Posts"
        elif isinstance(data, dict):
            for key, (pt, ct, label) in _FB_COLLECTION_KEYS.items():
                if isinstance(data.get(key), list):
                    posts = [p for p in data[key] if isinstance(p, dict)]
                    post_type = pt
                    content_type = ct
                    display_label = label
                    break

        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        all_locations: list[ExtractedLocation] = []
        summary_lines: list[str] = []

        for idx, post in enumerate(posts):
            ts = _iso_from_ts(post.get("timestamp"))
            if ts:
                all_dates.append(ExtractedDate(date_value=ts, date_type="published_date", source="export"))
            text_parts: list[str] = []
            title_hint = fix_facebook_mojibake(str(post.get("title") or "")).strip()
            for d in post.get("data") or []:
                if not isinstance(d, dict):
                    continue
                if d.get("post"):
                    text_parts.append(fix_facebook_mojibake(str(d["post"])))
                elif isinstance(d.get("comment"), dict) and d["comment"].get("comment"):
                    text_parts.append(fix_facebook_mojibake(str(d["comment"]["comment"])))

            post_locs: list[ExtractedLocation] = []
            for att in post.get("attachments") or []:
                if not isinstance(att, dict):
                    continue
                for ad in att.get("data") or []:
                    if not isinstance(ad, dict):
                        continue
                    place = ad.get("place")
                    if isinstance(place, dict):
                        coord = place.get("coordinate") or {}
                        lat, lon = coord.get("latitude"), coord.get("longitude")
                        pname = fix_facebook_mojibake(str(place.get("name") or "")).strip()
                        if lat is not None and lon is not None:
                            try:
                                geo = resolve_coordinates(float(lat), float(lon))
                                loc = ExtractedLocation(
                                    latitude=float(lat),
                                    longitude=float(lon),
                                    country=geo.country,
                                    region=geo.region,
                                    city=geo.city,
                                    place_label=pname or geo.place_label,
                                    visited_at=ts,
                                    source="export",
                                    verified=False,
                                )
                                post_locs.append(loc)
                                all_locations.append(loc)
                            except (TypeError, ValueError):
                                pass
                    ext_ctx = ad.get("external_context")
                    if isinstance(ext_ctx, dict):
                        ext_name = fix_facebook_mojibake(str(ext_ctx.get("name") or "")).strip()
                        ext_url = str(ext_ctx.get("url") or "").strip()
                        if ext_name and ext_url:
                            text_parts.append(f"{ext_name} — {ext_url}")
                        elif ext_url:
                            text_parts.append(f"Link: {ext_url}")
                        elif ext_name:
                            text_parts.append(ext_name)
                    media_obj = ad.get("media")
                    if isinstance(media_obj, dict):
                        mdesc = fix_facebook_mojibake(str(media_obj.get("description") or "")).strip()
                        mtitle = fix_facebook_mojibake(str(media_obj.get("title") or "")).strip()
                        if mdesc:
                            text_parts.append(mdesc)
                        elif mtitle and mtitle != title_hint:
                            text_parts.append(mtitle)
                    life_event = ad.get("life_event")
                    if isinstance(life_event, dict):
                        le_title = fix_facebook_mojibake(str(life_event.get("title") or "")).strip()
                        if le_title:
                            text_parts.append(f"Life Event: {le_title}")
                    att_name = ad.get("name")
                    if isinstance(att_name, str) and att_name.strip():
                        text_parts.append(f"App / Item: {fix_facebook_mojibake(att_name.strip())}")
                    text_obj = ad.get("text")
                    if isinstance(text_obj, str) and text_obj.strip():
                        text_parts.append(fix_facebook_mojibake(text_obj.strip()))

            body = "\n".join(dict.fromkeys(p.strip() for p in text_parts if p.strip()))
            # Skip automated "is twittering:" cross-posts
            if body.lower().startswith("is twittering:"):
                continue
            # Skip empty activity stubs (e.g. bare "Mark Krynsky updated his status." with no body/place/link)
            if not body and not post_locs:
                continue
            post_title = (
                (body[:72].splitlines()[0] if body else (post_locs[0].place_label or title_hint))
                or f"{display_label} {idx + 1}"
            )
            tags = _extract_hashtags_and_mentions(body)
            for tag_entry in post.get("tags") or []:
                tname = fix_facebook_mojibake(
                    str(tag_entry.get("name") if isinstance(tag_entry, dict) else tag_entry)
                ).strip()
                if tname:
                    tags.append(ExtractedTag(tag_type="person", value=tname, source="export", verified=False))

            summary_lines.append(f"{ts[:10] if ts else 'Undated'} — {post_title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"fb:{post_type}:{ts or idx}:{idx}",
                    title=post_title,
                    content_type=content_type,
                    source_platform="facebook",
                    suggested_domain="Social Media",
                    primary_date=ts,
                    primary_date_type="published_date" if ts else None,
                    chunks=[ExtractedChunk(locator=post_type.replace("_", " ").title(), text=body or title_hint)],
                    dates=[ExtractedDate(date_value=ts, date_type="published_date", source="export")] if ts else [],
                    locations=post_locs,
                    tags=tags,
                    metadata={"facebook_title": title_hint, "post_type": post_type},
                )
            )

        date_vals = sorted({d.date_value for d in all_dates})
        summary_chunks = _chunk_lines(summary_lines, batch_size=100, prefix=display_label) or [
            ExtractedChunk(locator=display_label, text=f"{display_label} (0 items)")
        ]
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type=content_type,
            source_platform="facebook",
            suggested_domain="Social Media",
            title=f"{display_label} ({len(sub_items)})",
            primary_date=date_vals[0] if date_vals else None,
            primary_date_type="published_date" if date_vals else None,
            chunks=summary_chunks,
            dates=all_dates[:200],
            locations=all_locations[:200],
            metadata={"post_count": len(sub_items), "post_type": post_type},
            sub_items=sub_items,
        )


from lifescribe.extractors.twitter_export import TwitterExportExtractor  # noqa: E402, F401
