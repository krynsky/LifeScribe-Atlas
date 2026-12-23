"""Tests for legacy binary ICQ 98a/99a (.dat/.idx/.uin) extractor, auto-upgrade on re-scan, and sources facet."""

from __future__ import annotations

import struct
from pathlib import Path

from fastapi.testclient import TestClient
from lifescribe.api.app import create_app
from lifescribe.config import resolve_storage_config
from lifescribe.db.connection import Database
from lifescribe.db.repositories.items import ItemsRepository
from lifescribe.db.repositories.sources import SourcesRepository
from lifescribe.extractors.icq_legacy import IcqLegacyExtractor
from lifescribe.extractors.registry import (
    ExtractorRegistry,
    UnsupportedInventoryExtractor,
    get_capabilities,
)
from lifescribe.ingest.scanner import ScanManager


def _pack_icq_record(
    *,
    rtype: int,
    ruin: int,
    body: bytes,
    direction: int,
    ts: int,
    filename: bytes = b"",
) -> bytes:
    """Build a synthetic ICQ 98a binary event record matching real Mirabilis layout."""
    body_nul = body + b"\x00"
    header = struct.pack("<HHIH", 0x0098, rtype, ruin, len(body_nul))
    if rtype == 3 and filename:
        fn_nul = filename + b"\x00"
        tail = (
            struct.pack("<IIHI", 0, direction, 0x0098, ts)
            + b"\x00" * 5
            + struct.pack("<H", len(fn_nul))
            + fn_nul
            + b"\x00" * 8
        )
    else:
        tail = struct.pack("<IIHI", 0, direction, 0x0098, ts) + b"\x00" * 9
    return header + body_nul + tail


def _write_icq_pair(
    dat_path: Path,
    records: list[tuple[int, int, bytes, int, int, bytes]],
    *,
    idx_uin_override: int | None = None,
) -> None:
    dat_chunks: list[bytes] = []
    idx_entries: list[tuple[int, int]] = []
    offset = 0
    for rtype, ruin, body, direction, ts, filename in records:
        rec = _pack_icq_record(
            rtype=rtype,
            ruin=ruin,
            body=body,
            direction=direction,
            ts=ts,
            filename=filename,
        )
        idx_uin = idx_uin_override if idx_uin_override is not None else ruin
        idx_entries.append((idx_uin, offset))
        dat_chunks.append(rec)
        offset += len(rec)
    idx_entries.append((0, offset))

    dat_path.write_bytes(b"".join(dat_chunks))
    idx_bytes = bytearray(b"\x98\x00" + b"\x00" * 8)
    for uin, pos in idx_entries:
        idx_bytes.extend(struct.pack("<II", uin, pos))
    dat_path.with_suffix(".idx").write_bytes(bytes(idx_bytes))


