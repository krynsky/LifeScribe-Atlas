"""Streaming SMS Backup & Restore XML extractor (<smses> SMS/MMS/RCS and <calls> call logs).

Designed to stream multi-gigabyte XML backups (e.g. 10+ GB with base64 MMS media)
in constant memory without decoding or storing binary attachments in SQLite.
"""

from __future__ import annotations

import base64
import hashlib
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from defusedxml import ElementTree as SafeET

from lifescribe.extractors.types import (
    BaseExtractor,
    ExtractedChunk,
    ExtractedDate,
    ExtractedSubItem,
    ExtractedTag,
    ExtractionResult,
)

CHUNK_CHAR_LIMIT = 2400
SMALL_UNKNOWN_THREAD_THRESHOLD = 4  # Unknown-contact threads with < 4 msgs roll up into one misc item
MAX_DATES_PER_SUBITEM = 200
MAX_DATES_PARENT = 300
MAX_TAGS_PARENT = 100

_SMS_SENT_TYPES = {"2", "4", "6"}  # 2=sent, 4=outbox, 6=queued
_MMS_SENT_BOXES = {"2", "4"}  # 2=sent, 4=outbox
_CALL_TYPE_LABELS: dict[str, str] = {
    "1": "Incoming",
    "2": "Outgoing",
    "3": "Missed",
    "4": "Voicemail",
    "5": "Rejected",
    "6": "Blocked",
    "7": "Answered Externally",
}

_UUID_OR_HEX_RE = re.compile(r"^[0-9a-fA-F-]{16,}$")
_OPAQUE_TOKEN_RE = re.compile(r"^[A-Za-z0-9+/=_-]{16,}$")
_PHONE_ONLY_RE = re.compile(r"^\+?[\d\s().-]{7,}$")
_WHITESPACE_RUN_RE = re.compile(r"[ \t]+")


def _iso_from_unix_ms(raw: str | int | float | None) -> str | None:
    if raw is None:
        return None
    try:
        val = float(raw)
        if val > 1e12:
            val /= 1000.0
        if val <= 946684800:  # Before 2000-01-01 (guard against 0 / corrupt timestamps)
            return None
        return datetime.fromtimestamp(val, tz=UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    except (ValueError, TypeError, OSError):
        return None


def _clean_contact_name(raw: str | None) -> str:
    if not raw:
        return ""
    s = raw.strip()
    if s.lower() in {"(unknown)", "unknown", "null", "none", ""}:
        return ""
    return s


def _normalize_phone(raw: str) -> str:
    s = (raw or "").strip()
    if not s:
        return ""
    if "@" in s:
        return s.lower()
    digits = "".join(c for c in s if c.isdigit())
    if not digits:
        return s.lower()
    # Normalize US/Canada NANP 11-digit numbers (1XXXXXXXXXX -> XXXXXXXXXX)
    if len(digits) == 11 and digits.startswith("1"):
        return digits[1:]
    return digits


def _format_canonical_phone(raw: str) -> str:
    """Format a phone number consistently for People Directory aliases (e.g. +18182661547)."""
    s = (raw or "").strip()
    if not s or "@" in s or "~" in s:
        return ""
    digits = "".join(c for c in s if c.isdigit())
    if len(digits) < 7:
        return ""
    if len(digits) == 10:
        return f"+1{digits}"
    if len(digits) == 11 and digits.startswith("1"):
        return f"+{digits}"
    return f"+{digits}" if s.startswith("+") else digits


def _person_tag_label(name: str, raw_phone: str = "") -> str:
    """Emit 'Name <+1...>' when both are available so People Directory links both name and phone alias."""
    c_phone = _format_canonical_phone(raw_phone)
    clean_name = (name or "").strip()
    if clean_name and c_phone:
        return f"{clean_name} <{c_phone}>"
    return clean_name or c_phone


def _is_short_code(raw_address: str) -> bool:
    s = (raw_address or "").strip()
    if not s or "@" in s or "~" in s:
        return False
    digits = "".join(c for c in s if c.isdigit())
    if not digits:
        # Alphanumeric automated sender (e.g. "Google", "VERIFY")
        return True
    return len(digits) <= 6


def _format_bytes(num_bytes: int) -> str:
    if num_bytes < 1024:
        return f"{num_bytes} B"
    if num_bytes < 1024 * 1024:
        return f"{num_bytes / 1024:.0f} KB"
    if num_bytes < 1024 * 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.1f} MB"
    return f"{num_bytes / (1024 * 1024 * 1024):.2f} GB"


