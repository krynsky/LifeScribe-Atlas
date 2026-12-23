"""Phase 2 analytics accuracy tests against seeded multi-decade fixtures."""

from __future__ import annotations

import shutil
import time
from pathlib import Path

from fastapi.testclient import TestClient
from lifescribe.api.app import create_app

from tests.conftest import build_synthetic_vault

HEADERS = {"X-LifeScribe-Request": "1"}


def _wait_job(client: TestClient, job_id: str) -> dict:
    for _ in range(150):
        jr = client.get(f"/api/jobs/{job_id}").json()
        if jr["status"] in ("completed", "failed", "cancelled"):
            return jr
        time.sleep(0.05)
    raise AssertionError("Scan job timed out")


def _seed_multi_decade_vault(root: Path) -> Path:
    build_synthetic_vault(root)
    # Add a 1998 email (1990s decade) and a 2005 email (2000s decade) for multi-decade coverage
    comm = root / "Communication"
    eml_1998 = (
        "From: friend@example.com\r\n"
        "To: me@example.com\r\n"
        "Subject: College Graduation 1998\r\n"
        "Date: Sat, 16 May 1998 10:00:00 -0700\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n"
        "\r\n"
        "Congratulations on graduating in 1998!\r\n"
    )
    (comm / "graduation_1998.eml").write_bytes(eml_1998.encode("utf-8"))

    eml_2005 = (
        "From: coworker@example.com\r\n"
        "To: me@example.com\r\n"
        "Subject: Seattle Move 2005\r\n"
        "Date: Mon, 04 Jul 2005 11:30:00 -0700\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n"
        "\r\n"
        "Welcome to Seattle! Let's grab coffee near Pike Place.\r\n"
    )
    (comm / "seattle_2005.eml").write_bytes(eml_2005.encode("utf-8"))

    # Add an exact duplicate file copy to test duplicate content_hash detection
    shutil.copy2(root / "Health" / "lab_results.pdf", root / "Misc" / "lab_results_duplicate_copy.pdf")
    return root