def _build_synthetic_icq_dir(base: Path) -> Path:
    db_dir = base / "DB"
    uin_dir = base / "UIN"
    db_dir.mkdir(parents=True, exist_ok=True)
    uin_dir.mkdir(parents=True, exist_ok=True)

    (uin_dir / "2063396.uin").write_text(
        "[ICQ User]\r\nUIN=2063396\r\nEmail=mark@example.com\r\nNickName=Paxil\r\nFirstName=Mark\r\nLastName=Krynsky\r\n",
        encoding="cp1252",
    )

    msg_records = [
        # System welcome message (rtype=9)
        (
            9,
            1,
            b"ICQ Server\xfe\xfe\xfeicq_admin@mirabilis.com\xfe3\xfeWelcome to ICQ!",
            0,
            885003192,
            b"",
        ),
        # Contact 2858472: incoming added-to-contact-list with full name (rtype=12)
        (
            12,
            2858472,
            b"neurobound\xfeJeremy\xfeButtell\xfeneuro@example.com\xfe0",
            0,
            885010000,
            b"",
        ),
        # Later sparse incoming rtype=6 for same UIN should NOT overwrite first/last name
        (
            6,
            2858472,
            b"neurobound\xfe\xfe\xfe\xfe1\xfePlease authorize",
            0,
            885010500,
            b"",
        ),
        # Plain message received & sent (rtype=1)
        (1, 2858472, b"Hey Mark, how goes it?", 0, 885013309, b""),
        (1, 2858472, b"Doing great, testing ICQ98a!", 1, 885013434, b""),
        # URL share (rtype=4)
        (4, 2858472, b"Cool retro site\xfehttp://example.com/retro", 0, 885013500, b""),
        # File transfer (rtype=3)
        (
            3,
            2858472,
            b"Sending the notes doc",
            1,
            885013600,
            b"jeremy_notes.rtf",
        ),
        # Second contact 924046: auth granted & message
        (8, 924046, b"", 0, 885020000, b""),
        (1, 924046, b"Meet at coffee shop tomorrow?", 0, 885020100, b""),
    ]
    _write_icq_pair(db_dir / "2063396msg.dat", msg_records)

    # Saved history uses 0xFFFFFFFF in idx_uin
    his_records = [
        (1, 2858472, b"Saved history message from Jeremy", 0, 929180340, b""),
    ]
    _write_icq_pair(db_dir / "2063396his.dat", his_records, idx_uin_override=0xFFFFFFFF)

    # Outbox uses 0xFFFFFFFF in idx_uin
    snd_records = [
        (1, 924046, b"Queued outgoing reply", 3, 886952462, b""),
    ]
    _write_icq_pair(db_dir / "2063396snd.dat", snd_records, idx_uin_override=0xFFFFFFFF)

    # Phonebook ph.idx
    ph_bytes = bytearray(b"\x98\x00\xef\xd8\xff\xff\x01\x00\x00\x00\x1c\x00")
    for uin in (2858472, 924046):
        ph_bytes.extend(struct.pack("<HI", 0x0098, uin) + b"\x00" * 6)
    (db_dir / "2063396ph.idx").write_bytes(bytes(ph_bytes))

    # Obfuscated contact DB pair
    (db_dir / "2063396.dat").write_bytes(b"\x4e\xe6\x49\x5b" * 16)
    (db_dir / "2063396.idx").write_bytes(b"\x98\x00\x9c\x1b" * 8)
    return base


