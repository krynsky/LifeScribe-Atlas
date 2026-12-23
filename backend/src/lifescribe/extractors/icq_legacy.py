"""Legacy binary ICQ 98a–2000b database (.dat/.idx/.uin/.msg) extractor."""

from __future__ import annotations

import configparser
import re
import struct
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from lifescribe.extractors.types import (
    BaseExtractor,
    ExtractedChunk,
    ExtractedDate,
    ExtractedSubItem,
    ExtractedTag,
    ExtractionResult,
)

ICQ_EXTENSIONS = {".dat", ".idx", ".uin", ".msg"}

_ICQ_VERSION_98 = 0x0098
_EVENT_IDX_MAGIC = b"\x98\x00" + b"\x00" * 8

_ICQ2000_DAT_MAGIC = b"\x04\x00\x00\x00\x08\x00\x00\x00\xc9\x00\x00\x00"
_ICQ2000_IDX_MAGIC = b"\x04\x00\x00\x00\x14\x00\x00\x00\x08\x00\x00\x00"
_OLE2_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"

_ICQ2000_MSG_GUIDS: set[bytes] = {
    bytes.fromhex("e023a3dbdfb8d1118a6500600871a391"),  # 99b/2000a message/event
    bytes.fromhex("e123a3dbdfb8d1118a6500600871a391"),  # 99b/2000a chat req/msg
    bytes.fromhex("e223a3dbdfb8d1118a6500600871a391"),  # 99b/2000a file/url/event
    bytes.fromhex("503bc15c5c95d3118dd700104b06462e"),  # 2000b message
    bytes.fromhex("a0c00c2f5c95d3118dd700104b06462e"),  # 2000b url event
}
_ICQ2000_USER_GUID = bytes.fromhex("e523a3dbdfb8d1118a6500600871a391")
_ICQ2000_OWNER_GUID = bytes.fromhex("e423a3dbdfb8d1118a6500600871a391")

_VALID_EVENT_RTYPES = {1, 2, 3, 4, 6, 7, 8, 9, 12, 13, 14, 19, 29, 30, 32}
_EVENT_DAT_STEM_RE = re.compile(r"^(\d+)(msg|his|snd)$", re.IGNORECASE)
_PHONEBOOK_STEM_RE = re.compile(r"^(\d+)ph$", re.IGNORECASE)
_ICQ2000_DAT_STEM_RE = re.compile(r"^(\d+)(tmp)?$", re.IGNORECASE)
_ICQ2000_SM_STEM_RE = re.compile(r"^sm(\d+)$", re.IGNORECASE)

_CHUNK_CHAR_LIMIT = 2400
_MIN_TS = 788_918_400  # 1995-01-01T00:00:00Z
_MAX_TS = 1_924_905_600  # 2030-12-31T00:00:00Z

_RTYPE_LABELS: dict[int, str] = {
    1: "message",
    2: "chat_request",
    3: "file_transfer",
    4: "url",
    6: "auth_request",
    7: "auth_denied",
    8: "auth_granted",
    9: "system_message",
    12: "added_to_contact_list",
    13: "web_pager",
    14: "email_express",
    19: "contacts",
    29: "sms_message",
    30: "birthday_reminder",
    32: "greeting_card",
}


@dataclass
class _IcqProfile:
    uin: int
    nick: str = ""
    first_name: str = ""
    last_name: str = ""
    email: str = ""

    def merge(
        self,
        *,
        nick: str = "",
        first_name: str = "",
        last_name: str = "",
        email: str = "",
    ) -> None:
        if nick and not self.nick:
            self.nick = nick
        if first_name and not self.first_name:
            self.first_name = first_name
        if last_name and not self.last_name:
            self.last_name = last_name
        if email and not self.email:
            self.email = email

    @property
    def full_name(self) -> str:
        return " ".join(p for p in (self.first_name, self.last_name) if p).strip()

    def display_name(self) -> str:
        if self.uin == 1 and not self.full_name and not self.nick:
            return "ICQ Server"
        full = self.full_name
        if full and self.nick and full.lower() != self.nick.lower():
            return f"{full} ({self.nick})"
        if full:
            return full
        if self.nick:
            return self.nick
        if self.uin == 1:
            return "ICQ Server"
        return f"UIN {self.uin}"

    def short_speaker(self) -> str:
        if self.nick:
            return self.nick
        if self.full_name:
            return self.full_name
        if self.uin == 1:
            return "ICQ Server"
        return f"UIN {self.uin}"


@dataclass
class _IcqEvent:
    rtype: int
    remote_uin: int
    direction: int  # 0 = incoming/received, non-zero = outgoing/sent
    timestamp: int | None
    body_bytes: bytes
    filename: str = ""

    @property
    def dt(self) -> datetime | None:
        if self.timestamp is None:
            return None
        return datetime.fromtimestamp(self.timestamp, tz=UTC)

    @property
    def date_iso(self) -> str | None:
        dt = self.dt
        return dt.strftime("%Y-%m-%d") if dt else None

    @property
    def datetime_display(self) -> str:
        dt = self.dt
        return dt.strftime("%Y-%m-%d %H:%M") if dt else "undated"


def _decode_cp1252(raw: bytes) -> str:
    return raw.rstrip(b"\x00").decode("cp1252", errors="replace").replace("\r\n", "\n").replace("\r", "\n").strip()


def _split_fe_fields(raw: bytes) -> list[str]:
    return [_decode_cp1252(part) for part in raw.rstrip(b"\x00").split(b"\xfe")]


def _has_adjacent_icq_artifact(path: Path, uin_str: str) -> bool:
    parent = path.parent
    if (parent / f"{uin_str}msg.dat").is_file() or (parent / f"{uin_str}msg.idx").is_file():
        return True
    if (parent / f"{uin_str}.uin").is_file():
        return True
    if (parent.parent / "UIN" / f"{uin_str}.uin").is_file():
        return True
    return False


