from __future__ import annotations

from pathlib import Path

from lifescribe.db.connection import Database
from lifescribe.db.repositories.analytics import AnalyticsRepository
from lifescribe.db.repositories.items import ItemsRepository


def _setup_db(tmp_path: Path) -> tuple[Database, AnalyticsRepository, ItemsRepository]:
    db = Database(tmp_path / "test_domains.db")
    db.run_migrations()
    return db, AnalyticsRepository(db), ItemsRepository(db)


def test_domains_breakdown_records_lifelines_provenance_and_entity_filters(tmp_path: Path) -> None:
    db, analytics, items_repo = _setup_db(tmp_path)
    now = "2026-05-01T00:00:00Z"

    with db.write() as conn:
        conn.execute(
            "INSERT INTO sources (id, name, root_path, enabled, created_at) VALUES ('s1', 'Main', '/tmp', 1, ?)",
            (now,),
        )
        conn.execute(
            """
            INSERT INTO life_domains (id, name, sort_order, is_system, created_at, updated_at)
            VALUES
                ('d1', 'Finance', 10, 0, ?, ?),
                ('d2', 'Communication', 20, 0, ?, ?),
                ('d3', 'Unclassified', 30, 1, ?, ?)
            """,
            (now, now, now, now, now, now),
        )
        # Finance container file (1 item, 3 structured transactions)
        conn.execute(
            """
            INSERT INTO items (id, source_id, content_hash, canonical_path, title, extension,
                               content_type, source_platform, domain, domain_source, primary_date,
                               word_count, file_size, availability, extraction_status, imported_at, updated_at)
            VALUES
                ('i_fin', 's1', 'h1', '/tmp/schwab.csv', 'Schwab 2024', '.csv',
                 'financial_record', 'schwab', 'Finance', 'signature', '2024-12-31',
                 500, 4096, 'available', 'ready', ?, ?),
                ('i_uncl', 's1', 'h2', '/tmp/icq.log', 'ICQ Chat 2003', '.log',
                 'chat_log', 'icq', 'Unclassified', 'auto', '2003-04-10',
                 300, 2048, 'available', 'ready', ?, ?),
                ('i_noext', 's1', 'h3', '/tmp/README', 'README', '',
                 'note', 'local_file', 'Unclassified', 'auto', '2025-01-05',
                 100, 512, 'available', 'ready', ?, ?)
            """,
            (now, now, now, now, now, now),
        )
        conn.execute(
            """
            INSERT INTO financial_transactions (item_id, tx_date, tx_year, tx_month, account_name,
                                                amount, source_platform)
            VALUES
                ('i_fin', '2023-05-01', 2023, 5, 'Checking', -50.0, 'schwab'),
                ('i_fin', '2024-06-01', 2024, 6, 'Checking', -75.0, 'schwab'),
                ('i_fin', '2024-07-01', 2024, 7, 'Savings', 200.0, 'schwab')
            """
        )
        # Primary user + another person
        conn.execute(
            """
            INSERT INTO people (id, display_name, status, is_primary_user, created_at, updated_at)
            VALUES
                ('p_me', 'Mark Krynsky', 'active', 1, ?, ?),
                ('p_bob', 'Bob Jones', 'active', 0, ?, ?)
            """,
            (now, now, now, now),
        )
        conn.execute(
            """
            INSERT INTO item_people (item_id, person_id, raw_label, normalized_label, identifier_type, role, source)
            VALUES
                ('i_uncl', 'p_me', 'Mark Krynsky', 'mark krynsky', 'name', 'participant', 'export'),
                ('i_uncl', 'p_bob', 'Bob Jones', 'bob jones', 'name', 'participant', 'export')
            """
        )
        # Canonical vs unreviewed concept
        conn.execute(
            """
            INSERT INTO concepts (id, pref_label, normalized_label, concept_kind, status, description, created_at, updated_at)
            VALUES
                ('c_canon', 'Investing', 'investing', 'topic', 'canonical', '', ?, ?),
                ('c_unrev', 'misc-tag', 'misc-tag', 'topic', 'unreviewed', '', ?, ?)
            """,
            (now, now, now, now),
        )
        conn.execute(
            """
            INSERT INTO item_concepts (item_id, concept_id, raw_label, normalized_label, source, verified)
            VALUES
                ('i_fin', 'c_canon', 'Investing', 'investing', 'manual', 1),
                ('i_uncl', 'c_unrev', 'misc-tag', 'misc-tag', 'export', 0)
            """
        )

    # 1. All Records metric includes structured Finance transactions in record_count & over-time
    res = analytics.domains_breakdown(metric="records")
    assert res["metric"] == "records"
    assert res["summary"]["total_items"] == 3
    assert res["summary"]["total_structured_records"] == 3
    assert res["summary"]["total_records"] == 6
    assert res["summary"]["unclassified_count"] == 2
    assert res["pillars"]["finance"]["transactions"] == 3
    assert res["pillars"]["finance"]["accounts"] == 2

    fin_row = next(d for d in res["domains"] if d["domain"] == "Finance")
    assert fin_row["item_count"] == 1
    assert fin_row["record_count"] == 4  # 1 item + 3 transactions

    # Yearly series for Finance includes 2023 (from transactions) + 2024 (1 item + 2 transactions)
    by_yr = {r["year"]: r for r in res["domains_over_time"]}
    assert by_yr[2023]["Finance"] == 1
    assert by_yr[2024]["Finance"] == 3

    # 2. Platform lifelines sorted chronologically (icq 2003 before schwab 2024)
    lifelines = res["platform_lifelines"]
    assert lifelines[0]["source_platform"] == "icq"
    assert lifelines[0]["min_year"] == 2003

    # 3. Classification provenance & Unclassified triage suggestions + empty canonical domains
    prov = res["classification_provenance"]
    assert "Communication" in prov["empty_canonical_domains"]
    icq_uncl = next(u for u in prov["unclassified_by_platform"] if u["source_platform"] == "icq")
    assert icq_uncl["suggested_domain"] == "Communication"

    # 4. Person filter narrows domains_breakdown to Bob's items
    bob_res = analytics.domains_breakdown(person_id="p_bob")
    assert bob_res["summary"]["total_items"] == 1
    assert bob_res["domains"][0]["domain"] == "Unclassified"

    # 5. Concept filter narrows domains_breakdown to Investing items
    concept_res = analytics.domains_breakdown(concept_id="c_canon")
    assert concept_res["summary"]["total_items"] == 1
    assert concept_res["domains"][0]["domain"] == "Finance"

    # 6. Top Mentions include_self & canonical_only toggles
    mentions_default = analytics.top_mentions(include_self=False, canonical_only=True)
    assert [p["person_id"] for p in mentions_default["people"]] == ["p_bob"]
    assert [k["concept_id"] for k in mentions_default["keywords"]] == ["c_canon"]

    mentions_all = analytics.top_mentions(include_self=True, canonical_only=False)
    assert {p["person_id"] for p in mentions_all["people"]} == {"p_me", "p_bob"}
    assert {k["concept_id"] for k in mentions_all["keywords"]} == {"c_canon", "c_unrev"}

    # 7. Extension filter in ItemsRepository.search_items
    csv_search = items_repo.search_items(extension=".csv")
    assert csv_search["total"] == 1
    assert csv_search["items"][0]["id"] == "i_fin"

    noext_search = items_repo.search_items(extension="(none)")
    assert noext_search["total"] == 1
    assert noext_search["items"][0]["id"] == "i_noext"
