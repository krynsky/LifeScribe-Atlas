"""Tests for import-time classification, saved rules preview/apply, manual lock protection, and bulk triage."""

from __future__ import annotations

from pathlib import Path

from lifescribe.classify.rules import (
    apply_rule,
    build_rule_resolution_index,
    classify_at_import,
    enrich_rules,
    preview_folder,
    preview_rule,
)
from lifescribe.config import resolve_storage_config
from lifescribe.db.connection import Database
from lifescribe.db.repositories.items import ItemsRepository
from lifescribe.db.repositories.people import PeopleRepository
from lifescribe.db.repositories.rules import RulesRepository
from lifescribe.db.repositories.settings import SettingsRepository
from lifescribe.db.repositories.sources import SourcesRepository
from lifescribe.db.repositories.taxonomy import TaxonomyRepository
from lifescribe.extractors.types import ExtractedTag, ExtractionResult
from lifescribe.ingest.scanner import ScanManager


def test_folder_mapping_signatures_saved_rules_and_manual_lock(synthetic_vault: Path, tmp_path: Path) -> None:
    storage = resolve_storage_config(explicit_data_dir=tmp_path / "data")
    storage.ensure_layout()
    db = Database(storage.db_path)
    sources_repo = SourcesRepository(db)
    items_repo = ItemsRepository(db)
    rules_repo = RulesRepository(db)
    scanner = ScanManager(storage, db)

    try:
        preview = preview_folder(synthetic_vault)
        source = sources_repo.create(
            name="Vault",
            root_path=str(synthetic_vault),
            folder_domain_map=preview["proposed_folder_domain_map"],
        )
        scanner.scan_source_sync(source["id"])

        # Verify Layer A folder-rule & signature classifications
        kaiser_docx = items_repo.get_by_source_and_path(
            source["id"], str((synthetic_vault / "Health" / "kaiser_checkup_2024.docx").resolve())
        )
        assert kaiser_docx is not None
        assert kaiser_docx["domain"] == "Health"
        assert kaiser_docx["domain_source"] == "folder_rule"
        assert kaiser_docx["source_platform"] == "kaiser"

        misc_kaiser = items_repo.get_by_source_and_path(
            source["id"], str((synthetic_vault / "Misc" / "kaiser_dental_invoice.txt").resolve())
        )
        assert misc_kaiser is not None
        assert misc_kaiser["domain"] == "Misc"  # folder_map assigned Misc

        # Layer B: Create a saved rule to move Kaiser items out of Misc -> Health + add 'dental' tag
        rule = rules_repo.create(
            name="Kaiser Dental Invoices",
            priority=10,
            conditions={"path_contains": "kaiser", "domain_in": ["Misc"], "text_matches": "dental"},
            actions={"set_domain": "Health", "add_tags": ["dental", "medical"], "set_privacy_label": "restricted"},
        )

        # Preview before applying
        prev = preview_rule(db, rule["conditions"])
        assert prev["match_count"] == 1
        assert prev["samples"][0]["id"] == misc_kaiser["id"]

        # Apply retroactively
        applied = apply_rule(db, rule, respect_manual=True)
        assert applied["matched"] == 1
        assert applied["updated"] == 1

        refreshed = items_repo.get_detail(misc_kaiser["id"])
        assert refreshed is not None
        assert refreshed["domain"] == "Health"
        assert refreshed["domain_source"] == "custom_rule"
        assert refreshed["privacy_label"] == "restricted"
        assert {"dental", "medical"}.issubset({t["normalized_value"] for t in refreshed["tags"]})

        # Manual triage lock must NOT be overwritten by a subsequent rule!
        note = items_repo.get_by_source_and_path(
            source["id"], str((synthetic_vault / "Misc" / "random_note.md").resolve())
        )
        assert note is not None
        updated_cnt = items_repo.bulk_triage(
            [note["id"]],
            domain="Work",
            add_tags=[{"tag_type": "keyword", "value": "priority"}],
        )
        assert updated_cnt == 1

        broad_rule = rules_repo.create(
            name="Catch-all MD to Knowledge",
            priority=50,
            conditions={"ext_in": [".md"]},
            actions={"set_domain": "Knowledge", "add_tags": ["markdown"]},
        )
        res_broad = apply_rule(db, broad_rule, respect_manual=True)
        assert res_broad["skipped_manual_domain"] == 1

        note_after = items_repo.get_detail(note["id"])
        assert note_after is not None
        assert note_after["domain"] == "Work"  # Protected by manual lock!
        assert note_after["domain_source"] == "manual"
        assert "markdown" in {t["normalized_value"] for t in note_after["tags"]}
    finally:
        scanner.close()