def test_icq_legacy_extractor_formats_and_non_icq_rejection(tmp_path: Path) -> None:
    icq_root = _build_synthetic_icq_dir(tmp_path / "ICQ-98a")
    ext = IcqLegacyExtractor()

    # Registry & capabilities registration
    caps = get_capabilities()
    assert "icq_legacy" in caps["extractors"]
    for suffix in (".dat", ".idx", ".uin"):
        assert suffix in caps["supported_extensions"]

    # 1. UIN profile
    uin_path = icq_root / "UIN" / "2063396.uin"
    uin_res = ext.extract(uin_path)
    assert uin_res.extraction_status == "ready"
    assert uin_res.source_platform == "icq"
    assert "Paxil" in (uin_res.title or "")
    assert "Mark Krynsky" in uin_res.chunks[0].text

    # 2. Event msg.dat with .idx
    msg_path = icq_root / "DB" / "2063396msg.dat"
    msg_res = ext.extract(msg_path)
    assert msg_res.extraction_status == "ready"
    assert msg_res.source_platform == "icq"
    assert msg_res.suggested_domain == "Communication"
    assert len(msg_res.sub_items) == 3  # 2858472, 924046, 1

    by_sub = {s.sub_id: s for s in msg_res.sub_items}
    jeremy = by_sub["uin_2858472"]
    assert "Jeremy Buttell (neurobound)" in jeremy.title
    assert jeremy.metadata["contact_name"] == "Jeremy Buttell"  # preserved across sparse rtype=6
    assert jeremy.metadata["sent_count"] == 2
    assert jeremy.metadata["received_count"] == 4
    joined = "\n".join(c.text for c in jeremy.chunks)
    assert "Hey Mark, how goes it?" in joined
    assert "Paxil: Doing great, testing ICQ98a!" in joined
    assert "[URL] Cool retro site — http://example.com/retro" in joined
    assert "[File Transfer: jeremy_notes.rtf] Sending the notes doc" in joined

    # 3. Saved history & outbox (read remote_uin from .dat even when .idx has 0xFFFFFFFF, and resolve name from msg.dat)
    his_res = ext.extract(icq_root / "DB" / "2063396his.dat")
    assert his_res.extraction_status == "ready"
    assert len(his_res.sub_items) == 1
    assert "Jeremy Buttell" in his_res.sub_items[0].title

    snd_res = ext.extract(icq_root / "DB" / "2063396snd.dat")
    assert snd_res.extraction_status == "ready"
    assert snd_res.sub_items[0].sub_id == "uin_924046"
    assert "Queued outgoing reply" in snd_res.sub_items[0].chunks[0].text

    # 4. Phonebook ph.idx
    ph_res = ext.extract(icq_root / "DB" / "2063396ph.idx")
    assert ph_res.extraction_status == "ready"
    assert "Jeremy Buttell" in ph_res.chunks[0].text
    assert "UIN 924046" in ph_res.chunks[0].text

    # 5. Companion .idx & obfuscated contact DB
    idx_res = ext.extract(icq_root / "DB" / "2063396msg.idx")
    assert idx_res.extraction_status == "metadata_only"
    assert idx_res.metadata["pointer_count"] == 9
    obf_res = ext.extract(icq_root / "DB" / "2063396.dat")
    assert obf_res.extraction_status == "metadata_only"

    # 6. Sequential fallback when .idx is missing
    (icq_root / "DB" / "2063396msg.idx").unlink()
    fallback_res = ext.extract(msg_path)
    assert fallback_res.extraction_status == "ready"
    assert fallback_res.metadata["total_events"] == 9
    assert "sequential .dat scan" in fallback_res.warning

    # 7. Strict rejection of unrelated non-ICQ .dat / .idx files
    other_dir = tmp_path / "other"
    other_dir.mkdir()
    random_dat = other_dir / "12345.dat"
    random_dat.write_bytes(b"NOT_ICQ_BINARY_PAYLOAD" * 8)
    random_idx = other_dir / "12345.idx"
    random_idx.write_bytes(b"\x00\x01\x02\x03" * 8)
    assert ext.can_handle(random_dat, random_dat.read_bytes()) is False
    assert ext.can_handle(random_idx, random_idx.read_bytes()) is False


