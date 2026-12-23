"""Tests for GoogleVoiceExtractor, phone-number People aliases, and reference-in-place audio streaming."""

from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient
from lifescribe.api.app import create_app
from lifescribe.db.repositories.people import parse_raw_person_label
from lifescribe.db.repositories.profile import normalize_identity_value
from lifescribe.extractors.registry import ExtractorRegistry


def test_phone_identity_normalization_and_angle_label_parsing() -> None:
    assert normalize_identity_value("phone", "8182661547") == "+18182661547"
    assert normalize_identity_value("phone", "18182661547") == "+18182661547"
    assert normalize_identity_value("phone", "+1 (818) 266-1547") == "+18182661547"

    name, ptype, ids = parse_raw_person_label("Esther Krynsky <+18182661547>", source_platform="sms_backup")
    assert name == "Esther Krynsky"
    assert ptype == "phone"
    assert ("phone", "+18182661547") in ids
    assert ("name", "Esther Krynsky") in ids


def test_google_voice_voicemail_text_missed_and_spam(tmp_path: Path) -> None:
    calls_dir = tmp_path / "Voice" / "Calls"
    spam_dir = tmp_path / "Voice" / "Spam"
    calls_dir.mkdir(parents=True)
    spam_dir.mkdir(parents=True)

    # 1. Voicemail HTML + paired MP3
    vm_mp3 = calls_dir / "Esther Krynsky - Voicemail - 2020-10-01T14_06_09Z.mp3"
    vm_mp3.write_bytes(b"ID3" + b"\x00" * 64)
    vm_html = calls_dir / "Esther Krynsky - Voicemail - 2020-10-01T14_06_09Z.html"
    vm_html.write_text(
        """<html><body><div class="haudio">
        <div class="contributor vcard">Voicemail from
        <a class="tel" href="tel:+18182661547"><span class="fn">Esther Krynsky</span></a></div>
        <abbr class="published" title="2020-10-01T07:06:09.000-07:00">Oct 1, 2020</abbr>
        <span class="description"><span class="full-text">Hey call me back about dinner!</span></span>
        <audio controls="controls" src="Esther Krynsky - Voicemail - 2020-10-01T14_06_09Z.mp3"></audio>
        <abbr class="duration" title="PT14S">(00:00:14)</abbr>
        <div class="tags">Labels: <a href="http://www.google.com/voice#voicemail" rel="tag">Voicemail</a></div>
        <div class="deletedStatusContainer">User Deleted: False</div>
        </div></body></html>""",
        encoding="utf-8",
    )

    # 2. Text HTML (hChatLog)
    txt_html = calls_dir / "Sam Rivera - Text - 2014-11-14T18_30_36Z.html"
    txt_html.write_text(
        """<html><body><div class="hChatLog hfeed">
        <div class="message">
          <abbr class="dt" title="2014-11-14T10:30:36.522-08:00">Nov 14, 2014</abbr>:
          <cite class="sender vcard"><a class="tel" href="tel:+18185551111"><abbr class="fn" title="">Me</abbr></a></cite>:
          <q>See you at 5!</q>
        </div>
        <div class="message">
          <abbr class="dt" title="2014-11-14T10:32:00.000-08:00">Nov 14, 2014</abbr>:
          <cite class="sender vcard"><a class="tel" href="tel:+13105552222"><abbr class="fn" title="">Sam Rivera</abbr></a></cite>:
          <q>Sounds great</q>
        </div>
        </div>
        <div class="tags">Labels: <a href="http://www.google.com/voice#sms" rel="tag">Text</a></div>
        <div class="deletedStatusContainer">User Deleted: False</div>
        </body></html>""",
        encoding="utf-8",
    )

    # 3. Spam Voicemail
    spam_html = spam_dir / "+12095559999 - Voicemail - 2021-01-02T12_00_00Z.html"
    spam_html.write_text(
        """<html><body><div class="haudio">
        <div class="contributor vcard">Voicemail from
        <a class="tel" href="tel:+12095559999"><span class="fn"></span></a></div>
        <abbr class="published" title="2021-01-02T04:00:00.000-08:00">Jan 2, 2021</abbr>
        <span class="description"><span class="full-text">Extended car warranty</span></span>
        <div class="tags">Labels: <a href="http://www.google.com/voice#voicemail" rel="tag">Voicemail</a></div>
        <div class="deletedStatusContainer">User Deleted: False</div>
        </div></body></html>""",
        encoding="utf-8",
    )

    reg = ExtractorRegistry()

    r_vm = reg.extract(vm_html)
    assert r_vm.extractor_name == "google_voice"
    assert r_vm.content_type == "voicemail"
    assert r_vm.source_platform == "google_voice"
    assert r_vm.title == "Voicemail — Esther Krynsky"
    assert r_vm.primary_date == "2020-10-01T07:06:09-07:00"
    assert r_vm.duration_seconds == 14.0
    assert r_vm.metadata["paired_audio_file"] == vm_mp3.name
    assert "Hey call me back about dinner!" in r_vm.chunks[0].text
    assert any(t.tag_type == "person" and t.value == "Esther Krynsky <+18182661547>" for t in r_vm.tags)

    r_txt = reg.extract(txt_html)
    assert r_txt.extractor_name == "google_voice"
    assert r_txt.content_type == "sms_log"
    assert r_txt.source_platform == "google_voice"
    assert "[2014-11-14 10:30] Me: See you at 5!" in r_txt.chunks[0].text
    assert "[2014-11-14 10:32] Sam Rivera: Sounds great" in r_txt.chunks[0].text
    assert any(t.tag_type == "person" and t.value == "Sam Rivera <+13105552222>" for t in r_txt.tags)

    r_spam = reg.extract(spam_html)
    assert r_spam.metadata["is_spam"] is True
    assert r_spam.title.startswith("Spam Voicemail")
    assert not any(t.tag_type == "person" for t in r_spam.tags)


