"""Google Voice Takeout HTML extractor (voicemails with transcripts + paired MP3s, texts, and call logs)."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup

from lifescribe.extractors.sms_backup import _format_canonical_phone, _person_tag_label
from lifescribe.extractors.text_office import decode_bytes, read_bounded_bytes
from lifescribe.extractors.types import (
    BaseExtractor,
    ExtractedChunk,
    ExtractedDate,
    ExtractedTag,
    ExtractionResult,
)

_FILENAME_RE = re.compile(
    r"^(.*?)\s*-\s*(Text|Voicemail|Missed|Received|Placed|Recorded|Group Conversation)\s*-\s*(\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}Z)$",
    re.IGNORECASE,
)
_FILENAME_TS_RE = re.compile(r"(\d{4}-\d{2}-\d{2})T(\d{2})_(\d{2})_(\d{2})Z")
_ISO_DURATION_RE = re.compile(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$", re.IGNORECASE)
_ISO_DT_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?")
_PHONE_LIKE_RE = re.compile(r"^\+?[\d\s().-]{7,18}$")
_WHITESPACE_RE = re.compile(r"\s+")


def _clean_iso(raw: str | None) -> str | None:
    if not raw:
        return None
    m = _ISO_DT_RE.match(raw.strip())
    if not m:
        return None
    day, hms, tz = m.group(1), m.group(2), m.group(3)
    if tz and tz != "Z" and ":" not in tz and len(tz) == 5:
        tz = f"{tz[:3]}:{tz[3:]}"
    return f"{day}T{hms}{tz or ''}"


def _parse_iso_duration(raw: str | None) -> float | None:
    if not raw:
        return None
    m = _ISO_DURATION_RE.match(raw.strip())
    if not m:
        return None
    hours = int(m.group(1) or 0)
    mins = int(m.group(2) or 0)
    secs = float(m.group(3) or 0.0)
    total = hours * 3600 + mins * 60 + secs
    return round(total, 2) if total >= 0 else None


def _format_duration_short(seconds: float | None) -> str:
    if seconds is None:
        return ""
    secs = int(round(seconds))
    if secs <= 0:
        return "0s"
    mins, rem = divmod(secs, 60)
    hours, mins = divmod(mins, 60)
    if hours:
        return f"{hours}h {mins}m {rem}s"
    if mins:
        return f"{mins}m {rem}s"
    return f"{rem}s"


def _strip_tel(href: str | None) -> str:
    if not href:
        return ""
    s = href.strip()
    if s.lower().startswith("tel:"):
        return s[4:].strip()
    return ""


def _filename_fallback_info(path: Path) -> tuple[str, str, str | None]:
    """Extract (who, kind, iso_ts) from Google Voice Takeout filename if present."""
    stem = path.stem
    m = _FILENAME_RE.match(stem)
    if m:
        who = m.group(1).strip()
        kind = m.group(2).strip()
        ts_raw = m.group(3)
        tm = _FILENAME_TS_RE.search(ts_raw)
        iso = f"{tm.group(1)}T{tm.group(2)}:{tm.group(3)}:{tm.group(4)}Z" if tm else None
        return who, kind, iso
    tm = _FILENAME_TS_RE.search(stem)
    iso = f"{tm.group(1)}T{tm.group(2)}:{tm.group(3)}:{tm.group(4)}Z" if tm else None
    return "", "", iso


class GoogleVoiceExtractor(BaseExtractor):
    """Parses Google Voice Takeout HTML files (voicemails + paired MP3s, texts, and calls)."""

    name = "google_voice"
    priority = 16

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() not in {".html", ".htm"}:
            return False
        head = sniff_bytes.decode("utf-8", errors="ignore").lower()
        # Google Voice Takeout HTML uses microformat classes (haudio / hChatLog) and voice# tag URLs.
        # Note: for long voicemail transcripts, .tags and deletedStatusContainer can appear past the 8KB sniff window,
        # so matching the Google Voice stylesheet/body microformat header catches 100% of files.
        if "http://www.google.com/voice#" in head or "https://www.google.com/voice#" in head:
            return True
        if 'class="haudio"' in head or 'class="hchatlog' in head:
            return True
        if "copyright 2011 google inc." in head and (".haudio" in head or ".hchatlog" in head):
            return True
        return False

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=16_000_000))
        soup = BeautifulSoup(raw, "html.parser")

        labels = [
            _WHITESPACE_RE.sub(" ", a.get_text(" ", strip=True))
            for a in soup.select(".tags a[rel='tag'], .tags a")
            if a.get_text(strip=True)
        ]
        labels_lower = {lbl.lower() for lbl in labels}
        is_spam = ("spam" in {p.lower() for p in path.parts}) or ("spam" in labels_lower)

        if soup.select_one(".hChatLog"):
            return self._extract_text_log(path, soup, labels, is_spam)
        return self._extract_call_or_voicemail(path, soup, labels, is_spam)

    def _extract_text_log(
        self,
        path: Path,
        soup: BeautifulSoup,
        labels: list[str],
        is_spam: bool,
    ) -> ExtractionResult:
        fn_who, _, fn_iso = _filename_fallback_info(path)
        lines: list[str] = []
        dates_list: list[str] = []
        participants: dict[str, tuple[str, str]] = {}  # key -> (name, phone)

        for msg_el in soup.select(".hChatLog .message"):
            dt_el = msg_el.select_one("abbr.dt")
            iso = _clean_iso(dt_el.get("title") if dt_el else None)
            if iso:
                dates_list.append(iso)
            ts_label = iso[:16].replace("T", " ") if iso else "undated"

            sender_el = msg_el.select_one("cite.sender")
            sender_name = ""
            sender_phone = ""
            if sender_el:
                fn_el = sender_el.select_one(".fn")
                if fn_el:
                    sender_name = _WHITESPACE_RE.sub(" ", fn_el.get_text(" ", strip=True))
                tel_el = sender_el.select_one("a.tel")
                if tel_el:
                    sender_phone = _strip_tel(tel_el.get("href"))
            speaker = sender_name or sender_phone or "Unknown"
            if speaker.lower() not in {"me", "you", "unknown"}:
                c_phone = _format_canonical_phone(sender_phone)
                clean_name = "" if _PHONE_LIKE_RE.match(sender_name) else sender_name
                pkey = c_phone or clean_name.lower()
                if pkey:
                    participants[pkey] = (clean_name, c_phone or sender_phone)

            q_el = msg_el.select_one("q")
            body = _WHITESPACE_RE.sub(" ", q_el.get_text(" ", strip=True)) if q_el else ""
            lines.append(f"[{ts_label}] {speaker}: {body or '[Empty message]'}")

        # Also incorporate filename contact if no non-Me participant appeared (e.g. one-way outgoing text)
        if not participants and fn_who:
            c_phone = _format_canonical_phone(fn_who) if _PHONE_LIKE_RE.match(fn_who) else ""
            clean_name = "" if c_phone else fn_who
            pkey = c_phone or clean_name.lower()
            if pkey:
                participants[pkey] = (clean_name, c_phone)

        dates_list.sort()
        primary_date = dates_list[0] if dates_list else fn_iso
        display_who = ", ".join(name or phone for name, phone in participants.values() if name or phone) or fn_who or path.stem
        title_prefix = "Spam Google Voice Text" if is_spam else "Google Voice Text"

        tags: list[ExtractedTag] = [ExtractedTag(tag_type="category", value="Google Voice", source="export")]
        if is_spam:
            tags.append(ExtractedTag(tag_type="category", value="Spam", source="export"))
        else:
            for name, phone in participants.values():
                label = _person_tag_label(name, phone)
                if label:
                    tags.append(ExtractedTag(tag_type="person", value=label, source="export"))

        chunks: list[ExtractedChunk] = []
        buf: list[str] = []
        buf_chars = 0
        start_idx = 1
        for idx, line in enumerate(lines, 1):
            if not buf:
                start_idx = idx
            buf.append(line)
            buf_chars += len(line) + 1
            if buf_chars >= 2400:
                chunks.append(ExtractedChunk(locator=f"Messages {start_idx}–{idx}", text="\n".join(buf)))
                buf = []
                buf_chars = 0
        if buf:
            chunks.append(ExtractedChunk(locator=f"Messages {start_idx}–{len(lines)}", text="\n".join(buf)))
        if not chunks:
            chunks.append(ExtractedChunk(locator="Google Voice Text", text=f"{title_prefix} — {display_who}"))

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"{title_prefix} — {display_who}",
            mime_type="text/html",
            content_type="sms_log",
            source_platform="google_voice",
            suggested_domain="Communication",
            primary_date=primary_date,
            primary_date_type="published" if primary_date else None,
            metadata={
                "record_kind": "text",
                "is_spam": is_spam,
                "message_count": len(lines),
                "labels": labels,
                "participants": [name or phone for name, phone in participants.values()],
                "phones": [phone for _, phone in participants.values() if phone],
            },
            chunks=chunks,
            dates=[ExtractedDate(date_value=d, date_type="published", source="export") for d in list(dict.fromkeys(dates_list))[:100]],
            tags=tags,
        )

    def _extract_call_or_voicemail(
        self,
        path: Path,
        soup: BeautifulSoup,
        labels: list[str],
        is_spam: bool,
    ) -> ExtractionResult:
        fn_who, fn_kind, fn_iso = _filename_fallback_info(path)
        labels_lower = {lbl.lower() for lbl in labels}

        # Determine call/voicemail kind
        if "voicemail" in labels_lower or fn_kind.lower() == "voicemail":
            kind = "Voicemail"
        elif "recorded" in labels_lower or fn_kind.lower() == "recorded":
            kind = "Recorded Call"
        elif "missed" in labels_lower or fn_kind.lower() == "missed":
            kind = "Missed Call"
        elif "placed" in labels_lower or fn_kind.lower() == "placed":
            kind = "Placed Call"
        elif "received" in labels_lower or fn_kind.lower() == "received":
            kind = "Received Call"
        else:
            kind = fn_kind or "Call"

        # Contact name & phone
        contact_name = ""
        phone_raw = ""
        contrib = soup.select_one(".contributor")
        if contrib:
            fn_el = contrib.select_one(".fn")
            if fn_el:
                contact_name = _WHITESPACE_RE.sub(" ", fn_el.get_text(" ", strip=True))
            tel_el = contrib.select_one("a.tel")
            if tel_el:
                phone_raw = _strip_tel(tel_el.get("href"))

        if not contact_name and fn_who and not _PHONE_LIKE_RE.match(fn_who):
            contact_name = fn_who
        if not phone_raw and fn_who and _PHONE_LIKE_RE.match(fn_who):
            phone_raw = fn_who
        if contact_name and _PHONE_LIKE_RE.match(contact_name):
            if not phone_raw:
                phone_raw = contact_name
            contact_name = ""

        canonical_phone = _format_canonical_phone(phone_raw)
        who_display = contact_name or canonical_phone or phone_raw or "Unknown"

        # Timestamp
        pub_el = soup.select_one("abbr.published")
        iso = _clean_iso(pub_el.get("title") if pub_el else None) or fn_iso
        ts_label = iso[:16].replace("T", " ") if iso else "undated"

        # Duration
        dur_el = soup.select_one("abbr.duration")
        duration_sec = _parse_iso_duration(dur_el.get("title") if dur_el else None)
        dur_str = _format_duration_short(duration_sec)

        # Transcript
        transcript = ""
        ft_el = soup.select_one("span.full-text")
        if ft_el:
            transcript = _WHITESPACE_RE.sub(" ", ft_el.get_text(" ", strip=True)).strip()

        # Paired MP3 audio recording in same directory
        paired_audio_file = ""
        audio_el = soup.select_one("audio[src]")
        if audio_el:
            src_val = (audio_el.get("src") or "").strip()
            if src_val:
                candidate = (path.parent / Path(src_val).name)
                if candidate.is_file():
                    paired_audio_file = candidate.name
        if not paired_audio_file:
            sibling_mp3 = path.with_suffix(".mp3")
            if sibling_mp3.is_file():
                paired_audio_file = sibling_mp3.name

        # Build clean, readable summary/transcript text
        who_with_phone = (
            f"{contact_name} ({canonical_phone or phone_raw})"
            if contact_name and (canonical_phone or phone_raw)
            else who_display
        )
        header = f"[{ts_label}] {kind} — {who_with_phone}"
        if dur_str:
            header += f" — {dur_str}"
        if is_spam:
            header += " [Spam]"

        body_lines = [header]
        if transcript:
            body_lines.append("")
            body_lines.append(f"Transcript: {transcript}")
        if paired_audio_file:
            body_lines.append(f"Audio recording: {paired_audio_file}")

        content_type = "voicemail" if kind == "Voicemail" else "call_log"
        title_prefix = f"Spam {kind}" if is_spam else kind
        title = f"{title_prefix} — {who_display}"

        tags: list[ExtractedTag] = [
            ExtractedTag(tag_type="category", value="Google Voice", source="export"),
            ExtractedTag(tag_type="category", value=kind, source="export"),
        ]
        if is_spam:
            tags.append(ExtractedTag(tag_type="category", value="Spam", source="export"))
        else:
            # Always tag named contacts with their phone alias; for unknown numbers, tag voicemails/placed/received
            # (avoid flooding People Directory with 1,000+ unknown missed-call numbers)
            if contact_name:
                label = _person_tag_label(contact_name, canonical_phone or phone_raw)
                if label:
                    tags.append(ExtractedTag(tag_type="person", value=label, source="export"))
            elif canonical_phone and kind in {"Voicemail", "Recorded Call", "Placed Call", "Received Call"}:
                tags.append(ExtractedTag(tag_type="person", value=canonical_phone, source="export"))

        meta: dict[str, Any] = {
            "record_kind": kind.lower().replace(" ", "_"),
            "is_spam": is_spam,
            "contact_name": contact_name or None,
            "phone": canonical_phone or phone_raw or None,
            "has_transcript": bool(transcript),
            "labels": labels,
        }
        if paired_audio_file:
            meta["paired_audio_file"] = paired_audio_file

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=title,
            mime_type="text/html",
            content_type=content_type,
            source_platform="google_voice",
            suggested_domain="Communication",
            primary_date=iso,
            primary_date_type="published" if iso else None,
            duration_seconds=duration_sec,
            metadata=meta,
            chunks=[ExtractedChunk(locator=f"Google Voice {kind}", text="\n".join(body_lines))],
            dates=[ExtractedDate(date_value=iso, date_type="published", source="export")] if iso else [],
            tags=tags,
        )