def test_icq_rescan_auto_upgrade_and_sources_facet_api(tmp_path: Path) -> None:
    icq_root = _build_synthetic_icq_dir(tmp_path / "ICQ-98a")
    storage = resolve_storage_config(explicit_data_dir=tmp_path / "data")
    db = Database(storage.db_path)

    sources_repo = SourcesRepository(db)
    items_repo = ItemsRepository(db)
    src = sources_repo.create(
        name="ICQ-98a",
        root_path=str(icq_root),
        default_domain="Communication",
        watch_enabled=False,
    )

    # First scan with only UnsupportedInventoryExtractor -> all items are 'unsupported'
    old_registry = ExtractorRegistry(extractors=[UnsupportedInventoryExtractor()])
    scanner_old = ScanManager(storage=storage, db=db, registry=old_registry)
    try:
        scanner_old.scan_source_sync(src["id"])
        before = items_repo.search_items(source_id=src["id"], limit=50)
        assert before["total"] == 10
        assert all(it["extraction_status"] == "unsupported" for it in before["items"])
    finally:
        scanner_old.close()

    # Re-scan unchanged files with default ExtractorRegistry -> automatically upgrades!
    scanner_new = ScanManager(storage=storage, db=db)
    try:
        job = scanner_new.scan_source_sync(src["id"])
        stats = job["payload"]
        assert stats["updated"] == 10
        assert stats["sub_items"] == 5  # 3 from msg.dat + 1 from his.dat + 1 from snd.dat
    finally:
        scanner_new.close()

    # Verify via FastAPI TestClient: FTS5 search, source_id filtering, and sources facet
    app = create_app(data_dir=storage.data_dir, enable_watcher=False)
    with TestClient(app) as client:
        facets_resp = client.get("/api/items/facets")
        assert facets_resp.status_code == 200
        facets = facets_resp.json()
        assert any(s["value"] == src["id"] and s["label"] == "ICQ-98a" and s["count"] == 15 for s in facets["sources"])

        search_resp = client.get("/api/items", params={"q": "jeremy_notes", "source_id": src["id"]})
        assert search_resp.status_code == 200
        data = search_resp.json()
        assert data["total"] == 1
        assert "Jeremy Buttell" in data["items"][0]["title"]
        assert data["items"][0]["source_platform"] == "icq"

        sources_resp = client.get("/api/sources")
        assert sources_resp.status_code == 200
        sources_list = sources_resp.json()
        icq_src = next(s for s in sources_list if s["id"] == src["id"])
        assert icq_src["item_count"] == 10
        assert icq_src["child_count"] == 5
        assert icq_src["total_bytes"] > 0
        assert icq_src["total_words"] > 0
        assert icq_src["date_min"] == "1998-01-17"
        assert icq_src["date_max"] == "1999-06-12"
        assert sum(icq_src["extraction_statuses"].values()) == 15
        assert icq_src["extraction_statuses"].get("ready", 0) > 0
        assert icq_src["extraction_statuses"].get("metadata_only", 0) > 0
        ct_map = {c["content_type"]: c["count"] for c in icq_src["content_types"]}
        assert "chat_log" in ct_map
        assert "note" in ct_map
        assert icq_src["people_count"] > 0


def test_sources_summary_includes_location_dates_and_ignores_malformed_dates(tmp_path: Path) -> None:
    loc_dir = tmp_path / "loc_src"
    loc_dir.mkdir()
    (loc_dir / "note.txt").write_text("Trip notes", encoding="utf-8")

    storage = resolve_storage_config(explicit_data_dir=tmp_path / "data")
    db = Database(storage.db_path)
    sources_repo = SourcesRepository(db)
    items_repo = ItemsRepository(db)

    src = sources_repo.create(
        name="Location Span",
        root_path=str(loc_dir),
        default_domain="Location",
        watch_enabled=False,
    )
    items_repo.upsert_scanned_item(
        existing_item_id=None,
        source_id=src["id"],
        parent_item_id=None,
        content_hash="hash_loc_1",
        sidecar_hash="",
        canonical_path=str(loc_dir / "note.txt"),
        title="note",
        extension=".txt",
        mime_type="text/plain",
        file_size=512,
        file_mtime=1700000000.0,
        file_dev=None,
        file_ino=None,
        media_fingerprint="",
        extraction_status="ready",
        extractor_name="text_office",
        warning="",
        domain="Location",
        domain_source="folder_rule",
        content_type="location_history",
        source_platform="google_timeline",
        privacy_label="private",
        primary_date="2015-05-01",
        primary_date_type="document_date",
        word_count=2,
        duration_seconds=None,
        metadata={},
        dates=[
            {"date_value": "9999-99-99", "date_type": "document_date", "source": "export"},
            {"date_value": "2014-03-10", "date_type": "created", "source": "export"},
        ],
        locations=[
            {
                "latitude": 34.05,
                "longitude": -118.24,
                "country": "United States",
                "city": "Los Angeles",
                "visited_at": "2012-04-19T10:00:00Z",
                "source": "google_timeline",
                "verified": True,
            },
            {
                "latitude": 48.85,
                "longitude": 2.35,
                "country": "France",
                "city": "Paris",
                "visited_at": "2026-12-07T18:30:00Z",
                "source": "google_timeline",
                "verified": True,
            },
        ],
        tags=[],
        chunks=[{"locator": "Line 1", "text": "Trip notes"}],
        track_points=[],
    )

    listed = sources_repo.list_sources()
    row = next(s for s in listed if s["id"] == src["id"])
    assert row["date_min"] == "2012-04-19"
    assert row["date_max"] == "2026-12-07"
    assert row["location_count"] == 2
    assert row["city_count"] == 2
    assert row["country_count"] == 2
    assert row["total_bytes"] == 512
    assert row["total_words"] == 2


