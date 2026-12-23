"""Tests for Phase B: Canonical People Directory, remembered aliases, merge/split, ignore, and duplicates."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app

HEADERS = {"X-LifeScribe-Request": "1"}


def _seed_item_with_person_tag(
    app,
    *,
    source_id: str,
    path: str,
    title: str,
    person_label: str,
    tag_source: str = "xmp_mwg_face",
    source_platform: str = "camera_exif",
    content_type: str = "photo",
) -> str:
    item_id = app.state.runtime.items.upsert_scanned_item(
        existing_item_id=None,
        source_id=source_id,
        parent_item_id=None,
        canonical_path=path,
        content_hash=f"hash_{path}",
        sidecar_hash="",
        title=title,
        extension=".jpg" if content_type == "photo" else ".eml",
        mime_type="image/jpeg" if content_type == "photo" else "message/rfc822",
        file_size=1234,
        file_mtime=1700000000.0,
        extraction_status="ready",
        extractor_name="test",
        warning="",
        domain="Media",
        domain_source="auto",
        content_type=content_type,
        source_platform=source_platform,
        privacy_label="private",
        primary_date="2020-07-04",
        primary_date_type="captured",
        word_count=4,
        duration_seconds=None,
        metadata={},
        chunks=[{"locator": "Metadata", "text": f"Photo with {person_label}"}],
        dates=[{"date_value": "2020-07-04", "date_type": "captured", "source": "exif"}],
        locations=[],
        tags=[{"tag_type": "person", "value": person_label, "source": tag_source, "verified": False}],
    )
    return item_id


def test_people_resolution_merge_rescan_split_ignore_and_duplicates(tmp_path: Path) -> None:
    app = create_app(
        data_dir=tmp_path / "data",
        bootstrap_path=tmp_path / "bootstrap.json",
        enable_watcher=False,
    )
    with TestClient(app) as client:
        # 1. Configure Primary User Profile with email + nickname
        prof = client.put(
            "/api/profile",
            headers=HEADERS,
            json={
                "display_name": "Alex Rivera",
                "birth_date": "1982-06-15",
                "identities": [
                    {"identifier_type": "email", "value": "alex@example.com"},
                    {"identifier_type": "alias", "value": "Al"},
                ],
            },
        ).json()
        primary_id = prof["id"]

        # Create a test source
        src = app.state.runtime.sources.create(
            name="Test Vault",
            root_path=str(tmp_path / "vault"),
        )
        src_id = src["id"]

        # 2. Ingest items referencing Primary User (via alias), plus John Doe across 3 sources, plus junk sender
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "self_photo.jpg"),
            title="Self Photo",
            person_label="Al",
            tag_source="xmp_mwg_face",
            source_platform="camera_exif",
        )
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "john_photo.jpg"),
            title="Beach Photo",
            person_label="John Doe",
            tag_source="xmp_mwg_face",
            source_platform="camera_exif",
        )
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "john_icq.txt"),
            title="ICQ Chat 2001",
            person_label="Johnny (2063396)",
            tag_source="export",
            source_platform="icq",
            content_type="chat_log",
        )
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "john_email.eml"),
            title="Email from John",
            person_label="John D <jdoe99@hotmail.com>",
            tag_source="export",
            source_platform="outlook",
            content_type="email",
        )
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "spam.eml"),
            title="Automated Notice",
            person_label="no-reply@example.com",
            tag_source="export",
            source_platform="outlook",
            content_type="email",
        )

        # Verify Primary User automatically received the photo tagged "Al"
        self_detail = client.get(f"/api/people/{primary_id}").json()
        assert self_detail["item_count"] == 1
        assert self_detail["is_primary_user"] is True

        # List directory
        directory = client.get("/api/people").json()
        by_name = {p["display_name"]: p for p in directory["people"]}
        assert "John Doe" in by_name
        assert "Johnny" in by_name
        assert "John D" in by_name
        assert "no-reply@example.com" in by_name

        # Duplicate detector should catch "John Doe" <-> "John D" (matching first name + last initial)
        dups = client.get("/api/people/duplicates").json()["suggestions"]
        dup_pairs = {
            (d["source_person"]["display_name"], d["target_person"]["display_name"]) for d in dups
        } | {
            (d["target_person"]["display_name"], d["source_person"]["display_name"]) for d in dups
        }
        assert ("John D", "John Doe") in dup_pairs

        # 3. Merge Johnny + John D into John Doe
        john_id = by_name["John Doe"]["id"]
        johnny_id = by_name["Johnny"]["id"]
        johnd_id = by_name["John D"]["id"]
        merge_res = client.post(
            "/api/people/merge",
            headers=HEADERS,
            json={"source_person_ids": [johnny_id, johnd_id], "target_person_id": john_id},
        )
        assert merge_res.status_code == 200
        merged = merge_res.json()["target_person"]
        assert merged["item_count"] == 3

        # Explorer search by person_id returns all 3 items across all aliases!
        exp = client.get("/api/items", params={"person_id": john_id}).json()
        assert exp["total"] == 3

        # 4. Ingest a BRAND NEW item with ICQ UIN "2063396" -> must auto-resolve to John Doe!
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "john_icq_2.txt"),
            title="ICQ Chat 2002",
            person_label="2063396",
            tag_source="export",
            source_platform="icq",
            content_type="chat_log",
        )
        john_after = client.get(f"/api/people/{john_id}").json()
        assert john_after["item_count"] == 4

        # 5. Split the email identity back out into a separate person
        email_ident = next(i for i in john_after["identities"] if i["identifier_type"] == "email")
        split_res = client.post(
            f"/api/people/{john_id}/identities/{email_ident['id']}/split",
            headers=HEADERS,
            json={"new_display_name": "John D (Work)"},
        )
        assert split_res.status_code == 200
        assert split_res.json()["new_person"]["display_name"] == "John D (Work)"

        # 6. Ignore Forever on junk sender persists on future ingest
        junk_id = by_name["no-reply@example.com"]["id"]
        ig = client.patch(f"/api/people/{junk_id}", headers=HEADERS, json={"status": "ignored"})
        assert ig.status_code == 200
        assert ig.json()["status"] == "ignored"

        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "spam_2.eml"),
            title="Another Automated Notice",
            person_label="no-reply@example.com",
            tag_source="export",
            source_platform="outlook",
            content_type="email",
        )
        active_names = {p["display_name"] for p in client.get("/api/people?status=active").json()["people"]}
        ignored_names = {p["display_name"] for p in client.get("/api/people?status=ignored").json()["people"]}
        assert "no-reply@example.com" not in active_names
        assert "no-reply@example.com" in ignored_names


def test_duplicate_dismiss_merge_into_new_name_bulk_ignore_and_quote_strip(tmp_path: Path) -> None:
    app = create_app(
        data_dir=tmp_path / "data",
        bootstrap_path=tmp_path / "bootstrap.json",
        enable_watcher=False,
    )
    with TestClient(app) as client:
        src = app.state.runtime.sources.create(name="Vault", root_path=str(tmp_path / "vault"))
        src_id = src["id"]

        # Quoted email address should normalize cleanly with unquoted version
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "q1.eml"),
            title="Order 1",
            person_label="'order-tracking@half.com'",
            tag_source="export",
            source_platform="outlook",
            content_type="email",
        )
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "q2.eml"),
            title="Order 2",
            person_label="order-tracking@half.com",
            tag_source="export",
            source_platform="outlook",
            content_type="email",
        )

        # Two handles for a friend whose real name isn't either handle yet
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "m1.txt"),
            title="Chat 1",
            person_label="TK-Vipermike",
            tag_source="export",
            source_platform="icq",
            content_type="chat_log",
        )
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "m2.txt"),
            title="Chat 2",
            person_label="Vipermike",
            tag_source="export",
            source_platform="icq",
            content_type="chat_log",
        )

        # Two mailing lists that look similar
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "p1.eml"),
            title="List 1",
            person_label="deepdarkpoetry@onelist.com",
            tag_source="export",
            source_platform="outlook",
            content_type="email",
        )
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "p2.eml"),
            title="List 2",
            person_label="darkpoetry@onelist.com",
            tag_source="export",
            source_platform="outlook",
            content_type="email",
        )

        by_name = {p["display_name"]: p for p in client.get("/api/people").json()["people"]}
        # Quoted + unquoted email automatically resolved to one person!
        assert "'order-tracking@half.com'" not in by_name
        assert by_name["order-tracking@half.com"]["item_count"] == 2

        # Merge both TK-Vipermike & Vipermike into brand-new "Mike Malloy"
        r_new = client.post(
            "/api/people/merge",
            headers=HEADERS,
            json={
                "source_person_ids": [by_name["TK-Vipermike"]["id"], by_name["Vipermike"]["id"]],
                "target_person_id": None,
                "new_display_name": "Mike Malloy",
            },
        )
        assert r_new.status_code == 200
        mike = r_new.json()["target_person"]
        assert mike["display_name"] == "Mike Malloy"
        assert mike["item_count"] == 2

        # Dismiss poetry mailing list pair -> disappears from Possible Duplicates
        d1 = by_name["deepdarkpoetry@onelist.com"]["id"]
        d2 = by_name["darkpoetry@onelist.com"]["id"]
        assert client.post(
            "/api/people/duplicates/dismiss",
            headers=HEADERS,
            json={"person_a_id": d1, "person_b_id": d2},
        ).status_code == 200
        dups_after = client.get("/api/people/duplicates").json()["suggestions"]
        assert not any(
            {d["source_person"]["id"], d["target_person"]["id"]} == {d1, d2} for d in dups_after
        )

        # Bulk ignore both mailing lists
        r_bulk = client.post(
            "/api/people/bulk-status",
            headers=HEADERS,
            json={"person_ids": [d1, d2], "status": "ignored"},
        )
        assert r_bulk.status_code == 200
        assert r_bulk.json()["updated"] == 2


def test_social_handles_staging_filtering_and_move_to_organization(tmp_path: Path) -> None:
    app = create_app(
        data_dir=tmp_path / "data",
        bootstrap_path=tmp_path / "bootstrap.json",
        enable_watcher=False,
    )
    with TestClient(app) as client:
        src = app.state.runtime.sources.create(name="Social Vault", root_path=str(tmp_path / "vault"))
        src_id = src["id"]

        # 1. Seed a named person, an unmatched org handle (@xprize), and an unmatched person handle (@louisgray)
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "post1.json"),
            title="Post 1",
            person_label="Esther Krynsky",
            tag_source="export",
            source_platform="twitter",
            content_type="social_post",
        )
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "post2.json"),
            title="Post 2",
            person_label="@xprize",
            tag_source="export",
            source_platform="twitter",
            content_type="social_post",
        )
        _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "post3.json"),
            title="Post 3",
            person_label="@louisgray",
            tag_source="export",
            source_platform="twitter",
            content_type="social_post",
        )

        # Unmatched @handles are staged as 'unreviewed' and do NOT appear in active Directory or Top People
        active_dir = client.get("/api/people", params={"status": "active"}).json()
        assert {p["display_name"] for p in active_dir["people"]} == {"Esther Krynsky"}
        assert active_dir["unreviewed_count"] == 2

        ov = client.get("/api/analytics/overview").json()
        assert {p["value"] for p in ov["top_people"]} == {"Esther Krynsky"}

        facets = client.get("/api/items/facets").json()
        assert {p["value"] for p in facets["top_people"]} == {"Esther Krynsky"}

        # Unreviewed tab lists both handles with identifier_type == 'handle'
        unrev_dir = client.get("/api/people", params={"status": "unreviewed"}).json()
        by_handle = {p["display_name"]: p for p in unrev_dir["people"]}
        assert set(by_handle.keys()) == {"@xprize", "@louisgray"}
        assert by_handle["@xprize"]["identities"][0]["identifier_type"] == "handle"

        # 2. Confirm @louisgray as a real person -> moves to active and shows in handles_only filter + Top People
        louis_id = by_handle["@louisgray"]["id"]
        assert client.patch(
            f"/api/people/{louis_id}",
            headers=HEADERS,
            json={"status": "active"},
        ).status_code == 200

        handles_only = client.get("/api/people", params={"status": "active", "name_filter": "handles_only"}).json()
        assert {p["display_name"] for p in handles_only["people"]} == {"@louisgray"}

        ov2 = client.get("/api/analytics/overview").json()
        assert {p["value"] for p in ov2["top_people"]} == {"Esther Krynsky", "@louisgray"}

        # 3. Move @xprize to Organization "XPRIZE"
        xprize_id = by_handle["@xprize"]["id"]
        conv = client.post(
            "/api/people/convert-to-concepts",
            headers=HEADERS,
            json={"person_ids": [xprize_id], "concept_kind": "organization", "pref_label": "XPRIZE"},
        )
        assert conv.status_code == 200
        conv_data = conv.json()
        assert conv_data["converted_count"] == 1
        assert conv_data["concepts_created"] == 1
        assert conv_data["links_transferred"] == 1
        concept_id = conv_data["concepts"][0]["id"]
        assert conv_data["concepts"][0]["pref_label"] == "XPRIZE"
        assert conv_data["concepts"][0]["concept_kind"] == "organization"

        # @xprize is now ignored in People and has 0 unreviewed handles left
        after_dir = client.get("/api/people", params={"status": "unreviewed"}).json()
        assert after_dir["unreviewed_count"] == 0
        assert after_dir["ignored_count"] == 1

        # 4. Ingest a new post mentioning @xprize -> routes directly to Organization concept, NOT People
        new_item_id = _seed_item_with_person_tag(
            app,
            source_id=src_id,
            path=str(tmp_path / "vault" / "post4.json"),
            title="Post 4",
            person_label="@xprize",
            tag_source="export",
            source_platform="twitter",
            content_type="social_post",
        )
        with app.state.runtime.db.read() as conn:
            ic_count = int(
                conn.execute(
                    "SELECT COUNT(DISTINCT item_id) FROM item_concepts WHERE concept_id = ?",
                    (concept_id,),
                ).fetchone()[0]
            )
            ip_new = conn.execute(
                "SELECT 1 FROM item_people WHERE item_id = ?",
                (new_item_id,),
            ).fetchone()
        assert ic_count == 2
        assert ip_new is None