def test_rules_with_canonical_concepts_people_relationships_and_import_parity(
    synthetic_vault: Path,
    tmp_path: Path,
) -> None:
    storage = resolve_storage_config(explicit_data_dir=tmp_path / "data")
    storage.ensure_layout()
    db = Database(storage.db_path)
    sources_repo = SourcesRepository(db)
    items_repo = ItemsRepository(db)
    rules_repo = RulesRepository(db)
    taxonomy_repo = TaxonomyRepository(db, SettingsRepository(db))
    people_repo = PeopleRepository(db)
    scanner = ScanManager(storage, db)

    try:
        preview = preview_folder(synthetic_vault)
        source = sources_repo.create(
            name="Vault",
            root_path=str(synthetic_vault),
            folder_domain_map=preview["proposed_folder_domain_map"],
        )
        scanner.scan_source_sync(source["id"])

        note = items_repo.get_by_source_and_path(
            source["id"], str((synthetic_vault / "Misc" / "random_note.md").resolve())
        )
        assert note is not None

        # 1. Build a parent -> child tag hierarchy: Fitness -> Running, plus an alias "jogging" -> Running
        fitness = taxonomy_repo.create_concept(pref_label="Fitness", concept_kind="topic", status="canonical")
        running = taxonomy_repo.create_concept(
            pref_label="Running",
            concept_kind="topic",
            parent_id=fitness["id"],
            status="canonical",
            aliases=["jogging"],
        )
        badge_tag = taxonomy_repo.create_concept(pref_label="Active Lifestyle", concept_kind="topic", status="canonical")

        # Tag the note via bulk_triage using alias "jogging" -> should resolve to Running concept
        items_repo.bulk_triage([note["id"]], add_tags=[{"tag_type": "keyword", "value": "jogging"}])

        # Rule targeting parent concept "Fitness" with include_descendants=True should match the note!
        rule_fitness = rules_repo.create(
            name="Fitness branch -> Sports",
            priority=10,
            conditions={"concept_ids": [fitness["id"]], "include_descendants": True},
            actions={"set_domain": "Sports", "add_concept_ids": [badge_tag["id"]]},
        )

        # Preview with include_descendants=True matches; with include_descendants=False does NOT match
        prev_with_desc = preview_rule(db, rule_fitness["conditions"], actions=rule_fitness["actions"])
        assert prev_with_desc["match_count"] == 1
        assert prev_with_desc["would_change_count"] == 1
        prev_no_desc = preview_rule(db, {"concept_ids": [fitness["id"]], "include_descendants": False})
        assert prev_no_desc["match_count"] == 0

        # Enriched rule metadata exposes canonical labels
        enriched = enrich_rules(db, [rule_fitness])[0]
        assert enriched["resolved"]["concepts"][0]["pref_label"] == "Fitness"
        assert enriched["resolved"]["add_concepts"][0]["pref_label"] == "Active Lifestyle"

        # Apply retroactively -> updates domain AND links canonical concept Active Lifestyle
        applied = apply_rule(db, rule_fitness, respect_manual=True)
        assert applied["matched"] == 1
        assert applied["updated"] == 1

        refreshed = items_repo.get_detail(note["id"])
        assert refreshed is not None
        assert refreshed["domain"] == "Sports"
        with db.read() as conn:
            linked_cids = {
                r["concept_id"]
                for r in conn.execute("SELECT concept_id FROM item_concepts WHERE item_id = ?", (note["id"],)).fetchall()
            }
        assert running["id"] in linked_cids
        assert badge_tag["id"] in linked_cids

        # 2. People & Relationship rules
        alice = people_repo.create_person(display_name="Alice Boss", relationship="colleague")
        people_repo.add_identity(alice["id"], identifier_type="email", value="alice@acme.com")

        # Link Alice to the Misc kaiser item
        misc_item = items_repo.get_by_source_and_path(
            source["id"], str((synthetic_vault / "Misc" / "kaiser_dental_invoice.txt").resolve())
        )
        assert misc_item is not None
        with db.write() as conn:
            conn.execute(
                """
                INSERT OR IGNORE INTO item_people (item_id, person_id, raw_label, normalized_label, source, verified)
                VALUES (?, ?, 'Alice Boss', 'alice boss', 'manual', 1)
                """,
                (misc_item["id"], alice["id"]),
            )

        rule_colleague = rules_repo.create(
            name="Colleagues -> Work",
            priority=20,
            conditions={"person_relationships": ["colleague"]},
            actions={"set_domain": "Work"},
        )
        res_col = apply_rule(db, rule_colleague, respect_manual=True)
        assert res_col["matched"] == 1
        assert res_col["updated"] == 1
        assert items_repo.get_detail(misc_item["id"])["domain"] == "Work"  # type: ignore[index]

        rule_person = rules_repo.create(
            name="Alice -> Finance",
            priority=30,
            conditions={"person_ids": [alice["id"]]},
            actions={"set_domain": "Finance"},
        )
        enriched_person = enrich_rules(db, [rule_person])[0]
        assert enriched_person["resolved"]["people"][0]["display_name"] == "Alice Boss"
        res_person = apply_rule(db, rule_person, respect_manual=True)
        assert res_person["matched"] == 1
        assert items_repo.get_detail(misc_item["id"])["domain"] == "Finance"  # type: ignore[index]

        # 3. Import-time parity: classify_at_import resolves tag aliases + person email identities
        idx = build_rule_resolution_index(db)
        extraction = ExtractionResult(
            extractor_name="test",
            title="Morning Jog Email",
            content_type="email",
            source_platform="outlook",
            tags=[
                ExtractedTag(tag_type="keyword", value="jogging", source="export"),
                ExtractedTag(tag_type="person", value="alice@acme.com", source="export"),
            ],
        )
        outcome = classify_at_import(
            file_path=synthetic_vault / "Misc" / "new_import.eml",
            root_path=synthetic_vault,
            source={"folder_domain_map": {}},
            extraction=extraction,
            saved_rules=[rule_fitness, rule_colleague],
            resolution_index=idx,
        )
        # rule_fitness (priority 10) adds Active Lifestyle & sets Sports; rule_colleague (priority 20) sets Work
        assert outcome.domain == "Work"
        assert outcome.domain_source == "custom_rule"
        assert any(t.value == "Active Lifestyle" for t in outcome.extra_tags)
    finally:
        scanner.close()