def _pack_icq2000_resu_user(
    *,
    uin: int,
    nick: str,
    first_name: str,
    last_name: str,
    email: str,
) -> bytes:
    guid = bytes.fromhex("e523a3dbdfb8d1118a6500600871a391")
    props_list: list[bytes] = []

    def _str_prop(k: str, v: str) -> bytes:
        kb = k.encode("ascii") + b"\x00"
        vb = v.encode("cp1252") + b"\x00"
        return struct.pack("<H", len(kb)) + kb + b"\x6b" + struct.pack("<H", len(vb)) + vb

    def _u32_prop(k: str, v: int) -> bytes:
        kb = k.encode("ascii") + b"\x00"
        return struct.pack("<H", len(kb)) + kb + b"\x69" + struct.pack("<I", v)

    props_list.append(_str_prop("FirstName", first_name))
    props_list.append(_str_prop("LastName", last_name))
    props_list.append(_str_prop("NickName", nick))
    props_list.append(_str_prop("PrimaryEmail", email))
    props_list.append(_u32_prop("UIN", uin))

    body = (
        struct.pack("<H", 0x012D)
        + b"RESU"
        + b"\x05\x00\x00\x00\x00\x00\x00\x00"
        + struct.pack("<HI", 0x012D, 1)  # wrapper block count
        + struct.pack("<HI", 0x012D, len(props_list))
        + b"".join(props_list)
    )
    return struct.pack("<II", 0, 7409) + guid + body


def _pack_icq2000_msg(
    *,
    guid_hex: str,
    ver: int,
    rtype: int,
    ruin: int,
    body: bytes,
    direction: int,
    ts: int,
    ver2: int | None = None,
    filename: bytes = b"",
) -> bytes:
    guid = bytes.fromhex(guid_hex)
    body_nul = body + b"\x00"
    hdr = struct.pack("<HIHIH", ver, 4 if direction else 5, rtype, ruin, len(body_nul))
    actual_ver2 = ver if ver2 is None else ver2
    tail = struct.pack("<IIHI", 0, direction, actual_ver2, ts)
    if rtype == 3 and filename:
        fn_nul = filename + b"\x00"
        tail += struct.pack("<H", len(fn_nul)) + fn_nul + b"\x00" * 4
    else:
        tail += b"\x00" * 8
    return struct.pack("<II", 0, 100) + guid + hdr + body_nul + tail


def _write_icq2000_db(dat_path: Path, records: list[bytes]) -> None:
    dat_buf = bytearray(b"\x04\x00\x00\x00\x08\x00\x00\x00\xc9\x00\x00\x00" + b"\x00" * 100)
    offsets: list[int] = []
    for rec in records:
        offsets.append(len(dat_buf))
        dat_buf.extend(struct.pack("<I", len(rec)))
        dat_buf.extend(rec)
    dat_path.write_bytes(bytes(dat_buf))

    # Build 20-byte IDX header + padding up to offset 225, then linked list of (-2, entry_num, next_off, prev_off, dat_pos)
    idx_buf = bytearray(b"\x04\x00\x00\x00\x14\x00\x00\x00\x08\x00\x00\x00\x00\x00\x00\x00\x12\x00\x00\x00\xc9\x00\x00\x00")
    idx_buf.extend(b"\x00" * (225 - len(idx_buf)))
    base_off = 225
    if not offsets:
        # Empty sentinel entry like 2063396tmp.idx
        idx_buf.extend(struct.pack("<5i", -2, 0, -1, -1, 112))
    else:
        for i, dpos in enumerate(offsets):
            nxt = base_off + (i + 1) * 20 if i + 1 < len(offsets) else -1
            prev = base_off + (i - 1) * 20 if i > 0 else -1
            idx_buf.extend(struct.pack("<5i", -2, 2000 + i, nxt, prev, dpos))
    dat_path.with_suffix(".idx").write_bytes(bytes(idx_buf))


