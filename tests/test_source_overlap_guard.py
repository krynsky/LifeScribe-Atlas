"""Tests for nested/overlapping source duplicate-prevention safeguards and scanner child-root exclusion."""

from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient
from lifescribe.api.app import create_app

HEADERS = {"X-LifeScribe-Request": "1"}


def _wait_job(client: TestClient, job_id: str) -> dict:
    deadline = time.time() + 15.0
    while time.time() < deadline:
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] in ("completed", "failed", "cancelled"):
            return job
        time.sleep(0.05)
    raise AssertionError("Scan job timed out")


def test_overlapping_sources_blocked_and_child_roots_excluded(tmp_path: Path) -> None:
    data_dir = tmp_path / "app_data"
    archive_root = tmp_path / "Archive"
    sms_dir = archive_root / "SMS"
    notes_dir = archive_root / "Notes"
    sms_dir.mkdir(parents=True)
    notes_dir.mkdir(parents=True)

    (sms_dir / "chat.txt").write_text("Hello from SMS folder", encoding="utf-8")
    (notes_dir / "journal.txt").write_text("Hello from Notes folder", encoding="utf-8")

    app = create_app(data_dir=data_dir)
    with TestClient(app) as client:
        # 1. Register child folder first (SMS)
        r1 = client.post(
            "/api/sources",
            json={"name": "SMS", "root_path": str(sms_dir), "default_domain": "Communication", "auto_scan": True},
            headers=HEADERS,
        )
        assert r1.status_code == 200
        assert _wait_job(client, r1.json()["job"]["id"])["status"] == "completed"

        # 2. Preview same folder -> flags relation == 'same'
        p_same = client.post("/api/sources/preview", json={"root_path": str(sms_dir)}, headers=HEADERS).json()
        assert p_same["has_overlap"] is True
        assert p_same["overlaps"][0]["relation"] == "same"

        # 3. Preview parent folder -> flags relation == 'parent_of'
        p_parent = client.post("/api/sources/preview", json={"root_path": str(archive_root)}, headers=HEADERS).json()
        assert p_parent["has_overlap"] is True
        assert p_parent["overlaps"][0]["relation"] == "parent_of"

        # 4. Creating same or parent folder without allow_overlap is blocked (409)
        r_dup = client.post(
            "/api/sources",
            json={"name": "SMS Again", "root_path": str(sms_dir), "auto_scan": False},
            headers=HEADERS,
        )
        assert r_dup.status_code == 409

        r_parent_blocked = client.post(
            "/api/sources",
            json={"name": "Archive Root", "root_path": str(archive_root), "auto_scan": False},
            headers=HEADERS,
        )
        assert r_parent_blocked.status_code == 409

        # 5. Even if parent is explicitly registered with allow_overlap=True, scanner excludes child source root!
        r_parent_ok = client.post(
            "/api/sources",
            json={"name": "Archive Root", "root_path": str(archive_root), "auto_scan": True, "allow_overlap": True},
            headers=HEADERS,
        )
        assert r_parent_ok.status_code == 200
        assert _wait_job(client, r_parent_ok.json()["job"]["id"])["status"] == "completed"

        # Verify total items == 2 (chat.txt in SMS, journal.txt in Archive Root — ZERO duplicates!)
        items = client.get("/api/items", params={"limit": 50}).json()["items"]
        titles = sorted(it["title"] for it in items)
        assert titles == ["chat", "journal"]

        # 6. Trying to add Notes (child of Archive Root) is blocked (409, child_of)
        p_child = client.post("/api/sources/preview", json={"root_path": str(notes_dir)}, headers=HEADERS).json()
        assert p_child["has_overlap"] is True
        assert p_child["overlaps"][0]["relation"] == "child_of"

        r_child_blocked = client.post(
            "/api/sources",
            json={"name": "Notes", "root_path": str(notes_dir), "auto_scan": False},
            headers=HEADERS,
        )
        assert r_child_blocked.status_code == 409


def test_removed_suggested_domain_never_stamped_on_import(tmp_path: Path) -> None:
    data_dir = tmp_path / "app_data"
    sms_dir = tmp_path / "SMS"
    sms_dir.mkdir()
    (sms_dir / "sms_backup.xml").write_text(
        '<smses count="1"><sms address="+18185551234" contact_name="Esther" date="1700000000000" type="1" body="Hi!"/></smses>',
        encoding="utf-8",
    )

    app = create_app(data_dir=data_dir)
    with TestClient(app) as client:
        # Ensure 'Communication' is not in active life_domains (Life Pillars preset doesn't include it)
        doms = client.get("/api/taxonomy/domains").json()
        comm = next((d for d in doms["flat"] if d["name"] == "Communication"), None)
        if comm:
            del_r = client.delete(f"/api/taxonomy/domains/{comm['id']}", headers=HEADERS)
            assert del_r.status_code == 200
        assert "Personal & Family" in doms["names"]

        # Import SMS folder with default_domain = "Personal & Family"
        r = client.post(
            "/api/sources",
            json={
                "name": "SMS & Calls",
                "root_path": str(sms_dir),
                "default_domain": "Personal & Family",
                "auto_scan": True,
            },
            headers=HEADERS,
        )
        assert r.status_code == 200
        assert _wait_job(client, r.json()["job"]["id"])["status"] == "completed"

        items = client.get("/api/items", params={"limit": 20}).json()["items"]
        assert len(items) >= 2
        assert all(it["domain"] == "Personal & Family" for it in items)
        assert not any(it["domain"] == "Communication" for it in items)
