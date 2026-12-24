"""Tests for the fictional Alicia Smith sample archive seeder and safe in-app Demo Mode toggle."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app


def test_in_app_demo_archive_enter_and_exit_preserves_user_archive(tmp_path: Path) -> None:
    user_dir = tmp_path / "real_user_archive"
    bootstrap_file = tmp_path / "config" / "bootstrap.json"
    bootstrap_file.parent.mkdir(parents=True, exist_ok=True)
    bootstrap_file.write_text(json.dumps({"data_dir": str(user_dir)}), encoding="utf-8")

    app = create_app(bootstrap_path=bootstrap_file, enable_watcher=False)
    try:
        client = TestClient(app)

        # Initially on real user archive (0 items), demo not active
        st0 = client.get("/api/storage/demo-status").json()
        assert st0["is_demo_active"] is False
        assert st0["persona_name"] == "Alicia Smith"
        sys0 = client.get("/api/system/status").json()
        assert sys0["totals"]["items"] == 0

        # Enter Sample Archive
        enter = client.post("/api/storage/demo/enter", headers={"X-LifeScribe-Request": "1"})
        assert enter.status_code == 200
        body = enter.json()
        assert body["is_demo_active"] is True
        assert body["saved_user_dir"] == str(user_dir.resolve())

        # Bootstrap pointer must NEVER be altered by entering Demo Mode
        bp_after = json.loads(bootstrap_file.read_text(encoding="utf-8"))
        assert bp_after["data_dir"] == str(user_dir)

        # Verify rich Alicia Smith dataset is live across hubs
        prof = client.get("/api/profile").json()
        assert prof["display_name"] == "Alicia Smith"

        ov = client.get("/api/analytics/overview").json()
        assert ov["kpis"]["total_items"] >= 40
        assert len(ov["photo_highlights"]["items"]) >= 6

        gen = client.get("/api/genealogy/heritage").json()
        assert gen["available"] is True
        assert len(gen["chromosomes"]) == 23

        fin = client.get("/api/finance/overview").json()
        assert fin["totals"]["all"] >= 1000

        hl = client.get("/api/health/overview").json()
        assert hl["kpis"]["tracked_days"] >= 500
        assert len(hl["anatomy_regions"]) >= 4

        # Exit Sample Archive -> cleanly back on real user archive
        exit_res = client.post("/api/storage/demo/exit", headers={"X-LifeScribe-Request": "1"})
        assert exit_res.status_code == 200
        assert exit_res.json()["is_demo_active"] is False

        sys1 = client.get("/api/system/status").json()
        assert sys1["storage"]["data_dir"] == str(user_dir.resolve())
        assert sys1["totals"]["items"] == 0
    finally:
        app.state.runtime.close()
