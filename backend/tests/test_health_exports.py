"""Tests for personal health extractors, ignore filters, migration 013, and HealthRepository."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from lifescribe.db.connection import Database
from lifescribe.db.repositories.health import HealthRepository
from lifescribe.db.repositories.items import ItemsRepository
from lifescribe.db.repositories.sources import SourcesRepository
from lifescribe.extractors.health_exports import (
    CcdaMedicalRecordExtractor,
    GoogleHealthFhirExtractor,
    OuraExportExtractor,
    TwentyThreeAndMeHealthExtractor,
    WithingsExportExtractor,
    WyzeScaleExtractor,
    is_ignored_health_export_file,
)
from lifescribe.extractors.registry import ExtractorRegistry


def test_ignore_filter_skips_html_viewers_and_bundle_helpers(tmp_path: Path) -> None:
    # _HTML Viewers folder
    html_file = tmp_path / "_HTML Viewers (Do Not Import)" / "FollowMyHealth" / "health_record.html"
    html_file.parent.mkdir(parents=True)
    html_file.write_text("<html></html>", encoding="utf-8")
    assert is_ignored_health_export_file(html_file) is True

    # Withings bundle
    wdir = tmp_path / "Withings"
    wdir.mkdir()
    (wdir / "weight.csv").write_text("Date,Weight (lb)\n2026-01-01,190\n", encoding="utf-8")
    (wdir / "other.csv").write_text("type,date,value\n", encoding="utf-8")
    (wdir / "README.txt").write_text("readme", encoding="utf-8")
    assert is_ignored_health_export_file(wdir / "weight.csv") is False
    assert is_ignored_health_export_file(wdir / "other.csv") is True
    assert is_ignored_health_export_file(wdir / "README.txt") is True

    # Oura bundle
    odir = tmp_path / "Oura"
    odir.mkdir()
    (odir / "oura_daily-sleep_2024.csv").write_text("day,score\n", encoding="utf-8")
    (odir / "oura_heart-rate_2024.csv").write_text("timestamp,bpm\n", encoding="utf-8")
    assert is_ignored_health_export_file(odir / "oura_daily-sleep_2024.csv") is False
    assert is_ignored_health_export_file(odir / "oura_heart-rate_2024.csv") is True


def test_wyze_direct_xml_xlsx_extractor(tmp_path: Path) -> None:
    xlsx = tmp_path / "Wyze - Scale Data - 2026-06-21 to 2026-12-21.xlsx"
    shared_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <si><t>Body Composition Data</t></si>
      <si><t>Date and Time</t></si>
      <si><t>Weight(lb)</t></si>
      <si><t>Weight(kg)</t></si>
      <si><t>BMI</t></si>
      <si><t>Body Fat</t></si>
      <si><t>2026.12.21 07:52 AM</t></si>
      <si><t>193.3lb</t></si>
      <si><t>87.7kg</t></si>
      <si><t>26.5</t></si>
      <si><t>22.9%</t></si>
    </sst>"""
    sheet_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c></row>
        <row r="2">
          <c r="A2" t="s"><v>1</v></c><c r="B2" t="s"><v>2</v></c>
          <c r="C2" t="s"><v>3</v></c><c r="D2" t="s"><v>4</v></c><c r="E2" t="s"><v>5</v></c>
        </row>
        <row r="3">
          <c r="A3" t="s"><v>6</v></c><c r="B3" t="s"><v>7</v></c>
          <c r="C3" t="s"><v>8</v></c><c r="D3" t="s"><v>9</v></c><c r="E3" t="s"><v>10</v></c>
        </row>
      </sheetData>
    </worksheet>"""
    with zipfile.ZipFile(xlsx, "w") as zf:
        zf.writestr("xl/sharedStrings.xml", shared_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)

    ext = WyzeScaleExtractor()
    assert ext.can_handle(xlsx, b"PK\x03\x04")
    res = ext.extract(xlsx)
    assert res.extraction_status == "ready"
    assert res.suggested_domain == "Health"
    assert len(res.health_daily_metrics) == 1
    m = res.health_daily_metrics[0]
    assert m.date_day == "2026-12-21"
    assert m.weight_kg == 87.7
    assert m.bmi == 26.5
    assert m.body_fat_pct == 22.9


def test_withings_and_oura_extractors(tmp_path: Path) -> None:
    wdir = tmp_path / "Withings"
    wdir.mkdir()
    (wdir / "height.csv").write_text("Date,Height (in),Comments\n2017-04-15 14:52:31,6' 0'',\n", encoding="utf-8")
    (wdir / "weight.csv").write_text("Date,Weight (lb)\n2026-06-20 07:00:00,186.5\n", encoding="utf-8")
    (wdir / "other.csv").write_text(
        "type,date,value,unit,position\nFAT_PERCENT,2026-06-20 07:00:00,22.4,%,\nMUSCLE_PERCENT,2026-06-20 07:00:00,73.1,%,\n",
        encoding="utf-8",
    )
    w_res = WithingsExportExtractor().extract(wdir / "weight.csv")
    assert len(w_res.health_daily_metrics) == 1
    assert w_res.health_daily_metrics[0].body_fat_pct == 22.4
    assert w_res.health_daily_metrics[0].muscle_pct == 73.1
    assert w_res.health_daily_metrics[0].bmi is not None

    odir = tmp_path / "Oura"
    odir.mkdir()
    (odir / "oura_daily-sleep_2024.csv").write_text("score,day\n82,2024-06-01\n", encoding="utf-8")
    (odir / "oura_daily-readiness_2024.csv").write_text("score,day,temperature_deviation\n88,2024-06-01,-0.12\n", encoding="utf-8")
    (odir / "oura_sleep_2024.csv").write_text(
        "day,total_sleep_duration,deep_sleep_duration,rem_sleep_duration,light_sleep_duration,awake_time,efficiency,average_hrv,lowest_heart_rate,average_breath,bedtime_start,bedtime_end\n"
        "2024-06-01,25200,5400,6000,13800,1200,92,45,51,14.5,2024-05-31T23:00:00,2024-06-01T06:20:00\n",
        encoding="utf-8",
    )
    o_res = OuraExportExtractor().extract(odir / "oura_daily-sleep_2024.csv")
    assert len(o_res.health_daily_metrics) == 1
    om = o_res.health_daily_metrics[0]
    assert om.sleep_score == 82
    assert om.readiness_score == 88
    assert om.sleep_total_min == 420.0
    assert om.hrv_rmssd == 45


def test_fhir_ccda_and_23andme_raw_genome(tmp_path: Path) -> None:
    # FHIR R4
    fhir_csv = tmp_path / "MedicalRecords.csv"
    obs = {
        "resourceType": "Observation",
        "status": "final",
        "category": [{"coding": [{"code": "laboratory"}]}],
        "code": {"text": "Hemoglobin A1c", "coding": [{"system": "http://loinc.org", "code": "4548-4"}]},
        "effectiveDateTime": "2026-05-01T10:00:00Z",
        "valueQuantity": {"value": 5.4, "unit": "%"},
        "referenceRange": [{"low": {"value": 4.0}, "high": {"value": 5.6}}],
    }
    fhir_csv.write_text(
        f'medical_record,medical_record_fhir_version,health_institution_name\n"{json.dumps(obs).replace(chr(34), chr(34)*2)}",4.0.1,Kaiser Permanente\n',
        encoding="utf-8",
    )
    f_res = GoogleHealthFhirExtractor().extract(fhir_csv)
    assert len(f_res.health_clinical_records) == 1
    rec = f_res.health_clinical_records[0]
    assert rec.record_type == "lab"
    assert rec.name == "Hemoglobin A1c"
    assert rec.value_num == 5.4
    assert rec.ref_high == 5.6

    # FHIR Blood Pressure Observation with component (systolic + diastolic)
    bp_obs = {
        "resourceType": "Observation",
        "status": "final",
        "category": [{"coding": [{"code": "vital-signs"}]}],
        "code": {"text": "Blood Pressure", "coding": [{"code": "55284-4", "display": "Blood pressure"}]},
        "effectiveDateTime": "2026-02-03T10:00:00Z",
        "component": [
            {"code": {"coding": [{"code": "8480-6", "display": "Systolic blood pressure"}]}, "valueQuantity": {"value": 116, "unit": "mm[Hg]"}},
            {"code": {"coding": [{"code": "8462-4", "display": "Diastolic blood pressure"}]}, "valueQuantity": {"value": 74, "unit": "mm[Hg]"}},
        ],
    }
    bp_csv = tmp_path / "MedicalRecords_bp.csv"
    bp_csv.write_text(
        f'medical_record,medical_record_fhir_version,health_institution_name\n"{json.dumps(bp_obs).replace(chr(34), chr(34)*2)}",4.0.1,Kaiser Permanente\n',
        encoding="utf-8",
    )
    bp_res = GoogleHealthFhirExtractor().extract(bp_csv)
    assert len(bp_res.health_clinical_records) == 1
    bp_rec = bp_res.health_clinical_records[0]
    assert bp_rec.record_type == "vital"
    assert bp_rec.name == "Blood Pressure"
    assert bp_rec.value_text == "116/74 mmHg"
    assert bp_rec.value_num == 116.0
    assert bp_rec.metadata["systolic"] == 116.0
    assert bp_rec.metadata["diastolic"] == 74.0

    # 23andMe Raw Genome -> metadata_only
    raw_txt = tmp_path / "23andMe - Raw Genome v3 - 2023-10-02.txt"
    raw_txt.write_text("# This data file generated by 23andMe\nrs1\t1\t100\tAA\nrs2\t1\t200\tGG\n", encoding="utf-8")
    g_res = TwentyThreeAndMeHealthExtractor().extract(raw_txt)
    assert g_res.extraction_status == "metadata_only"
    assert g_res.metadata["snp_count"] == 2


def test_health_repository_canonical_merge(tmp_path: Path) -> None:
    db = Database(tmp_path / "test.db")
    db.run_migrations()
    src_repo = SourcesRepository(db)
    items_repo = ItemsRepository(db)
    h_repo = HealthRepository(db)

    src = src_repo.create(name="Health", root_path=str(tmp_path))
    item_gh = "item-gh"
    item_wyze = "item-wyze"
    with db.write() as conn:
        for iid, path_str, ext_name, plat in (
            (item_gh, str(tmp_path / "gh.csv"), "google_health_takeout", "google_health"),
            (item_wyze, str(tmp_path / "wyze.xlsx"), "wyze_scale", "wyze"),
        ):
            conn.execute(
                """
                INSERT INTO items (
                    id, source_id, content_hash, canonical_path, title, extension,
                    extraction_status, extractor_name, domain, content_type,
                    source_platform, imported_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (iid, src["id"], f"hash-{iid}", path_str, iid, ".csv", "ready", ext_name, "Health", "health_record", plat, "2026-12-21T00:00:00Z", "2026-12-21T00:00:00Z"),
            )
    h_repo.replace_item_daily_metrics(
        item_gh,
        [{"date_day": "2026-07-01", "year": 2026, "month": 7, "source_platform": "google_health", "steps": 9500, "weight_kg": 86.0}],
    )
    h_repo.replace_item_daily_metrics(
        item_wyze,
        [{"date_day": "2026-07-01", "year": 2026, "month": 7, "source_platform": "wyze", "weight_kg": 85.4, "body_fat_pct": 22.1}],
    )
    merged = h_repo.get_canonical_daily_metrics()
    assert len(merged) == 1
    assert merged[0]["steps"] == 9500
    assert merged[0]["weight_kg"] == 85.4  # Wyze beats Google Health for body comp
    assert merged[0]["body_fat_pct"] == 22.1


