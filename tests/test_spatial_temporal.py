"""Phase 6 Stage 1 tests: universal spatial-temporal granularity across all data types."""

from __future__ import annotations

import json
import time
from pathlib import Path

from fastapi.testclient import TestClient
from lifescribe.api.app import create_app
from PIL import Image

HEADERS = {"X-LifeScribe-Request": "1"}


def _wait_job(client: TestClient, job_id: str) -> dict:
    for _ in range(150):
        jr = client.get(f"/api/jobs/{job_id}").json()
        if jr["status"] in ("completed", "failed", "cancelled"):
            return jr
        time.sleep(0.05)
    raise AssertionError("Scan job timed out")


def _write_geotagged_jpeg(path: Path, dt_str: str = "2026:12:07 13:15:00") -> None:
    """Create a small JPEG with EXIF DateTimeOriginal and GPS (34.25, -118.57)."""
    img = Image.new("RGB", (64, 48), color=(40, 120, 160))
    exif = Image.Exif()
    exif[36867] = dt_str  # DateTimeOriginal
    exif[306] = dt_str  # DateTime
    exif[34853] = {
        1: "N",
        2: (34.0, 15.0, 0.0),
        3: "W",
        4: (118.0, 34.0, 12.0),
    }
    img.save(path, format="JPEG", exif=exif)


def _seed_granular_vault(root: Path) -> Path:
    (root / "Location").mkdir(parents=True, exist_ok=True)
    (root / "Photos").mkdir(parents=True, exist_ok=True)
    (root / "Communication").mkdir(parents=True, exist_ok=True)
    (root / "Notes").mkdir(parents=True, exist_ok=True)

    # 1. On-device Google Timeline JSON with visit, activity, timelinePath, and timelineMemory
    timeline_payload = {
        "semanticSegments": [
            {
                "startTime": "2026-12-07T08:00:00.000-08:00",
                "endTime": "2026-12-07T10:30:00.000-08:00",
                "startTimeTimezoneUtcOffsetMinutes": -480,
                "visit": {
                    "hierarchyLevel": 0,
                    "probability": 0.92,
                    "topCandidate": {
                        "placeId": "ChIJ_HOME_TEST",
                        "semanticType": "HOME",
                        "probability": 0.98,
                        "placeLocation": {"latLng": "34.245607°, -118.568893°"},
                    },
                },
            },
            {
                "startTime": "2026-12-07T10:30:00.000-08:00",
                "endTime": "2026-12-07T11:00:00.000-08:00",
                "startTimeTimezoneUtcOffsetMinutes": -480,
                "activity": {
                    "start": {"latLng": "34.245607°, -118.568893°"},
                    "end": {"latLng": "34.262989°, -118.577507°"},
                    "distanceMeters": 3420.5,
                    "probability": 0.88,
                    "topCandidate": {"type": "IN_PASSENGER_VEHICLE", "probability": 0.91},
                },
            },
            {
                "startTime": "2026-12-07T10:30:00.000-08:00",
                "endTime": "2026-12-07T11:00:00.000-08:00",
                "timelinePath": [
                    {"point": "34.246000°, -118.569000°", "time": "2026-12-07T10:35:00.000-08:00"},
                    {"point": "34.255000°, -118.573000°", "time": "2026-12-07T10:48:00.000-08:00"},
                    {"point": "34.262989°, -118.577507°", "time": "2026-12-07T10:59:00.000-08:00"},
                ],
            },
            {
                "startTime": "2026-12-08T12:00:00.000-08:00",
                "endTime": "2026-12-08T13:30:00.000-08:00",
                "visit": {
                    "topCandidate": {
                        "semanticType": "WORK",
                        "placeLocation": {"latLng": "34.052235°, -118.243683°"},
                    }
                },
            },
            {"startTime": "2026-12-07T00:00:00-08:00", "endTime": "2026-12-08T23:59:59-08:00", "timelineMemory": {"trip": {}}},
        ]
    }
    (root / "Location" / "Google_Timeline_sample.json").write_text(
        json.dumps(timeline_payload), encoding="utf-8"
    )

    # 2. KML track on 2026-12-07
    kml_content = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
  <Document>
    <name>Afternoon Walk</name>
    <Placemark>
      <gx:Track>
        <when>2026-12-07T15:00:00-08:00</when>
        <when>2026-12-07T15:10:00-08:00</when>
        <gx:coord>-118.5775 34.2630 250</gx:coord>
        <gx:coord>-118.5790 34.2645 255</gx:coord>
      </gx:Track>
    </Placemark>
  </Document>