def _parse_uin_file(path: Path) -> _IcqProfile | None:
    try:
        raw = path.read_bytes().decode("cp1252", errors="replace")
    except OSError:
        return None
    parser = configparser.ConfigParser(interpolation=None)
    try:
        parser.read_string(raw)
    except configparser.Error:
        return None
    if not parser.has_section("ICQ User"):
        return None
    sec = parser["ICQ User"]
    uin_raw = sec.get("UIN", "").strip()
    if not uin_raw.isdigit():
        if path.stem.isdigit():
            uin_raw = path.stem
        else:
            return None
    return _IcqProfile(
        uin=int(uin_raw),
        nick=sec.get("NickName", "").strip(),
        first_name=sec.get("FirstName", "").strip(),
        last_name=sec.get("LastName", "").strip(),
        email=sec.get("Email", "").strip(),
    )


def _find_owner_uin_path(dat_path: Path, owner_uin_str: str) -> Path | None:
    candidates = [
        dat_path.parent / f"{owner_uin_str}.uin",
        dat_path.parent.parent / "UIN" / f"{owner_uin_str}.uin",
    ]
    for cand in candidates:
        if cand.is_file():
            return cand
    return None


def _parse_event_idx(idx_path: Path, dat_len: int) -> list[int] | None:
    try:
        idx = idx_path.read_bytes()
    except OSError:
        return None
    if len(idx) < 18 or idx[:10] != _EVENT_IDX_MAGIC:
        return None
    offsets: list[int] = []
    for off in range(10, len(idx) - 7, 8):
        idx_uin, pos = struct.unpack_from("<II", idx, off)
        if idx_uin == 0 and pos == dat_len:
            offsets.append(pos)
            break
        if pos > dat_len:
            return None
        if offsets and pos <= offsets[-1]:
            return None
        offsets.append(pos)
    if len(offsets) < 2:
        return None
    if offsets[-1] != dat_len:
        offsets.append(dat_len)
    return offsets


def _parse_single_record(rec: bytes) -> _IcqEvent | None:
    if len(rec) < 10:
        return None
    rver, rtype, ruin, rlen = struct.unpack_from("<HHIH", rec, 0)
    if rver != _ICQ_VERSION_98 or rtype not in _VALID_EVENT_RTYPES:
        return None
    if 10 + rlen > len(rec):
        return None
    body_bytes = rec[10 : 10 + rlen]
    tail = rec[10 + rlen :]

    direction = 0
    timestamp: int | None = None
    filename = ""
    if len(tail) >= 14:
        direction = struct.unpack_from("<I", tail, 4)[0]
        tmagic = struct.unpack_from("<H", tail, 8)[0]
        ts = struct.unpack_from("<I", tail, 10)[0]
        if tmagic == _ICQ_VERSION_98 and _MIN_TS <= ts <= _MAX_TS:
            timestamp = ts
    if rtype == 3 and len(tail) >= 21:
        fn_len = struct.unpack_from("<H", tail, 19)[0]
        if 1 <= fn_len <= 512 and 21 + fn_len <= len(tail):
            filename = _decode_cp1252(tail[21 : 21 + fn_len])

    return _IcqEvent(
        rtype=rtype,
        remote_uin=ruin,
        direction=direction,
        timestamp=timestamp,
        body_bytes=body_bytes,
        filename=filename,
    )


def _scan_dat_sequential(dat: bytes) -> list[_IcqEvent]:
    """Fallback sequential parser when .idx is missing or corrupt."""
    events: list[_IcqEvent] = []
    pos = 0
    n = len(dat)
    while pos + 10 <= n:
        rver, rtype, ruin, rlen = struct.unpack_from("<HHIH", dat, pos)
        if (
            rver == _ICQ_VERSION_98
            and rtype in _VALID_EVENT_RTYPES
            and 1 <= rlen <= 65000
            and pos + 10 + rlen + 14 <= n
            and struct.unpack_from("<H", dat, pos + 10 + rlen + 8)[0] == _ICQ_VERSION_98
        ):
            # Look ahead from minimum standard tail (23 bytes) to find the next valid record header
            next_pos = n
            min_next = pos + 10 + rlen + 23
            if min_next >= n:
                next_pos = n
            else:
                probe = min_next
                while probe + 10 <= n:
                    nv, nt, _, nl = struct.unpack_from("<HHIH", dat, probe)
                    if (
                        nv == _ICQ_VERSION_98
                        and nt in _VALID_EVENT_RTYPES
                        and 1 <= nl <= 65000
                        and (
                            probe + 10 + nl + 10 > n
                            or struct.unpack_from("<H", dat, probe + 10 + nl + 8)[0] == _ICQ_VERSION_98
                        )
                    ):
                        next_pos = probe
                        break
                    probe += 1
            ev = _parse_single_record(dat[pos:next_pos])
            if ev is not None:
                events.append(ev)
                pos = next_pos
                continue
        pos += 1
    return events


def _load_events_from_dat(dat_path: Path) -> tuple[list[_IcqEvent], bool]:
    """Load events from a .dat file using paired .idx when valid, else sequential scan."""
    dat = dat_path.read_bytes()
    if not dat:
        return [], False
    idx_path = dat_path.with_suffix(".idx")
    offsets = _parse_event_idx(idx_path, len(dat)) if idx_path.is_file() else None
    if offsets is not None:
        events: list[_IcqEvent] = []
        for i in range(len(offsets) - 1):
            ev = _parse_single_record(dat[offsets[i] : offsets[i + 1]])
            if ev is not None:
                events.append(ev)
        return events, False
    return _scan_dat_sequential(dat), True


def _extract_profiles_from_events(
    events: list[_IcqEvent],
    contacts: dict[int, _IcqProfile],
    owner: _IcqProfile | None,
) -> None:
    for ev in events:
        if ev.rtype not in (6, 9, 12):
            continue
        fields = _split_fe_fields(ev.body_bytes)
        nick = fields[0] if len(fields) > 0 else ""
        first = fields[1] if len(fields) > 1 else ""
        last = fields[2] if len(fields) > 2 else ""
        email = fields[3] if len(fields) > 3 else ""
        if not any((nick, first, last, email)):
            continue
        if ev.direction == 0:
            prof = contacts.setdefault(ev.remote_uin, _IcqProfile(uin=ev.remote_uin))
            prof.merge(nick=nick, first_name=first, last_name=last, email=email)
        elif owner is not None and ev.rtype == 6:
            owner.merge(nick=nick, first_name=first, last_name=last, email=email)


