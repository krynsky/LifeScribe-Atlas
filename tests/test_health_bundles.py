"""Regression tests for multi-file health bundle rescans, C-CDA XML discovery, capabilities sync, and Windows st_dev."""

from __future__ import annotations

import os
from pathlib import Path
from types import SimpleNamespace

from lifescribe.config import resolve_storage_config
from lifescribe.db.connection import Database
from lifescribe.db.repositories.items import ItemsRepository
from lifescribe.db.repositories.sources import SourcesRepository
from lifescribe.extractors.health_exports import (
    CcdaMedicalRecordExtractor,
    find_health_bundle_companions,
    is_ignored_health_export_file,
)
from lifescribe.extractors.registry import ExtractorRegistry, UnsupportedInventoryExtractor, get_capabilities
from lifescribe.ingest.scanner import ScanManager, _discover_indexable_files, _stat_identity


def _make_scanner(tmp_path: Path):
    storage = resolve_storage_config(explicit_data_dir=tmp_path / "data")
    storage.ensure_layout()
    db = Database(storage.db_path)
    sm = ScanManager(storage, db)
    return db, sm


def test_oura_companion_modify_add_delete_and_watcher_preserve_manual(tmp_path: Path) -> None:
    root = tmp_path / "exports"
    root.mkdir()
    sleep_csv = root / "oura_daily-sleep_2025.csv"
    activity_csv = root / "oura_daily-activity_2025.csv"
    readiness_csv = root / "oura_daily-readiness_2025.csv"

    sleep_csv.write_text("day,score\n2025-01-02,80\n", encoding="utf-8")
    activity_csv.write_text("day,steps\n2025-01-02,1234\n", encoding="utf-8")

    db, sm = _make_scanner(tmp_path)
    try:
        src = SourcesRepository(db).create(name="oura", root_path=str(root))
        r1 = sm.scan_source_sync(src["id"])
        assert r1["status"] == "completed"
        assert r1["payload"]["added"] == 1

        items_repo = ItemsRepository(db)
        rows = items_repo.list_top_level_for_source(src["id"])
        assert len(rows) == 1
        item_id = rows[0]["id"]

        # Apply manual curation that must survive all companion rescans
        items_repo.update_manual_annotations(
            item_id,
            domain="Health",
            user_notes="Verified Oura export note",
        )

        with db.read() as conn:
            steps1 = [r[0] for r in conn.execute("SELECT steps FROM health_daily_metrics")]
            assert steps1 == [1234]

        # Idempotent rescan: unchanged companion -> skipped
        r_idem = sm.scan_source_sync(src["id"])
        assert r_idem["payload"]["skipped"] == 1
        assert r_idem["payload"]["updated"] == 0

        # 1. Modify companion CSV only (anchor sleep CSV untouched)
        activity_csv.write_text("day,steps\n2025-01-02,56789\n", encoding="utf-8")
        r2 = sm.scan_source_sync(src["id"])
        assert r2["status"] == "completed"
        assert r2["payload"]["updated"] == 1
        assert r2["payload"]["skipped"] == 0

        with db.read() as conn:
            steps2 = [r[0] for r in conn.execute("SELECT steps FROM health_daily_metrics")]
            assert steps2 == [56789]

        # Stable item ID & preserved manual annotations
        detail = items_repo.get_detail(item_id)
        assert detail is not None
        assert detail["user_notes"] == "Verified Oura export note"
        assert detail["domain_source"] == "manual"
        assert len(items_repo.list_top_level_for_source(src["id"])) == 1

        # 2. Add a new companion CSV via watcher incremental sync
        readiness_csv.write_text("day,score,temperature_deviation\n2025-01-02,91,0.1\n", encoding="utf-8")
        w1 = sm.reconcile_paths_sync(
            src["id"],
            changed_paths=[str(readiness_csv)],
            deleted_paths=[],
            moved_pairs=[],
        )
        assert w1["updated"] == 1
        assert w1["added"] == 0
        with db.read() as conn:
            row = conn.execute("SELECT steps, readiness_score FROM health_daily_metrics").fetchone()
            assert (row[0], row[1]) == (56789, 91.0)

        # 3. Delete companion CSV via watcher incremental sync -> anchor refreshes without stale steps
        activity_csv.unlink()
        w2 = sm.reconcile_paths_sync(
            src["id"],
            changed_paths=[],
            deleted_paths=[str(activity_csv)],
            moved_pairs=[],
        )
        assert w2["updated"] == 1
        with db.read() as conn:
            row = conn.execute("SELECT steps, readiness_score FROM health_daily_metrics").fetchone()
            assert (row[0], row[1]) == (None, 91.0)

        # Still exactly one top-level item with preserved manual work
        assert len(items_repo.list_top_level_for_source(src["id"])) == 1
        assert items_repo.get_detail(item_id)["user_notes"] == "Verified Oura export note"
    finally:
        sm.close()


