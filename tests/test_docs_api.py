"""Tests for live documentation API endpoint (/api/docs/user-guide)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app


def test_user_guide_endpoint_serves_live_markdown(tmp_path: Path):
    app = create_app(data_dir=tmp_path / "data", enable_watcher=False)
    with TestClient(app) as client:
        resp = client.get("/api/docs/user-guide")
        assert resp.status_code == 200
        payload = resp.json()
        assert payload["path"] == "docs/USER_GUIDE.md"
        assert payload["size_bytes"] > 0
        assert payload["updated_at"]
        assert "# LifeScribe Atlas — User Guide" in payload["content"]
        assert "## 1. Getting Started & First-Run Setup" in payload["content"]
        assert "## 6. Navigating Insights" in payload["content"]
        assert "## 7. Workspace & Data Curation" in payload["content"]
