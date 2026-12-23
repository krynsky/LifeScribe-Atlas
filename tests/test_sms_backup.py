"""Tests for streaming SMS Backup & Restore XML extractor (<smses> SMS/MMS/RCS and <calls>)."""

from __future__ import annotations

import base64
from pathlib import Path

from lifescribe.extractors.registry import ExtractorRegistry
from lifescribe.extractors.sms_backup import _decode_rcs_group_name


def _make_rcs_tr_id(group_title: str) -> str:
    """Build a minimal Google Messages-like protobuf tr_id containing a group title."""
    pkg = b"com.google.android.apps.messaging."
    title_b = group_title.encode("utf-8")
    # Wire type 2 (length-delimited): field 1 = pkg, field 2 = nested(field 1 = title)
    inner = bytes([0x0A, len(title_b)]) + title_b
    outer = bytes([0x0A, len(pkg)]) + pkg + bytes([0x12, len(inner)]) + inner
    return "proto:" + base64.b64encode(outer).decode("ascii")


def test_decode_rcs_group_name() -> None:
    tr_id = _make_rcs_tr_id("Alexander Krynsky, Esther Krynsky, Jaclyn Krynsky")
    assert _decode_rcs_group_name(tr_id) == "Alexander Krynsky, Esther Krynsky, Jaclyn Krynsky"
    assert _decode_rcs_group_name("null") == ""
    assert _decode_rcs_group_name("") == ""


def test_sms_mms_threads_merge_attachments_rcs_and_rollups(tmp_path: Path) -> None:
    fake_jpg_b64 = base64.b64encode(b"\xff\xd8\xff" + b"0" * 4096).decode("ascii")
    fake_mp4_b64 = base64.b64encode(b"\x00\x00\x00\x18ftyp" + b"1" * 16384).decode("ascii")
    rcs_tr_id = _make_rcs_tr_id("Family Group Chat")

    xml = f"""<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<smses count="11">
  <!-- 1:1 SMS with normalized phone variants (8185551234 and +18185551234) -->
  <sms address="8185551234" date="1700000000000" type="1" body="Hey, are you free for lunch?" contact_name="Alice Smith" />
  <sms address="+18185551234" date="1700000060000" type="2" body="Yes! Meet at noon." contact_name="Alice Smith" />

  <!-- 1:1 MMS with photo attachment to same contact (should merge into Alice Smith thread) -->
  <mms address="+18185551234" date="1700000120000" msg_box="1" contact_name="Alice Smith">
    <parts>
      <part seq="0" ct="text/plain" text="Look at this menu" />
      <part seq="1" ct="image/jpeg" cl="menu.jpg" data="{fake_jpg_b64}" />
    </parts>
    <addrs>
      <addr address="+18185551234" type="137" />
      <addr address="+18185559999" type="151" />
    </addrs>
  </mms>

  <!-- RCS Group Chat with (Unknown) contact_name, decoded from tr_id + sender resolved via addr type 137 -->
  <mms address="d4vtcobrha3danrw@rcs.google.com" date="1700000200000" msg_box="1" contact_name="(Unknown)" tr_id="{rcs_tr_id}">
    <parts>
      <part seq="0" ct="text/plain" text="Don't forget dinner at 6!" />
      <part seq="1" ct="video/mp4" cl="clip.mp4" data="{fake_mp4_b64}" />
    </parts>
    <addrs>
      <addr address="+18185551234" type="137" />
      <addr address="+18185552222" type="130" />
      <addr address="+18185559999" type="151" />
    </addrs>
  </mms>
  <mms address="d4vtcobrha3danrw@rcs.google.com" date="1700000260000" msg_box="2" contact_name="(Unknown)" tr_id="{rcs_tr_id}">
    <parts>
      <part seq="0" ct="text/plain" text="On my way!" />
    </parts>
    <addrs>
      <addr address="+18185551234" type="130" />
      <addr address="+18185559999" type="137" />
    </addrs>
  </mms>

  <!-- Short code / automated sender (should roll up into Automated & Short Codes) -->
  <sms address="32665" date="1700000300000" type="1" body="Your verification code is 123456" contact_name="(Unknown)" />

  <!-- Tiny unknown-number thread (< 4 msgs -> should roll up into Misc Unknown Numbers) -->
  <sms address="+13105550001" date="1700000400000" type="1" body="Is the monitor still available?" contact_name="(Unknown)" />

  <!-- Longer unknown-number thread (>= 4 msgs -> gets its own dedicated thread) -->
  <sms address="+13105550002" date="1700000500000" type="1" body="Msg 1" contact_name="(Unknown)" />
  <sms address="+13105550002" date="1700000560000" type="2" body="Msg 2" contact_name="(Unknown)" />
  <sms address="+13105550002" date="1700000620000" type="1" body="Msg 3" contact_name="(Unknown)" />
  <sms address="+13105550002" date="1700000680000" type="2" body="Msg 4" contact_name="(Unknown)" />
</smses>
"""
    path = tmp_path / "sms_full.xml"
    path.write_text(xml, encoding="utf-8")

    reg = ExtractorRegistry()
    res = reg.extract(path)

    assert res.extractor_name == "sms_backup"
    assert res.extraction_status == "ready"
    assert res.content_type == "sms_log"
    assert res.source_platform == "sms_backup"
    assert res.suggested_domain == "Communication"
    assert res.metadata["sms_count"] == 8
    assert res.metadata["mms_count"] == 3
    assert res.metadata["attachment_counts"] == {"images": 1, "videos": 1}
    assert res.metadata["attachment_bytes_skipped"] > 15_000

    by_title = {s.title: s for s in res.sub_items}
    assert "SMS — Alice Smith" in by_title
    assert "SMS — Family Group Chat" in by_title
    assert "SMS — +13105550002" in by_title
    assert "SMS — Automated & Short Codes" in by_title
    assert "SMS — Misc Unknown Numbers" in by_title

    # Alice Smith merged SMS + MMS (3 messages total) with inline photo placeholder and no base64 leakage
    alice = by_title["SMS — Alice Smith"]
    alice_text = "\n".join(c.text for c in alice.chunks)
    assert alice.metadata["message_count"] == 3
    assert "Alice Smith: Hey, are you free for lunch?" in alice_text
    assert "Me: Yes! Meet at noon." in alice_text
    assert "Look at this menu [Photo: menu.jpg, 4 KB]" in alice_text
    assert fake_jpg_b64 not in alice_text
    assert any(t.tag_type == "person" and t.value == "Alice Smith <+18185551234>" for t in alice.tags)
    # Dedicated unknown-number thread (>= 4 msgs) emits canonical phone person tag for People alias assignment
    unk_long = by_title["SMS — +13105550002"]
    assert any(t.tag_type == "person" and t.value == "+13105550002" for t in unk_long.tags)

    # RCS Group Chat decoded title + resolved Alice Smith as speaker + Me for sent
    group = by_title["SMS — Family Group Chat"]
    group_text = "\n".join(c.text for c in group.chunks)
    assert group.metadata["is_group"] is True
    assert "Alice Smith: Don't forget dinner at 6! [Video: clip.mp4, 16 KB]" in group_text
    assert "Me: On my way!" in group_text
    assert fake_mp4_b64 not in group_text

    # Automated rollup has no person tags
    auto = by_title["SMS — Automated & Short Codes"]
    assert not any(t.tag_type == "person" for t in auto.tags)
    assert "123456" in auto.chunks[0].text

    # Misc unknown rollup captured the 1-message thread
    misc = by_title["SMS — Misc Unknown Numbers"]
    assert "monitor still available" in misc.chunks[0].text