def _build_synthetic_icq2000_dir(base: Path) -> Path:
    base.mkdir(parents=True, exist_ok=True)
    records = [
        _pack_icq2000_resu_user(
            uin=7181089,
            nick="Hi-Fi",
            first_name="Kevin",
            last_name="Deselms",
            email="kevin@example.com",
        ),
        _pack_icq2000_resu_user(
            uin=2316920,
            nick="Brandon",
            first_name="Brandon",
            last_name="Justice",
            email="brandon@example.com",
        ),
        # 99b/2000a message (e0...)
        _pack_icq2000_msg(
            guid_hex="e023a3dbdfb8d1118a6500600871a391",
            ver=0x0078,
            rtype=1,
            ruin=7181089,
            body=b"Adserver is working now!",
            direction=0,
            ts=868520040,  # 1997-07-10
        ),
        # 2000b message (503bc15c...)
        _pack_icq2000_msg(
            guid_hex="503bc15c5c95d3118dd700104b06462e",
            ver=0x01AD,
            rtype=1,
            ruin=7181089,
            body=b"Yes... using ICQ 2000b capabilities",
            direction=1,
            ts=958812060,  # 2000-05-20
        ),
        # File transfer (e2...)
        _pack_icq2000_msg(
            guid_hex="e223a3dbdfb8d1118a6500600871a391",
            ver=0x0078,
            rtype=3,
            ruin=2316920,
            body=b"Here is the draft doc",
            direction=0,
            ts=870837480,  # 1997-08-06
            filename=b"Internet Plan w60.doc",
        ),
        # 2000b URL (a0c00c2f...)
        _pack_icq2000_msg(
            guid_hex="a0c00c2f5c95d3118dd700104b06462e",
            ver=0x01AF,
            rtype=4,
            ruin=2316920,
            body=b"FOXSports\xfehttp://foxsports.example.com",
            direction=0,
            ts=962334240,  # 2000-06-30
        ),
        # SMS (rtype=29) & Birthday reminder (rtype=30)
        _pack_icq2000_msg(
            guid_hex="503bc15c5c95d3118dd700104b06462e",
            ver=0x01CF,
            rtype=29,
            ruin=2316920,
            body=b"Texting via ICQ SMS",
            direction=1,
            ts=990000000,  # 2001-05-16
        ),
        _pack_icq2000_msg(
            guid_hex="e023a3dbdfb8d1118a6500600871a391",
            ver=0x01CF,
            rtype=30,
            ruin=2316920,
            body=b"Brandon\xfe\xfe\xfe\xfe3\xfeBrandon has a birthday",
            direction=0,
            ts=992000000,  # 2001-06-08
        ),
        # Corrupt / overwritten record with mismatched ver2 -> must be ignored!
        _pack_icq2000_msg(
            guid_hex="503bc15c5c95d3118dd700104b06462e",
            ver=0x01CF,
            rtype=1,
            ruin=9999999,
            body=b"CORRUPT_SHOULD_BE_SKIPPED",
            direction=0,
            ts=992000000,
            ver2=0xDEAD,
        ),
    ]
    _write_icq2000_db(base / "2063396.dat", records)
    # Empty tmp db
    _write_icq2000_db(base / "2063396tmp.dat", [])
    # Unread .msg cache (count=2, 4 + 2*16 = 36 bytes)
    (base / "2063396.msg").write_bytes(struct.pack("<I", 2) + b"\x00" * 32)
    # Settings sm2063396.dat
    (base / "sm2063396.dat").write_bytes(b"\x9d\x01\x9d\x01\x01\x00\x00\x00\x1a\x00EmailReceipientsSeparator\x00k\x00\x00")
    return base