def _format_duration(seconds_raw: str | int | None) -> str:
    try:
        secs = int(seconds_raw or 0)
    except (ValueError, TypeError):
        secs = 0
    if secs <= 0:
        return "0s"
    mins, rem = divmod(secs, 60)
    hours, mins = divmod(mins, 60)
    if hours:
        return f"{hours}h {mins}m {rem}s"
    if mins:
        return f"{mins}m {rem}s"
    return f"{rem}s"


def _decode_rcs_group_name(tr_id: str) -> str:
    """Best-effort extraction of the RCS group chat display name from Google Messages `tr_id="proto:..."`."""
    if not tr_id or not tr_id.startswith("proto:"):
        return ""
    b64_payload = tr_id[6:].strip()
    if not b64_payload:
        return ""
    try:
        # Add missing base64 padding if needed
        pad = (-len(b64_payload)) % 4
        raw = base64.b64decode(b64_payload + ("=" * pad), validate=False)
    except Exception:
        return ""

    # Recursively scan protobuf length-delimited fields (wire type 2) for human-readable UTF-8 strings
    candidates: list[str] = []

    def _scan_proto(buf: bytes, depth: int = 0) -> None:
        if depth > 4 or not buf:
            return
        i = 0
        n = len(buf)
        while i < n:
            # Read varint tag
            tag = 0
            shift = 0
            while i < n:
                b = buf[i]
                i += 1
                tag |= (b & 0x7F) << shift
                if not (b & 0x80):
                    break
                shift += 7
                if shift > 35:
                    return
            wire_type = tag & 0x07
            if wire_type == 0:  # varint
                while i < n and (buf[i] & 0x80):
                    i += 1
                i += 1
            elif wire_type == 1:  # 64-bit
                i += 8
            elif wire_type == 2:  # length-delimited
                length = 0
                shift = 0
                while i < n:
                    b = buf[i]
                    i += 1
                    length |= (b & 0x7F) << shift
                    if not (b & 0x80):
                        break
                    shift += 7
                    if shift > 28:
                        return
                if length <= 0 or i + length > n:
                    return
                chunk = buf[i : i + length]
                i += length
                # Check if chunk is clean printable UTF-8 text
                try:
                    txt = chunk.decode("utf-8")
                    if txt and all(ch.isprintable() for ch in txt):
                        s = txt.strip()
                        low = s.lower()
                        if (
                            2 <= len(s) <= 140
                            and not low.startswith("com.google.")
                            and not low.startswith("sip:")
                            and not low.startswith("http://")
                            and not low.startswith("https://")
                            and "rcs-conference" not in low
                            and "@rcs." not in low
                            and not _UUID_OR_HEX_RE.match(s)
                            and not (_OPAQUE_TOKEN_RE.match(s) and any(c.isdigit() for c in s) and any(c.isupper() for c in s) and any(c.islower() for c in s))
                            and not _PHONE_ONLY_RE.match(s)
                        ):
                            candidates.append(s)
                            continue
                except UnicodeDecodeError:
                    pass
                # Otherwise try descending as nested protobuf message
                _scan_proto(chunk, depth + 1)
            elif wire_type == 5:  # 32-bit
                i += 4
            else:
                return

    _scan_proto(raw)
    if not candidates:
        return ""
    # Prefer the first meaningful string (Google Messages stores the group title first)
    return candidates[0]


def _format_attachment_placeholder(ct: str, filename: str, raw_bytes: int) -> str:
    ct_low = (ct or "").lower()
    size_str = _format_bytes(raw_bytes) if raw_bytes > 0 else ""
    clean_name = "" if filename.lower() in {"", "null", "none"} else filename.strip()
    if ct_low == "image/gif":
        kind = "GIF"
    elif ct_low.startswith("image/"):
        kind = "Photo"
    elif ct_low.startswith("video/"):
        kind = "Video"
    elif ct_low.startswith("audio/"):
        kind = "Audio"
    else:
        subtype = ct_low.split("/", 1)[-1] if "/" in ct_low else (ct_low or "file")
        if "wordprocessingml" in subtype:
            subtype = "docx"
        elif "vcard" in subtype:
            subtype = "vCard"
        kind = f"Attachment ({subtype})"
    detail_parts = [p for p in (clean_name, size_str) if p]
    if detail_parts:
        return f"[{kind}: {', '.join(detail_parts)}]"
    return f"[{kind}]"


def _attachment_category(ct: str) -> str:
    ct_low = (ct or "").lower()
    if ct_low.startswith("image/"):
        return "images"
    if ct_low.startswith("video/"):
        return "videos"
    if ct_low.startswith("audio/"):
        return "audio"
    return "documents"


