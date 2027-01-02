"""Tests for 'A Trip with a Paper Trail' (/api/analytics/map/trip-dossier)."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app


def test_trip_dossier_separates_planned_recorded_and_related(tmp_path: Path) -> None:
    data_dir = tmp_path / "atlas_data"
    bootstrap = tmp_path / "bootstrap.json"
    bootstrap.write_text(json.dumps({"data_dir": str(data_dir)}), encoding="utf-8")
    app = create_app(bootstrap_path=bootstrap, enable_watcher=False)
    try:
        client = TestClient(app)
        runtime = app.state.runtime
        with runtime.db.write() as conn:
            conn.execute(
                """
                INSERT INTO sources (id, name, root_path, mode, enabled, last_scanned_at, created_at)
                VALUES ('src-1', 'Archive', '/archive', 'reference', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
                """
            )
            conn.execute(
                """
                INSERT INTO people (id, display_name, relationship, status, is_primary_user, created_at, updated_at)
                VALUES ('p-sam', 'Sam Chen', 'friend', 'active', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
                """
            )

            def add_item(
                iid: str,
                title: str,
                date: str,
                ctype: str,
                plat: str,
                domain: str = "Location",
                meta: dict | None = None,
            ) -> None:
                conn.execute(
                    """
                    INSERT INTO items (
                        id, source_id, content_hash, canonical_path, title, extension,
                        availability, extraction_status, domain, content_type, source_platform,
                        primary_date, metadata_json, imported_at, updated_at
                    )
                    VALUES (?, 'src-1', ?, ?, ?, '.txt', 'available', 'ready', ?, ?, ?, ?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
                    """,
                    (iid, f"h-{iid}", f"/archive/{iid}", title, domain, ctype, plat, date, json.dumps(meta or {})),
                )

            # PLANNED: pre-trip flight confirmation mentioning Kyoto + in-trip ICS hotel check-in
            add_item("book-pre", "United Flight Confirmation to Kyoto", "2025-03-10", "email", "outlook")
            add_item(
                "book-ics",
                "Hotel Check-in Kyoto",
                "2025-04-12T15:00:00",
                "note",
                "ics_calendar",
                meta={"is_travel_booking": True},
            )

            # RECORDED: photo + GPX hike track + visit location
            add_item("photo-1", "Fushimi Inari Shrine", "2025-04-13T10:15:00", "photo", "camera_exif")
            add_item("gpx-1", "Arashiyama Bamboo Walk", "2025-04-14T09:00:00", "location_history", "gpx")
            conn.execute(
                """
                INSERT INTO item_locations (
                    item_id, latitude, longitude, country, city, place_label,
                    visited_at, location_kind, activity_type, distance_meters, source
                )
                VALUES ('gpx-1', 35.0169, 135.6713, 'Japan', 'Kyoto', 'Arashiyama Bamboo Grove',
                        '2025-04-14T09:00:00', 'activity', 'hiking', 4200.0, 'gpx')
                """
            )

            # RELATED: SMS message during trip + companion link
            add_item("sms-1", "Met Sam at Nishiki Market", "2025-04-13T13:00:00", "sms_log", "sms_backup", domain="Personal")
            conn.execute(
                """
                INSERT INTO item_people (item_id, person_id, raw_label, normalized_label, role, source)
                VALUES ('sms-1', 'p-sam', 'Sam Chen', 'sam chen', 'participant', 'export')
                """
            )

            # FINANCIAL TRAIL: pre-trip Kyoto hotel deposit + in-trip ramen dinner
            add_item("fin-1", "Chase Ledger", "2025-04-01", "financial_record", "mint", domain="Finance")
            conn.execute(
                """
                INSERT INTO financial_transactions (
                    item_id, tx_date, tx_year, tx_month, account_name, payee, category, top_category, amount
                )
                VALUES
                    ('fin-1', '2025-03-20', 2025, 3, 'Sapphire', 'Kyoto Ryokan Deposit', 'Travel', 'Travel', -420.00),
                    ('fin-1', '2025-04-13', 2025, 4, 'Sapphire', 'Nishiki Ramen', 'Dining', 'Food', -28.50)
                """
            )

        res = client.get(
            "/api/analytics/map/trip-dossier",
            params={
                "date_from": "2025-04-12",
                "date_to": "2025-04-15",
                "title": "Kyoto, Japan",
                "places": "Kyoto,Japan",
            },
        )
        assert res.status_code == 200
        d = res.json()

        # Verify strict separation of the 3 pillars
        booking_ids = {b["id"] for b in d["planned"]["bookings"]}
        assert booking_ids == {"book-pre", "book-ics"}
        assert d["planned"]["total_spent"] == 448.50
        assert len(d["planned"]["transactions"]) == 2

        assert d["recorded"]["total_media"] == 1
        assert d["recorded"]["media"][0]["id"] == "photo-1"
        assert len(d["recorded"]["tracks"]) == 1
        assert d["recorded"]["tracks"][0]["id"] == "gpx-1"
        assert len(d["recorded"]["visits"]) == 1
        assert d["recorded"]["visits"][0]["place_label"] == "Arashiyama Bamboo Grove"

        related_ids = {r["id"] for r in d["related"]["items"]}
        assert related_ids == {"sms-1"}
        assert len(d["related"]["companions"]) == 1
        assert d["related"]["companions"][0]["display_name"] == "Sam Chen"
    finally:
        app.state.runtime.close()