def test_all_five_analytics_endpoints_and_cross_filtering(tmp_path: Path) -> None:
    vault = _seed_multi_decade_vault(tmp_path / "vault")
    app = create_app(data_dir=tmp_path / "data")

    with TestClient(app) as client:
        prev = client.post("/api/sources/preview", json={"root_path": str(vault)}, headers=HEADERS).json()
        created = client.post(
            "/api/sources",
            json={
                "name": "Multi-Decade Vault",
                "root_path": str(vault),
                "folder_domain_map": prev["proposed_folder_domain_map"],
                "auto_scan": True,
                "delete_policy": "keep_missing",
            },
            headers=HEADERS,
        ).json()
        job = _wait_job(client, created["job"]["id"])
        assert job["status"] == "completed"

        # Delete one file and re-scan so Archive Health reports a missing item too
        (vault / "Communication" / "reunion_email.eml").unlink()
        rescan = client.post(f"/api/sources/{created['source']['id']}/scan", headers=HEADERS).json()
        assert _wait_job(client, rescan["id"])["status"] == "completed"

        # 1. Overview KPIs
        ov = client.get("/api/analytics/overview").json()
        kpis = ov["kpis"]
        assert kpis["total_items"] >= 18
        assert kpis["min_year"] == 1998
        assert kpis["max_year"] >= 2024
        assert kpis["countries_count"] == 3  # France, Japan, United States of America
        assert kpis["duplicate_groups"] == 1
        assert kpis["duplicate_files"] == 1
        assert kpis["missing_offline_count"] == 1
        assert kpis["unsupported_count"] == 1
        assert len(ov["timeline_sparkline"]) >= 5

        # 2. Viz 1 — Timeline (decade, year, month + cross-filter)
        tl_dec = client.get("/api/analytics/timeline", params={"granularity": "decade"}).json()
        decades = {s["period"]: s for s in tl_dec["series"]}
        assert {"1990s", "2000s", "2010s", "2020s"}.issubset(decades.keys())
        assert decades["1990s"]["communications"] == 1
        assert decades["2000s"]["communications"] == 1
        assert tl_dec["undated_items"] >= 1  # undated docs stay separate from mtime!

        tl_yr = client.get("/api/analytics/timeline", params={"granularity": "year", "domain": "Websites"}).json()
        yr_periods = [s["period"] for s in tl_yr["series"]]
        assert "2019" in yr_periods and "2020" in yr_periods

        tl_mo = client.get("/api/analytics/timeline", params={"granularity": "month", "year_from": 2024, "year_to": 2024}).json()
        assert any(s["period"] == "2024-07" for s in tl_mo["series"])

        # 3. Viz 2 — Travel Map + Year Range filtering + Offline GeoJSON
        mp = client.get("/api/analytics/map").json()
        assert mp["countries_count"] == 3
        assert {c["country"] for c in mp["countries"]} == {"France", "Japan", "United States of America"}
        assert mp["year_bounds"]["min_year"] == 2022
        assert mp["year_bounds"]["max_year"] == 2024
        assert len(mp["pins"]) >= 3

        # Filter map by year 2023 only -> should include Japan (Google Timeline), exclude France (2022) & SF (2024)
        mp_2023 = client.get("/api/analytics/map", params={"year_from": 2023, "year_to": 2023}).json()
        assert [c["country"] for c in mp_2023["countries"]] == ["Japan"]

        # Offline Natural Earth GeoJSON endpoint
        geo_resp = client.get("/api/analytics/world-geojson")
        assert geo_resp.status_code == 200
        assert "FeatureCollection" in geo_resp.text[:200]

        # 4. Viz 3 — Domains & Content Breakdown
        dom = client.get("/api/analytics/domains").json()
        dom_names = {d["domain"] for d in dom["domains"]}
        assert {"Health", "Finance", "Media", "Websites", "Communication", "Misc"}.issubset(dom_names)
        assert any(ct["content_type"] == "blog_post" for ct in dom["content_types"])
        assert any(e["extension"] == ".pdf" for e in dom["extensions"])
        assert len(dom["domains_over_time"]) >= 4

        # 5. Viz 4 — Archive Health & Coverage
        hl = client.get("/api/analytics/health").json()
        assert hl["kpis"]["duplicate_groups"] == 1
        assert hl["kpis"]["reclaimable_bytes"] > 0
        assert len(hl["duplicate_groups"][0]["items"]) == 2
        assert hl["kpis"]["missing_count"] == 1
        assert len(hl["missing_offline_items"]) == 1
        assert hl["kpis"]["unsupported_count"] == 1
        assert hl["unsupported_by_ext"][0]["extension"] == ".qdf"
        assert hl["kpis"]["pdfs_needing_ocr_count"] == 1
        assert hl["pdfs_needing_ocr"][0]["title"] == "scanned_xray_receipt"
        assert hl["kpis"]["unclassified_count"] >= 2

        # 6. Viz 5 — Top Mentions & Yearly Sparklines
        men = client.get("/api/analytics/mentions").json()
        people_names = {p["value"] for p in men["people"]}
        assert {"Alice Rivera", "Bob Rivera", "Maya Lin"}.issubset(people_names)
        alice = next(p for p in men["people"] if p["value"] == "Alice Rivera")
        assert alice["verified"] is False
        assert alice["yearly_trend"] == [{"year": 2024, "count": 1}]

        place_labels = {p["value"] for p in men["places"]}
        assert any("San Francisco" in p for p in place_labels)
        assert any("Paris" in p for p in place_labels)
        assert len(men["keywords"]) > 0


