"""Tests for Phase C: 2-level Life Domains, SKOS-lite Vocabulary, XMP hierarchies, synonyms, ignore, and tag policies."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app

HEADERS = {"X-LifeScribe-Request": "1"}


def _seed_tagged_item(
    app,
    *,
    source_id: str,
    path: str,
    title: str,
    domain: str = "Travel & Places",
    tags: list[dict] | None = None,
) -> str:
    return app.state.runtime.items.upsert_scanned_item(
        existing_item_id=None,
        source_id=source_id,
        parent_item_id=None,
        canonical_path=path,
        content_hash=f"hash_{path}",
        sidecar_hash="",
        title=title,
        extension=".jpg",
        mime_type="image/jpeg",
        file_size=1000,
        file_mtime=1700000000.0,
        extraction_status="ready",
        extractor_name="test",
        warning="",
        domain=domain,
        domain_source="auto",
        content_type="photo",
        source_platform="camera_exif",
        privacy_label="private",
        primary_date="2021-08-10",
        primary_date_type="captured",
        word_count=5,
        duration_seconds=None,
        metadata={},
        chunks=[{"locator": "Metadata", "text": title}],
        dates=[{"date_value": "2021-08-10", "date_type": "captured", "source": "exif"}],
        locations=[],
        tags=tags or [],
    )


def test_two_level_life_domains_crud_and_safe_delete(tmp_path: Path) -> None:
    app = create_app(
        data_dir=tmp_path / "data",
        bootstrap_path=tmp_path / "bootstrap.json",
        enable_watcher=False,
    )
    with TestClient(app) as client:
        # Fresh archive starts with Life Pillars preset
        doms = client.get("/api/taxonomy/domains").json()
        names = set(doms["names"])
        assert "Personal & Family" in names
        assert "Travel & Places" in names
        assert "Unclassified" in names

        finance = next(d for d in doms["flat"] if d["name"] == "Finance")

        # Create a Sub-Domain under Finance
        r_sub = client.post(
            "/api/taxonomy/domains",
            headers=HEADERS,
            json={"name": "Taxes", "parent_id": finance["id"]},
        )
        assert r_sub.status_code == 200
        taxes = next(d for d in r_sub.json()["flat"] if d["name"] == "Taxes")
        assert taxes["parent_id"] == finance["id"]

        # Max depth = 2: cannot create a 3rd level under Taxes
        r_deep = client.post(
            "/api/taxonomy/domains",
            headers=HEADERS,
            json={"name": "IRS Audits", "parent_id": taxes["id"]},
        )
        assert r_deep.status_code == 400

        # Seed an item under Taxes, then rename Taxes -> Tax Returns (propagates to item)
        src = app.state.runtime.sources.create(name="Docs", root_path=str(tmp_path / "docs"))
        item_id = _seed_tagged_item(
            app,
            source_id=src["id"],
            path=str(tmp_path / "docs" / "2021_1040.jpg"),
            title="2021 Tax Return",
            domain="Taxes",
        )
        r_ren = client.patch(
            f"/api/taxonomy/domains/{taxes['id']}",
            headers=HEADERS,
            json={"name": "Tax Returns"},
        )
        assert r_ren.status_code == 200
        assert r_ren.json()["items_updated"] == 1
        assert client.get(f"/api/items/{item_id}").json()["domain"] == "Tax Returns"

        # Safe delete moves item to Finance
        r_del = client.delete(
            f"/api/taxonomy/domains/{taxes['id']}?reassign_to=Finance",
            headers=HEADERS,
        )
        assert r_del.status_code == 200
        assert r_del.json()["items_moved"] == 1
        assert client.get(f"/api/items/{item_id}").json()["domain"] == "Finance"


def test_skos_vocabulary_xmp_hierarchy_merge_ignore_and_source_policy(tmp_path: Path) -> None:
    app = create_app(
        data_dir=tmp_path / "data",
        bootstrap_path=tmp_path / "bootstrap.json",
        enable_watcher=False,
    )
    with TestClient(app) as client:
        src_clean = app.state.runtime.sources.create(
            name="Photos",
            root_path=str(tmp_path / "photos"),
            tag_import_policy="auto_clean",
        )
        src_ignore = app.state.runtime.sources.create(
            name="Noisy Export",
            root_path=str(tmp_path / "noisy"),
            tag_import_policy="ignore_all",
        )

        # 1. XMP pipe-delimited hierarchy creates Places -> Europe -> Italy automatically
        _seed_tagged_item(
            app,
            source_id=src_clean["id"],
            path=str(tmp_path / "photos" / "rome.jpg"),
            title="Rome Fountain",
            tags=[
                {"tag_type": "keyword", "value": "Places|Europe|Italy", "source": "xmp_iptc", "verified": False},
                {"tag_type": "keyword", "value": "fotos", "source": "xmp_iptc", "verified": False},
                {"tag_type": "keyword", "value": "uncategorized", "source": "export", "verified": False},
            ],
        )
        _seed_tagged_item(
            app,
            source_id=src_clean["id"],
            path=str(tmp_path / "photos" / "camera.jpg"),
            title="Camera Test",
            tags=[{"tag_type": "keyword", "value": "Photography", "source": "xmp_iptc", "verified": False}],
        )

        # Noisy source with ignore_all should NOT import its tags
        _seed_tagged_item(
            app,
            source_id=src_ignore["id"],
            path=str(tmp_path / "noisy" / "junk.jpg"),
            title="Noisy Item",
            tags=[{"tag_type": "keyword", "value": "spam-tag-999", "source": "export", "verified": False}],
        )

        concepts = client.get("/api/taxonomy/concepts", params={"status": "all"}).json()["concepts"]
        by_label = {c["pref_label"]: c for c in concepts}
        assert "Places" in by_label
        assert "Europe" in by_label
        assert "Italy" in by_label
        assert by_label["Italy"]["parent_id"] == by_label["Europe"]["id"]
        assert by_label["Europe"]["parent_id"] == by_label["Places"]["id"]
        assert "spam-tag-999" not in by_label

        # 2. Hierarchical Explorer filter: filtering by "Europe" finds the item tagged "Italy"!
        exp_europe = client.get("/api/items", params={"concept_id": by_label["Europe"]["id"]}).json()
        assert exp_europe["total"] == 1
        assert exp_europe["items"][0]["title"] == "Rome Fountain"

        # 3. Merge "fotos" into "Photography" -> remembers synonym permanently
        merge_res = client.post(
            "/api/taxonomy/concepts/merge",
            headers=HEADERS,
            json={"source_ids": [by_label["fotos"]["id"]], "target_id": by_label["Photography"]["id"]},
        )
        assert merge_res.status_code == 200
        assert merge_res.json()["merged_count"] == 1

        # Re-ingesting a brand-new item tagged "fotos" resolves directly to "Photography"
        _seed_tagged_item(
            app,
            source_id=src_clean["id"],
            path=str(tmp_path / "photos" / "lens.jpg"),
            title="New Lens",
            tags=[{"tag_type": "keyword", "value": "fotos", "source": "xmp_iptc", "verified": False}],
        )
        exp_photo = client.get("/api/items", params={"concept_id": by_label["Photography"]["id"]}).json()
        assert exp_photo["total"] == 3

        # 4. Ignore Forever on "uncategorized" persists on future ingest
        client.patch(
            f"/api/taxonomy/concepts/{by_label['uncategorized']['id']}",
            headers=HEADERS,
            json={"status": "ignored"},
        )
        _seed_tagged_item(
            app,
            source_id=src_clean["id"],
            path=str(tmp_path / "photos" / "misc.jpg"),
            title="Misc Post",
            tags=[{"tag_type": "keyword", "value": "uncategorized", "source": "export", "verified": False}],
        )
        active_labels = {
            c["pref_label"]
            for c in client.get("/api/taxonomy/concepts", params={"status": "active"}).json()["concepts"]
        }
        ignored_labels = {
            c["pref_label"]
            for c in client.get("/api/taxonomy/concepts", params={"status": "ignored"}).json()["concepts"]
        }
        assert "uncategorized" not in active_labels
        assert "uncategorized" in ignored_labels

        # 5. Tree endpoint returns Places -> Europe -> Italy with rolled-up counts
        tree_res = client.get("/api/taxonomy/concepts/tree", params={"status": "active"}).json()
        places_node = next(n for n in tree_res["tree"] if n["pref_label"] == "Places")
        assert places_node["total_item_count"] >= 1
        assert places_node["children"][0]["pref_label"] == "Europe"
        assert places_node["children"][0]["children"][0]["pref_label"] == "Italy"

        # 6. Concept detail endpoint returns children & recent linked items
        det = client.get(f"/api/taxonomy/concepts/{by_label['Europe']['id']}").json()
        assert det["children"][0]["pref_label"] == "Italy"
        assert len(det["recent_items"]) == 1
        assert det["recent_items"][0]["title"] == "Rome Fountain"

        # 7. Ignore tags matching People
        client.post("/api/people", headers=HEADERS, json={"display_name": "Jane Doe"})
        _seed_tagged_item(
            app,
            source_id=src_clean["id"],
            path=str(tmp_path / "photos" / "jane.jpg"),
            title="Jane Portrait",
            tags=[{"tag_type": "keyword", "value": "Jane Doe", "source": "xmp_iptc", "verified": False}],
        )
        list_before = client.get("/api/taxonomy/concepts", params={"status": "active"}).json()
        assert list_before["people_match_count"] >= 1
        ig_res = client.post("/api/taxonomy/concepts/ignore-people-matches", headers=HEADERS).json()
        assert ig_res["ignored_count"] >= 1
        assert "Jane Doe" in ig_res["sample_labels"]

        # 8. Convert a WordPress blog tag ("Uncle Bob") directly into a canonical Person
        _seed_tagged_item(
            app,
            source_id=src_clean["id"],
            path=str(tmp_path / "photos" / "bob_post.jpg"),
            title="Story about Uncle Bob",
            tags=[{"tag_type": "keyword", "value": "Uncle Bob", "source": "export", "verified": False}],
        )
        all_c = {
            c["pref_label"]: c
            for c in client.get("/api/taxonomy/concepts", params={"status": "all"}).json()["concepts"]
        }
        conv = client.post(
            "/api/taxonomy/concepts/convert-to-people",
            headers=HEADERS,
            json={"concept_ids": [all_c["Uncle Bob"]["id"]]},
        )
        assert conv.status_code == 200
        cdata = conv.json()
        assert cdata["converted_count"] == 1
        assert cdata["people_created"] == 1
        assert cdata["links_transferred"] >= 1
        bob_id = cdata["people"][0]["id"]
        bob_detail = client.get(f"/api/people/{bob_id}").json()
        assert bob_detail["display_name"] == "Uncle Bob"
        assert bob_detail["item_count"] == 1
        # Old tag is now ignored
        ignored_c = {
            c["pref_label"]
            for c in client.get("/api/taxonomy/concepts", params={"status": "ignored"}).json()["concepts"]
        }
        assert "Uncle Bob" in ignored_c