def _format_event_text(ev: _IcqEvent) -> str:
    if ev.rtype == 1:
        return _decode_cp1252(ev.body_bytes)
    if ev.rtype == 2:
        text = _decode_cp1252(ev.body_bytes)
        return f"[Chat Request] {text}".strip() if text else "[Chat Request]"
    if ev.rtype == 3:
        text = _decode_cp1252(ev.body_bytes)
        header = f"[File Transfer: {ev.filename}]" if ev.filename else "[File Transfer]"
        return f"{header} {text}".strip() if text else header
    if ev.rtype == 4:
        fields = _split_fe_fields(ev.body_bytes)
        desc = fields[0] if len(fields) > 0 else ""
        url = fields[1] if len(fields) > 1 else ""
        if desc and url:
            return f"[URL] {desc} — {url}"
        return f"[URL] {url or desc}".strip()
    if ev.rtype == 6:
        fields = _split_fe_fields(ev.body_bytes)
        identity = " / ".join(p for p in (fields[0] if fields else "", " ".join(fields[1:3]).strip(), fields[3] if len(fields) > 3 else "") if p)
        reason = fields[5] if len(fields) > 5 else ""
        if identity and reason:
            return f"[Auth Request] {identity}: {reason}"
        return f"[Auth Request] {identity or reason}".strip()
    if ev.rtype == 7:
        text = _decode_cp1252(ev.body_bytes)
        return f"[Auth Denied] {text}".strip() if text else "[Auth Denied]"
    if ev.rtype == 8:
        text = _decode_cp1252(ev.body_bytes)
        return f"[Auth Granted] {text}".strip() if text else "[Auth Granted]"
    if ev.rtype in (9, 13, 14, 30):
        fields = _split_fe_fields(ev.body_bytes)
        sender = fields[0] if fields else ""
        email = fields[3] if len(fields) > 3 else ""
        body = fields[5] if len(fields) > 5 else _decode_cp1252(ev.body_bytes)
        prefix_parts = [p for p in (sender, email) if p]
        prefix = f" ({', '.join(prefix_parts)})" if prefix_parts else ""
        label = _RTYPE_LABELS.get(ev.rtype, "system").replace("_", " ").title()
        return f"[{label}{prefix}] {body}".strip()
    if ev.rtype == 12:
        fields = _split_fe_fields(ev.body_bytes)
        identity = " / ".join(p for p in (fields[0] if fields else "", " ".join(fields[1:3]).strip(), fields[3] if len(fields) > 3 else "") if p)
        return f"[Added to Contact List] {identity}".strip()
    if ev.rtype == 19:
        fields = [f for f in _split_fe_fields(ev.body_bytes) if f]
        return f"[Contacts] {', '.join(fields)}" if fields else "[Contacts]"
    if ev.rtype == 29:
        text = _decode_cp1252(ev.body_bytes)
        return f"[SMS] {text}".strip() if text else "[SMS]"
    if ev.rtype == 32:
        text = _decode_cp1252(ev.body_bytes)
        return f"[Greeting] {text}".strip() if text else "[Greeting]"
    return _decode_cp1252(ev.body_bytes)


def _chunk_conversation_lines(lines: list[tuple[str | None, str]]) -> list[ExtractedChunk]:
    """Group formatted chat lines into ~2400-char chunks along line boundaries."""
    if not lines:
        return []
    chunks: list[ExtractedChunk] = []
    buf: list[str] = []
    buf_dates: list[str] = []
    buf_len = 0
    start_idx = 1

    def _flush(end_idx: int) -> None:
        if not buf:
            return
        if buf_dates:
            d_min, d_max = buf_dates[0], buf_dates[-1]
            span = d_min if d_min == d_max else f"{d_min} to {d_max}"
            locator = f"{span} (msgs {start_idx}–{end_idx})"
        else:
            locator = f"Messages {start_idx}–{end_idx}"
        chunks.append(ExtractedChunk(locator=locator, text="\n".join(buf)))

    for idx, (d_iso, line) in enumerate(lines, 1):
        add_len = len(line) + (1 if buf else 0)
        if buf and buf_len + add_len > _CHUNK_CHAR_LIMIT:
            _flush(idx - 1)
            buf = []
            buf_dates = []
            buf_len = 0
            start_idx = idx
        buf.append(line)
        if d_iso:
            buf_dates.append(d_iso)
        buf_len += len(line) + (1 if len(buf) > 1 else 0)

    _flush(len(lines))
    return chunks


def _parse_phonebook_idx(path: Path) -> list[int]:
    data = path.read_bytes()
    uins: list[int] = []
    seen: set[int] = set()
    for off in range(12, len(data) - 11, 12):
        magic, uin = struct.unpack_from("<HI", data, off)
        if magic == _ICQ_VERSION_98 and uin > 0 and uin not in seen:
            seen.add(uin)
            uins.append(uin)
    return uins


def _is_icq2000_dat_file(path: Path) -> bool:
    if not path.is_file():
        return False
    try:
        with path.open("rb") as f:
            return f.read(12) == _ICQ2000_DAT_MAGIC
    except OSError:
        return False


def _is_icq2000_idx_bytes(sniff_bytes: bytes) -> bool:
    return (
        len(sniff_bytes) >= 24
        and sniff_bytes[:12] == _ICQ2000_IDX_MAGIC
        and struct.unpack_from("<I", sniff_bytes, 20)[0] == 0xC9
    )


