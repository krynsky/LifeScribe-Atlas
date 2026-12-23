"""Tests for GEDCOM extraction, kinship calculation, and safe People Directory enrichment."""

from __future__ import annotations

from pathlib import Path

from lifescribe.db.connection import Database
from lifescribe.db.repositories.genealogy import GenealogyRepository, resolve_gedcom_metadata_in_tx
from lifescribe.db.repositories.items import ItemsRepository
from lifescribe.db.repositories.people import PeopleRepository
from lifescribe.db.repositories.sources import SourcesRepository
from lifescribe.extractors.registry import ExtractorRegistry

SAMPLE_GED = """0 HEAD
1 SOUR MYHERITAGE
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Mark Albert /Krynsky/
2 GIVN Mark Albert
2 SURN Krynsky
1 SEX M
1 BIRT
2 DATE 29 MAY 1966
2 PLAC Skokie, Illinois, United States
1 OCCU
2 DATE 2007
2 PLAC X PRIZE Foundation, Santa Monica, California, United States
1 RESI
2 ADDR
3 CITY Chatsworth
3 STAE California
3 CTRY United States
1 RESI
2 EMAIL krynsky@@gmail.com
1 DSCR <DSCR><HAIR>Brown</HAIR><EYES>Hazel</EYES></DSCR>
1 FAMS @F1@
1 FAMC @F2@
1 OBJE
2 FORM jpg
2 FILE https://example.com/mark.jpg
2 _PRIM Y
2 _CUTOUT Y
0 @I2@ INDI
1 NAME Esther Del Real /Krynsky/
2 GIVN Esther Del Real
2 SURN Krynsky
1 SEX F
1 BIRT
2 DATE 21 APR 1968
2 PLAC Panorama City, CA
1 FAMS @F1@
0 @I3@ INDI
1 NAME Alexander /Krynsky/
2 GIVN Alexander
2 SURN Krynsky
1 SEX M
1 BIRT
2 DATE 31 OCT 1998
1 FAMC @F1@
0 @I5@ INDI
1 NAME Elvira Alicia /Spika/
2 GIVN Elvira Alicia
2 SURN Spika
2 _MARNM Krynsky
1 SEX F
1 BIRT
2 DATE 23 SEP 1941
1 DEAT Y
2 DATE 23 MAY 2007
2 PLAC West Hollywood, California, United States
1 OCCU Hairdresser
1 FAMS @F2@
0 @I6@ INDI
1 NAME Mario /Krynsky/
2 GIVN Mario
2 SURN Krynsky
1 SEX M
1 BIRT
2 DATE 6 MAY 1941
2 PLAC Buenos Aires, Argentina
1 DEAT Y
2 DATE 10 MAY 2022
1 FAMS @F2@
1 FAMS @F4@
0 @I11@ INDI
1 NAME Martha /Krynsky/
2 GIVN Martha
2 SURN Krynsky
1 SEX F
1 BIRT
2 DATE 5 DEC 1950
1 FAMS @F4@
0 @I12@ INDI
1 NAME Phillip /Krynsky/
2 GIVN Phillip
2 SURN Krynsky
1 SEX M
1 BIRT
2 DATE 25 FEB 1982
2 PLAC Culver City, California, United States
1 FAMC @F4@
0 @I99@ INDI
1 NAME Ancient /Ancestor/
2 GIVN Ancient
2 SURN Ancestor
1 SEX M
1 BIRT
2 DATE ABT 1850
2 PLAC Tandil, Argentina
1 DEAT Y
2 DATE 1920
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 MARR
2 DATE 16 NOV 1996
2 PLAC Burbank, California, United States
0 @F2@ FAM
1 HUSB @I6@
1 WIFE @I5@
1 CHIL @I1@
0 @F4@ FAM
1 HUSB @I6@
1 WIFE @I11@
1 CHIL @I12@
0 TRLR
"""


def test_gedcom_extractor_parses_rich_fields(tmp_path: Path) -> None:
    ged_path = tmp_path / "MyHeritage - Family Tree - 1850 to 2022.ged"
    ged_path.write_text(SAMPLE_GED, encoding="utf-8")

    res = ExtractorRegistry().extract(ged_path)
    assert res.extractor_name == "gedcom"
    assert res.extraction_status == "ready"
    assert res.source_platform == "myheritage"
    assert res.metadata["individual_count"] == 8
    assert res.metadata["family_count"] == 3

    by_x = {i["xref"]: i for i in res.metadata["individuals"]}
    mark = by_x["@I1@"]
    assert mark["birth_date"] == "1966-05-29"
    assert mark["emails"] == ["krynsky@gmail.com"]
    assert mark["residences"] == [{"place": "Chatsworth, California, United States", "date": ""}]
    assert mark["description"]["hair"] == "Brown"
    assert mark["primary_photo_url"] == "https://example.com/mark.jpg"

    mom = by_x["@I5@"]
    assert mom["married_surname"] == "Krynsky"
    assert mom["death_date"] == "2007-05-23"
    assert mom["occupations"][0]["title"] == "Hairdresser"