@dataclass
class _ParsedMessage:
    timestamp_ms: int
    iso_date: str | None
    kind: str  # "sms" | "mms"
    is_sent: bool
    thread_key: str
    is_group: bool
    is_short_code: bool
    raw_address: str
    contact_name: str
    sender_address: str  # populated for group MMS from <addr type="137">
    participant_addresses: list[str]
    rcs_group_name: str
    text: str
    attachments: list[tuple[str, str, int]] = field(default_factory=list)  # (ct, filename, raw_bytes)


class SmsBackupExtractor(BaseExtractor):
    """Streaming extractor for SMS Backup & Restore XML files (<smses> and <calls>)."""

    name = "sms_backup"
    priority = 17

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".xml":
            return False
        head = sniff_bytes.decode("utf-8", errors="ignore").lower()
        if "<smses" in head:
            return True
        if "<calls" in head and ("backup_set=" in head or "<call " in head or "sms backup" in head):
            return True
        return False

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        # Sniff root tag quickly before choosing SMS/MMS vs Calls streaming path
        with path.open("rb") as f:
            head = f.read(4096).decode("utf-8", errors="ignore").lower()
        if "<calls" in head and "<smses" not in head:
            return self._extract_calls(path)
        return self._extract_sms_mms(path)

    def _extract_sms_mms(self, path: Path) -> ExtractionResult:
        messages: list[_ParsedMessage] = []
        phone_to_name: dict[str, str] = {}
        rcs_group_names: dict[str, str] = {}
        attachment_counts: Counter[str] = Counter()
        attachment_bytes_by_cat: Counter[str] = Counter()
        total_sms = 0
        total_mms = 0
        total_attachment_bytes = 0

        # Active MMS state during streaming
        in_mms = False
        mms_attrib: dict[str, str] = {}
        mms_text_parts: list[str] = []
        mms_attachments: list[tuple[str, str, int]] = []
        mms_sender_addr = ""
        mms_participants: list[str] = []

        context = SafeET.iterparse(str(path), events=("start", "end"))
        for event, elem in context:
            tag = elem.tag.rsplit("}", 1)[-1].lower()

            if event == "start":
                if tag == "mms":
                    in_mms = True
                    mms_attrib = dict(elem.attrib)
                    mms_text_parts = []
                    mms_attachments = []
                    mms_sender_addr = ""
                    mms_participants = []
                continue

            # event == "end"
            if tag == "sms":
                total_sms += 1
                addr = (elem.attrib.get("address") or "").strip()
                cname = _clean_contact_name(elem.attrib.get("contact_name"))
                body = (elem.attrib.get("body") or "").strip()
                stype = (elem.attrib.get("type") or "").strip()
                is_sent = stype in _SMS_SENT_TYPES
                try:
                    ts_ms = int(elem.attrib.get("date") or "0")
                except ValueError:
                    ts_ms = 0
                iso = _iso_from_unix_ms(ts_ms)
                norm = _normalize_phone(addr)
                short_code = _is_short_code(addr) and not cname
                if cname and norm and not short_code:
                    phone_to_name.setdefault(norm, cname)

                messages.append(
                    _ParsedMessage(
                        timestamp_ms=ts_ms,
                        iso_date=iso,
                        kind="sms",
                        is_sent=is_sent,
                        thread_key=f"1to1:{norm or addr.lower() or 'unknown'}",
                        is_group=False,
                        is_short_code=short_code,
                        raw_address=addr,
                        contact_name=cname,
                        sender_address="" if is_sent else addr,
                        participant_addresses=[norm] if norm else [],
                        rcs_group_name="",
                        text=body,
                    )
                )
                elem.clear()

            elif tag == "part" and in_mms:
                ct = (elem.attrib.get("ct") or "").strip()
                ct_low = ct.lower()
                data_b64 = elem.attrib.get("data")
                text_val = elem.attrib.get("text")
                fname = (elem.attrib.get("cl") or elem.attrib.get("name") or "").strip()

                if text_val and text_val != "null" and ct_low.startswith("text/") and "vcard" not in ct_low:
                    cleaned_t = text_val.strip()
                    if cleaned_t:
                        mms_text_parts.append(cleaned_t)
                elif data_b64:
                    raw_len = (len(data_b64) * 3) // 4
                    mms_attachments.append((ct or "application/octet-stream", fname, raw_len))
                    cat = _attachment_category(ct)
                    attachment_counts[cat] += 1
                    attachment_bytes_by_cat[cat] += raw_len
                    total_attachment_bytes += raw_len
                # Immediately discard base64 payload from memory!
                elem.clear()

            elif tag == "addr" and in_mms:
                a_addr = (elem.attrib.get("address") or "").strip()
                a_type = (elem.attrib.get("type") or "").strip()
                norm_a = _normalize_phone(a_addr)
                if a_type == "137" and a_addr and a_addr != "insert-address-token":
                    mms_sender_addr = a_addr
                if norm_a and a_addr != "insert-address-token":
                    mms_participants.append(norm_a)
                elem.clear()

            elif tag == "mms":
                total_mms += 1
                in_mms = False
                addr = (mms_attrib.get("address") or "").strip()
                cname = _clean_contact_name(mms_attrib.get("contact_name"))
                msg_box = (mms_attrib.get("msg_box") or "").strip()
                is_sent = msg_box in _MMS_SENT_BOXES
                try:
                    ts_ms = int(mms_attrib.get("date") or "0")
                except ValueError:
                    ts_ms = 0
                iso = _iso_from_unix_ms(ts_ms)
                tr_id = (mms_attrib.get("tr_id") or "").strip()

                is_rcs_group = "@rcs." in addr.lower()
                is_tilde_group = "~" in addr
                is_group = is_rcs_group or is_tilde_group or len(set(mms_participants)) > 2

                rcs_name = ""
                if is_rcs_group:
                    thread_key = f"rcs:{addr.lower()}"
                    if thread_key not in rcs_group_names and tr_id.startswith("proto:"):
                        decoded = _decode_rcs_group_name(tr_id)
                        if decoded:
                            rcs_group_names[thread_key] = decoded
                    rcs_name = rcs_group_names.get(thread_key, "")
                elif is_tilde_group:
                    parts_norm = sorted({_normalize_phone(p) for p in addr.split("~") if p.strip()})
                    thread_key = "grp:" + "~".join(parts_norm)
                else:
                    norm = _normalize_phone(addr)
                    thread_key = f"1to1:{norm or addr.lower() or 'unknown'}"
                    if cname and norm and not _is_short_code(addr):
                        phone_to_name.setdefault(norm, cname)

                short_code = (not is_group) and _is_short_code(addr) and not cname
                text_body = "\n".join(mms_text_parts).strip()

                # Skip completely empty MMS records (e.g. RCS typing/receipt stubs with no text or media)
                if text_body or mms_attachments:
                    messages.append(
                        _ParsedMessage(
                            timestamp_ms=ts_ms,
                            iso_date=iso,
                            kind="mms",
                            is_sent=is_sent,
                            thread_key=thread_key,
                            is_group=is_group,
                            is_short_code=short_code,
                            raw_address=addr,
                            contact_name=cname,
                            sender_address=mms_sender_addr,
                            participant_addresses=list(dict.fromkeys(mms_participants)),
                            rcs_group_name=rcs_name,
                            text=text_body,
                            attachments=list(mms_attachments),
                        )
                    )
                elem.clear()

            elif tag in {"parts", "addrs"}:
                elem.clear()

        # Group messages into threads
        threads: dict[str, list[_ParsedMessage]] = defaultdict(list)
        for msg in messages:
            threads[msg.thread_key].append(msg)

        # Build dedicated conversation sub-items + noise roll-ups
        automated_msgs: list[_ParsedMessage] = []
        misc_unknown_msgs: list[_ParsedMessage] = []
        dedicated_threads: list[tuple[str, str, list[_ParsedMessage], list[str], bool]] = []
        # tuple: (thread_key, display_name, msgs, participant_names, is_group)

        for tkey, tmsgs in threads.items():
            tmsgs.sort(key=lambda m: m.timestamp_ms)
            is_group = any(m.is_group for m in tmsgs)
            is_short = all(m.is_short_code for m in tmsgs) and not is_group

            # Resolve thread display name and named participants
            display_name = ""
            participant_names: list[str] = []

            if is_group:
                # 1. Decoded RCS group title
                rcs_title = rcs_group_names.get(tkey, "")
                # 2. Explicit contact_name from any message in thread
                explicit_names = [m.contact_name for m in tmsgs if m.contact_name]
                if rcs_title:
                    display_name = rcs_title
                elif explicit_names:
                    display_name = explicit_names[0]

                # Collect individual named participants from explicit comma-separated names or phone_to_name
                seen_p: set[str] = set()
                if display_name and "," in display_name:
                    for part in display_name.split(","):
                        p = part.strip()
                        if p and p.lower() not in seen_p and not _PHONE_ONLY_RE.match(p):
                            seen_p.add(p.lower())
                            participant_names.append(p)
                for m in tmsgs:
                    for paddr in m.participant_addresses:
                        pname = phone_to_name.get(paddr, "")
                        if pname and pname.lower() not in seen_p:
                            seen_p.add(pname.lower())
                            participant_names.append(pname)
                if not display_name:
                    if participant_names:
                        display_name = ", ".join(participant_names[:5])
                        if len(participant_names) > 5:
                            display_name += f" (+{len(participant_names) - 5})"
                    else:
                        short_hash = hashlib.sha1(tkey.encode("utf-8")).hexdigest()[:8]
                        display_name = f"Group Chat ({short_hash})"
            else:
                norm_key = tkey.split(":", 1)[-1]
                resolved = phone_to_name.get(norm_key, "")
                if not resolved:
                    for m in tmsgs:
                        if m.contact_name:
                            resolved = m.contact_name
                            break
                if resolved:
                    display_name = resolved
                    participant_names = [resolved]
                else:
                    display_name = tmsgs[0].raw_address or norm_key or "Unknown"

            has_known_name = bool(participant_names) or is_group
            if is_short:
                automated_msgs.extend(tmsgs)
            elif not has_known_name and len(tmsgs) < SMALL_UNKNOWN_THREAD_THRESHOLD:
                misc_unknown_msgs.extend(tmsgs)
            else:
                dedicated_threads.append((tkey, display_name, tmsgs, participant_names, is_group))

        # Sort dedicated threads by message count descending for clean presentation
        dedicated_threads.sort(key=lambda item: len(item[2]), reverse=True)

        sub_items: list[ExtractedSubItem] = []
        all_dates: list[str] = []
        all_people: list[str] = []
        seen_people: set[str] = set()

        def _format_msg_line(msg: _ParsedMessage, thread_display: str, *, include_contact_prefix: bool = False) -> str:
            ts_label = msg.iso_date[:16].replace("T", " ") if msg.iso_date else "undated"
            if msg.is_sent:
                speaker = "Me"
            elif msg.is_group:
                norm_sender = _normalize_phone(msg.sender_address)
                speaker = phone_to_name.get(norm_sender) or msg.sender_address or "Member"
            else:
                norm_addr = _normalize_phone(msg.raw_address)
                speaker = phone_to_name.get(norm_addr) or msg.contact_name or msg.raw_address or thread_display
            if include_contact_prefix and msg.is_sent:
                speaker = f"Me -> {msg.contact_name or msg.raw_address}"

            body_parts: list[str] = []
            if msg.text:
                body_parts.append(_WHITESPACE_RUN_RE.sub(" ", msg.text))
            for ct, fname, raw_len in msg.attachments:
                body_parts.append(_format_attachment_placeholder(ct, fname, raw_len))
            content = " ".join(body_parts).strip() or "[Empty message]"
            return f"[{ts_label}] {speaker}: {content}"

        def _build_chunks(lines: list[tuple[str | None, str]]) -> list[ExtractedChunk]:
            chunks: list[ExtractedChunk] = []
            buf: list[str] = []
            buf_chars = 0
            start_idx = 1
            start_date: str | None = None
            end_date: str | None = None

            for idx, (iso, line) in enumerate(lines, 1):
                if not buf:
                    start_idx = idx
                    start_date = iso[:10] if iso else None
                buf.append(line)
                buf_chars += len(line) + 1
                if iso:
                    end_date = iso[:10]
                if buf_chars >= CHUNK_CHAR_LIMIT:
                    date_span = ""
                    if start_date and end_date:
                        date_span = f" ({start_date})" if start_date == end_date else f" ({start_date} to {end_date})"
                    chunks.append(
                        ExtractedChunk(
                            locator=f"Messages {start_idx}–{idx}{date_span}",
                            text="\n".join(buf),
                        )
                    )
                    buf = []
                    buf_chars = 0
                    start_date = None
                    end_date = None

            if buf:
                end_idx = len(lines)
                date_span = ""
                if start_date and end_date:
                    date_span = f" ({start_date})" if start_date == end_date else f" ({start_date} to {end_date})"
                chunks.append(
                    ExtractedChunk(
                        locator=f"Messages {start_idx}–{end_idx}{date_span}",
                        text="\n".join(buf),
                    )
                )
            return chunks

        def _sample_dates(date_values: list[str], limit: int) -> list[ExtractedDate]:
            if not date_values:
                return []
            # Deduplicate by calendar day (YYYY-MM-DD) so Timeline stays accurate without huge row counts
            by_day: dict[str, str] = {}
            for d in date_values:
                by_day.setdefault(d[:10], d)
            ordered = [by_day[k] for k in sorted(by_day)]
            if len(ordered) > limit:
                step = max(1, len(ordered) // limit)
                sampled = ordered[::step][: limit - 1]
                if ordered[-1] not in sampled:
                    sampled.append(ordered[-1])
                ordered = sampled
            return [ExtractedDate(date_value=d, date_type="published", source="export") for d in ordered]

        # Build reverse lookup (name -> canonical phone) so person tags carry phone aliases
        name_to_phone: dict[str, str] = {}
        for norm_p, cname in phone_to_name.items():
            c_phone = _format_canonical_phone(norm_p)
            if cname and c_phone:
                name_to_phone.setdefault(cname.lower(), c_phone)

        for tkey, display_name, tmsgs, participant_names, is_group in dedicated_threads:
            lines = [(m.iso_date, _format_msg_line(m, display_name)) for m in tmsgs]
            t_dates = sorted(m.iso_date for m in tmsgs if m.iso_date)
            if t_dates:
                all_dates.extend([t_dates[0], t_dates[-1]])
            t_attach_count = sum(len(m.attachments) for m in tmsgs)
            t_attach_bytes = sum(sz for m in tmsgs for _, _, sz in m.attachments)
            t_sms = sum(1 for m in tmsgs if m.kind == "sms")
            t_mms = sum(1 for m in tmsgs if m.kind == "mms")

            tags: list[ExtractedTag] = []
            if participant_names:
                for p in participant_names[:20]:
                    p_phone = name_to_phone.get(p.lower(), "")
                    if not p_phone and not is_group:
                        p_phone = _format_canonical_phone(tmsgs[0].raw_address)
                    tag_val = _person_tag_label(p, p_phone)
                    tags.append(ExtractedTag(tag_type="person", value=tag_val, source="export"))
                    if p.lower() not in seen_people:
                        seen_people.add(p.lower())
                        all_people.append(tag_val)
            elif not is_group:
                # Dedicated unknown-number thread (>= 4 msgs): emit phone tag so user can assign to a Person
                c_phone = _format_canonical_phone(tmsgs[0].raw_address)
                if c_phone:
                    tags.append(ExtractedTag(tag_type="person", value=c_phone, source="export"))
            if is_group:
                tags.append(ExtractedTag(tag_type="category", value="Group Chat", source="export"))

            sub_hash = hashlib.sha1(tkey.encode("utf-8")).hexdigest()[:12]
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"sms-thread-{sub_hash}",
                    title=f"SMS — {display_name}",
                    content_type="sms_log",
                    source_platform="sms_backup",
                    suggested_domain="Communication",
                    primary_date=t_dates[0] if t_dates else None,
                    primary_date_type="published" if t_dates else None,
                    chunks=_build_chunks(lines),
                    dates=_sample_dates(t_dates, MAX_DATES_PER_SUBITEM),
                    tags=tags,
                    metadata={
                        "thread_key": tkey,
                        "is_group": is_group,
                        "participants": participant_names,
                        "message_count": len(tmsgs),
                        "sms_count": t_sms,
                        "mms_count": t_mms,
                        "attachment_count": t_attach_count,
                        "attachment_bytes": t_attach_bytes,
                        "date_range": [t_dates[0], t_dates[-1]] if t_dates else [],
                    },
                )
            )

        # Roll up automated/short-code messages into one clean archive item (no person tags)
        if automated_msgs:
            automated_msgs.sort(key=lambda m: m.timestamp_ms)
            a_lines = [(m.iso_date, _format_msg_line(m, m.raw_address, include_contact_prefix=True)) for m in automated_msgs]
            a_dates = sorted(m.iso_date for m in automated_msgs if m.iso_date)
            sub_items.append(
                ExtractedSubItem(
                    sub_id="sms-rollup-automated",
                    title="SMS — Automated & Short Codes",
                    content_type="sms_log",
                    source_platform="sms_backup",
                    suggested_domain="Communication",
                    primary_date=a_dates[0] if a_dates else None,
                    primary_date_type="published" if a_dates else None,
                    chunks=_build_chunks(a_lines),
                    dates=_sample_dates(a_dates, MAX_DATES_PER_SUBITEM),
                    tags=[ExtractedTag(tag_type="category", value="Automated / Short Codes", source="export")],
                    metadata={
                        "rollup": "automated_short_codes",
                        "message_count": len(automated_msgs),
                        "unique_senders": len({m.raw_address for m in automated_msgs}),
                        "date_range": [a_dates[0], a_dates[-1]] if a_dates else [],
                    },
                )
            )

        # Roll up small unknown-number threads (< 4 messages) into one searchable archive item
        if misc_unknown_msgs:
            misc_unknown_msgs.sort(key=lambda m: m.timestamp_ms)
            u_lines = [(m.iso_date, _format_msg_line(m, m.raw_address, include_contact_prefix=True)) for m in misc_unknown_msgs]
            u_dates = sorted(m.iso_date for m in misc_unknown_msgs if m.iso_date)
            sub_items.append(
                ExtractedSubItem(
                    sub_id="sms-rollup-unknown",
                    title="SMS — Misc Unknown Numbers",
                    content_type="sms_log",
                    source_platform="sms_backup",
                    suggested_domain="Communication",
                    primary_date=u_dates[0] if u_dates else None,
                    primary_date_type="published" if u_dates else None,
                    chunks=_build_chunks(u_lines),
                    dates=_sample_dates(u_dates, MAX_DATES_PER_SUBITEM),
                    tags=[ExtractedTag(tag_type="category", value="Unknown Numbers", source="export")],
                    metadata={
                        "rollup": "misc_unknown_numbers",
                        "message_count": len(misc_unknown_msgs),
                        "unique_threads": len({m.thread_key for m in misc_unknown_msgs}),
                        "date_range": [u_dates[0], u_dates[-1]] if u_dates else [],
                    },
                )
            )

        all_dates.sort()
        summary_lines = [
            f"SMS Backup & Restore Archive: {path.name}",
            f"Messages: {len(messages):,} indexed ({total_sms:,} SMS, {total_mms:,} MMS/RCS)",
            f"Conversation threads: {len(dedicated_threads):,} dedicated"
            + (f", {len(automated_msgs):,} automated/short-code messages rolled up" if automated_msgs else "")
            + (f", {len(misc_unknown_msgs):,} misc unknown-number messages rolled up" if misc_unknown_msgs else ""),
        ]
        if all_dates:
            summary_lines.append(f"Date range: {all_dates[0][:10]} to {all_dates[-1][:10]}")
        if total_attachment_bytes > 0:
            att_parts = [
                f"{attachment_counts[cat]:,} {cat} ({_format_bytes(attachment_bytes_by_cat[cat])})"
                for cat in ("images", "videos", "audio", "documents")
                if attachment_counts[cat] > 0
            ]
            summary_lines.append(
                f"Embedded media skipped (placeholders preserved): {_format_bytes(total_attachment_bytes)} — "
                + ", ".join(att_parts)
            )
        if dedicated_threads:
            summary_lines.append("Top conversations:")
            for _, dname, tmsgs, _, _ in dedicated_threads[:25]:
                summary_lines.append(f"- {dname}: {len(tmsgs):,} messages")

        # For tiny backups (<= 5 messages), include message lines in parent summary for quick inspection
        if 0 < len(messages) <= 5:
            summary_lines.append("")
            for m in sorted(messages, key=lambda x: x.timestamp_ms):
                summary_lines.append(_format_msg_line(m, m.contact_name or m.raw_address))

        parent_chunks = [ExtractedChunk(locator="SMS Backup Summary", text="\n".join(summary_lines))]
        warning = (
            f"Skipped {_format_bytes(total_attachment_bytes)} of embedded base64 MMS media; "
            "lightweight attachment placeholders are preserved inline in conversation transcripts."
            if total_attachment_bytes > 0
            else ""
        )

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"SMS Backup — {path.stem}",
            mime_type="application/xml",
            content_type="sms_log",
            source_platform="sms_backup",
            suggested_domain="Communication",
            primary_date=all_dates[0] if all_dates else None,
            primary_date_type="published" if all_dates else None,
            warning=warning,
            metadata={
                "message_count": len(messages),
                "sms_count": total_sms,
                "mms_count": total_mms,
                "dedicated_thread_count": len(dedicated_threads),
                "automated_message_count": len(automated_msgs),
                "misc_unknown_message_count": len(misc_unknown_msgs),
                "attachment_counts": dict(attachment_counts),
                "attachment_bytes_skipped": total_attachment_bytes,
                "contacts": all_people[:50],
                "date_range": [all_dates[0], all_dates[-1]] if all_dates else [],
            },
            chunks=parent_chunks,
            dates=_sample_dates(all_dates, MAX_DATES_PARENT),
            tags=[ExtractedTag(tag_type="person", value=p, source="export") for p in all_people[:MAX_TAGS_PARENT]],
            sub_items=sub_items,
        )

    def _extract_calls(self, path: Path) -> ExtractionResult:
        """Stream SMS Backup & Restore <calls> XML grouped by year into clean call-log sub-items."""
        calls_by_year: dict[str, list[tuple[int, str | None, str, str]]] = defaultdict(list)
        # tuple: (ts_ms, iso, contact_name, formatted_line)
        type_counts: Counter[str] = Counter()
        contact_counts: Counter[str] = Counter()
        total_calls = 0
        total_duration_sec = 0
        all_dates: list[str] = []

        context = SafeET.iterparse(str(path), events=("end",))
        for _, elem in context:
            tag = elem.tag.rsplit("}", 1)[-1].lower()
            if tag == "call":
                total_calls += 1
                number = (elem.attrib.get("number") or "").strip()
                cname = _clean_contact_name(elem.attrib.get("contact_name"))
                ctype = (elem.attrib.get("type") or "").strip()
                type_label = _CALL_TYPE_LABELS.get(ctype, f"Type {ctype}" if ctype else "Call")
                type_counts[type_label] += 1
                try:
                    dur_sec = int(elem.attrib.get("duration") or "0")
                except ValueError:
                    dur_sec = 0
                total_duration_sec += max(0, dur_sec)
                try:
                    ts_ms = int(elem.attrib.get("date") or "0")
                except ValueError:
                    ts_ms = 0
                iso = _iso_from_unix_ms(ts_ms)
                if iso:
                    all_dates.append(iso)
                year = iso[:4] if iso else "Undated"
                ts_label = iso[:16].replace("T", " ") if iso else "undated"
                who = f"{cname} ({number})" if cname and number else (cname or number or "Unknown")
                person_label = _person_tag_label(cname, number) if cname else ""
                if person_label:
                    contact_counts[person_label] += 1
                line = f"[{ts_label}] {type_label} — {who} — {_format_duration(dur_sec)}"
                calls_by_year[year].append((ts_ms, iso, person_label, line))
                elem.clear()

        sub_items: list[ExtractedSubItem] = []
        for year in sorted(calls_by_year.keys()):
            entries = sorted(calls_by_year[year], key=lambda x: x[0])
            y_dates = sorted(e[1] for e in entries if e[1])
            y_contacts = Counter(e[2] for e in entries if e[2])

            chunks: list[ExtractedChunk] = []
            buf: list[str] = []
            buf_chars = 0
            start_idx = 1
            for idx, (_, _, _, line) in enumerate(entries, 1):
                if not buf:
                    start_idx = idx
                buf.append(line)
                buf_chars += len(line) + 1
                if buf_chars >= CHUNK_CHAR_LIMIT:
                    chunks.append(ExtractedChunk(locator=f"Calls {start_idx}–{idx}", text="\n".join(buf)))
                    buf = []
                    buf_chars = 0
            if buf:
                chunks.append(ExtractedChunk(locator=f"Calls {start_idx}–{len(entries)}", text="\n".join(buf)))

            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"calls-year-{year}",
                    title=f"Call Log — {year}",
                    content_type="call_log",
                    source_platform="sms_backup",
                    suggested_domain="Communication",
                    primary_date=y_dates[0] if y_dates else None,
                    primary_date_type="published" if y_dates else None,
                    chunks=chunks,
                    dates=[
                        ExtractedDate(date_value=d, date_type="published", source="export")
                        for d in list(dict.fromkeys(d[:10] for d in y_dates))[:MAX_DATES_PER_SUBITEM]
                    ],
                    tags=[ExtractedTag(tag_type="person", value=c, source="export") for c, _ in y_contacts.most_common(30)],
                    metadata={"year": year, "call_count": len(entries)},
                )
            )

        all_dates.sort()
        top_contacts = [c for c, _ in contact_counts.most_common(50)]
        summary_lines = [
            f"Call Log Backup: {path.name}",
            f"Total calls: {total_calls:,} (total duration: {_format_duration(total_duration_sec)})",
            "By type: " + ", ".join(f"{k}: {v:,}" for k, v in type_counts.most_common()),
        ]
        if all_dates:
            summary_lines.append(f"Date range: {all_dates[0][:10]} to {all_dates[-1][:10]}")
        if top_contacts:
            summary_lines.append("Most frequent contacts: " + ", ".join(top_contacts[:15]))

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Call Log — {path.stem}",
            mime_type="application/xml",
            content_type="call_log",
            source_platform="sms_backup",
            suggested_domain="Communication",
            primary_date=all_dates[0] if all_dates else None,
            primary_date_type="published" if all_dates else None,
            duration_seconds=float(total_duration_sec),
            metadata={
                "call_count": total_calls,
                "call_types": dict(type_counts),
                "total_duration_seconds": total_duration_sec,
                "contacts": top_contacts,
                "date_range": [all_dates[0], all_dates[-1]] if all_dates else [],
            },
            chunks=[ExtractedChunk(locator="Call Log Summary", text="\n".join(summary_lines))],
            dates=[
                ExtractedDate(date_value=d, date_type="published", source="export")
                for d in list(dict.fromkeys(d[:10] for d in all_dates))[:MAX_DATES_PARENT]
            ],
            tags=[ExtractedTag(tag_type="person", value=c, source="export") for c in top_contacts[:MAX_TAGS_PARENT]],
            sub_items=sub_items,
        )