def test_icq2000b_extractor_and_rescan_upgrade(tmp_path: Path) -> None:
    icq_root = _build_synthetic_icq2000_dir(tmp_path / "ICQ_2000b")
    ext = IcqLegacyExtractor()

    assert ".msg" in get_capabilities()["supported_extensions"]

    dat_path = icq_root / "2063396.dat"
    assert ext.can_handle(dat_path, dat_path.read_bytes()[:8192]) is True
    res = ext.extract(dat_path)
    assert res.extraction_status == "ready"
    assert res.source_platform == "icq"
    assert res.suggested_domain == "Communication"
    assert res.metadata["total_events"] == 6
    assert len(res.sub_items) == 2  # corrupt UIN 9999999 was skipped

    by_sub = {s.sub_id: s for s in res.sub_items}
    kevin = by_sub["uin_7181089"]
    assert "Kevin Deselms (Hi-Fi)" in kevin.title
    assert "Adserver is working now!" in kevin.chunks[0].text
    assert "Yes... using ICQ 2000b capabilities" in kevin.chunks[0].text

    brandon = by_sub["uin_2316920"]
    assert "Brandon Justice (Brandon)" in brandon.title
    b_text = "\n".join(c.text for c in brandon.chunks)
    assert "[File Transfer: Internet Plan w60.doc] Here is the draft doc" in b_text
    assert "[URL] FOXSports — http://foxsports.example.com" in b_text
    assert "[SMS] Texting via ICQ SMS" in b_text
    assert "[Birthday Reminder" in b_text

    # Companions
    assert ext.extract(icq_root / "2063396.idx").extraction_status == "metadata_only"
    msg_res = ext.extract(icq_root / "2063396.msg")
    assert msg_res.extraction_status == "metadata_only"
    assert msg_res.metadata["contact_count"] == 2
    assert ext.extract(icq_root / "2063396tmp.dat").extraction_status == "metadata_only"
    assert ext.extract(icq_root / "sm2063396.dat").extraction_status == "metadata_only"

    # Must NEVER match Outlook OLE2 .msg files
    ole_msg = tmp_path / "2063396.msg"
    ole_msg.write_bytes(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64)
    assert ext.can_handle(ole_msg, ole_msg.read_bytes()) is False

    # Sequential GUID scan fallback when .idx is removed
    (icq_root / "2063396.idx").unlink()
    fb_res = ext.extract(dat_path)
    assert fb_res.extraction_status == "ready"
    assert fb_res.metadata["total_events"] == 6
    assert "sequential .dat GUID scan" in fb_res.warning

    # End-to-end Re-scan upgrade from unsupported -> ready
    storage = resolve_storage_config(explicit_data_dir=tmp_path / "data")
    db = Database(storage.db_path)
    sources_repo = SourcesRepository(db)
    src = sources_repo.create(
        name="Work ICQ",
        root_path=str(icq_root),
        default_domain="Communication",
        watch_enabled=False,
    )

    scanner_old = ScanManager(
        storage=storage,
        db=db,
        registry=ExtractorRegistry(extractors=[UnsupportedInventoryExtractor()]),
    )
    try:
        scanner_old.scan_source_sync(src["id"])
    finally:
        scanner_old.close()

    scanner_new = ScanManager(storage=storage, db=db)
    try:
        job = scanner_new.scan_source_sync(src["id"])
        assert job["payload"]["updated"] == 5
        assert job["payload"]["sub_items"] == 2
    finally:
        scanner_new.close()

    listed = sources_repo.list_sources()
    row = next(s for s in listed if s["id"] == src["id"])
    assert row["item_count"] == 5
    assert row["child_count"] == 2
    assert row["date_min"] == "1997-07-10"
    assert row["date_max"] == "2001-06-08"
    assert row["people_count"] >= 2
