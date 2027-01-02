"""Tests for By-Person format arc ('Follow a Relationship Through Formats') and Timeline gap explainer ('Ask What Is Missing')."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app


def _make_client(tmp_path: Path) -> tuple[TestClient, object]:
    data_dir = tmp_path / "atlas_data"
    bootstrap = tmp_path / "bootstrap.json"
    bootstrap.write_text(json.dumps({"data_dir": str(data_dir)}), encoding="utf-8")
    app = create_app(bootstrap_path=bootstrap, enable_watcher=False)
    return TestClient(app), app


def _seed_source(conn, source_id: str, name: str, root_path: str, enabled: int = 1, last_scanned_at: str | None = "2026-01-01T00:00:00Z") -> None:
    conn.execute(
        """
        INSERT INTO sources (id, name, root_path, mode, enabled, last_scanned_at, created_at)
        VALUES (?, ?, ?, 'reference', ?, ?, '2026-01-01T00:00:00Z')
        """,
        (source_id, name, root_path, enabled, last_scanned_at),
    )


def _seed_item(
    conn,
    item_id: str,
    source_id: str,
    title: str,
    primary_date: str | None,
    *,
    source_platform: str = "local_file",
    content_type: str = "document",
    domain: str = "Personal",
    availability: str = "available",
    extraction_status: str = "ready",
    canonical_path: str | None = None,
) -> None:
    conn.execute(
        """
        INSERT INTO items (
            id, source_id, content_hash, canonical_path, title, extension,
            availability, extraction_status, domain, content_type, source_platform,
            primary_date, imported_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, '.txt', ?, ?, ?, ?, ?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
        """,
        (
            item_id,
            source_id,
            f"hash-{item_id}",
            canonical_path or f"/archive/{item_id}.txt",
            title,
            availability,
            extraction_status,
            domain,
            content_type,
            source_platform,
            primary_date,
        ),
    )


def test_person_format_arc_chronological_lanes_and_exchanges(tmp_path: Path) -> None:
    client, app = _make_client(tmp_path)
    try:
        runtime = app.state.runtime
        with runtime.db.write() as conn:
            _seed_source(conn, "src-1", "Main Archive", "/archive")
            conn.execute(
                """
                INSERT INTO people (id, display_name, status, created_at, updated_at)
                VALUES ('p-alex', 'Alex Rivera', 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
                """
            )
            items = [
                ("it-icq-1", "ICQ chat 1999", "1999-06-15", "icq", "chat_log"),
                ("it-icq-2", "ICQ chat 2002", "2002-03-10", "icq", "chat_log"),
                ("it-mail-1", "Outlook thread", "2006-09-20", "outlook", "email"),
                ("it-sms-1", "SMS check-in", "2019-11-02", "sms", "sms_log"),
                ("it-li-1", "LinkedIn congrats", "2025-04-08", "linkedin", "message"),
                ("it-photo-1", "Road trip photo", "2012-07-04", "local_file", "photo"),
            ]
            for iid, title, dt, plat, ct in items:
                _seed_item(conn, iid, "src-1", title, dt, source_platform=plat, content_type=ct)
                conn.execute(
                    """
                    INSERT INTO item_people (item_id, person_id, raw_label, normalized_label, role, source)
                    VALUES (?, 'p-alex', 'Alex Rivera', 'alex rivera', 'participant', 'export')
                    """,
                    (iid,),
                )

        res = client.get("/api/people/p-alex")
        assert res.status_code == 200
        body = res.json()
        arc = body["format_arc"]

        assert arc["min_year"] == 1999
        assert arc["max_year"] == 2025
        assert arc["earliest_exchange"]["item_id"] == "it-icq-1"
        assert arc["earliest_exchange"]["source_platform"] == "icq"
        assert arc["latest_exchange"]["item_id"] == "it-li-1"
        assert arc["latest_exchange"]["source_platform"] == "linkedin"

        lane_keys = [lane["lane_key"] for lane in arc["lanes"]]
        assert lane_keys == [
            "platform:icq",
            "platform:outlook",
            "type:photo",
            "platform:sms",
            "platform:linkedin",
        ]
        icq_lane = arc["lanes"][0]
        assert icq_lane["item_count"] == 2
        assert icq_lane["first_year"] == 1999
        assert icq_lane["last_year"] == 2002
    finally:
        app.state.runtime.close()


def test_timeline_gap_explain_identifies_filters_boundaries_offline_and_failures(tmp_path: Path) -> None:
    client, app = _make_client(tmp_path)
    try:
        runtime = app.state.runtime
        with runtime.db.write() as conn:
            _seed_source(conn, "src-main", "Main Archive", "/archive", enabled=1)
            _seed_source(conn, "src-off", "Old External Drive", "/ext-drive", enabled=0, last_scanned_at=None)

            # Outlook spans 2008..2012 with a mid-span hole in 2010
            _seed_item(conn, "m-2008", "src-main", "Mail 2008", "2008-05-01", source_platform="outlook", domain="Career")
            _seed_item(conn, "m-2012", "src-main", "Mail 2012", "2012-05-01", source_platform="outlook", domain="Career")

            # Instagram starts after 2010 (in 2014)
            _seed_item(conn, "ig-2014", "src-main", "IG 2014", "2014-08-10", source_platform="instagram", domain="Social")

            # ICQ ended before 2010 (in 2004)
            _seed_item(conn, "icq-2004", "src-main", "ICQ 2004", "2004-02-11", source_platform="icq", domain="Social")

            # One Personal item in 2010 (so Career filter hides it!)
            _seed_item(conn, "p-2010", "src-main", "Personal Note 2010", "2010-03-15", source_platform="local_file", domain="Personal")

            # Undated/failed file whose path mentions 2010 + offline item
            _seed_item(
                conn,
                "bad-2010",
                "src-main",
                "Corrupt scan 2010",
                None,
                source_platform="local_file",
                extraction_status="failed",
                canonical_path="/archive/scans/2010/corrupt.pdf",
            )
            _seed_item(
                conn,
                "off-2009",
                "src-main",
                "Missing file",
                "2009-01-01",
                source_platform="local_file",
                availability="offline",
            )

        res = client.get("/api/analytics/timeline/gap-explain", params={"year": 2010, "domain": "Career"})
        assert res.status_code == 200
        data = res.json()

        assert data["year"] == 2010
        assert data["filtered_count"] == 0
        assert data["unfiltered_count"] == 1
        assert data["active_filter_hiding_count"] == 1

        plat_status = {p["source_platform"]: p["status"] for p in data["platforms_summary"]}
        assert plat_status["outlook"] == "mid_span_gap"
        assert plat_status["instagram"] == "starts_after"
        assert plat_status["icq"] == "ended_before"

        assert data["offline_or_missing"]["disabled_sources"] == 1
        assert data["offline_or_missing"]["total_items"] == 1
        assert data["extraction_issues"]["total_failed_archive"] == 1
        assert data["extraction_issues"]["undated_or_failed_mentioning_year"] == 1

        reason_codes = {r["code"] for r in data["reasons"]}
        assert "active_filters" in reason_codes
        assert "platform_mid_span_gap" in reason_codes
        assert "platform_starts_after" in reason_codes
        assert "platform_ended_before" in reason_codes
        assert "undated_or_failed_path_match" in reason_codes
        assert "offline_or_unscanned" in reason_codes
    finally:
        app.state.runtime.close()
