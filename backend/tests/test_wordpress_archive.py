"""Comprehensive synthetic tests for WordPress Markdown Archive Kit import, rescans, and XML migration."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app
from lifescribe.extractors.wordpress_archive import (
    build_xml_migration_preview,
    detect_wordpress_archive,
    execute_xml_to_archive_migration,
    preview_wordpress_archive,
    strip_frontmatter_and_footer,
)


def _sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def _create_synthetic_wp_archive(root: Path, *, version: int = 1, items_spec: list[dict] | None = None) -> Path:
    """Create a realistic synthetic WordPress Markdown Archive Kit vault on disk."""
    (root / "Posts" / "2024").mkdir(parents=True, exist_ok=True)
    (root / "Drafts").mkdir(parents=True, exist_ok=True)
    (root / "Assets" / "Images").mkdir(parents=True, exist_ok=True)
    (root / "Assets" / "Videos").mkdir(parents=True, exist_ok=True)
    (root / "Assets" / "Audio").mkdir(parents=True, exist_ok=True)
    (root / "Indexes").mkdir(parents=True, exist_ok=True)
    (root / "Metadata" / "comments").mkdir(parents=True, exist_ok=True)
    (root / "Metadata" / "text").mkdir(parents=True, exist_ok=True)
    (root / "Metadata" / "source").mkdir(parents=True, exist_ok=True)
    (root / ".obsidian").mkdir(parents=True, exist_ok=True)

    # Supporting files that must NEVER become standalone items
    (root / "Home.md").write_text("# Vault Home\nShould never be indexed.", encoding="utf-8")
    (root / "Dashboard.base").write_text("views: []", encoding="utf-8")
    (root / "index.html").write_text("<html><body>Standalone viewer</body></html>", encoding="utf-8")
    (root / "Indexes" / "Timeline.md").write_text("# Timeline\nIndex file", encoding="utf-8")
    (root / ".obsidian" / "workspace.json").write_text("{}", encoding="utf-8")
    (root / "Metadata" / "import-state.json").write_text("{}", encoding="utf-8")

    # Local assets
    img_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    vid_bytes = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 32
    aud_bytes = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\x00" * 32
    (root / "Assets" / "Images" / "photo1.png").write_bytes(img_bytes)
    (root / "Assets" / "Images" / "photo1-full.png").write_bytes(img_bytes)
    (root / "Assets" / "Videos" / "clip.mp4").write_bytes(vid_bytes)
    (root / "Assets" / "Audio" / "song.mp3").write_bytes(aud_bytes)

    if items_spec is None:
        items_spec = [
            {
                "wordpress_id": 101,
                "title": "First Rich Article",
                "status": "publish",
                "public": True,
                "slug": "first-rich-article",
                "created": "2024-05-10",
                "published": "2024-05-10T14:00:00",
                "modified": "2024-05-12T09:00:00",
                "path": "Posts/2024/First Rich Article - 101.md",
                "categories": ["Tech", "Retro"],
                "tags": ["atari", "retro"],
                "image": "Assets/Images/photo1.png",
                "links": [102],
                "md_body": (
                    "Hello **world** with [internal link](../2024/Duplicate%20Title%20-%20102.md).\n\n"
                    "[![Alt text](../../Assets/Images/photo1.png)](../../Assets/Images/photo1-full.png)\n\n"
                    "*A photo caption*\n\n"
                    "![](../../Assets/Videos/clip.mp4)\n\n"
                    "![](../../Assets/Audio/song.mp3)\n\n"
                    "![](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\n\n"
                    "![](https://twitter.com/example/status/1234567890)\n\n"
                    "> **Archived excerpt** · Hello from X!\n"
                ),
                "plain_text": "Hello world with internal link. Clean searchable prose only.",
                "comments": [
                    {
                        "id": "1",
                        "parent": "0",
                        "type": "comment",
                        "approved": "1",
                        "author": "Jane Reader",
                        "author_url": "https://example.org",
                        "date": "2024-05-11 10:00:00",
                        "date_gmt": "2024-05-11 17:00:00",
                        "content": "Great post! <script>alert(1)</script>Check <a href=\"https://example.org\">site</a>.",
                    },
                    {
                        "id": "2",
                        "parent": "1",
                        "type": "comment",
                        "approved": "1",
                        "author": "Blog Owner",
                        "author_url": "",
                        "date": "2024-05-11 12:00:00",
                        "date_gmt": "2024-05-11 19:00:00",
                        "content": "Thanks Jane!",
                    },
                    {
                        "id": "3",
                        "parent": "0",
                        "type": "pingback",
                        "approved": "1",
                        "author": "External Blog",
                        "author_url": "https://other.example.com",
                        "date": "2024-05-12 08:00:00",
                        "date_gmt": "2024-05-12 15:00:00",
                        "content": "[...] linked here [...]",
                    },
                ],
                "media": [
                    {"kind": "img", "url": "https://example.com/photo1.png", "path": "Assets/Images/photo1.png"},
                    {"kind": "video", "url": "https://example.com/clip.mp4", "path": "Assets/Videos/clip.mp4"},
                    {"kind": "audio", "url": "https://example.com/song.mp3", "path": "Assets/Audio/song.mp3"},
                ],
                "embeds": [{"kind": "twitter", "id": "1234567890", "url": "https://twitter.com/example/status/1234567890", "text": "Hello from X!"}],
            },
            # Pair of duplicate-title, duplicate-slug, duplicate-body posts with distinct WP IDs
            {
                "wordpress_id": 102,
                "title": "Duplicate Title",
                "status": "publish",
                "public": True,
                "slug": "duplicate-title",
                "created": "2024-06-01",
                "published": "2024-06-01T10:00:00",
                "path": "Posts/2024/Duplicate Title - 102.md",
                "md_body": "Identical body text.",
                "plain_text": "Identical body text.",
            },
            {
                "wordpress_id": 103,
                "title": "Duplicate Title",
                "status": "publish",
                "public": True,
                "slug": "duplicate-title",
                "created": "2024-06-01",
                "published": "2024-06-01T10:00:00",
                "path": "Posts/2024/Duplicate Title - 103.md",
                "md_body": "Identical body text.",
                "plain_text": "Identical body text.",
            },
            # Draft post
            {
                "wordpress_id": 104,
                "title": "Secret Draft",
                "status": "draft",
                "public": False,
                "slug": "secret-draft",
                "created": "2024-07-01",
                "post_date": "2024-07-01T08:00:00",
                "path": "Drafts/Secret Draft - 104.md",
                "md_body": "Unfinished draft thoughts.",
                "plain_text": "Unfinished draft thoughts.",
            },
        ]

    manifest_items = []
    for spec in items_spec:
        wp_id = spec["wordpress_id"]
        rel_path = spec["path"]
        md_full = (
            f"---\nwordpress_id: {wp_id}\ntitle: {spec['title']}\n---\n\n"
            f"{spec['md_body']}\n\n"
            f"<!-- archive-navigation -->\n\n---\n\n[Home](../../Home.md)\n"
        )
        note_file = root / rel_path
        note_file.parent.mkdir(parents=True, exist_ok=True)
        note_bytes = md_full.encode("utf-8")
        note_file.write_bytes(note_bytes)

        text_rel = f"Metadata/text/{wp_id}.txt"
        text_bytes = (spec.get("plain_text") or "").encode("utf-8")
        (root / text_rel).write_bytes(text_bytes)

        comments = spec.get("comments") or []
        comments_rel = ""
        comments_sha = ""
        if comments:
            comments_rel = f"Metadata/comments/{wp_id}.json"
            c_bytes = json.dumps(comments).encode("utf-8")
            (root / comments_rel).write_bytes(c_bytes)
            comments_sha = _sha256_bytes(c_bytes)

        manifest_items.append(
            {
                "id": f"https://example.com/#wp-{wp_id}",
                "wordpress_id": wp_id,
                "title": spec["title"],
                "site": "https://example.com/",
                "type": "blog-post",
                "source_platform": "wordpress",
                "content_type": spec.get("content_type", "blog_post"),
                "status": spec.get("status", "publish"),
                "public": spec.get("public", True),
                "source": f"https://example.com/{spec.get('slug', wp_id)}/",
                "slug": spec.get("slug", str(wp_id)),
                "author": "admin",
                "created": spec.get("created", "2024-01-01"),
                "year": int((spec.get("created") or "2024")[:4]),
                "published": spec.get("published"),
                "post_date": spec.get("post_date") or spec.get("published"),
                "modified": spec.get("modified"),
                "categories": spec.get("categories", []),
                "tags": spec.get("tags", []),
                "original_tags": spec.get("tags", []),
                "path": rel_path,
                "image": spec.get("image", ""),
                "media": spec.get("media", []),
                "embeds": spec.get("embeds", []),
                "links": spec.get("links", []),
                "comments": len(comments),
                "comments_path": comments_rel or None,
                "comments_sha256": comments_sha,
                "body_sha256": _sha256_bytes(spec["md_body"].strip().encode("utf-8")),
                "sha256": _sha256_bytes(note_bytes),
                "text_path": text_rel,
                "text_sha256": _sha256_bytes(text_bytes),
            }
        )

    (root / "Metadata" / "media.json").write_text("{}", encoding="utf-8")
    manifest = {
        "format": "wordpress-archive-kit",
        "version": version,
        "site": "https://example.com/",
        "media_path": "Metadata/media.json",
        "items": manifest_items,
    }
    (root / "Metadata" / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return root


def _build_test_client(tmp_path: Path) -> TestClient:
    app = create_app(data_dir=tmp_path / "app_data", enable_watcher=False)
    return TestClient(app, headers={"X-LifeScribe-Request": "1"})


def test_detect_and_validate_manifest(tmp_path: Path) -> None:
    good = _create_synthetic_wp_archive(tmp_path / "good_vault")
    det = detect_wordpress_archive(good)
    assert det is not None and det["valid"] is True
    assert det["site"] == "https://example.com/"

    prev = preview_wordpress_archive(good)
    assert prev is not None and prev["valid"] is True
    assert prev["published_count"] == 3
    assert prev["draft_count"] == 1
    assert prev["comments_count"] == 3
    assert prev["available_media_count"] == 3

    bad_ver = _create_synthetic_wp_archive(tmp_path / "bad_ver", version=99)
    det_bad = detect_wordpress_archive(bad_ver)
    assert det_bad is not None and det_bad["valid"] is False
    assert "Unsupported" in (det_bad["error"] or "")

    assert strip_frontmatter_and_footer("---\ntitle: X\n---\n\nBody\n<!-- archive-navigation -->\nFooter") == "Body"


def test_wordpress_archive_import_media_links_and_incremental_rescan(tmp_path: Path) -> None:
    vault = _create_synthetic_wp_archive(tmp_path / "vault")

    with _build_test_client(tmp_path) as client:
        rt = client.app.state.runtime
        # 1. Preview detects archive
        pv_resp = client.post("/api/sources/preview", json={"root_path": str(vault)})
        assert pv_resp.status_code == 200, pv_resp.text
        pv = pv_resp.json()
        assert pv["wordpress_archive"]["valid"] is True
        assert pv["wordpress_archive"]["total_items"] == 4

        # 2. Register source & run synchronous scan
        src_res = client.post(
            "/api/sources",
            json={"name": "Example Blog", "root_path": str(vault), "auto_scan": False, "include_drafts": True},
        )
        assert src_res.status_code == 200
        source_id = src_res.json()["source"]["id"]
        job = rt.scanner.scan_source_sync(source_id)
        assert job["status"] == "completed"
        assert job["payload"]["added"] == 4

        # Supporting files (Home.md, Indexes/Timeline.md, index.html, Assets/*) must NOT be indexed
        search = client.get("/api/items", params={"limit": 50}).json()
        assert search["total"] == 4  # Exactly the 4 manifest items, including both duplicate-title IDs 102 & 103!

        # Verify rich article detail, internal links, comments, and separate plain-text chunks
        item_101 = next(it for it in search["items"] if it["title"] == "First Rich Article")
        detail = client.get(f"/api/items/{item_101['id']}").json()
        assert detail["primary_date"] == "2024-05-10T14:00:00"
        assert detail["privacy_label"] == "publishable"
        assert detail["article_body"] is not None
        assert "<!-- archive-navigation -->" not in detail["article_body"]["markdown_body"]
        assert "wordpress_id:" not in detail["article_body"]["markdown_body"]
        assert len(detail["article_body"]["comments"]) == 3
        assert "102" in detail["article_body"]["resolved_links"]
        # Plain text chunks must NOT contain comment prose or archive navigation
        chunk_text_joined = " ".join(c["text"] for c in detail["chunks"])
        assert "Clean searchable prose only" in chunk_text_joined
        assert "Jane Reader" not in chunk_text_joined

        # Verify draft visibility
        draft_item = next(it for it in search["items"] if it["title"] == "Secret Draft")
        assert draft_item["privacy_label"] == "private"

        # Verify linked media endpoint serves image, full-res image, video, AND audio
        media_uris = detail["metadata"]["media_uris"]
        assert len(media_uris) == 4  # photo1, clip, song, photo1-full
        for idx in range(len(media_uris)):
            resp = client.get(f"/api/items/{item_101['id']}/media/{idx}")
            assert resp.status_code == 200

        # 3. Incremental rescan with no changes -> all 4 skipped, IDs preserved
        job2 = rt.scanner.scan_source_sync(source_id)
        assert job2["payload"]["skipped"] == 4
        assert job2["payload"]["added"] == 0
        assert job2["payload"]["updated"] == 0

        # 4. Edit ONLY article 101 in manifest (and rename its file) -> only 1 updated, same item.id!
        old_id_101 = item_101["id"]
        new_rel = "Posts/2024/First Rich Article Renamed - 101.md"
        manifest_p = vault / "Metadata" / "manifest.json"
        mdata = json.loads(manifest_p.read_text(encoding="utf-8"))
        for entry in mdata["items"]:
            if entry["wordpress_id"] == 101:
                entry["title"] = "First Rich Article Renamed"
                entry["path"] = new_rel
                new_md = "---\ntitle: Renamed\n---\n\nUpdated body content."
                (vault / new_rel).write_text(new_md, encoding="utf-8")
                entry["sha256"] = _sha256_bytes(new_md.encode("utf-8"))
                entry["body_sha256"] = _sha256_bytes(b"Updated body content.")
        manifest_p.write_text(json.dumps(mdata), encoding="utf-8")

        job3 = rt.scanner.scan_source_sync(source_id)
        assert job3["payload"]["updated"] == 1
        assert job3["payload"]["skipped"] == 3
        assert job3["payload"]["moved"] == 1

        detail_after = client.get(f"/api/items/{old_id_101}").json()
        assert detail_after["title"] == "First Rich Article Renamed"
        assert "Updated body content." in detail_after["article_body"]["markdown_body"]

        # 5. Watcher ignores .obsidian workspace churn
        watch_res = rt.scanner.reconcile_paths_sync(
            source_id,
            changed_paths=[str(vault / ".obsidian" / "workspace.json")],
            deleted_paths=[],
            moved_pairs=[],
        )
        assert watch_res.get("skipped_irrelevant_wp_archive_events") is True


def test_xml_to_markdown_archive_in_place_migration(tmp_path: Path) -> None:
    # Create a synthetic legacy WXR XML export with post 101 and 102
    xml_dir = tmp_path / "legacy_xml"
    xml_dir.mkdir()
    wxr = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>Example Blog</title>
  <link>https://example.com/</link>
  <item>
    <title>First Rich Article</title>
    <link>https://example.com/first-rich-article/</link>
    <wp:post_id>101</wp:post_id>
    <wp:post_type>post</wp:post_type>
    <wp:status>publish</wp:status>
    <wp:post_date>2024-05-10 14:00:00</wp:post_date>
    <content:encoded><![CDATA[<p>Old plain HTML body</p>]]></content:encoded>
  </item>
  <item>
    <title>Duplicate Title</title>
    <link>https://example.com/duplicate-title/</link>
    <wp:post_id>102</wp:post_id>
    <wp:post_type>post</wp:post_type>
    <wp:status>publish</wp:status>
    <wp:post_date>2024-06-01 10:00:00</wp:post_date>
    <content:encoded><![CDATA[<p>Old body 102</p>]]></content:encoded>
  </item>
</channel>
</rss>"""
    (xml_dir / "export.xml").write_text(wxr, encoding="utf-8")

    vault = _create_synthetic_wp_archive(tmp_path / "vault")

    with _build_test_client(tmp_path) as client:
        rt = client.app.state.runtime
        legacy_src = rt.sources.create(name="Legacy XML", root_path=str(xml_dir), mode="reference")
        rt.scanner.scan_source_sync(legacy_src["id"])

        items_before = client.get("/api/items", params={"limit": 50}).json()["items"]
        post_101_before = next(it for it in items_before if it["title"] == "First Rich Article")

        # Add manual user_notes + manual domain on post 101 to verify preservation!
        rt.items.update_manual_annotations(
            post_101_before["id"],
            domain="Personal & Family",
            user_notes="My important manual note!",
        )

        # Preview migration
        preview = build_xml_migration_preview(rt.db, vault, legacy_src["id"])
        assert preview["summary"]["matched_count"] == 2
        assert preview["summary"]["new_in_archive_count"] == 2
        assert preview["summary"]["parent_summary_count"] == 1
        assert preview["preserved_associations"]["manual_domains"] == 1
        assert preview["preserved_associations"]["user_notes"] == 1
        assert preview["safe_to_migrate"] is True

        # Execute in-place migration
        mig = execute_xml_to_archive_migration(
            db=rt.db,
            items_repo=rt.items,
            sources_repo=rt.sources,
            storage=rt.storage,
            archive_root=vault,
            legacy_source_id=legacy_src["id"],
            retire_legacy_source=True,
        )
        assert mig["migrated_count"] == 2
        assert mig["added_count"] == 2
        assert mig["removed_parent_summaries"] == 1
        assert mig["retired_legacy_source"] is True

        # Verify post 101 kept its EXACT original item.id, manual domain, and user_notes!
        detail_after = client.get(f"/api/items/{post_101_before['id']}").json()
        assert detail_after["id"] == post_101_before["id"]
        assert detail_after["domain"] == "Personal & Family"
        assert detail_after["domain_source"] == "manual"
        assert detail_after["user_notes"] == "My important manual note!"
        assert detail_after["article_body"] is not None
        assert len(detail_after["article_body"]["comments"]) == 3
