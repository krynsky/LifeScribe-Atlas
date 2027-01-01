"""Export static JSON snapshots and optimized media for the Vite static Demo Mode build.

Runs the real LifeScribe Atlas FastAPI app against a freshly seeded 'Alicia Smith' SQLite database
so every JSON payload matches the exact live backend schema. Outputs into `web/demo-static/`.
"""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_SRC = PROJECT_ROOT / "backend" / "src"
if str(BACKEND_SRC) not in sys.path:
    sys.path.insert(0, str(BACKEND_SRC))

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app
from lifescribe.demo.seed import seed_demo_archive
from lifescribe.extractors.geo import COUNTRIES_GEOJSON


def _sanitize_paths(obj: Any, tmp_root: str) -> Any:
    """Replace temporary seed paths with clean, realistic sample paths in exported JSON."""
    tmp_norm = tmp_root.replace("\\", "/")
    if isinstance(obj, str):
        s = obj.replace("\\", "/")
        if tmp_norm in s:
            s = s.replace(tmp_norm, "/Users/alicia/LifeScribe-Archive")
        s = s.replace("/demo_files/", "/Archive/")
        return s
    if isinstance(obj, list):
        return [_sanitize_paths(v, tmp_root) for v in obj]
    if isinstance(obj, dict):
        return {k: _sanitize_paths(v, tmp_root) for k, v in obj.items()}
    return obj


def _round_coords(coords: Any) -> Any:
    if isinstance(coords, (int, float)):
        return round(coords, 2)
    if isinstance(coords, list):
        return [_round_coords(c) for c in coords]
    return coords