def test_withings_and_google_health_companion_updates(tmp_path: Path) -> None:
    root = tmp_path / "health_bundles"
    withings_dir = root / "withings"
    withings_dir.mkdir(parents=True)
    (withings_dir / "weight.csv").write_text("Date,Weight (lb)\n2025-02-01,180.0\n", encoding="utf-8")
    (withings_dir / "other.csv").write_text("type,date,value\nFAT_PERCENT,2025-02-01,18.5\n", encoding="utf-8")

    gh_root = root / "google_takeout"
    (gh_root / "User Profile_GoogleData").mkdir(parents=True)
    (gh_root / "Physical Activity_GoogleData" / "Steps").mkdir(parents=True)
    (gh_root / "User Profile_GoogleData" / "user_profile.csv").write_text("name\nAlex\n", encoding="utf-8")
    steps_file = gh_root / "Physical Activity_GoogleData" / "Steps" / "steps_2025.csv"
    steps_file.write_text("timestamp,steps\n2025-02-01T10:00:00Z,3000\n", encoding="utf-8")

    db, sm = _make_scanner(tmp_path)
    try:
        src = SourcesRepository(db).create(name="health", root_path=str(root))
        sm.scan_source_sync(src["id"])

        with db.read() as conn:
            bf1 = conn.execute("SELECT body_fat_pct FROM health_daily_metrics WHERE source_platform='withings'").fetchone()[0]
            gh1 = conn.execute("SELECT steps FROM health_daily_metrics WHERE source_platform='google_health'").fetchone()[0]
            assert bf1 == 18.5
            assert gh1 == 3000

        # Update only companion files
        (withings_dir / "other.csv").write_text("type,date,value\nFAT_PERCENT,2025-02-01,16.2\n", encoding="utf-8")
        steps_file.write_text("timestamp,steps\n2025-02-01T10:00:00Z,9500\n", encoding="utf-8")

        r2 = sm.scan_source_sync(src["id"])
        assert r2["payload"]["updated"] == 2
        with db.read() as conn:
            bf2 = conn.execute("SELECT body_fat_pct FROM health_daily_metrics WHERE source_platform='withings'").fetchone()[0]
            gh2 = conn.execute("SELECT steps FROM health_daily_metrics WHERE source_platform='google_health'").fetchone()[0]
            assert bf2 == 16.2
            assert gh2 == 9500
    finally:
        sm.close()