</kml>"""
    (root / "Location" / "afternoon_walk.kml").write_text(kml_content, encoding="utf-8")

    # 3. Geotagged photo on 2026-12-07 at 13:15
    _write_geotagged_jpeg(root / "Photos" / "IMG_20261207_1315.jpg", dt_str="2026:12:07 13:15:00")

    # 4. Timestamped email on 2026-12-07 at 14:00
    eml = (
        "From: alice@example.com\r\n"
        "To: me@example.com\r\n"
        "Subject: Afternoon Catchup\r\n"
        "Date: Mon, 07 Dec 2026 14:00:00 -0800\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n"
        "\r\n"
        "Great seeing you today!\r\n"
    )
    (root / "Communication" / "catchup.eml").write_bytes(eml.encode("utf-8"))

    # 5. Date-only markdown note on 2026-12-07
    (root / "Notes" / "2026-12-07-journal.md").write_text(
        "---\ndate: 2026-12-07\ntitle: December 7 Journal\n---\nQuiet morning at home.\n",
        encoding="utf-8",
    )

    return root


def test_universal_spatial_temporal_ingestion_and_apis(tmp_path: Path) -> None:
    vault = _seed_granular_vault(tmp_path / "vault")
    app = create_app(data_dir=tmp_path / "data")

    with TestClient(app) as client:
        created = client.post(
            "/api/sources",
            headers=HEADERS,
            json={"name": "Granular Vault", "root_path": str(vault), "mode": "reference", "auto_scan": True},
        )
        assert created.status_code == 200
        job = _wait_job(client, created.json()["job"]["id"])
        assert job["status"] == "completed"

        # 1. Macro /api/analytics/map returns date_bounds and supports date_from/date_to
        macro = client.get("/api/analytics/map").json()
        assert macro["date_bounds"]["min_date"] == "2026-12-07"
        assert macro["date_bounds"]["max_date"] == "2026-12-08"

        macro_day8 = client.get("/api/analytics/map", params={"date_from": "2026-12-08", "date_to": "2026-12-08"}).json()
        assert macro_day8["total_points"] == 1

        # 2. Detail /api/analytics/map/detail for 2026-12-07 returns visits, activities, photo EXIF point, and tracks
        detail = client.get(
            "/api/analytics/map/detail",
            params={"date_from": "2026-12-07", "date_to": "2026-12-07"},
        ).json()
        assert detail["date_from"] == "2026-12-07"
        assert detail["summary"]["visits"] == 1
        assert detail["summary"]["activities"] == 1
        assert detail["summary"]["media_points"] == 1
        assert detail["summary"]["track_points"] == 5  # 3 Google Timeline + 2 KML
        assert len(detail["tracks"]) == 2

        kinds = {e["location_kind"] for e in detail["events"]}
        assert {"visit", "activity", "point"}.issubset(kinds)

        visit_ev = next(e for e in detail["events"] if e["location_kind"] == "visit")
        assert visit_ev["duration_seconds"] == 9000  # 2h 30m
        assert visit_ev["metadata"]["place_id"] == "ChIJ_HOME_TEST"

        act_ev = next(e for e in detail["events"] if e["location_kind"] == "activity")
        assert act_ev["activity_type"] == "IN_PASSENGER_VEHICLE"
        assert act_ev["distance_meters"] == 3420.5
        assert act_ev["end_latitude"] is not None

        photo_ev = next(e for e in detail["events"] if e["content_type"] == "photo")
        assert photo_ev["has_thumbnail"] is True

        # 3. Time window filtering on /api/analytics/map/detail (10:00–13:30 excludes 08:00 visit and 15:00 KML)
        windowed = client.get(
            "/api/analytics/map/detail",
            params={
                "date_from": "2026-12-07",
                "date_to": "2026-12-07",
                "time_from": "10:00",
                "time_to": "13:30",
            },
        ).json()
        assert windowed["summary"]["visits"] == 0
        assert windowed["summary"]["activities"] == 1
        assert windowed["summary"]["media_points"] == 1
        assert windowed["summary"]["track_points"] == 3  # Only Google Timeline 10:35–10:59 track points

        # Set a date-only manual date on the journal note to test manual date_day + all_day grouping
        note_search = client.get("/api/items", params={"q": "Quiet morning"}).json()
        assert note_search["total"] == 1
        note_id = note_search["items"][0]["id"]
        patch_res = client.patch(
            f"/api/items/{note_id}",
            headers=HEADERS,
            json={"manual_dates": [{"date_value": "2026-12-07", "date_type": "document_date"}]},
        )
        assert patch_res.status_code == 200

        # 4. Universal chronological feed interleaves location events + photo + email (timed) and note (all_day)
        feed = client.get(
            "/api/analytics/timeline/feed",
            params={"date_from": "2026-12-07", "date_to": "2026-12-07", "sort": "asc"},
        ).json()
        assert len(feed["days"]) == 1
        day = feed["days"][0]
        assert day["date"] == "2026-12-07"
        timed_types = [e["content_type"] for e in day["timed"]]
        assert "location_history" in timed_types
        assert "photo" in timed_types
        assert "email" in timed_types
        # Verify chronological local_time ordering
        times = [e["local_time"] for e in day["timed"]]
        assert times == sorted(times)
        # Date-only journal note sits in all_day
        all_day_titles = [e["title"] for e in day["all_day"]]
        assert any("Journal" in t or "2026-12-07" in t for t in all_day_titles)
