from __future__ import annotations

from pathlib import Path

from lifescribe.db.connection import Database
from lifescribe.db.repositories.items import ItemsRepository, rebuild_item_fts


def _setup_reader_db(tmp_path: Path) -> tuple[Database, ItemsRepository]:
    db = Database(tmp_path / "test_reader.db")
    db.run_migrations()
    now = "2026-05-01T00:00:00Z"

    with db.write() as conn:
        conn.execute(
            """
            INSERT INTO sources (id, name, root_path, enabled, created_at)
            VALUES ('src1', 'Archive Source', '/tmp/archive', 1, ?)
            """,
            (now,),
        )
        conn.execute(
            """
            INSERT INTO items (id, source_id, content_hash, canonical_path, title, extension,
                               content_type, source_platform, domain, privacy_label, primary_date,
                               word_count, user_notes, availability, extraction_status, imported_at, updated_at)
            VALUES
                ('i1', 'src1', 'h1', '/tmp/a.md', 'Kyoto Travel Notes', '.md',
                 'note', 'local_file', 'Travel & Places', 'private', '2022-04-12',
                 120, 'Favorite spring trip', 'available', 'ready', ?, ?),
                ('i2', 'src1', 'h2', '/tmp/b.eml', 'Tax Receipt 2024', '.eml',
                 'email', 'outlook', 'Finance', 'restricted', '2024-04-12',
                 85, '', 'available', 'ready', ?, ?),
                ('i3', 'src1', 'h3', '/tmp/c.jpg', 'Kyoto Temple Photo', '.jpg',
                 'photo', 'camera_exif', 'Travel & Places', 'shareable', '2022-04-15',
                 0, '', 'available', 'metadata_only', ?, ?)
            """,
            (now, now, now, now, now, now),
        )
        conn.execute(
            """
            INSERT INTO chunks (item_id, chunk_index, locator, text)
            VALUES
                ('i1', 0, 'Body', 'Walking through Arashiyama bamboo grove in Kyoto.'),
                ('i2', 0, 'Body', 'Annual tax filing receipt and summary.')
            """
        )
        conn.execute(
            """
            INSERT INTO item_locations (item_id, latitude, longitude, country, city, place_label, source)
            VALUES
                ('i1', 35.0116, 135.7681, 'Japan', 'Kyoto', 'Arashiyama', 'manual'),
                ('i3', 35.0116, 135.7681, 'Japan', 'Kyoto', 'Kinkaku-ji', 'exif_gps')
            """
        )
        conn.execute(
            """
            INSERT INTO concepts (id, pref_label, normalized_label, concept_kind, status, created_at, updated_at)
            VALUES ('c1', 'Japan Trip', 'japan trip', 'topic', 'canonical', ?, ?)
            """,
            (now, now),
        )
        conn.execute(
            """
            INSERT INTO item_concepts (item_id, concept_id, raw_label, normalized_label, source, verified)
            VALUES ('i1', 'c1', 'Japan Trip', 'japan trip', 'manual', 1),
                   ('i3', 'c1', 'Japan Trip', 'japan trip', 'manual', 1)
            """
        )
        conn.execute(
            """
            INSERT INTO people (id, display_name, relationship, status, is_primary_user, created_at, updated_at)
            VALUES
                ('p1', 'Alice Friend', 'friend', 'active', 0, ?, ?),
                ('p2', 'Bob Colleague', 'colleague', 'active', 0, ?, ?)
            """,
            (now, now, now, now),
        )
        conn.execute(
            """
            INSERT INTO item_people (item_id, person_id, raw_label, normalized_label, source, verified)
            VALUES
                ('i1', 'p1', 'Alice Friend', 'alice friend', 'manual', 1),
                ('i3', 'p1', 'Alice Friend', 'alice friend', 'xmp_mwg_face', 1),
                ('i2', 'p2', 'Bob Colleague', 'bob colleague', 'export', 1)
            """
        )
        for iid in ("i1", "i2", "i3"):
            rebuild_item_fts(conn, iid)

    return db, ItemsRepository(db)


def test_search_new_filters_and_histogram(tmp_path: Path) -> None:
    _db, repo = _setup_reader_db(tmp_path)

    # has_notes filter
    notes_res = repo.search_items(has_notes=True)
    assert [it["id"] for it in notes_res["items"]] == ["i1"]

    # has_location filter
    loc_res = repo.search_items(has_location=True)
    assert {it["id"] for it in loc_res["items"]} == {"i1", "i3"}

    # month_day (On This Day) filter
    otd_res = repo.search_items(month_day="04-12")
    assert {it["id"] for it in otd_res["items"]} == {"i1", "i2"}

    # Histogram global vs filtered
    hist_all = repo.get_histogram()
    assert hist_all["years"] == [{"year": 2022, "count": 2}, {"year": 2024, "count": 1}]

    hist_travel = repo.get_histogram(domain="Travel & Places")
    assert hist_travel["years"] == [{"year": 2022, "count": 2}]

    hist_fts = repo.get_histogram(q="Kyoto")
    assert hist_fts["years"] == [{"year": 2022, "count": 2}]


def test_global_and_filtered_facets_with_concepts_and_privacy(tmp_path: Path) -> None:
    _db, repo = _setup_reader_db(tmp_path)

    global_facets = repo.get_facets()
    assert global_facets["filtered"] is False
    assert global_facets["top_concepts"][0]["concept_id"] == "c1"
    assert global_facets["top_concepts"][0]["count"] == 2
    assert len(global_facets["privacy_labels"]) == 3

    filtered = repo.get_facets(domain="Finance")
    assert filtered["filtered"] is True
    assert filtered["domains"] == [{"value": "Finance", "count": 1}]
    assert filtered["countries"] == []
    assert filtered["years"] == [{"value": 2024, "count": 1}]
    assert [p["person_id"] for p in filtered["top_people"]] == ["p2"]
    assert filtered["top_concepts"] == []


def test_list_people_sort_and_relationship(tmp_path: Path) -> None:
    _db, repo = _setup_reader_db(tmp_path)

    by_count = repo.list_people(has_text=False, sort="count_desc")
    assert [p["person_id"] for p in by_count["people"]] == ["p1", "p2"]
    assert by_count["people"][0]["relationship"] == "friend"

    by_recent = repo.list_people(has_text=False, sort="recent_desc")
    assert [p["person_id"] for p in by_recent["people"]] == ["p2", "p1"]

    friends_only = repo.list_people(has_text=False, relationship="friend")
    assert [p["person_id"] for p in friends_only["people"]] == ["p1"]


def test_hydrate_items_by_ids(tmp_path: Path) -> None:
    _db, repo = _setup_reader_db(tmp_path)
    items = repo.hydrate_items_by_ids(
        ["i2", "i1"],
        include_preview=True,
        snippets={"i1": "bamboo grove"},
        match_sources={"i1": ["lexical", "semantic"]},
    )
    assert [it["id"] for it in items] == ["i2", "i1"]
    assert items[1]["match_snippet"] == "bamboo grove"
    assert items[1]["match_sources"] == ["lexical", "semantic"]
    assert "Arashiyama" in items[1]["preview_text"]
