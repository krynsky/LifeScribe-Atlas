from __future__ import annotations

from pathlib import Path

from lifescribe.db.connection import Database
from lifescribe.db.repositories.analytics import AnalyticsRepository


def _setup_db(tmp_path: Path) -> tuple[Database, AnalyticsRepository]:
    db = Database(tmp_path / "test_map.db")
    db.run_migrations()
    return db, AnalyticsRepository(db)


def test_map_facets_travel_stats_detail_and_trips(tmp_path: Path) -> None:
    db, repo = _setup_db(tmp_path)
    now = "2026-05-01T00:00:00Z"

    with db.write() as conn:
        conn.execute(
            "INSERT INTO sources (id, name, root_path, enabled, created_at) VALUES ('s1', 'Src', '/tmp/s1', 1, ?)",
            (now,),
        )
        # Location history item + photo item + social post item
        conn.execute(
            """
            INSERT INTO items (id, source_id, content_hash, canonical_path, title, extension,
                               content_type, domain, source_platform, primary_date, word_count,
                               availability, extraction_status, imported_at, updated_at)
            VALUES
              ('loc1', 's1', 'h_loc', '/tmp/tl.json', 'Timeline', '.json', 'location_history', 'Travel & Places', 'google_timeline', '2025-06-01T00:00:00Z', 0, 'available', 'ready', ?, ?),
              ('ph1',  's1', 'h_ph',  '/tmp/p.jpg',   'Paris Photo', '.jpg', 'photo', 'Travel & Places', 'camera_exif', '2025-07-02T14:00:00Z', 0, 'available', 'ready', ?, ?),
              ('sp1',  's1', 'h_sp',  '/tmp/sp.json', 'Paris Tweet', '.json', 'social_post', 'Social', 'twitter', '2025-07-02T16:00:00Z', 12, 'available', 'ready', ?, ?)
            """,
            (now, now, now, now, now, now),
        )
        # Canonical person & tag linked to ph1
        conn.execute(
            "INSERT INTO people (id, display_name, status, is_primary_user, created_at, updated_at) VALUES ('p1', 'Jane Doe', 'active', 0, ?, ?)",
            (now, now),
        )
        conn.execute(
            "INSERT INTO item_people (item_id, person_id, raw_label, normalized_label, identifier_type, role, source) VALUES ('ph1', 'p1', 'Jane Doe', 'jane doe', 'name', 'subject', 'manual')"
        )
        conn.execute(
            "INSERT INTO concepts (id, pref_label, normalized_label, concept_kind, status, created_at, updated_at) VALUES ('c1', 'Vacation', 'vacation', 'topic', 'canonical', ?, ?)",
            (now, now),
        )
        conn.execute(
            "INSERT INTO item_concepts (item_id, concept_id, raw_label, normalized_label, source) VALUES ('ph1', 'c1', 'Vacation', 'vacation', 'manual')"
        )

        # Home visits in Los Angeles, USA
        conn.execute(
            """
            INSERT INTO item_locations (item_id, latitude, longitude, country, region, city, place_label,
                                        visited_at, visited_end_at, date_day, start_ts, end_ts,
                                        location_kind, activity_type, distance_meters, metadata_json, source, verified)
            VALUES
              ('loc1', 34.0522, -118.2437, 'United States of America', 'California', 'Los Angeles', 'HOME',
               '2025-06-01T08:00:00Z', '2025-06-01T20:00:00Z', '2025-06-01', 1748764800, 1748808000,
               'visit', NULL, NULL, '{"semantic_type": "HOME"}', 'google_timeline', 1),
              ('loc1', 34.0522, -118.2437, 'United States of America', 'California', 'Los Angeles', 'Coffee Shop',
               '2025-06-02T09:00:00Z', '2025-06-02T10:00:00Z', '2025-06-02', 1748854800, 1748858400,
               'visit', NULL, NULL, '{}', 'google_timeline', 1),
              ('loc1', 33.9416, -118.4085, 'United States of America', 'California', 'Los Angeles', 'Flight to Paris',
               '2025-07-01T18:00:00Z', '2025-07-02T05:00:00Z', '2025-07-01', 1751392800, 1751432400,
               'activity', 'FLYING', 9100000, '{}', 'google_timeline', 1),
              ('loc1', 48.8566, 2.3522, 'France', 'Ile-de-France', 'Paris', 'Louvre Museum',
               '2025-07-02T10:00:00Z', '2025-07-02T13:00:00Z', '2025-07-02', 1751450400, 1751461200,
               'visit', NULL, NULL, '{}', 'google_timeline', 1),
              ('loc1', 48.8584, 2.2945, 'France', 'Ile-de-France', 'Paris', 'Eiffel Tower',
               '2025-07-03T11:00:00Z', '2025-07-03T13:00:00Z', '2025-07-03', 1751540400, 1751547600,
               'visit', NULL, NULL, '{}', 'google_timeline', 1),
              ('ph1', 48.8566, 2.3522, 'France', 'Ile-de-France', 'Paris', 'Louvre Museum',
               '2025-07-02T14:00:00Z', NULL, '2025-07-02', 1751464800, NULL,
               'point', NULL, NULL, '{}', 'exif_gps', 1),
              ('sp1', 48.8566, 2.3522, 'France', 'Ile-de-France', 'Paris', 'Paris',
               '2025-07-02T16:00:00Z', NULL, '2025-07-02', 1751472000, NULL,
               'point', NULL, NULL, '{}', 'twitter_export', 1)
            """
        )
        # Update end coords on flight row
        conn.execute(
            "UPDATE item_locations SET end_latitude = 49.0097, end_longitude = 2.5479 WHERE activity_type = 'FLYING'"
        )
        # Health & Finance context on 2025-07-02
        conn.execute(
            """
            INSERT INTO health_daily_metrics (item_id, date_day, year, month, source_platform, steps, sleep_total_min)
            VALUES ('loc1', '2025-07-02', 2025, 7, 'oura', 14200, 420)
            """
        )
        conn.execute(
            """
            INSERT INTO health_workouts (item_id, date_day, activity_type, duration_sec, source_platform)
            VALUES ('loc1', '2025-07-02', 'Walking', 3600, 'oura')
            """
        )
        conn.execute(
            """
            INSERT INTO financial_transactions (item_id, tx_date, tx_year, tx_month, payee, category, top_category, amount, is_transfer)
            VALUES ('loc1', '2025-07-02', 2025, 7, 'Bistro Paris', 'Dining', 'Food', -85.50, 0)
            """
        )

    # 1. Facets include platforms, people, concepts
    facets = repo.map_facets()
    assert any(p["value"] == "google_timeline" for p in facets["source_platforms"])
    assert any(p["id"] == "p1" and p["label"] == "Jane Doe" for p in facets["people"])
    assert any(c["id"] == "c1" and c["label"] == "Vacation" for c in facets["concepts"])

    # 2. travel_map includes KPI summary, flights, regions, mobility, yearly stats, top_places, media_items
    m = repo.travel_map()
    assert m["countries_count"] == 2
    assert m["us_states_count"] == 1
    assert m["kpi_summary"]["flights_count"] == 1
    assert m["kpi_summary"]["flights_km"] == 9100.0
    assert m["kpi_summary"]["photos_videos_count"] == 1
    assert m["kpi_summary"]["social_posts_count"] == 1
    assert len(m["flights"]) == 1
    assert m["flights"][0]["to_lat"] == 49.0097
    assert any(mode["mode"] == "Flying" for mode in m["mobility_modes"])
    assert len(m["yearly_stats"]) == 1 and m["yearly_stats"][0]["year"] == 2025
    assert any(pl["place_label"] == "Louvre Museum" and not pl["is_home_or_work"] for pl in m["top_places"])
    assert any(pl["place_label"] == "HOME" and pl["is_home_or_work"] for pl in m["top_places"])
    assert len(m["media_items"]) == 1 and m["media_items"][0]["item_id"] == "ph1"

    # Filter by person_id
    m_person = repo.travel_map(person_id="p1")
    assert m_person["geotagged_items"] == 1
    assert m_person["countries_count"] == 1

    # 3. map_detail includes day_context (health + finance)
    detail = repo.map_detail(date_from="2025-07-02", date_to="2025-07-02")
    assert detail["day_context"]["health"]["total_steps"] == 14200
    assert detail["day_context"]["health"]["workouts_count"] == 1
    assert detail["day_context"]["finance"]["tx_count"] == 1
    assert detail["day_context"]["finance"]["total_spend"] == 85.5

    # 4. map_trips detects home base and international France trip with cover photo
    trips_resp = repo.map_trips()
    assert trips_resp["home_base"] is not None
    assert trips_resp["home_base"]["city"] == "Los Angeles"
    assert len(trips_resp["trips"]) == 1
    trip = trips_resp["trips"][0]
    assert trip["category"] == "international"
    assert "France" in trip["title"]
    assert trip["date_from"] == "2025-07-02"
    assert trip["date_to"] == "2025-07-03"
    assert trip["days_count"] == 2
    assert trip["cover_photo_id"] == "ph1"
