from __future__ import annotations

from pathlib import Path

from lifescribe.db.connection import Database
from lifescribe.db.repositories.analytics import AnalyticsRepository


def _setup_db(tmp_path: Path) -> tuple[Database, AnalyticsRepository]:
    db = Database(tmp_path / "test_timeline.db")
    db.run_migrations()
    return db, AnalyticsRepository(db)


def test_chronological_feed_enrichment_and_active_days(tmp_path: Path) -> None:
    db, repo = _setup_db(tmp_path)
    now = "2026-05-01T00:00:00Z"

    with db.write() as conn:
        conn.execute(
            """
            INSERT INTO sources (id, name, root_path, enabled, created_at)
            VALUES ('src1', 'Test Source', '/tmp/test', 1, ?)
            """,
            (now,),
        )
        # Day 1: 2025-06-10
        conn.execute(
            """
            INSERT INTO items (id, source_id, content_hash, canonical_path, title, extension,
                               content_type, domain, primary_date, word_count, availability,
                               extraction_status, imported_at, updated_at)
            VALUES ('i1', 'src1', 'h1', '/tmp/a.eml', 'Trip Planning Email', '.eml',
                    'email', 'Personal', '2025-06-10T09:15:00', 42, 'available',
                    'ready', ?, ?)
            """,
            (now, now),
        )
        # Day 2: 2025-06-15 (target day)
        conn.execute(
            """
            INSERT INTO items (id, source_id, content_hash, canonical_path, title, extension,
                               content_type, domain, primary_date, word_count, availability,
                               extraction_status, imported_at, updated_at)
            VALUES ('i2', 'src1', 'h2', '/tmp/b.eml', 'Coffee in Seattle', '.eml',
                    'email', 'Personal', '2025-06-15T10:30:00', 55, 'available',
                    'ready', ?, ?)
            """,
            (now, now),
        )
        # Day 3: 2025-06-20
        conn.execute(
            """
            INSERT INTO items (id, source_id, content_hash, canonical_path, title, extension,
                               content_type, domain, primary_date, word_count, availability,
                               extraction_status, imported_at, updated_at)
            VALUES ('i3', 'src1', 'h3', '/tmp/c.txt', 'Later Note', '.txt',
                    'note', 'Personal', '2025-06-20T14:00:00', 20, 'available',
                    'ready', ?, ?)
            """,
            (now, now),
        )
        # Chunk snippet for i2
        conn.execute(
            """
            INSERT INTO chunks (item_id, chunk_index, locator, text)
            VALUES ('i2', 0, 'body', 'Met Alice downtown for espresso and walked by the waterfront.')
            """
        )
        # Canonical person + link to i2
        conn.execute(
            """
            INSERT INTO people (id, display_name, status, is_primary_user, created_at, updated_at)
            VALUES ('p1', 'Alice Smith', 'active', 0, ?, ?)
            """,
            (now, now),
        )
        conn.execute(
            """
            INSERT INTO item_people (item_id, person_id, raw_label, normalized_label, identifier_type, role, source)
            VALUES ('i2', 'p1', 'Alice Smith', 'alice smith', 'name', 'participant', 'extractor')
            """
        )
        # Concept tag + link to i2
        conn.execute(
            """
            INSERT INTO concepts (id, pref_label, normalized_label, concept_kind, status, created_at, updated_at)
            VALUES ('c1', 'Coffee', 'coffee', 'topic', 'canonical', ?, ?)
            """,
            (now, now),
        )
        conn.execute(
            """
            INSERT INTO item_concepts (item_id, concept_id, raw_label, normalized_label, source)
            VALUES ('i2', 'c1', 'Coffee', 'coffee', 'export')
            """
        )
        # Location for i2
        conn.execute(
            """
            INSERT INTO item_locations (item_id, latitude, longitude, city, country, place_label,
                                        visited_at, date_day, location_kind, source, verified)
            VALUES ('i2', 47.6062, -122.3321, 'Seattle', 'United States of America', 'Pike Place',
                    '2025-06-15T10:30:00', '2025-06-15', 'visit', 'exif', 1)
            """
        )
        # Health daily metrics + workout on 2025-06-15
        conn.execute(
            """
            INSERT INTO health_daily_metrics (item_id, date_day, year, month, source_platform,
                                              steps, sleep_total_min, sleep_score, rhr_bpm, readiness_score)
            VALUES ('i2', '2025-06-15', 2025, 6, 'oura', 9450, 460, 84, 54, 88)
            """
        )
        conn.execute(
            """
            INSERT INTO health_workouts (item_id, date_day, activity_type, duration_sec, source_platform)
            VALUES ('i2', '2025-06-15', 'Running', 2400, 'oura')
            """
        )
        # Finance transaction on 2025-06-15
        conn.execute(
            """
            INSERT INTO financial_transactions (item_id, tx_date, tx_year, tx_month, payee, amount, is_transfer)
            VALUES ('i2', '2025-06-15', 2025, 6, 'Espresso Vivace', -12.50, 0)
            """
        )
        # Family birthday on 06-15
        conn.execute(
            """
            INSERT INTO genealogy_individuals (id, item_id, xref, display_name, given_name, surname,
                                               birth_date, kinship_label, is_deceased, created_at, updated_at)
            VALUES ('g1', 'i2', '@I1@', 'Bob Krynsky', 'Bob', 'Krynsky',
                    '1980-06-15', 'Brother', 0, ?, ?)
            """,
            (now, now),
        )

    res = repo.chronological_feed(date_from="2025-06-15", date_to="2025-06-15")
    assert res["prev_active_day"] == "2025-06-10"
    assert res["next_active_day"] == "2025-06-20"
    assert len(res["days"]) == 1

    day = res["days"][0]
    assert day["date"] == "2025-06-15"
    assert len(day["timed"]) == 1
    entry = day["timed"][0]
    assert "Met Alice downtown" in (entry.get("snippet") or "")
    assert entry["people"][0]["display_name"] == "Alice Smith"
    assert entry["tags"][0]["label"] == "Coffee"

    summary = day["summary"]
    assert "Seattle, United States of America" in summary["places"]
    assert summary["people"][0]["display_name"] == "Alice Smith"
    assert summary["health"]["steps"] == 9450
    assert summary["health"]["workouts_count"] == 1
    assert summary["health"]["workout_minutes"] == 40
    assert summary["finance"]["transactions_count"] == 1
    assert summary["finance"]["total_spend"] == 12.5
    assert len(summary["family_events"]) == 1
    assert summary["family_events"][0]["display_name"] == "Bob Krynsky"

    # Activity calendar heatmap endpoint
    act = repo.timeline_activity(year=2025)
    assert act["year"] == 2025
    assert act["active_days_count"] == 3
    assert act["total_entries"] == 3
    assert len(act["available_years"]) == 1
    assert act["available_years"][0]["year"] == 2025
    assert [d["date"] for d in act["days"]] == ["2025-06-10", "2025-06-15", "2025-06-20"]

    # Phase 2: Person & Concept filtering
    by_person = repo.timeline_activity(year=2025, person_id="p1")
    assert by_person["active_days_count"] == 1
    assert by_person["days"][0]["date"] == "2025-06-15"

    by_concept = repo.timeline_activity(year=2025, concept_id="c1")
    assert by_concept["active_days_count"] == 1
    assert by_concept["days"][0]["date"] == "2025-06-15"

    # Phase 2: Interleaved structured layers (Health workout + Finance opt-in)
    # By default include_health=True, include_finance=False
    all_day_types_default = [e["entry_type"] for e in day["all_day"]]
    assert "health_workout" in all_day_types_default
    assert "finance_transaction" not in all_day_types_default

    res_with_fin = repo.chronological_feed(
        date_from="2025-06-15",
        date_to="2025-06-15",
        include_finance=True,
    )
    all_day_types_fin = [e["entry_type"] for e in res_with_fin["days"][0]["all_day"]]
    assert "finance_transaction" in all_day_types_fin

    # Exact-date family event on 1980-06-15
    res_fam = repo.chronological_feed(date_from="1980-06-15", date_to="1980-06-15")
    assert len(res_fam["days"]) == 1
    fam_entries = [e for e in res_fam["days"][0]["all_day"] if e["entry_type"] == "family_event"]
    assert len(fam_entries) == 1
    assert fam_entries[0]["title"] == "Birth of Bob Krynsky"

    # Phase 3: Overview timeline words + workouts + Year-in-Review + On This Day
    ov = repo.timeline(granularity="year")
    assert len(ov["series"]) == 1
    assert ov["series"][0]["period"] == "2025"
    assert ov["series"][0]["words"] == 42 + 55 + 20
    assert ov["series"][0]["workouts_count"] == 1

    yr_rev = repo.timeline_year_review(year=2025)
    assert yr_rev["year"] == 2025
    assert yr_rev["total_items"] == 3
    assert yr_rev["total_words"] == 117
    assert yr_rev["top_people"][0]["display_name"] == "Alice Smith"
    assert yr_rev["top_tags"][0]["label"] == "Coffee"
    assert yr_rev["health"]["workouts_count"] == 1
    assert yr_rev["finance"]["transactions_count"] == 1

    otd = repo.timeline_on_this_day(month_day="06-15")
    assert otd["month_day"] == "06-15"
    assert otd["distinct_years"] == 1
    assert otd["years"][0]["year"] == 2025
    assert otd["years"][0]["items"][0]["title"] == "Coffee in Seattle"
    assert len(otd["family_events"]) == 1
    assert otd["family_events"][0]["display_name"] == "Bob Krynsky"
