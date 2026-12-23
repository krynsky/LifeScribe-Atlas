"""Tests for Google Contacts CSV extraction and safe, non-destructive People Directory enrichment."""

from __future__ import annotations

from pathlib import Path

from lifescribe.db.connection import Database
from lifescribe.db.repositories.items import ItemsRepository
from lifescribe.db.repositories.people import PeopleRepository, resolve_contacts_metadata_in_tx
from lifescribe.db.repositories.sources import SourcesRepository
from lifescribe.extractors.registry import ExtractorRegistry

SAMPLE_CSV = """First Name,Middle Name,Last Name,Nickname,Organization Name,Organization Title,Birthday,Notes,Labels,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value,Phone 2 - Label,Phone 2 - Value,Address 1 - Formatted,Website 1 - Value
Martha,,Krynsky,,,,1965-04-12,Lives in CA,Family ::: * myContacts,,,Mobile,909-260-3729,Home,909-599-9557,"123 Main St, Los Angeles, CA",
Jane,,Doe,Janie,Acme Corp,Engineer,--08-20,Met at conference,Business ::: * myContacts,Work,jane@acme.com,Mobile,555-111-2222,,,,https://acme.com
Bob,,Smith,,,,,,Close Friends ::: * myContacts,Home,bob.smith@example.com,Mobile,555-333-4444,,,,
"""


def test_google_contacts_csv_extractor(tmp_path: Path) -> None:
    csv_path = tmp_path / "Google Contacts - Export - 2026-12-18.csv"
    csv_path.write_text(SAMPLE_CSV, encoding="utf-8")

    registry = ExtractorRegistry()
    result = registry.extract(csv_path)

    assert result.extractor_name == "google_contacts"
    assert result.extraction_status == "ready"
    assert result.source_platform == "google_contacts"
    assert result.metadata["contact_count"] == 3
    contacts = result.metadata["contacts"]
    assert len(contacts) == 3

    martha = contacts[0]
    assert martha["display_name"] == "Martha Krynsky"
    assert martha["birthday"] == "1965-04-12"
    assert martha["relationship_hint"] == "family"
    assert martha["phones"] == ["909-260-3729", "909-599-9557"]
    assert "* myContacts" not in martha["labels"]

    jane = contacts[1]
    assert jane["nickname"] == "Janie"
    assert jane["birthday"] == "--08-20"
    assert jane["relationship_hint"] == "colleague"
    assert jane["emails"] == ["jane@acme.com"]


def test_contacts_enrichment_never_auto_merges_shared_phone_and_preserves_manual_edits(tmp_path: Path) -> None:
    db = Database(tmp_path / "archive.sqlite3")
    sources = SourcesRepository(db)
    items = ItemsRepository(db)
    people = PeopleRepository(db)

    # Pre-existing people:
    # 1. "Mom" with shared landline +19095999557 and manual relationship="parent"
    mom = people.create_person(
        display_name="Mom",
        relationship="parent",
        notes="Manual note about Mom",
        identities=[{"identifier_type": "phone", "value": "+19095999557"}],
    )
    # 2. "Martha Krynsky" with her cell +19092603729 and blank birthday/relationship
    martha = people.create_person(
        display_name="Martha Krynsky",
        identities=[{"identifier_type": "phone", "value": "+19092603729"}],
    )
    # 3. Email-only placeholder "bob.smith@example.com"
    bob_placeholder = people.create_person(
        display_name="bob.smith@example.com",
        identities=[{"identifier_type": "email", "value": "bob.smith@example.com"}],
    )

    csv_path = tmp_path / "Google Contacts - Export - 2026-12-18.csv"
    csv_path.write_text(SAMPLE_CSV, encoding="utf-8")
    src = sources.create(name="Contacts", root_path=str(tmp_path))

    registry = ExtractorRegistry()
    res = registry.extract(csv_path)
    items.upsert_scanned_item(
        existing_item_id=None,
        parent_item_id=None,
        source_id=src["id"],
        canonical_path=str(csv_path),
        content_hash="abc123",
        sidecar_hash="",
        file_size=csv_path.stat().st_size,
        file_mtime=csv_path.stat().st_mtime,
        extension=".csv",
        title=res.title,
        mime_type=res.mime_type,
        extraction_status=res.extraction_status,
        extractor_name=res.extractor_name,
        warning="",
        domain="Personal & Family",
        domain_source="folder_rule",
        content_type=res.content_type,
        source_platform=res.source_platform,
        privacy_label="private",
        primary_date=None,
        primary_date_type=None,
        word_count=100,
        duration_seconds=None,
        metadata=res.metadata,
        chunks=[{"locator": c.locator, "text": c.text} for c in res.chunks],
        dates=[],
        locations=[],
        tags=[],
    )

    # Mom MUST remain completely separate and untouched!
    mom_after = people.get_person(mom["id"])
    assert mom_after is not None
    assert mom_after["status"] == "active"
    assert mom_after["display_name"] == "Mom"
    assert mom_after["relationship"] == "parent"
    assert mom_after["notes"] == "Manual note about Mom"

    # Martha MUST be enriched with birthday, relationship, notes, and second phone — without merging Mom!
    martha_after = people.get_person(martha["id"])
    assert martha_after is not None
    assert martha_after["status"] == "active"
    assert martha_after["birth_date"] == "1965-04-12"
    assert martha_after["relationship"] == "family"
    assert "[Google Contacts]" in martha_after["notes"]

    # Email-only placeholder Bob Smith MUST be upgraded to "Bob Smith" and given relationship="friend"
    bob_after = people.get_person(bob_placeholder["id"])
    assert bob_after is not None
    assert bob_after["display_name"] == "Bob Smith"
    assert bob_after["relationship"] == "friend"

    # Shared phone between Mom and Martha should appear in manual duplicate suggestions (NOT auto-merged)
    dups = people.get_duplicate_suggestions(limit=25)
    pair_names = {
        tuple(sorted((d["source_person"]["display_name"], d["target_person"]["display_name"])))
        for d in dups
    }
    assert ("Martha Krynsky", "Mom") in pair_names

    # Idempotency: running enrichment a second time must not duplicate [Google Contacts] notes
    with db.write() as conn:
        item_row = conn.execute("SELECT id FROM items LIMIT 1").fetchone()
        resolve_contacts_metadata_in_tx(conn, item_id=item_row["id"], metadata=res.metadata)
    martha_rescan = people.get_person(martha["id"])
    assert martha_rescan["notes"].count("[Google Contacts]") == 1