def test_ccda_xml_discovery_and_negation_regression(tmp_path: Path) -> None:
    # 1. Generic METADATA.XML alongside WordPress WXR XML -> blog.xml MUST be discovered
    generic_dir = tmp_path / "generic_xml"
    generic_dir.mkdir()
    (generic_dir / "METADATA.XML").write_text("<library><book>Atlas</book></library>", encoding="utf-8")
    (generic_dir / "blog.xml").write_text("<rss><wp:wxr_version>1.2</wp:wxr_version></rss>", encoding="utf-8")
    names_generic = sorted(p.name for p in _discover_indexable_files(generic_dir))
    assert names_generic == ["METADATA.XML", "blog.xml"]
    assert not CcdaMedicalRecordExtractor().can_handle(generic_dir / "METADATA.XML", b"<library/>")

    # 2. Incomplete C-CDA bundle (METADATA.XML with IHE_XDM header, no DOC*.XML) -> sibling XML not hidden
    incomplete_dir = tmp_path / "incomplete_ccda"
    incomplete_dir.mkdir()
    (incomplete_dir / "METADATA.XML").write_text(
        '<SubmitObjectsRequest xmlns="urn:oasis:names:tc:ebxml-regrep:xsd:lcm:3.0"/>',
        encoding="utf-8",
    )
    (incomplete_dir / "notes.xml").write_text("<notes><entry>hello</entry></notes>", encoding="utf-8")
    names_incomplete = sorted(p.name for p in _discover_indexable_files(incomplete_dir))
    assert names_incomplete == ["METADATA.XML", "notes.xml"]

    # 3. Legitimate mixed C-CDA bundle (lowercase filenames too!) + unrelated blog.xml + STYLE.XSL
    mixed_dir = tmp_path / "mixed_ccda"
    mixed_dir.mkdir()
    (mixed_dir / "metadata.xml").write_text(
        '<SubmitObjectsRequest xmlns="urn:oasis:names:tc:ebxml-regrep:xsd:lcm:3.0"/>',
        encoding="utf-8",
    )
    ccda_doc = """<?xml version="1.0" encoding="UTF-8"?>
<ClinicalDocument xmlns="urn:hl7-org:v3">
  <component><structuredBody><component><section>
    <title>Problems</title>
    <entry>
      <act>
        <entryRelationship>
          <observation negationInd="true">
            <code code="ASSERTION"/>
            <value displayName="Ruled Out Condition"/>
            <effectiveTime value="20250110"/>
          </observation>
        </entryRelationship>
      </act>
    </entry>
    <entry>
      <observation>
        <code code="ASSERTION"/>
        <value displayName="Seasonal Allergies"/>
        <effectiveTime value="20250110"/>
      </observation>
    </entry>
  </section></component></structuredBody></component>
</ClinicalDocument>"""
    (mixed_dir / "doc0001.xml").write_text(ccda_doc, encoding="utf-8")
    (mixed_dir / "style.xsl").write_text("<xsl:stylesheet/>", encoding="utf-8")
    (mixed_dir / "blog.xml").write_text("<rss><wp:wxr_version>1.2</wp:wxr_version></rss>", encoding="utf-8")

    names_mixed = sorted(p.name for p in _discover_indexable_files(mixed_dir))
    assert names_mixed == ["blog.xml", "metadata.xml"]
    assert is_ignored_health_export_file(mixed_dir / "doc0001.xml") is True
    assert is_ignored_health_export_file(mixed_dir / "style.xsl") is True
    assert is_ignored_health_export_file(mixed_dir / "blog.xml") is False
    assert [p.name for p in find_health_bundle_companions(mixed_dir / "metadata.xml")] == ["doc0001.xml"]

    # Verify negated observation is skipped while positive observation is kept
    res = CcdaMedicalRecordExtractor().extract(mixed_dir / "metadata.xml")
    names = [r.name for r in res.health_clinical_records]
    assert "Seasonal Allergies" in names
    assert "Ruled Out Condition" not in names


def test_capabilities_matches_registered_extractors_and_docs() -> None:
    reg = ExtractorRegistry()
    caps = get_capabilities()
    registered_names = [e.name for e in reg.extractors]
    assert caps["extractors"] == registered_names

    dedicated = [n for n in registered_names if n != UnsupportedInventoryExtractor.name]
    assert caps["dedicated_extractor_count"] == len(dedicated) == 41

    # Ensure all 3 career extractors are exposed in capabilities
    for career_name in ("ssa_earnings", "linkedin_export", "resume_docx"):
        assert career_name in caps["extractors"]

    # Ensure all 9 health extractors are exposed in capabilities
    for health_name in (
        "google_health_takeout",
        "google_health_fhir",
        "google_health_coach_chat",
        "oura_export",
        "withings_export",
        "wyze_scale",
        "ccda_medical_record",
        "23andme_health",
        "clinical_pdf",
    ):
        assert health_name in caps["extractors"]

    repo_root = Path(__file__).resolve().parents[1]
    readme_text = (repo_root / "README.md").read_text(encoding="utf-8")
    guide_text = (repo_root / "docs" / "USER_GUIDE.md").read_text(encoding="utf-8")
    sources_tsx = (repo_root / "web" / "src" / "pages" / "SourcesPage.tsx").read_text(encoding="utf-8")
    assert f"**{len(dedicated)} dedicated extractors**" in readme_text
    assert f"**{len(dedicated)} dedicated extractors**" in guide_text
    assert f"{len(dedicated)} dedicated extractors" in sources_tsx
    assert f"{len(dedicated)} extractors" in sources_tsx


def test_stat_identity_masks_unsigned_64bit_windows_device_id() -> None:
    huge_dev = (1 << 63) + 123456789
    huge_ino = (1 << 63) + 987654321
    fdev, fino = _stat_identity(SimpleNamespace(st_dev=huge_dev, st_ino=huge_ino))  # type: ignore[arg-type]
    assert fdev is not None and 0 < fdev <= (1 << 63) - 1
    assert fino is not None and 0 < fino <= (1 << 63) - 1
