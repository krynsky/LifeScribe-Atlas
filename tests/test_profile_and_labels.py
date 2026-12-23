"""Tests for Phase A Primary User Profile, onboarding, AI privacy gate, and country normalization."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app
from lifescribe.extractors.geo import normalize_country_name

HEADERS = {"X-LifeScribe-Request": "1"}


def test_profile_crud_and_ai_privacy_gate(tmp_path: Path) -> None:
    app = create_app(
        data_dir=tmp_path / "data",
        bootstrap_path=tmp_path / "bootstrap.json",
        enable_watcher=False,
    )
    with TestClient(app) as client:
        # Initially unconfigured and onboarding not dismissed
        r = client.get("/api/profile")
        assert r.status_code == 200
        body = r.json()
        assert body["is_configured"] is False
        assert body["onboarding_dismissed"] is False
        assert body["display_name"] == ""

        # Dismissing onboarding sets flag without configuring profile
        r = client.post("/api/profile/dismiss-onboarding", headers=HEADERS)
        assert r.status_code == 200
        assert r.json()["onboarding_dismissed"] is True
        assert r.json()["is_configured"] is False

        # Validation rejects bad birth date
        bad = client.put(
            "/api/profile",
            headers=HEADERS,
            json={"display_name": "Alex Rivera", "birth_date": "06/15/1982"},
        )
        assert bad.status_code == 400

        # Save full profile
        saved = client.put(
            "/api/profile",
            headers=HEADERS,
            json={
                "display_name": "Alex Rivera",
                "preferred_name": "Alex",
                "birth_date": "1982-06-15",
                "birth_place": "Chicago, Illinois, USA",
                "pronouns": "he/him",
                "bio": "Software engineer and traveler.",
                "share_profile_with_cloud_ai": False,
                "home_locations": [
                    {
                        "city": "Seattle",
                        "region": "Washington",
                        "country": "United States of America",
                        "start_year": 2012,
                        "end_year": None,
                        "is_current": True,
                    }
                ],
                "life_chapters": [
                    {"title": "College Years", "start_year": 2000, "end_year": 2004, "notes": "Midwest"},
                ],
                "identities": [
                    {"identifier_type": "email", "value": "Alex@Example.COM"},
                    {"identifier_type": "icq_uin", "value": "206-3396"},
                    {"identifier_type": "phone", "value": "+1 (555) 123-4567"},
                    {"identifier_type": "alias", "value": "Al"},
                ],
            },
        )
        assert saved.status_code == 200
        prof = saved.json()
        assert prof["is_configured"] is True
        assert prof["display_name"] == "Alex Rivera"
        assert prof["birth_date"] == "1982-06-15"
        assert len(prof["home_locations"]) == 1
        assert len(prof["life_chapters"]) == 1

        # Verify identity normalization & auto-added name identities
        norm_map = {(i["identifier_type"], i["normalized_value"]) for i in prof["identities"]}
        assert ("name", "alex rivera") in norm_map
        assert ("name", "alex") in norm_map
        assert ("email", "alex@example.com") in norm_map
        assert ("icq_uin", "2063396") in norm_map
        assert ("phone", "+15551234567") in norm_map
        assert ("alias", "al") in norm_map

        # AI context block respects local vs cloud privacy gate
        local_ctx = app.state.runtime.profile.build_ai_context_block(is_cloud_provider=False)
        cloud_ctx_blocked = app.state.runtime.profile.build_ai_context_block(is_cloud_provider=True)
        assert "Alex Rivera" in local_ctx
        assert "1982-06-15" in local_ctx
        assert "College Years" in local_ctx
        assert cloud_ctx_blocked == ""

        # Enable cloud sharing and verify cloud context now populates
        r2 = client.put(
            "/api/profile",
            headers=HEADERS,
            json={
                "display_name": "Alex Rivera",
                "birth_date": "1982-06-15",
                "share_profile_with_cloud_ai": True,
            },
        )
        assert r2.status_code == 200
        cloud_ctx_allowed = app.state.runtime.profile.build_ai_context_block(is_cloud_provider=True)
        assert "Alex Rivera" in cloud_ctx_allowed


def test_country_name_normalization() -> None:
    assert normalize_country_name("United States") == "United States of America"
    assert normalize_country_name("USA") == "United States of America"
    assert normalize_country_name("us") == "United States of America"
    assert normalize_country_name("UK") == "United Kingdom"
    assert normalize_country_name("France") == "France"
    assert normalize_country_name(None) is None
