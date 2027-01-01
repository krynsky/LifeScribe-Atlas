"""Tests for Career Hub extractors (LinkedIn, SSA Earnings, Resume), repository, and API endpoints."""

from __future__ import annotations

import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app
from lifescribe.extractors.career_exports import (
    LinkedInExportExtractor,
    SsaEarningsExtractor,
)


def _create_sample_linkedin_zip(path: Path) -> None:
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr(
            "Positions.csv",
            (
                "Company Name,Title,Description,Location,Started On,Finished On\n"
                "Acme Health Systems,Knowledge Architect,Led architecture,Springfield IL,Aug 2022,\n"
                "Acme Health Systems,Agile Product Owner,Managed roadmap,Springfield IL,Apr 2022,Aug 2022\n"
                "Northstar Ventures,Founder,Built personal atlas,,Mar 2026,\n"
                "Meridian Labs,Senior Director of Web Production,Web platform,Oakville CA,2007,2018\n"
            ),
        )
        zf.writestr(
            "Education.csv",
            "School Name,Start Date,End Date,Notes,Degree Name,Activities\nRivertown College,,,Track team,,\n",
        )
        zf.writestr(
            "Honors.csv",
            "Title,Description,Issued On\nDigital Storytelling Prize,Editorial award,2018\n",
        )
        zf.writestr(
            "Certifications.csv",
            "Name,Url,Authority,Started On,Finished On,License Number\nData Modeling Certificate,https://example.com,OpenData Institute,Oct 2026,,12345\n",
        )
        zf.writestr("Skills.csv", "Name\nContent Strategy\nE-commerce\n")
        zf.writestr(
            "Recommendations_Received.csv",
            "First Name,Last Name,Company,Job Title,Text,Creation Date,Status\n"
            "Jane,Doe,Meridian Labs,VP,Great collaborator,01/15/18,VISIBLE\n",
        )
        zf.writestr(
            "Shares.csv",
            "Date,ShareLink,ShareCommentary,SharedUrl,MediaUrl,Visibility\n"
            "2026-11-03 21:09:37,https://linkedin.com/feed/1,Launching a new workflow today!,, ,MEMBER_NETWORK\n",
        )
        zf.writestr(
            "Articles/Articles/my-article.html",
            "<html><head><title>My LinkedIn Essay</title></head><body><h1>My LinkedIn Essay</h1><p>Published on 2025-04-12</p><p>Deep dive into personal archives and knowledge graphs.</p></body></html>",
        )
        zf.writestr(
            "messages.csv",
            "CONVERSATION ID,CONVERSATION TITLE,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,SUBJECT,CONTENT,FOLDER,ATTACHMENTS\n"
            "conv-1,,Jane Doe,https://linkedin.com/in/janedoe,Alex Morgan,https://linkedin.com/in/alexmorgan,2026-11-01 10:00:00 UTC,,Great catching up!,INBOX,\n",
        )


def _create_sample_ssa_xlsx(path: Path) -> None:
    import openpyxl

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Work Year", "Taxed Social Security Earnings", "Taxed Medicare Earnings"])
    ws.append([2024, 112000, 112000])
    ws.append([2018, 120000, 145000])
    ws.append([1994, 38500, 38500])
    wb.save(path)


def test_career_extractors_parse_linkedin_and_ssa(tmp_path: Path) -> None:
    li_zip = tmp_path / "Complete_LinkedInDataExport_11-26-2026.zip.zip"
    _create_sample_linkedin_zip(li_zip)
    li_ext = LinkedInExportExtractor()
    assert li_ext.can_handle(li_zip, li_zip.read_bytes()[:4096])
    li_res = li_ext.extract(li_zip)
    assert li_res.extraction_status == "ready"
    assert len(li_res.career_positions) == 4
    # Agile Product Owner must stay 'employee', while Founder is 'founder'
    types_by_title = {p.title: p.employment_type for p in li_res.career_positions}
    assert types_by_title["Agile Product Owner"] == "employee"
    assert types_by_title["Founder"] == "founder"
    assert len(li_res.career_credentials) == 6
    sub_types = {s.content_type for s in li_res.sub_items}
    assert sub_types == {"social_post", "blog_post", "chat_log"}

    ssa_path = tmp_path / "ss_earning_record_12-30-26.xlsx"
    _create_sample_ssa_xlsx(ssa_path)
    ssa_ext = SsaEarningsExtractor()
    assert ssa_ext.can_handle(ssa_path, ssa_path.read_bytes()[:4096])
    ssa_res = ssa_ext.extract(ssa_path)
    assert ssa_res.extraction_status == "ready"
    assert len(ssa_res.career_earnings) == 3
    assert ssa_res.career_earnings[-1].tax_year == 2024
    assert ssa_res.career_earnings[1].medicare_earnings == 145000.0


def test_career_hub_api_end_to_end(tmp_path: Path) -> None:
    data_dir = tmp_path / "app_data"
    src_dir = tmp_path / "career_src"
    src_dir.mkdir()
    _create_sample_linkedin_zip(src_dir / "Complete_LinkedInDataExport_11-26-2026.zip.zip")
    _create_sample_ssa_xlsx(src_dir / "ss_earning_record_12-30-26.xlsx")

    # Add a business card image in a Business Cards subfolder
    cards_dir = src_dir / "Business Cards"
    cards_dir.mkdir()
    from PIL import Image

    Image.new("RGB", (200, 120), color=(240, 240, 240)).save(cards_dir / "meridian labs.jpg")

    app = create_app(data_dir=data_dir, enable_watcher=False)
    client = TestClient(app)
    headers = {"X-LifeScribe-Request": "1"}

    # Register & scan source synchronously without racing a background scan thread
    src = app.state.runtime.sources.create(
        name="Career",
        root_path=str(src_dir),
        default_domain="Career",
    )
    app.state.runtime.scanner.scan_source_sync(src["id"])

    # Query Career overview
    ov = client.get("/api/career/overview").json()
    assert ov["kpis"]["total_companies"] == 3
    assert ov["kpis"]["partner_companies"] == 1
    assert ov["kpis"]["peak_earnings"] == 145000.0
    assert ov["kpis"]["peak_earnings_year"] == 2018
    assert ov["kpis"]["business_cards_count"] == 1
    assert len(ov["earnings_yearly"]) == 3
    # 2018 earnings cross-referenced to Meridian Labs
    yr_2018 = next(e for e in ov["earnings_yearly"] if e["year"] == 2018)
    assert "Meridian Labs" in yr_2018["employers"]

    # Update company link to mark Meridian Labs as partner with notes
    patch_resp = client.patch(
        "/api/career/company-link",
        json={
            "normalized_company": "meridian labs",
            "employment_type": "partner",
            "equity_pct": "25%",
            "entity_type": "LLC",
            "notes": "Test partner note",
        },
        headers=headers,
    )
    assert patch_resp.status_code == 200

    ov2 = client.get("/api/career/overview?scope=partner").json()
    assert ov2["kpis"]["partner_companies"] == 2
    assert any(c["company"] == "Meridian Labs" and c["equity_pct"] == "25%" for c in ov2["companies"])