def test_calls_xml_grouped_by_year(tmp_path: Path) -> None:
    xml = """<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<calls count="3" backup_set="abc-123">
  <call number="8185347295" duration="82" date="1446862171254" type="2" contact_name="Scott Jones" />
  <call number="+18182747014" duration="0" date="1446876701103" type="3" contact_name="Jaclyn Krynsky" />
  <call number="8185347295" duration="3665" date="1700000000000" type="1" contact_name="Scott Jones" />
</calls>
"""
    path = tmp_path / "calls_backup.xml"
    path.write_text(xml, encoding="utf-8")

    reg = ExtractorRegistry()
    res = reg.extract(path)

    assert res.extractor_name == "sms_backup"
    assert res.extraction_status == "ready"
    assert res.content_type == "call_log"
    assert res.source_platform == "sms_backup"
    assert res.metadata["call_count"] == 3
    assert res.metadata["call_types"] == {"Outgoing": 1, "Missed": 1, "Incoming": 1}

    by_title = {s.title: s for s in res.sub_items}
    assert set(by_title.keys()) == {"Call Log — 2015", "Call Log — 2023"}
    assert "Outgoing — Scott Jones (8185347295) — 1m 22s" in by_title["Call Log — 2015"].chunks[0].text
    assert "Missed — Jaclyn Krynsky (+18182747014) — 0s" in by_title["Call Log — 2015"].chunks[0].text
    assert "Incoming — Scott Jones (8185347295) — 1h 1m 5s" in by_title["Call Log — 2023"].chunks[0].text