def test_ccda_skips_negated_observations(tmp_path: Path) -> None:
    ccda_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <ClinicalDocument xmlns="urn:hl7-org:v3">
      <component>
        <structuredBody>
          <component>
            <section>
              <title>Allergies</title>
              <entry>
                <act classCode="ACT" moodCode="EVN">
                  <entryRelationship typeCode="SUBJ">
                    <observation classCode="OBS" moodCode="EVN" negationInd="true">
                      <code code="ASSERTION" displayName="Assertion"/>
                      <statusCode code="completed"/>
                      <effectiveTime value="20260115"/>
                      <value code="416098002" displayName="Drug allergy"/>
                    </observation>
                  </entryRelationship>
                </act>
              </entry>
              <entry>
                <act classCode="ACT" moodCode="EVN" negationInd="true">
                  <entryRelationship typeCode="SUBJ">
                    <observation classCode="OBS" moodCode="EVN">
                      <code code="ASSERTION" displayName="Assertion"/>
                      <statusCode code="completed"/>
                      <effectiveTime value="20260115"/>
                      <value code="419511003" displayName="Food allergy"/>
                    </observation>
                  </entryRelationship>
                </act>
              </entry>
              <entry>
                <act classCode="ACT" moodCode="EVN">
                  <entryRelationship typeCode="SUBJ">
                    <observation classCode="OBS" moodCode="EVN" negationInd="false">
                      <code code="ASSERTION" displayName="Assertion"/>
                      <statusCode code="completed"/>
                      <effectiveTime value="20260115"/>
                      <value code="91936005" displayName="Penicillin allergy"/>
                    </observation>
                  </entryRelationship>
                </act>
              </entry>
              <entry>
                <observation classCode="OBS" moodCode="EVN">
                  <code code="ASSERTION" displayName="Assertion"/>
                  <statusCode code="completed"/>
                  <effectiveTime value="20260116"/>
                  <value code="256259004" displayName="Pollen allergy"/>
                </observation>
              </entry>
            </section>
          </component>
          <component>
            <section>
              <title>Immunizations</title>
              <entry>
                <substanceAdministration classCode="SBADM" moodCode="EVN" negationInd="true">
                  <effectiveTime value="20260115"/>
                  <consumable>
                    <manufacturedProduct>
                      <manufacturedMaterial>
                        <code code="141" displayName="Influenza Vaccine"/>
                      </manufacturedMaterial>
                    </manufacturedProduct>
                  </consumable>
                </substanceAdministration>
              </entry>
            </section>
          </component>
        </structuredBody>
      </component>
    </ClinicalDocument>
    """
    xml_path = tmp_path / "ccda_negated.xml"
    xml_path.write_text(ccda_xml, encoding="utf-8")

    ext = CcdaMedicalRecordExtractor()
    assert ext.can_handle(xml_path, ccda_xml.encode("utf-8"))
    res = ext.extract(xml_path)

    allergies = [r for r in res.health_clinical_records if r.record_type == "allergy"]
    assert [r.name for r in allergies] == ["Penicillin allergy", "Pollen allergy"]
    immunizations = [r for r in res.health_clinical_records if r.record_type == "immunization"]
    assert immunizations == []
