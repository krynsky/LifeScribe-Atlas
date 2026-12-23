"""Tests for Reader API endpoints: multi-type filtering, container exclusion, preview text, and people listing."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
from lifescribe.api.app import create_app


def test_reader_search_and_people_endpoint(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        rt = app.state.runtime
        src = rt.sources.create(name="Test Archive", root_path=str(tmp_path / "vault"))

        # Insert a parent archive container (should be excluded when exclude_containers=true)
        parent_id = rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src["id"],
            parent_item_id=None,
            canonical_path=str(tmp_path / "vault" / "2863398msg.dat"),
            content_hash="hash-parent",
            sidecar_hash="",
            title="ICQ Message Archive — Mark",
            extension=".dat",
            mime_type="application/x-icq-db",
            file_size=1024,
            file_mtime=1000.0,
            extraction_status="ready",
            extractor_name="icq_legacy",
            warning="",
            domain="Communication",
            domain_source="signature",
            content_type="chat_log",
            source_platform="icq",
            privacy_label="private",
            primary_date="1998-03-10",
            primary_date_type="created",
            word_count=4,
            duration_seconds=None,
            metadata={},
            dates=[{"date_value": "1998-03-10", "date_type": "created", "source": "export"}],
            locations=[],
            chunks=[{"locator": "Summary", "text": "ICQ Legacy Database summary"}],
            tags=[{"tag_type": "person", "value": "James Bretado", "source": "export"}],
        )

        # Insert child ICQ conversation
        rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src["id"],
            parent_item_id=parent_id,
            canonical_path=str(tmp_path / "vault" / "2863398msg.dat#uin_9310982"),
            content_hash="hash-child-icq",
            sidecar_hash="",
            title="ICQ Chat — James Bretado (Calif-male)",
            extension=".dat",
            mime_type="text/plain",
            file_size=0,
            file_mtime=1000.0,
            extraction_status="ready",
            extractor_name="icq_legacy",
            warning="",
            domain="Communication",
            domain_source="signature",
            content_type="chat_log",
            source_platform="icq",
            privacy_label="private",
            primary_date="1998-03-10",
            primary_date_type="created",
            word_count=12,
            duration_seconds=None,
            metadata={"owner_nick": "Paxil", "contact_name": "James Bretado"},
            dates=[{"date_value": "1998-03-10", "date_type": "created", "source": "export"}],
            locations=[],
            chunks=[
                {
                    "locator": "1998-03-10 (msgs 1-2)",
                    "text": "[1998-03-10 15:22] Calif-male: whats up mark\n[1998-03-10 15:32] Paxil: hey whats up",
                }
            ],
            tags=[
                {"tag_type": "person", "value": "James Bretado", "source": "export"},
                {"tag_type": "person", "value": "Mark Krynsky", "source": "export"},
            ],
        )

        # Insert a standalone email with James Bretado
        rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src["id"],
            parent_item_id=None,
            canonical_path=str(tmp_path / "vault" / "email1.eml"),
            content_hash="hash-email1",
            sidecar_hash="",
            title="Fantasy football draft",
            extension=".eml",
            mime_type="message/rfc822",
            file_size=512,
            file_mtime=2000.0,
            extraction_status="ready",
            extractor_name="outlook_pst",
            warning="",
            domain="Communication",
            domain_source="signature",
            content_type="email",
            source_platform="outlook",
            privacy_label="private",
            primary_date="2001-09-04",
            primary_date_type="created",
            word_count=14,
            duration_seconds=None,
            metadata={"from": "James Bretado"},
            dates=[{"date_value": "2001-09-04", "date_type": "created", "source": "export"}],
            locations=[],
            chunks=[{"locator": "Body", "text": "From: James Bretado\nSubject: Draft\n\nAre we still drafting at 2pm?"}],
            tags=[{"tag_type": "person", "value": "James Bretado", "source": "export"}],
        )

        # Insert a photo with no text (should be excluded by has_text=true and content_types)
        rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src["id"],
            parent_item_id=None,
            canonical_path=str(tmp_path / "vault" / "pic.jpg"),
            content_hash="hash-pic",
            sidecar_hash="",
            title="pic.jpg",
            extension=".jpg",
            mime_type="image/jpeg",
            file_size=2048,
            file_mtime=3000.0,
            extraction_status="metadata_only",
            extractor_name="media_metadata",
            warning="",
            domain="Media",
            domain_source="signature",
            content_type="photo",
            source_platform="camera_exif",
            privacy_label="private",
            primary_date="2005-05-01",
            primary_date_type="captured",
            word_count=0,
            duration_seconds=None,
            metadata={},
            dates=[{"date_value": "2005-05-01", "date_type": "captured", "source": "exif"}],
            locations=[],
            chunks=[],
            tags=[{"tag_type": "person", "value": "James Bretado", "source": "xmp"}],
        )

        # 1. Multi-type + exclude_containers + has_text + include_preview
        r = client.get(
            "/api/items",
            params={
                "content_types": "chat_log,email",
                "exclude_containers": "true",
                "has_text": "true",
                "include_preview": "true",
                "sort": "date_asc",
            },
        )
        assert r.status_code == 200
        data = r.json()
        assert data["total"] == 2
        titles = [it["title"] for it in data["items"]]
        assert titles == ["ICQ Chat — James Bretado (Calif-male)", "Fantasy football draft"]
        assert "whats up mark" in data["items"][0]["preview_text"]
        assert "drafting at 2pm" in data["items"][1]["preview_text"]

        # 2. People listing endpoint (canonical people unified across identities)
        rp = client.get(
            "/api/items/people",
            params={"content_types": "chat_log,email", "exclude_containers": "true", "has_text": "true"},
        )
        assert rp.status_code == 200
        pdata = rp.json()
        assert pdata["total"] == 2
        james = next(p for p in pdata["people"] if p["name"] == "James Bretado")
        assert james["person_id"].startswith("person_")
        assert james["item_count"] == 2
        assert james["date_min"] == "1998-03-10"
        assert james["date_max"] == "2001-09-04"
        ct_counts = {c["content_type"]: c["count"] for c in james["content_types"]}
        assert ct_counts == {"chat_log": 1, "email": 1}

        # 3. Filter people by query (name and alias/identity)
        rp_q = client.get("/api/items/people", params={"q": "bretado", "content_types": "chat_log,email"})
        assert rp_q.status_code == 200
        assert rp_q.json()["total"] == 1
        assert rp_q.json()["people"][0]["name"] == "James Bretado"

        # 4. Add an SMS with a phone-formatted tag for the same canonical person
        rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src["id"],
            parent_item_id=None,
            canonical_path=str(tmp_path / "vault" / "sms1.html"),
            content_hash="hash-sms1",
            sidecar_hash="",
            title="SMS — James Bretado",
            extension=".html",
            mime_type="text/html",
            file_size=256,
            file_mtime=4000.0,
            extraction_status="ready",
            extractor_name="google_voice",
            warning="",
            domain="Communication",
            domain_source="signature",
            content_type="sms_log",
            source_platform="google_voice",
            privacy_label="private",
            primary_date="2015-03-01",
            primary_date_type="created",
            word_count=6,
            duration_seconds=None,
            metadata={},
            dates=[{"date_value": "2015-03-01", "date_type": "created", "source": "export"}],
            locations=[],
            chunks=[{"locator": "Body", "text": "Hey Mark, grabbing lunch today?"}],
            tags=[{"tag_type": "person", "value": "James Bretado <+18186310872>", "source": "export"}],
        )

        # Both ICQ chat, email, and SMS should appear under the single canonical James Bretado
        rp_unified = client.get(
            "/api/items/people",
            params={"q": "bretado", "content_types": "chat_log,email,sms_log", "exclude_containers": "true", "has_text": "true"},
        )
        assert rp_unified.status_code == 200
        udata = rp_unified.json()
        assert udata["total"] == 1
        ujames = udata["people"][0]
        assert ujames["person_id"] == james["person_id"]
        assert ujames["name"] == "James Bretado"
        assert ujames["item_count"] == 3
        assert {c["content_type"]: c["count"] for c in ujames["content_types"]} == {
            "chat_log": 1,
            "email": 1,
            "sms_log": 1,
        }

        # Filtering /api/items by person_id returns ICQ chat + email + SMS
        r_by_pid = client.get(
            "/api/items",
            params={
                "person_id": ujames["person_id"],
                "content_types": "chat_log,email,sms_log",
                "exclude_containers": "true",
                "has_text": "true",
                "sort": "date_asc",
            },
        )
        assert r_by_pid.status_code == 200
        assert r_by_pid.json()["total"] == 3
        assert [it["content_type"] for it in r_by_pid.json()["items"]] == ["chat_log", "email", "sms_log"]


def test_reader_date_range_filtering_items_and_people(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        rt = app.state.runtime
        src = rt.sources.create(name="Date Filter Archive", root_path=str(tmp_path / "vault"))

        # Multi-day SMS thread with Alice spanning 2023-05-01 and 2024-07-14 (gap in between)
        rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src["id"],
            parent_item_id=None,
            canonical_path=str(tmp_path / "vault" / "sms_alice.xml"),
            content_hash="hash-sms-alice",
            sidecar_hash="",
            title="SMS — Alice",
            extension=".xml",
            mime_type="text/xml",
            file_size=500,
            file_mtime=1000.0,
            extraction_status="ready",
            extractor_name="sms_backup",
            warning="",
            domain="Communication",
            domain_source="signature",
            content_type="sms_log",
            source_platform="sms_backup",
            privacy_label="private",
            primary_date="2023-05-01T10:00:00",
            primary_date_type="created",
            word_count=10,
            duration_seconds=None,
            metadata={},
            dates=[
                {"date_value": "2023-05-01T10:00:00", "date_type": "created", "source": "export"},
                {"date_value": "2024-07-14T15:30:00", "date_type": "created", "source": "export"},
            ],
            locations=[],
            chunks=[
                {
                    "locator": "Messages 1-2",
                    "text": "[2023-05-01 10:00] Alice: Hello 2023\n[2024-07-14 15:30] Alice: Flight landed!",
                }
            ],
            tags=[{"tag_type": "person", "value": "Alice Smith", "source": "export"}],
        )

        # Single-day email with Bob on 2024-07-20
        rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src["id"],
            parent_item_id=None,
            canonical_path=str(tmp_path / "vault" / "bob.eml"),
            content_hash="hash-bob",
            sidecar_hash="",
            title="Summer plans",
            extension=".eml",
            mime_type="message/rfc822",
            file_size=300,
            file_mtime=2000.0,
            extraction_status="ready",
            extractor_name="outlook_pst",
            warning="",
            domain="Communication",
            domain_source="signature",
            content_type="email",
            source_platform="outlook",
            privacy_label="private",
            primary_date="2024-07-20T09:15:00",
            primary_date_type="created",
            word_count=8,
            duration_seconds=None,
            metadata={},
            dates=[{"date_value": "2024-07-20T09:15:00", "date_type": "created", "source": "export"}],
            locations=[],
            chunks=[{"locator": "Body", "text": "Let's meet up next week."}],
            tags=[{"tag_type": "person", "value": "Bob Jones", "source": "export"}],
        )

        # 1. Specific day matching Alice's secondary item_date (2024-07-14)
        r_day = client.get(
            "/api/items",
            params={"date_from": "2024-07-14", "date_to": "2024-07-14", "has_text": "true"},
        )
        assert r_day.status_code == 200
        assert [it["title"] for it in r_day.json()["items"]] == ["SMS — Alice"]

        # 2. Gap day (2024-01-10) between Alice's two dates must NOT falsely match
        r_gap = client.get(
            "/api/items",
            params={"date_from": "2024-01-10", "date_to": "2024-01-10", "has_text": "true"},
        )
        assert r_gap.status_code == 200
        assert r_gap.json()["total"] == 0

        # 3. Date range covering both Alice (2024-07-14) and Bob (2024-07-20)
        r_range = client.get(
            "/api/items",
            params={"date_from": "2024-07-01", "date_to": "2024-07-31", "has_text": "true"},
        )
        assert r_range.status_code == 200
        assert r_range.json()["total"] == 2

        # 4. /api/items/people narrows to only Bob when filtered to 2024-07-18..2024-07-25
        rp_bob = client.get(
            "/api/items/people",
            params={
                "date_from": "2024-07-18",
                "date_to": "2024-07-25",
                "exclude_containers": "true",
                "has_text": "true",
            },
        )
        assert rp_bob.status_code == 200
        assert rp_bob.json()["total"] == 1
        assert rp_bob.json()["people"][0]["name"] == "Bob Jones"

        # 5. /api/items/people narrows to only Alice on 2024-07-14
        rp_alice = client.get(
            "/api/items/people",
            params={
                "date_from": "2024-07-14",
                "date_to": "2024-07-14",
                "exclude_containers": "true",
                "has_text": "true",
            },
        )
        assert rp_alice.status_code == 200
        assert rp_alice.json()["total"] == 1
        assert rp_alice.json()["people"][0]["name"] == "Alice Smith"