def test_audio_streaming_endpoint_for_standalone_and_paired_voicemail(tmp_path: Path) -> None:
    data_dir = tmp_path / "app_data"
    src_dir = tmp_path / "gv_source"
    src_dir.mkdir()
    headers = {"X-LifeScribe-Request": "1"}

    mp3_bytes = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x00" * 16
    vm_mp3 = src_dir / "Esther Krynsky - Voicemail - 2020-10-01T14_06_09Z.mp3"
    vm_mp3.write_bytes(mp3_bytes)
    vm_html = src_dir / "Esther Krynsky - Voicemail - 2020-10-01T14_06_09Z.html"
    vm_html.write_text(
        """<html><body><div class="haudio">
        <div class="contributor vcard">Voicemail from
        <a class="tel" href="tel:+18182661547"><span class="fn">Esther Krynsky</span></a></div>
        <abbr class="published" title="2020-10-01T07:06:09.000-07:00">Oct 1, 2020</abbr>
        <span class="description"><span class="full-text">Test voicemail audio</span></span>
        <audio controls="controls" src="Esther Krynsky - Voicemail - 2020-10-01T14_06_09Z.mp3"></audio>
        <div class="tags">Labels: <a href="http://www.google.com/voice#voicemail" rel="tag">Voicemail</a></div>
        <div class="deletedStatusContainer">User Deleted: False</div>
        </div></body></html>""",
        encoding="utf-8",
    )

    app = create_app(data_dir=data_dir)
    with TestClient(app) as client:
        s_resp = client.post(
            "/api/sources",
            json={
                "name": "GV Test",
                "root_path": str(src_dir),
                "default_domain": "Communication",
                "auto_scan": True,
            },
            headers=headers,
        )
        assert s_resp.status_code == 200
        payload = s_resp.json()
        source_id = payload["source"]["id"]
        job_id = payload["job"]["id"]
        deadline = time.time() + 15.0
        while time.time() < deadline:
            jr = client.get(f"/api/jobs/{job_id}").json()
            if jr["status"] in ("completed", "failed", "cancelled"):
                assert jr["status"] == "completed"
                break
            time.sleep(0.05)

        items = client.get("/api/items", params={"source_id": source_id, "limit": 20}).json()["items"]
        by_ext = {it["extension"]: it for it in items}
        assert ".html" in by_ext
        assert ".mp3" in by_ext

        # Stream audio from paired Google Voice voicemail HTML item
        r_html_audio = client.get(f"/api/items/{by_ext['.html']['id']}/audio")
        assert r_html_audio.status_code == 200
        assert r_html_audio.headers["content-type"].startswith("audio/")
        assert r_html_audio.content == mp3_bytes

        # Stream audio from standalone MP3 item
        r_mp3_audio = client.get(f"/api/items/{by_ext['.mp3']['id']}/audio")
        assert r_mp3_audio.status_code == 200
        assert r_mp3_audio.content == mp3_bytes

        # Verify People Directory linked both name and phone alias onto Esther Krynsky!
        people = client.get("/api/people").json()["people"]
        esther = next((p for p in people if "Esther Krynsky" in p["display_name"]), None)
        assert esther is not None
        detail = client.get(f"/api/people/{esther['id']}").json()
        id_pairs = {(i["identifier_type"], i["normalized_value"]) for i in detail["identities"]}
        assert ("phone", "+18182661547") in id_pairs
        assert ("name", "esther krynsky") in id_pairs