def test_overview_and_mentions_use_canonical_people(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        src = app.state.runtime.sources.create(name="Canonical People Vault", root_path=str(tmp_path / "vault"))
        src_id = src["id"]

        def _seed(
            path: str,
            title: str,
            primary_date: str,
            labels: list[str],
            extra_tags: list[tuple[str, str]] | None = None,
        ) -> None:
            tags_payload = [
                {"tag_type": "person", "value": lbl, "source": "export", "verified": False} for lbl in labels
            ]
            for ttype, val in extra_tags or []:
                tags_payload.append({"tag_type": ttype, "value": val, "source": "export", "verified": False})
            app.state.runtime.items.upsert_scanned_item(
                existing_item_id=None,
                source_id=src_id,
                parent_item_id=None,
                canonical_path=path,
                content_hash=f"hash_{path}",
                sidecar_hash="",
                title=title,
                extension=".eml",
                mime_type="message/rfc822",
                file_size=512,
                file_mtime=1700000000.0,
                extraction_status="ready",
                extractor_name="test",
                warning="",
                domain="Communication",
                domain_source="auto",
                content_type="email",
                source_platform="outlook",
                privacy_label="private",
                primary_date=primary_date,
                primary_date_type="sent",
                word_count=10,
                duration_seconds=None,
                metadata={},
                chunks=[{"locator": "Body", "text": title}],
                dates=[{"date_value": primary_date, "date_type": "sent", "source": "header"}],
                locations=[],
                tags=tags_payload,
            )

        # Item 1: mentions Mark by canonical name + non-person tag + duplicate keyword matching person name
        _seed(
            "item1.eml",
            "Note 1",
            "2024-01-10",
            ["Mark Krynsky"],
            extra_tags=[("category", "ICQ"), ("keyword", "Mark Krynsky")],
        )
        # Item 2: mentions Mark by email alias only
        _seed("item2.eml", "Note 2", "2024-02-10", ["MARK@KRYNSKY.COM"], extra_tags=[("category", "Sent Items")])
        # Item 3: mentions BOTH canonical name and email alias (must count once after merge)
        _seed("item3.eml", "Note 3", "2024-03-10", ["Mark Krynsky", "MARK@KRYNSKY.COM"])
        # Item 4: mentions a non-person noise label that will be ignored
        _seed("item4.eml", "Note 4", "2024-04-10", ["Paxil"])

        people = client.get("/api/people", params={"limit": 100}).json()["people"]
        by_name = {p["display_name"]: p for p in people}
        assert {"Mark Krynsky", "MARK@KRYNSKY.COM", "Paxil"}.issubset(by_name.keys())

        mark_id = by_name["Mark Krynsky"]["id"]
        alias_id = by_name["MARK@KRYNSKY.COM"]["id"]
        paxil_id = by_name["Paxil"]["id"]

        # Merge the email alias into Mark Krynsky
        merge_resp = client.post(
            "/api/people/merge",
            json={"source_person_ids": [alias_id], "target_person_id": mark_id},
            headers=HEADERS,
        )
        assert merge_resp.status_code == 200

        # Ignore Paxil
        ignore_resp = client.patch(
            f"/api/people/{paxil_id}",
            json={"status": "ignored"},
            headers=HEADERS,
        )
        assert ignore_resp.status_code == 200

        # Verify /api/analytics/overview top_people
        ov = client.get("/api/analytics/overview").json()
        top_people = ov["top_people"]
        top_names = {p["value"] for p in top_people}
        assert top_names == {"Mark Krynsky"}
        mark_ov = top_people[0]
        assert mark_ov["person_id"] == mark_id
        assert mark_ov["count"] == 3  # distinct items (item1, item2, item3 — not 4!)

        # Verify /api/analytics/mentions people
        men = client.get("/api/analytics/mentions").json()
        men_names = {p["value"] for p in men["people"]}
        assert men_names == {"Mark Krynsky"}
        mark_men = men["people"][0]
        assert mark_men["person_id"] == mark_id
        assert mark_men["item_count"] == 3
        assert mark_men["yearly_trend"] == [{"year": 2024, "count": 3}]

        # Verify /api/items/facets separates canonical top_people from top_tags
        facets = client.get("/api/items/facets").json()
        assert {p["value"] for p in facets["top_people"]} == {"Mark Krynsky"}
        assert facets["top_people"][0]["person_id"] == mark_id
        assert facets["top_people"][0]["count"] == 3

        tag_values = {t["value"] for t in facets["top_tags"]}
        assert {"ICQ", "Sent Items"}.issubset(tag_values)
        assert "Mark Krynsky" not in tag_values
        assert "MARK@KRYNSKY.COM" not in tag_values
        assert "Paxil" not in tag_values


def test_country_filter_scopes_multi_country_location_history_to_country(tmp_path: Path) -> None:
    """Filtering by country on a multi-country location_history item returns only that country's points."""
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        rt = app.state.runtime
        src_id = "src-multi-country"
        item_id = "item-timeline-multi"
        now = "2026-01-01T00:00:00Z"
        with rt.db.write() as conn:
            conn.execute(
                """
                INSERT INTO sources (id, name, root_path, mode, created_at)
                VALUES (?, ?, ?, 'reference', ?)
                """,
                (src_id, "Timeline Source", str(tmp_path / "timeline"), now),
            )
            conn.execute(
                """
                INSERT INTO items (
                    id, source_id, content_hash, canonical_path, title, extension,
                    extraction_status, domain, content_type, source_platform,
                    primary_date, imported_at, updated_at
                )
                VALUES (?, ?, 'hash-tl', '/timeline.json', 'Timeline.json', '.json',
                        'ready', 'Travel', 'location_history', 'google_timeline',
                        '2024-08-25', ?, ?)
                """,
                (item_id, src_id, now, now),
            )
            conn.executemany(
                """
                INSERT INTO item_locations (
                    item_id, latitude, longitude, country, city, place_label,
                    visited_at, visited_end_at, date_day, start_ts, location_kind, metadata_json, source
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'visit', ?, 'google_timeline')
                """,
                [
                    (item_id, 40.4168, -3.7038, "Spain", "Madrid", "Madrid", "2024-08-25T08:00:00-07:00", "2024-08-25T09:30:00-07:00", "2024-08-25", 1724598000, '{"utc_offset_minutes": 120}'),
                    (item_id, 41.3874, 2.1686, "Spain", "Barcelona", "Barcelona", "2024-08-26T12:00:00-07:00", "2024-08-26T13:00:00-07:00", "2024-08-26", 1724698800, '{"utc_offset_minutes": 120}'),
                    (item_id, 34.0522, -118.2437, "United States of America", "Los Angeles", "LA", "2025-01-10T09:00:00-08:00", "2025-01-10T10:00:00-08:00", "2025-01-10", 1736528400, '{"utc_offset_minutes": -480}'),
                ],
            )

        mp = client.get("/api/analytics/map", params={"country": "Spain"}).json()
        assert mp["countries_count"] == 1
        assert [c["country"] for c in mp["countries"]] == ["Spain"]
        assert mp["total_points"] == 2
        assert mp["year_bounds"] == {"min_year": 2024, "max_year": 2024}
        assert {p["country"] for p in mp["pins"]} == {"Spain"}
        madrid_pin = next(p for p in mp["pins"] if p["city"] == "Madrid")
        # 08:00-07:00 (15:00 UTC) converted to Spain CEST (+02:00) = 17:00+02:00
        assert madrid_pin["first_visited_at"] == "2024-08-25T17:00:00+02:00"
        assert madrid_pin["last_visited_at"] == "2024-08-25T17:00:00+02:00"
        assert len(madrid_pin["visits"]) == 1
        assert madrid_pin["visits"][0]["visited_end_at"] == "2024-08-25T18:30:00+02:00"
        assert madrid_pin["visits"][0]["date_day"] == "2024-08-25"

        detail = client.get("/api/analytics/map/detail", params={"country": "Spain"}).json()
        assert detail["date_from"] == "2024-08-26"
        assert len(detail["events"]) == 1
        assert detail["events"][0]["country"] == "Spain"
        assert detail["events"][0]["visited_at"] == "2024-08-26T21:00:00+02:00"

        ov = client.get("/api/analytics/overview", params={"country": "Spain"}).json()
        assert ov["kpis"]["countries_count"] == 1
        assert [c["country"] for c in ov["top_countries"]] == ["Spain"]


def test_travel_map_deduplicates_parent_export_containers_and_attaches_snippets(tmp_path: Path) -> None:
    """Geolocated parent export bundles are omitted when their child posts have locations, and snippets are attached."""
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        rt = app.state.runtime
        src_id = "src-fb"
        parent_id = "item-fb-bundle"
        child_id = "item-fb-post-1"
        now = "2026-01-01T00:00:00Z"
        with rt.db.write() as conn:
            conn.execute(
                "INSERT INTO sources (id, name, root_path, mode, created_at) VALUES (?, ?, ?, 'reference', ?)",
                (src_id, "Facebook", str(tmp_path / "fb"), now),
            )
            conn.execute(
                """
                INSERT INTO items (
                    id, source_id, parent_item_id, content_hash, canonical_path, title, extension,
                    extraction_status, domain, content_type, source_platform,
                    primary_date, imported_at, updated_at
                ) VALUES
                (?, ?, NULL, 'h-parent', '/fb.json', 'Facebook Posts (1419)', '.json', 'ready', 'Social', 'social_post', 'facebook', '2024-06-20', ?, ?),
                (?, ?, ?, 'h-child', '/fb.json#1', 'Copa America game 1!', '.json', 'ready', 'Social', 'social_post', 'facebook', '2024-06-20T23:42:52Z', ?, ?)
                """,
                (parent_id, src_id, now, now, child_id, src_id, parent_id, now, now),
            )
            conn.execute(
                """
                INSERT INTO item_locations (
                    item_id, latitude, longitude, country, region, city, place_label,
                    visited_at, date_day, start_ts, location_kind, source
                ) VALUES
                (?, 33.7554, -84.4006, 'United States of America', 'Georgia', 'Atlanta', 'Mercedes-Benz Stadium', '2024-06-20T23:42:52Z', '2024-06-20', 1718926972, 'point', 'export'),
                (?, 33.7554, -84.4006, 'United States of America', 'Georgia', 'Atlanta', 'Mercedes-Benz Stadium', '2024-06-20T23:42:52Z', '2024-06-20', 1718926972, 'point', 'export')
                """,
                (parent_id, child_id),
            )
            conn.execute(
                "INSERT INTO chunks (item_id, chunk_index, locator, text) VALUES (?, 0, 'Post 1', ?)",
                (child_id, "Great atmosphere at the stadium tonight — Argentina won 2-0!"),
            )

        mp = client.get("/api/analytics/map", params={"content_type": "social_post"}).json()
        assert mp["total_points"] == 1
        assert mp["geotagged_items"] == 1
        assert len(mp["pins"]) == 1
        pin = mp["pins"][0]
        assert pin["type_counts"] == {"social_post": 1}
        assert len(pin["visits"]) == 1
        v = pin["visits"][0]
        assert v["item_id"] == child_id
        assert v["title"] == "Copa America game 1!"
        assert v["source_platform"] == "facebook"
        assert "Argentina won 2-0!" in (v["snippet"] or "")

        # Map facets should only return domains/types/countries with >= 1 geolocated non-container item
        mf = client.get("/api/analytics/map/facets").json()
        assert mf["domains"] == [{"value": "Social", "count": 1}]
        assert mf["content_types"] == [{"value": "social_post", "count": 1}]
        assert mf["countries"] == [{"value": "United States of America", "count": 1}]