def _walk_icq2000_idx(idx_path: Path, dat_len: int) -> dict[int, int] | None:
    try:
        idx = idx_path.read_bytes()
    except OSError:
        return None
    if not _is_icq2000_idx_bytes(idx):
        return None

    first_neg2: int | None = None
    probe_limit = min(len(idx) - 20, 2048)
    for off in range(20, probe_limit + 1):
        if idx[off : off + 4] == b"\xfe\xff\xff\xff":
            first_neg2 = off
            break
    if first_neg2 is None:
        return None

    entries: dict[int, int] = {}
    cur = first_neg2
    seen: set[int] = set()
    max_nodes = max(1, len(idx) // 20 + 4)
    while 0 <= cur <= len(idx) - 20 and cur not in seen and len(seen) < max_nodes:
        seen.add(cur)
        seg, entry_num, nxt, _prev, dat_pos = struct.unpack_from("<5i", idx, cur)
        if seg == -2 and 0 <= dat_pos < dat_len - 8:
            entries[entry_num] = dat_pos
        cur = nxt
    return entries


def _scan_icq2000_dat_fallback(dat: bytes) -> list[bytes]:
    """Sequential GUID scan fallback when ICQ 99b/2000b .idx is missing or invalid."""
    target_guids = _ICQ2000_MSG_GUIDS | {_ICQ2000_USER_GUID, _ICQ2000_OWNER_GUID}
    seen_offsets: set[int] = set()
    records: list[tuple[int, bytes]] = []
    n = len(dat)
    for guid in target_guids:
        start = 12
        while True:
            gpos = dat.find(guid, start)
            if gpos == -1:
                break
            start = gpos + 16
            rec_start = gpos - 8
            if rec_start < 4 or rec_start in seen_offsets:
                continue
            rlen = struct.unpack_from("<I", dat, rec_start - 4)[0]
            if 24 <= rlen <= 500_000 and rec_start + rlen <= n:
                seen_offsets.add(rec_start)
                records.append((rec_start, dat[rec_start : rec_start + rlen]))
    records.sort(key=lambda pair: pair[0])
    return [rec for _, rec in records]


def _parse_icq2000_resu_props(rec: bytes) -> dict[str, Any]:
    props: dict[str, Any] = {}
    pos = rec.find(b"RESU", 24, 48)
    if pos == -1:
        return props
    p = pos + 12
    n = len(rec)
    for _block in range(16):
        if p + 6 > n:
            break
        _bver, count = struct.unpack_from("<HI", rec, p)
        if count > 400:
            break
        p += 6
        if count == 0:
            continue
        if p + 3 <= n:
            klen = struct.unpack_from("<H", rec, p)[0]
            if not (2 <= klen <= 64 and p + 2 + klen <= n and rec[p + 2 + klen - 1] == 0 and 65 <= rec[p + 2] <= 122):
                continue
        for _ in range(count):
            if p + 3 > n:
                break
            klen = struct.unpack_from("<H", rec, p)[0]
            p += 2
            if klen < 1 or p + klen + 1 > n:
                return props
            key = rec[p : p + klen - 1].decode("cp1252", errors="replace")
            p += klen
            vtype = rec[p]
            p += 1
            if vtype in (0x64, 0x65):
                if p + 1 > n:
                    return props
                val: Any = rec[p]
                p += 1
            elif vtype in (0x66, 0x67):
                if p + 2 > n:
                    return props
                val = struct.unpack_from("<H", rec, p)[0]
                p += 2
            elif vtype in (0x68, 0x69):
                if p + 4 > n:
                    return props
                val = struct.unpack_from("<I", rec, p)[0]
                p += 4
            elif vtype == 0x6B:
                if p + 2 > n:
                    return props
                slen = struct.unpack_from("<H", rec, p)[0]
                p += 2
                if p + slen > n:
                    return props
                val = rec[p : p + slen].rstrip(b"\x00").decode("cp1252", errors="replace")
                p += slen
            elif vtype == 0x6F:
                if p + 4 > n:
                    return props
                blen = struct.unpack_from("<I", rec, p)[0]
                p += 4
                if p + blen > n:
                    return props
                p += blen
                continue
            else:
                return props
            props[key] = val

    # Fallback scan for owner e4 records with nested MyDetails TLV blocks
    if rec[8:24] == _ICQ2000_OWNER_GUID:
        for key_name in ("NickName", "FirstName", "LastName", "PrimaryEmail"):
            if props.get(key_name):
                continue
            pat = struct.pack("<H", len(key_name) + 1) + key_name.encode("ascii") + b"\x00\x6b"
            kpos = rec.find(pat)
            if kpos != -1 and kpos + len(pat) + 2 <= n:
                slen = struct.unpack_from("<H", rec, kpos + len(pat))[0]
                vstart = kpos + len(pat) + 2
                if 1 <= slen <= 512 and vstart + slen <= n:
                    props[key_name] = rec[vstart : vstart + slen].rstrip(b"\x00").decode("cp1252", errors="replace")
    return props


def _parse_icq2000_msg_record(rec: bytes) -> _IcqEvent | None:
    if len(rec) < 52 or rec[8:24] not in _ICQ2000_MSG_GUIDS:
        return None
    ver, _flags, rtype, ruin, tlen = struct.unpack_from("<HIHIH", rec, 24)
    if rtype not in _VALID_EVENT_RTYPES or tlen < 1 or tlen > 65000:
        return None
    if 38 + tlen + 14 > len(rec):
        return None
    tail = rec[38 + tlen :]
    _t_stat, direction, ver2, ts = struct.unpack_from("<IIHI", tail, 0)
    if ver2 != ver:
        return None
    timestamp = ts if _MIN_TS <= ts <= _MAX_TS else None
    filename = ""
    if rtype == 3 and len(tail) >= 16:
        fn_len = struct.unpack_from("<H", tail, 14)[0]
        if 1 <= fn_len <= 512 and 16 + fn_len <= len(tail):
            filename = _decode_cp1252(tail[16 : 16 + fn_len])
        elif len(tail) >= 21:
            fn_len_alt = struct.unpack_from("<H", tail, 19)[0]
            if 1 <= fn_len_alt <= 512 and 21 + fn_len_alt <= len(tail):
                filename = _decode_cp1252(tail[21 : 21 + fn_len_alt])

    return _IcqEvent(
        rtype=rtype,
        remote_uin=ruin,
        direction=direction,
        timestamp=timestamp,
        body_bytes=rec[38 : 38 + tlen],
        filename=filename,
    )


def _build_event_archive_result(
    *,
    extractor_name: str,
    path: Path,
    events: list[_IcqEvent],
    contacts: dict[int, _IcqProfile],
    owner: _IcqProfile | None,
    owner_uin_str: str,
    chat_prefix: str,
    db_kind_title: str,
    icq_db_kind: str,
    warning: str = "",
) -> ExtractionResult:
    owner_speaker = owner.short_speaker() if owner else "Me"

    grouped: dict[int, list[_IcqEvent]] = defaultdict(list)
    for ev in events:
        grouped[ev.remote_uin].append(ev)

    sub_items: list[ExtractedSubItem] = []
    all_dates: set[str] = set()
    contact_summaries: list[str] = []

    sorted_contacts = sorted(grouped.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    for ruin, ev_list in sorted_contacts:
        ev_list.sort(key=lambda e: (e.timestamp is None, e.timestamp or 0))
        prof = contacts.get(ruin) or _IcqProfile(uin=ruin)
        contact_display = prof.display_name()
        contact_speaker = prof.short_speaker()

        formatted_lines: list[tuple[str | None, str]] = []
        convo_dates: set[str] = set()
        sent_count = 0
        received_count = 0
        ev_types: set[str] = set()

        for ev in ev_list:
            ev_types.add(_RTYPE_LABELS.get(ev.rtype, f"type_{ev.rtype}"))
            if ev.direction == 0:
                received_count += 1
                speaker = contact_speaker
            else:
                sent_count += 1
                speaker = owner_speaker
            text = _format_event_text(ev)
            if not text:
                continue
            d_iso = ev.date_iso
            if d_iso:
                convo_dates.add(d_iso)
                all_dates.add(d_iso)
            formatted_lines.append((d_iso, f"[{ev.datetime_display}] {speaker}: {text}"))

        chunks = _chunk_conversation_lines(formatted_lines)
        sorted_convo_dates = sorted(convo_dates)
        sub_dates = [
            ExtractedDate(date_value=d, date_type="created", source="export")
            for d in sorted_convo_dates[:500]
        ]

        sub_tags: list[ExtractedTag] = [ExtractedTag(tag_type="category", value="ICQ", source="export")]
        seen_people: set[str] = set()
        for candidate in (prof.full_name, prof.nick, owner.full_name if owner else "", owner.nick if owner else ""):
            cleaned = candidate.strip()
            if cleaned and cleaned.lower() not in seen_people and len(cleaned) <= 100:
                seen_people.add(cleaned.lower())
                sub_tags.append(ExtractedTag(tag_type="person", value=cleaned, source="export"))

        date_range = [sorted_convo_dates[0], sorted_convo_dates[-1]] if sorted_convo_dates else []
        sub_items.append(
            ExtractedSubItem(
                sub_id=f"uin_{ruin}",
                title=f"{chat_prefix} — {contact_display} (UIN {ruin})",
                content_type="chat_log",
                source_platform="icq",
                suggested_domain="Communication",
                primary_date=sorted_convo_dates[0] if sorted_convo_dates else None,
                primary_date_type="created" if sorted_convo_dates else None,
                chunks=chunks,
                dates=sub_dates,
                tags=sub_tags,
                metadata={
                    "contact_uin": ruin,
                    "contact_nick": prof.nick,
                    "contact_name": prof.full_name,
                    "contact_email": prof.email,
                    "owner_uin": owner.uin if owner else None,
                    "owner_nick": owner.nick if owner else "",
                    "message_count": len(ev_list),
                    "sent_count": sent_count,
                    "received_count": received_count,
                    "date_range": date_range,
                    "event_types": sorted(ev_types),
                },
            )
        )
        span = f"{date_range[0]}..{date_range[1]}" if date_range else "undated"
        contact_summaries.append(f"- {contact_display} (UIN {ruin}): {len(ev_list)} events ({span})")

    sorted_all_dates = sorted(all_dates)
    parent_dates = [
        ExtractedDate(date_value=d, date_type="created", source="export")
        for d in sorted_all_dates[:500]
    ]

    owner_desc = owner.display_name() if owner else (f"UIN {owner_uin_str}" if owner_uin_str else path.stem)
    summary_lines = [
        f"ICQ Legacy Database: {path.name}",
        f"Account: {owner_desc}" + (f" (UIN {owner.uin})" if owner and owner.uin else ""),
        f"Total events: {len(events)} across {len(sub_items)} contacts",
    ]
    if sorted_all_dates:
        summary_lines.append(f"Date range: {sorted_all_dates[0]} to {sorted_all_dates[-1]}")
    if contact_summaries:
        summary_lines.append("")
        summary_lines.append("Contacts:")
        summary_lines.extend(contact_summaries[:100])

    parent_tags: list[ExtractedTag] = [ExtractedTag(tag_type="category", value="ICQ", source="export")]
    seen_parent_people: set[str] = set()
    for prof in list(contacts.values())[:25]:
        for cand in (prof.full_name, prof.nick):
            c = cand.strip()
            if c and c.lower() not in seen_parent_people and len(c) <= 100:
                seen_parent_people.add(c.lower())
                parent_tags.append(ExtractedTag(tag_type="person", value=c, source="export"))

    parent_title = f"{db_kind_title} — {owner_desc}"
    return ExtractionResult(
        extractor_name=extractor_name,
        extraction_status="ready",
        title=parent_title,
        mime_type="application/x-icq-db",
        content_type="chat_log",
        source_platform="icq",
        suggested_domain="Communication",
        primary_date=sorted_all_dates[0] if sorted_all_dates else None,
        primary_date_type="created" if sorted_all_dates else None,
        warning=warning,
        chunks=[ExtractedChunk(locator="ICQ Archive Summary", text="\n".join(summary_lines))],
        dates=parent_dates,
        tags=parent_tags,
        sub_items=sub_items,
        metadata={
            "file_type": ".dat",
            "icq_db_kind": icq_db_kind,
            "owner_uin": owner.uin if owner else None,
            "owner_nick": owner.nick if owner else "",
            "total_events": len(events),
            "contact_count": len(sub_items),
            "date_range": [sorted_all_dates[0], sorted_all_dates[-1]] if sorted_all_dates else [],
        },
    )


class IcqLegacyExtractor(BaseExtractor):
    """Extracts legacy binary ICQ 98a–2000b message histories, contacts, and .uin profiles."""

    name = "icq_legacy"
    priority = 23

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        ext = path.suffix.lower()
        if ext not in ICQ_EXTENSIONS:
            return False

        if ext == ".uin":
            return b"[ICQ User]" in sniff_bytes[:256]

        if ext == ".dat":
            if len(sniff_bytes) >= 12 and sniff_bytes[:12] == _ICQ2000_DAT_MAGIC:
                return True
            sm_match = _ICQ2000_SM_STEM_RE.match(path.stem)
            if sm_match and _is_icq2000_dat_file(path.parent / f"{sm_match.group(1)}.dat"):
                return True
            if len(sniff_bytes) >= 12:
                ver, rtype, _, rlen = struct.unpack_from("<HHIH", sniff_bytes, 0)
                if ver == _ICQ_VERSION_98 and rtype in _VALID_EVENT_RTYPES and 1 <= rlen <= 65000:
                    idx_sibling = path.with_suffix(".idx")
                    if idx_sibling.is_file():
                        try:
                            with idx_sibling.open("rb") as f:
                                if f.read(10) == _EVENT_IDX_MAGIC:
                                    return True
                        except OSError:
                            pass
                    if 10 + rlen + 10 <= len(sniff_bytes):
                        if struct.unpack_from("<H", sniff_bytes, 10 + rlen + 8)[0] == _ICQ_VERSION_98:
                            return True
                    if _EVENT_DAT_STEM_RE.match(path.stem):
                        return True
            if path.stem.isdigit() and _has_adjacent_icq_artifact(path, path.stem):
                return True
            return False

        if ext == ".idx":
            if _is_icq2000_idx_bytes(sniff_bytes):
                return True
            if len(sniff_bytes) >= 18 and sniff_bytes[:10] == _EVENT_IDX_MAGIC:
                if _EVENT_DAT_STEM_RE.match(path.stem) or path.with_suffix(".dat").is_file():
                    return True
            if _PHONEBOOK_STEM_RE.match(path.stem) and len(sniff_bytes) >= 12 and sniff_bytes[:2] == b"\x98\x00":
                return True
            if path.stem.isdigit() and _has_adjacent_icq_artifact(path, path.stem):
                return True
            return False

        if ext == ".msg":
            if sniff_bytes.startswith(_OLE2_MAGIC):
                return False
            if path.stem.isdigit() and len(sniff_bytes) >= 4 and _is_icq2000_dat_file(path.with_suffix(".dat")):
                count = struct.unpack_from("<I", sniff_bytes, 0)[0]
                try:
                    return path.stat().st_size == 4 + count * 16
                except OSError:
                    return False
            return False

        return False

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        ext = path.suffix.lower()
        if ext == ".uin":
            return self._extract_uin(path)
        if ext == ".dat":
            if _is_icq2000_dat_file(path):
                return self._extract_icq2000_dat(path)
            if _ICQ2000_SM_STEM_RE.match(path.stem):
                return self._extract_icq2000_settings(path)
            if path.stem.isdigit():
                return self._extract_obfuscated_contact_db(path)
            return self._extract_event_dat(path)
        if ext == ".idx":
            try:
                head = path.read_bytes()[:24]
            except OSError:
                head = b""
            if _is_icq2000_idx_bytes(head):
                return self._extract_icq2000_idx(path)
            if _PHONEBOOK_STEM_RE.match(path.stem):
                return self._extract_phonebook_idx(path)
            if path.stem.isdigit():
                return self._extract_obfuscated_contact_db(path)
            return self._extract_event_idx(path)
        if ext == ".msg":
            return self._extract_icq2000_msg_cache(path)
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="unsupported",
            content_type="other",
            source_platform="icq",
        )

    def _extract_uin(self, path: Path) -> ExtractionResult:
        profile = _parse_uin_file(path)
        if profile is None:
            return ExtractionResult(
                extractor_name=self.name,
                extraction_status="failed",
                mime_type="text/plain",
                content_type="note",
                source_platform="icq",
                suggested_domain="Communication",
                warning="Could not parse ICQ .uin profile INI.",
            )
        title = f"ICQ Profile — {profile.display_name()} (UIN {profile.uin})"
        lines = [f"UIN: {profile.uin}"]
        if profile.nick:
            lines.append(f"Nickname: {profile.nick}")
        if profile.full_name:
            lines.append(f"Name: {profile.full_name}")
        if profile.email:
            lines.append(f"Email: {profile.email}")

        tags: list[ExtractedTag] = [ExtractedTag(tag_type="category", value="ICQ", source="export")]
        for val in {v for v in (profile.nick, profile.full_name) if v}:
            tags.append(ExtractedTag(tag_type="person", value=val, source="export"))

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=title,
            mime_type="text/plain",
            content_type="note",
            source_platform="icq",
            suggested_domain="Communication",
            chunks=[ExtractedChunk(locator="ICQ Profile", text="\n".join(lines))],
            tags=tags,
            metadata={
                "file_type": ".uin",
                "owner_uin": profile.uin,
                "owner_nick": profile.nick,
                "owner_name": profile.full_name,
                "owner_email": profile.email,
            },
        )

    def _load_sibling_msg_contacts(self, owner_uin_str: str, base_dir: Path) -> tuple[dict[int, _IcqProfile], _IcqProfile | None]:
        contacts: dict[int, _IcqProfile] = {}
        owner_uin = int(owner_uin_str) if owner_uin_str.isdigit() else 0
        uin_path = _find_owner_uin_path(base_dir / f"{owner_uin_str}msg.dat", owner_uin_str)
        owner = _parse_uin_file(uin_path) if uin_path else (_IcqProfile(uin=owner_uin) if owner_uin else None)
        msg_dat = base_dir / f"{owner_uin_str}msg.dat"
        if msg_dat.is_file():
            events, _ = _load_events_from_dat(msg_dat)
            _extract_profiles_from_events(events, contacts, owner)
        return contacts, owner

    def _extract_event_dat(self, path: Path) -> ExtractionResult:
        m = _EVENT_DAT_STEM_RE.match(path.stem)
        owner_uin_str = m.group(1) if m else ""
        kind = (m.group(2).lower() if m else "msg")
        prefix_map = {"msg": "ICQ Chat", "his": "ICQ Saved History", "snd": "ICQ Outbox"}
        chat_prefix = prefix_map.get(kind, "ICQ Chat")

        events, used_fallback = _load_events_from_dat(path)
        owner_uin = int(owner_uin_str) if owner_uin_str.isdigit() else 0
        uin_path = _find_owner_uin_path(path, owner_uin_str) if owner_uin_str else None
        owner = _parse_uin_file(uin_path) if uin_path else (_IcqProfile(uin=owner_uin) if owner_uin else None)

        contacts: dict[int, _IcqProfile] = {}
        if kind in ("his", "snd") and owner_uin_str:
            sibling_contacts, sibling_owner = self._load_sibling_msg_contacts(owner_uin_str, path.parent)
            contacts.update(sibling_contacts)
            if owner is None:
                owner = sibling_owner
            elif sibling_owner is not None:
                owner.merge(
                    nick=sibling_owner.nick,
                    first_name=sibling_owner.first_name,
                    last_name=sibling_owner.last_name,
                    email=sibling_owner.email,
                )

        _extract_profiles_from_events(events, contacts, owner)
        db_kind_title = {"msg": "ICQ Message Archive", "his": "ICQ Saved History", "snd": "ICQ Outbox"}.get(kind, "ICQ Archive")
        warning = "Paired .idx missing or invalid; parsed via sequential .dat scan." if used_fallback else ""
        return _build_event_archive_result(
            extractor_name=self.name,
            path=path,
            events=events,
            contacts=contacts,
            owner=owner,
            owner_uin_str=owner_uin_str,
            chat_prefix=chat_prefix,
            db_kind_title=db_kind_title,
            icq_db_kind=kind,
            warning=warning,
        )

    def _extract_icq2000_dat(self, path: Path) -> ExtractionResult:
        m = _ICQ2000_DAT_STEM_RE.match(path.stem)
        owner_uin_str = m.group(1) if m else ""
        owner_uin = int(owner_uin_str) if owner_uin_str.isdigit() else 0
        uin_path = _find_owner_uin_path(path, owner_uin_str) if owner_uin_str else None
        owner = _parse_uin_file(uin_path) if uin_path else (_IcqProfile(uin=owner_uin) if owner_uin else None)

        dat = path.read_bytes()
        idx_path = path.with_suffix(".idx")
        idx_entries = _walk_icq2000_idx(idx_path, len(dat)) if idx_path.is_file() else None
        used_fallback = idx_entries is None

        if idx_entries is not None:
            raw_records: list[bytes] = []
            for _, dpos in sorted(idx_entries.items()):
                if dpos + 4 > len(dat):
                    continue
                rlen = struct.unpack_from("<I", dat, dpos)[0]
                if 24 <= rlen <= 500_000 and dpos + 4 + rlen <= len(dat):
                    raw_records.append(dat[dpos + 4 : dpos + 4 + rlen])
        else:
            raw_records = _scan_icq2000_dat_fallback(dat)

        contacts: dict[int, _IcqProfile] = {}
        events: list[_IcqEvent] = []
        for rec in raw_records:
            guid = rec[8:24]
            if guid == _ICQ2000_USER_GUID:
                props = _parse_icq2000_resu_props(rec)
                ruin = props.get("UIN")
                if isinstance(ruin, int) and ruin > 0:
                    prof = contacts.setdefault(ruin, _IcqProfile(uin=ruin))
                    prof.merge(
                        nick=str(props.get("NickName") or "").strip(),
                        first_name=str(props.get("FirstName") or "").strip(),
                        last_name=str(props.get("LastName") or "").strip(),
                        email=str(props.get("PrimaryEmail") or "").strip(),
                    )
            elif guid == _ICQ2000_OWNER_GUID and owner is not None:
                props = _parse_icq2000_resu_props(rec)
                owner.merge(
                    nick=str(props.get("NickName") or "").strip(),
                    first_name=str(props.get("FirstName") or "").strip(),
                    last_name=str(props.get("LastName") or "").strip(),
                    email=str(props.get("PrimaryEmail") or "").strip(),
                )
            elif guid in _ICQ2000_MSG_GUIDS:
                ev = _parse_icq2000_msg_record(rec)
                if ev is not None:
                    events.append(ev)

        if not events:
            return ExtractionResult(
                extractor_name=self.name,
                extraction_status="metadata_only",
                title=f"ICQ 2000b Database — {path.stem}",
                mime_type="application/x-icq-db",
                content_type="chat_log",
                source_platform="icq",
                suggested_domain="Communication",
                warning="Empty or temporary ICQ 99b/2000b database (0 messages).",
                tags=[ExtractedTag(tag_type="category", value="ICQ", source="export")],
                metadata={
                    "file_type": ".dat",
                    "icq_db_kind": "2000b_empty",
                    "owner_uin": owner.uin if owner else None,
                    "total_events": 0,
                },
            )

        _extract_profiles_from_events(events, contacts, owner)
        warning = "Paired .idx missing or invalid; parsed via sequential .dat GUID scan." if used_fallback else ""
        return _build_event_archive_result(
            extractor_name=self.name,
            path=path,
            events=events,
            contacts=contacts,
            owner=owner,
            owner_uin_str=owner_uin_str,
            chat_prefix="ICQ Chat",
            db_kind_title="ICQ 2000b Archive",
            icq_db_kind="2000b_dat",
            warning=warning,
        )

    def _extract_icq2000_idx(self, path: Path) -> ExtractionResult:
        dat_path = path.with_suffix(".dat")
        dat_len = dat_path.stat().st_size if dat_path.is_file() else 0
        entries = _walk_icq2000_idx(path, dat_len) if dat_len > 0 else None
        pointer_count = len(entries) if entries is not None else 0
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="metadata_only",
            title=f"ICQ 2000b Index — {path.stem}",
            mime_type="application/x-icq-idx",
            content_type="chat_log",
            source_platform="icq",
            suggested_domain="Communication",
            warning=f"Companion ICQ 99b/2000b index ({pointer_count} records); messages and contacts are indexed from {dat_path.name}.",
            tags=[ExtractedTag(tag_type="category", value="ICQ", source="export")],
            metadata={
                "file_type": ".idx",
                "icq_db_kind": "2000b_index",
                "pointer_count": pointer_count,
                "paired_dat_exists": dat_path.is_file(),
                "paired_dat_size": dat_len,
            },
        )

    def _extract_icq2000_msg_cache(self, path: Path) -> ExtractionResult:
        raw = path.read_bytes()
        contact_count = struct.unpack_from("<I", raw, 0)[0] if len(raw) >= 4 else 0
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="metadata_only",
            title=f"ICQ Unread/Message Cache — UIN {path.stem}",
            mime_type="application/x-icq-msg",
            content_type="chat_log",
            source_platform="icq",
            suggested_domain="Communication",
            warning=f"Companion ICQ 99b/2000b unread message lookup table ({contact_count} contact entries); messages are indexed from {path.stem}.dat.",
            tags=[ExtractedTag(tag_type="category", value="ICQ", source="export")],
            metadata={
                "file_type": ".msg",
                "icq_db_kind": "2000b_msg_cache",
                "owner_uin": int(path.stem) if path.stem.isdigit() else None,
                "contact_count": contact_count,
            },
        )

    def _extract_icq2000_settings(self, path: Path) -> ExtractionResult:
        m = _ICQ2000_SM_STEM_RE.match(path.stem)
        owner_uin = int(m.group(1)) if m else None
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="metadata_only",
            title=f"ICQ Settings — UIN {owner_uin or path.stem}",
            mime_type="application/x-icq-db",
            content_type="note",
            source_platform="icq",
            suggested_domain="Communication",
            warning=f"Companion ICQ 99b/2000b client settings file ({path.name}); messages and contacts are indexed from {owner_uin or path.stem}.dat.",
            tags=[ExtractedTag(tag_type="category", value="ICQ", source="export")],
            metadata={
                "file_type": ".dat",
                "icq_db_kind": "2000b_settings",
                "owner_uin": owner_uin,
            },
        )

    def _extract_phonebook_idx(self, path: Path) -> ExtractionResult:
        m = _PHONEBOOK_STEM_RE.match(path.stem)
        owner_uin_str = m.group(1) if m else ""
        uins = _parse_phonebook_idx(path)
        contacts, owner = self._load_sibling_msg_contacts(owner_uin_str, path.parent) if owner_uin_str else ({}, None)

        lines = [f"ICQ Contact UIN Directory ({len(uins)} entries)"]
        tags: list[ExtractedTag] = [ExtractedTag(tag_type="category", value="ICQ", source="export")]
        seen_people: set[str] = set()
        for uin in uins:
            prof = contacts.get(uin)
            if prof:
                email_part = f" <{prof.email}>" if prof.email else ""
                lines.append(f"- {prof.display_name()} (UIN {uin}){email_part}")
                for cand in (prof.full_name, prof.nick):
                    c = cand.strip()
                    if c and c.lower() not in seen_people and len(c) <= 100:
                        seen_people.add(c.lower())
                        tags.append(ExtractedTag(tag_type="person", value=c, source="export"))
            else:
                lines.append(f"- UIN {uin}")

        owner_desc = owner.display_name() if owner else (f"UIN {owner_uin_str}" if owner_uin_str else path.stem)
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"ICQ Phonebook Index — {owner_desc}",
            mime_type="application/x-icq-idx",
            content_type="note",
            source_platform="icq",
            suggested_domain="Communication",
            chunks=[ExtractedChunk(locator="ICQ Phonebook UINs", text="\n".join(lines))],
            tags=tags,
            metadata={
                "file_type": ".idx",
                "icq_db_kind": "phonebook",
                "owner_uin": owner.uin if owner else (int(owner_uin_str) if owner_uin_str.isdigit() else None),
                "uins": uins,
                "contact_count": len(uins),
            },
        )

    def _extract_event_idx(self, path: Path) -> ExtractionResult:
        dat_path = path.with_suffix(".dat")
        dat_len = dat_path.stat().st_size if dat_path.is_file() else 0
        raw_idx = path.read_bytes()
        pointer_count = max(0, (len(raw_idx) - 10) // 8 - 1) if len(raw_idx) >= 18 else 0
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="metadata_only",
            title=f"ICQ Index — {path.stem}",
            mime_type="application/x-icq-idx",
            content_type="chat_log",
            source_platform="icq",
            suggested_domain="Communication",
            warning=f"Companion ICQ binary offset index ({pointer_count} pointers); messages are indexed from {dat_path.name}.",
            tags=[ExtractedTag(tag_type="category", value="ICQ", source="export")],
            metadata={
                "file_type": ".idx",
                "icq_db_kind": "event_index",
                "pointer_count": pointer_count,
                "paired_dat_exists": dat_path.is_file(),
                "paired_dat_size": dat_len,
            },
        )

    def _extract_obfuscated_contact_db(self, path: Path) -> ExtractionResult:
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="metadata_only",
            title=f"ICQ Contact Database — UIN {path.stem}",
            mime_type="application/x-icq-db",
            content_type="note",
            source_platform="icq",
            suggested_domain="Communication",
            warning=f"Obfuscated ICQ 98a contact/settings database ({path.name}); resolved contacts and messages are indexed from {path.stem}msg.dat.",
            tags=[ExtractedTag(tag_type="category", value="ICQ", source="export")],
            metadata={
                "file_type": path.suffix.lower(),
                "icq_db_kind": "obfuscated_contact_db",
                "owner_uin": int(path.stem) if path.stem.isdigit() else None,
            },
        )