def test_gedcom_kinship_and_safe_people_enrichment(tmp_path: Path) -> None:
    db = Database(tmp_path / "archive.sqlite3")
    sources = SourcesRepository(db)
    items = ItemsRepository(db)
    people = PeopleRepository(db)
    genealogy = GenealogyRepository(db)

    # Create Primary User + existing family people
    with db.write() as conn:
        conn.execute(
            """
            INSERT INTO people (
                id, display_name, preferred_name, given_name, family_name, legal_name,
                is_primary_user, relationship, birth_date, birth_place, status, created_at, updated_at
            ) VALUES (
                'person_self', 'Mark Krynsky', '', 'Mark', 'Krynsky', '',
                1, 'self', '1966-05-29', '', 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
            )
            """
        )
    alex = people.create_person(display_name="Alexander Krynsky", birth_date="--10-31")
    alicia = people.create_person(display_name="Alicia Krynsky")
    martha = people.create_person(display_name="Martha Krynsky")
    phillip = people.create_person(display_name="Phillip Krynsky")
    esther = people.create_person(display_name="Esther Krynsky")

    ged_path = tmp_path / "MyHeritage - Family Tree - 1850 to 2022.ged"
    ged_path.write_text(SAMPLE_GED, encoding="utf-8")
    src = sources.create(name="Genealogy", root_path=str(ged_path))
    res = ExtractorRegistry().extract(ged_path)

    items.upsert_scanned_item(
        existing_item_id=None,
        parent_item_id=None,
        source_id=src["id"],
        canonical_path=str(ged_path),
        content_hash="gedhash123",
        sidecar_hash="",
        file_size=ged_path.stat().st_size,
        file_mtime=ged_path.stat().st_mtime,
        extension=".ged",
        title=res.title,
        mime_type=res.mime_type,
        extraction_status=res.extraction_status,
        extractor_name=res.extractor_name,
        warning="",
        domain="Genealogy",
        domain_source="folder_rule",
        content_type=res.content_type,
        source_platform=res.source_platform,
        privacy_label="private",
        primary_date=res.primary_date,
        primary_date_type=res.primary_date_type,
        word_count=100,
        duration_seconds=None,
        metadata=res.metadata,
        chunks=[{"locator": c.locator, "text": c.text} for c in res.chunks],
        dates=[],
        locations=[],
        tags=[],
    )

    tree = genealogy.get_tree()
    assert tree["root_xref"] == "@I1@"
    assert tree["individual_count"] == 8
    assert tree["family_count"] == 3
    by_x = {i["xref"]: i for i in tree["individuals"]}

    # Verify exact kinship labels from multi-marriage graph
    assert by_x["@I1@"]["kinship_label"] == "Self"
    assert by_x["@I2@"]["kinship_label"] == "Spouse"
    assert by_x["@I3@"]["kinship_label"] == "Son"
    assert by_x["@I5@"]["kinship_label"] == "Mother"
    assert by_x["@I6@"]["kinship_label"] == "Father"
    assert by_x["@I11@"]["kinship_label"] == "Stepmother"
    assert by_x["@I12@"]["kinship_label"] == "Half-Brother"

    # Verify yearless birthday upgrade for Alexander (--10-31 -> 1998-10-31)
    alex_after = people.get_person(alex["id"])
    assert alex_after["birth_date"] == "1998-10-31"
    assert alex_after["relationship"] == "child"

    # Verify Elvira Alicia Spika (_MARNM Krynsky) linked & enriched Alicia Krynsky as parent
    alicia_after = people.get_person(alicia["id"])
    assert alicia_after["relationship"] == "parent"
    assert alicia_after["birth_date"] == "1941-09-23"
    assert "Mother" in alicia_after["notes"]

    # Verify Martha is Stepmother (relationship='family', NOT 'parent')
    martha_after = people.get_person(martha["id"])
    assert martha_after["relationship"] == "family"
    assert "Stepmother" in martha_after["notes"]

    # Verify Phillip is sibling + got birth_date & birth_place
    phillip_after = people.get_person(phillip["id"])
    assert phillip_after["relationship"] == "sibling"
    assert phillip_after["birth_date"] == "1982-02-25"
    assert phillip_after["birth_place"] == "Culver City, California, United States"

    # Verify Esther matched via First+Last token (Esther Del Real Krynsky -> Esther Krynsky)
    esther_after = people.get_person(esther["id"])
    assert esther_after["relationship"] == "spouse"
    assert esther_after["birth_date"] == "1968-04-21"

    # Verify unlinked historical ancestor stays in genealogy_individuals without bloating people
    assert by_x["@I99@"]["person_id"] is None

    # Idempotency check
    with db.write() as conn:
        item_row = conn.execute("SELECT id FROM items LIMIT 1").fetchone()
        resolve_gedcom_metadata_in_tx(conn, item_id=item_row["id"], metadata=res.metadata)
    assert people.get_person(alicia["id"])["notes"].count("[Genealogy]") == 1