def export_demo_static(out_root: Path | None = None) -> Path:
    out_dir = (out_root or (PROJECT_ROOT / "web" / "demo-static")).resolve()
    if out_dir.exists():
        shutil.rmtree(out_dir, ignore_errors=True)
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. Copy base web/public assets (logo-icon.png, anatomy-body.jpg, favicons, etc.)
    web_public = PROJECT_ROOT / "web" / "public"
    if web_public.is_dir():
        for entry in web_public.iterdir():
            dest = out_dir / entry.name
            if entry.is_dir():
                shutil.copytree(entry, dest, dirs_exist_ok=True)
            else:
                shutil.copy2(entry, dest)

    data_out = out_dir / "demo-data"
    media_out = out_dir / "demo-media"
    thumbs_out = media_out / "thumbs"
    origs_out = media_out / "originals"
    portraits_out = media_out / "portraits"
    audio_out = media_out / "audio"
    for d in (data_out, thumbs_out, origs_out, portraits_out, audio_out):
        d.mkdir(parents=True, exist_ok=True)

    # 2. Seed Alicia Smith into a temp directory and query the real FastAPI app
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        seed_dir = seed_demo_archive(Path(tmp) / "alicia_demo")
        tmp_root_str = str(seed_dir)
        app = create_app(data_dir=seed_dir, enable_watcher=False)
        try:
            client = TestClient(app)

            def get_json(url: str) -> Any:
                r = client.get(url)
                if r.status_code != 200:
                    raise RuntimeError(f"GET {url} failed ({r.status_code}): {r.text[:300]}")
                return _sanitize_paths(r.json(), tmp_root_str)

            # Core endpoints
            bundle: dict[str, Any] = {
                "system_status": get_json("/api/system/status"),
                "auth_status": {"lan_auth_enabled": False, "authenticated": True},
                "profile": get_json("/api/profile"),
                "sources": get_json("/api/sources"),
                "watcher_status": get_json("/api/sources/watcher-status"),
                "jobs": get_json("/api/jobs?limit=30"),
                "facets": get_json("/api/items/facets"),
                "items_histogram": get_json("/api/items/histogram"),
                "items_people": get_json("/api/items/people"),
                "people_directory": get_json("/api/people?limit=200"),
                "people_duplicates": get_json("/api/people/duplicates?limit=25"),
                "domains_tree": get_json("/api/taxonomy/domains"),
                "concepts": get_json("/api/taxonomy/concepts?limit=200"),
                "concepts_tree": get_json("/api/taxonomy/concepts/tree"),
                "people_matching_concepts": get_json("/api/taxonomy/concepts/people-matches"),
                "settings": get_json("/api/settings"),
                "tags_overview": get_json("/api/settings/tags?limit=200"),
                "storage": get_json("/api/storage"),
                "rules": get_json("/api/rules"),
                "ai_suggestions": get_json("/api/ai-triage/suggestions?status=all"),
                "embeddings_status": get_json("/api/embeddings/status"),
                "llm_config": {
                    "provider": "ollama",
                    "base_url": "http://127.0.0.1:11434/v1",
                    "model": "qwen2.5:14b (Interactive Demo)",
                    "configured": True,
                    "locality": "local",
                    "allow_lan": False,
                    "allow_cloud": False,
                    "enable_tool_calling": True,
                    "temperature": 0.15,
                    "has_api_key": False,
                },
                "llm_providers": {
                    "active_provider_id": "demo_local",
                    "providers": [
                        {
                            "id": "demo_local",
                            "display_name": "Local Ollama (Demo)",
                            "provider": "ollama",
                            "base_url": "http://127.0.0.1:11434/v1",
                            "model": "qwen2.5:14b",
                            "locality": "local",
                            "allow_lan": False,
                            "allow_cloud": False,
                            "enable_tool_calling": True,
                            "temperature": 0.15,
                            "has_api_key": False,
                        }
                    ],
                },
                "mcp_info": get_json("/api/mcp/info"),
                "enrichment_status": get_json("/api/enrichment/status"),
                "chat_sessions": get_json("/api/chat/sessions"),
                "user_guide": get_json("/api/docs/user-guide"),
                # Analytics
                "analytics_overview": get_json("/api/analytics/overview?on_this_day=12-24"),
                "analytics_timeline_year": get_json("/api/analytics/timeline?granularity=year"),
                "analytics_timeline_decade": get_json("/api/analytics/timeline?granularity=decade"),
                "analytics_timeline_month": get_json("/api/analytics/timeline?granularity=month"),
                "analytics_timeline_feed": get_json(
                    "/api/analytics/timeline/feed?include_items=true&include_locations=true&include_health=true&include_finance=true&include_family=true&limit=2000"
                ),
                "analytics_timeline_activity": get_json("/api/analytics/timeline/activity"),
                "analytics_timeline_on_this_day": get_json("/api/analytics/timeline/on-this-day?month_day=12-24"),
                "analytics_map_facets": get_json("/api/analytics/map/facets"),
                "analytics_map": get_json("/api/analytics/map"),
                "analytics_map_detail": get_json(
                    "/api/analytics/map/detail?include_tracks=true&max_events=2000&max_track_points=5000"
                ),
                "analytics_map_trips": get_json("/api/analytics/map/trips"),
                "analytics_domains": get_json("/api/analytics/domains"),
                "analytics_health": get_json("/api/analytics/health"),
                "analytics_mentions": get_json("/api/analytics/mentions?limit=50"),
                # Genealogy & DNA
                "genealogy_overview": get_json("/api/genealogy/overview?today=2026-12-24"),
                "genealogy_tree": get_json("/api/genealogy/tree"),
                "genealogy_places": get_json("/api/genealogy/places"),
                "genealogy_milestones": get_json("/api/genealogy/milestones"),
                "genealogy_heritage": get_json("/api/genealogy/heritage"),
                # Finance
                "finance_overview_by_scope": {
                    "all": get_json("/api/finance/overview?scope=all"),
                    "personal": get_json("/api/finance/overview?scope=personal"),
                    "Cascadia Spatial Studio": get_json("/api/finance/overview?scope=Cascadia%20Spatial%20Studio"),
                },
                # Career
                "career_overview_by_scope": {
                    "all": get_json("/api/career/overview?scope=all"),
                    "employee": get_json("/api/career/overview?scope=employee"),
                    "partner": get_json("/api/career/overview?scope=partner"),
                },
                "finance_spending_by_scope": {
                    "all": get_json("/api/finance/spending?scope=all"),
                    "personal": get_json("/api/finance/spending?scope=personal"),
                    "Cascadia Spatial Studio": get_json("/api/finance/spending?scope=Cascadia%20Spatial%20Studio"),
                },
                "finance_investing": get_json("/api/finance/investing"),
                # Health
                "health_overview_all": get_json("/api/health/overview"),
                "health_overview_by_year": {
                    str(yr): get_json(f"/api/health/overview?year={yr}") for yr in range(2021, 2027)
                },
                "health_workouts": get_json("/api/health/workouts?limit=200"),
                "health_clinical": get_json("/api/health/clinical?limit=200"),
                "health_day_vitals": {
                    "2016-07-16": get_json("/api/health/day?date_day=2016-07-16"),
                    "2023-07-22": get_json("/api/health/day?date_day=2023-07-22"),
                },
                # Timeline year reviews for key story years
                "timeline_year_reviews": {
                    str(yr): get_json(f"/api/analytics/timeline/year-review?year={yr}")
                    for yr in (2016, 2018, 2019, 2022, 2023, 2024, 2025, 2026)
                },
            }

            # Finance ledger (paginate all rows so client-side filtering/sorting/paging is instant)
            ledger_rows: list[Any] = []
            ledger_meta: dict[str, Any] = {}
            offset = 0
            while True:
                page = get_json(f"/api/finance/ledger?limit=500&offset={offset}&hide_transfers=false")
                if not ledger_meta:
                    ledger_meta = {k: v for k, v in page.items() if k != "rows"}
                rows_batch = page.get("rows") or []
                ledger_rows.extend(rows_batch)
                if len(rows_batch) < 500:
                    break
                offset += 500
            ledger_resp = {**ledger_meta, "total": len(ledger_rows), "offset": 0, "limit": len(ledger_rows), "rows": ledger_rows}
            (data_out / "finance_ledger.json").write_text(
                json.dumps(ledger_resp, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
            )

            # Full item list + hydrated item details + person details + concept details + chat sessions
            search_all = get_json("/api/items?limit=200&include_preview=true&sort=date_desc")
            items_detail: dict[str, Any] = {}
            for it in search_all.get("items", []):
                iid = it["id"]
                items_detail[iid] = get_json(f"/api/items/{iid}")

            people_detail: dict[str, Any] = {}
            for p in bundle["people_directory"].get("people", []):
                pid = p["id"]
                people_detail[pid] = get_json(f"/api/people/{pid}")

            concepts_detail: dict[str, Any] = {}
            for c in bundle["concepts"].get("concepts", []):
                cid = c["id"]
                concepts_detail[cid] = get_json(f"/api/taxonomy/concepts/{cid}")

            chat_details: dict[str, Any] = {}
            for s in bundle["chat_sessions"]:
                sid = s["id"]
                chat_details[sid] = get_json(f"/api/chat/sessions/{sid}")

            items_payload = {
                "items_summary": search_all.get("items", []),
                "items_detail": items_detail,
                "people_detail": people_detail,
                "concepts_detail": concepts_detail,
                "chat_details": chat_details,
            }

            (data_out / "bundle.json").write_text(
                json.dumps(bundle, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
            )
            (data_out / "items.json").write_text(
                json.dumps(items_payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
            )

            # Copy media files (thumbnails, originals, genealogy portraits, voicemail WAV)
            for thumb in (seed_dir / "thumbnails").glob("*.jpg"):
                if thumb.name.startswith("genealogy_"):
                    ind_id = thumb.stem.replace("genealogy_", "")
                    shutil.copy2(thumb, portraits_out / f"{ind_id}.jpg")
                else:
                    shutil.copy2(thumb, thumbs_out / thumb.name)

            for orig in (seed_dir / "demo_files" / "Photos").glob("*.jpg"):
                shutil.copy2(orig, origs_out / orig.name)

            vm_wav = seed_dir / "demo_files" / "Audio" / "voicemail_napa_congrats.wav"
            if vm_wav.is_file():
                shutil.copy2(vm_wav, audio_out / "demo_voicemail_parents_wedding.wav")

            # Compact world GeoJSON (round coordinates to 2 decimals to keep static bundle lean)
            if COUNTRIES_GEOJSON.is_file():
                geo = json.loads(COUNTRIES_GEOJSON.read_text(encoding="utf-8"))
                for feat in geo.get("features", []):
                    geom = feat.get("geometry")
                    if geom and "coordinates" in geom:
                        geom["coordinates"] = _round_coords(geom["coordinates"])
                (data_out / "world.geojson").write_text(
                    json.dumps(geo, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
                )

        finally:
            app.state.runtime.close()

    total_bytes = sum(p.stat().st_size for p in out_dir.rglob("*") if p.is_file())
    print(f"Exported demo static assets to {out_dir}")
    print(f"  bundle.json:         {(data_out / 'bundle.json').stat().st_size / 1024:.1f} KB")
    print(f"  items.json:          {(data_out / 'items.json').stat().st_size / 1024:.1f} KB")
    print(f"  finance_ledger.json: {(data_out / 'finance_ledger.json').stat().st_size / 1024:.1f} KB")
    if (data_out / "world.geojson").is_file():
        print(f"  world.geojson:       {(data_out / 'world.geojson').stat().st_size / 1024:.1f} KB")
    print(f"  Total demo-static:   {total_bytes / (1024 * 1024):.2f} MB")
    return out_dir


if __name__ == "__main__":
    export_demo_static()
