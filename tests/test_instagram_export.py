"""Tests for Instagram & Threads JSON export parser and companion media metadata enrichment."""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image

from lifescribe.extractors.media_metadata import find_video_sidecars
from lifescribe.extractors.registry import ExtractorRegistry
from lifescribe.ingest.scanner import _discover_indexable_files


def _make_blank_jpg(path: Path, color: tuple[int, int, int] = (120, 160, 200)) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (64, 64), color=color).save(path, format="JPEG")


def test_instagram_and_threads_export_extractor(tmp_path: Path) -> None:
    registry = ExtractorRegistry()
    export_root = tmp_path / "Instagram - Export - 2026-12-18"
    act = export_root / "your_instagram_activity"

    # 1. Posts JSON + stripped-EXIF photo
    post_photo = export_root / "media" / "posts" / "202408" / "180000001.jpg"
    _make_blank_jpg(post_photo)

    posts_json = act / "media" / "posts_1.json"
    posts_json.parent.mkdir(parents=True, exist_ok=True)
    posts_json.write_text(
        json.dumps(
            [
                {
                    "media": [
                        {
                            "uri": "media/posts/202408/180000001.jpg",
                            "creation_timestamp": 1723000000,
                            "title": "Sunset in Paris \u00e2\u0080\u0094 unforgettable! #travel @sam_photos",
                            "media_metadata": {
                                "photo_metadata": {
                                    "exif_data": [
                                        {"latitude": 48.8566, "longitude": 2.3522},
                                    ]
                                }
                            },
                        }
                    ],
                    "like_count": 42,
                }
            ]
        ),
        encoding="utf-8",
    )

    # 2. Stories JSON
    stories_json = act / "media" / "stories.json"
    stories_json.write_text(
        json.dumps(
            {
                "ig_stories": [
                    {
                        "uri": "media/stories/202501/180000002.webp",
                        "creation_timestamp": 1736000000,
                        "title": "Morning hike #outdoors",
                        "media_metadata": {},
                    }
                ]
            }
        ),
        encoding="utf-8",
    )

    # 3. Reels JSON + non-matching .srt subtitle + dummy .mp4
    reel_mp4 = export_root / "media" / "reels" / "202603" / "18131927044548015.mp4"
    reel_mp4.parent.mkdir(parents=True, exist_ok=True)
    reel_mp4.write_bytes(b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom")

    reel_srt = export_root / "media" / "reels" / "202603" / "18085385966205421.srt"
    reel_srt.write_text(
        "1\n00:00:00,000 --> 00:00:03,000\nWelcome to the stadium!\n",
        encoding="utf-8",
    )

    reels_json = act / "media" / "reels.json"
    reels_json.write_text(
        json.dumps(
            {
                "ig_reels_media": [
                    {
                        "media": [
                            {
                                "uri": "media/reels/202603/18131927044548015.mp4",
                                "creation_timestamp": 1774974304,
                                "title": "Game day reel #football",
                                "media_metadata": {
                                    "video_metadata": {
                                        "subtitles": {
                                            "uri": "media/reels/202603/18085385966205421.srt",
                                            "creation_timestamp": 1774974304,
                                        }
                                    }
                                },
                            }
                        ]
                    }
                ]
            }
        ),
        encoding="utf-8",
    )

    # 4. Comments (post_comments_1.json & hype.json)
    comments_json = act / "comments" / "post_comments_1.json"
    comments_json.parent.mkdir(parents=True, exist_ok=True)
    comments_json.write_text(
        json.dumps(
            [
                {
                    "media_list_data": [{"uri": ""}],
                    "string_map_data": {
                        "Comment": {"value": "Great shot @alex! #photography"},
                        "Media Owner": {"value": "alex"},
                        "Time": {"timestamp": 1767110869},
                    },
                }
            ]
        ),
        encoding="utf-8",
    )

    hype_json = act / "comments" / "hype.json"
    hype_json.write_text(
        json.dumps(
            {
                "comments_story_comments": [
                    {
                        "media_list_data": [{"uri": ""}],
                        "string_map_data": {
                            "Comment": {"value": "Goodbye..."},
                            "Media Owner": {"value": "krynsky"},
                            "Time": {"timestamp": 1737763646},
                        },
                    }
                ]
            }
        ),
        encoding="utf-8",
    )

    # 5. Threads JSON + Threads photo (includes a unique Threads post AND an Instagram cross-post to verify dedupe)
    threads_photo = export_root / "media" / "18110053496106974.jpg"
    _make_blank_jpg(threads_photo, color=(40, 200, 90))
    # Copy the exact Instagram post photo bytes into a different filename to simulate Meta's cross-post duplication
    crosspost_photo = export_root / "media" / "18999999999999999.jpg"
    crosspost_photo.write_bytes(post_photo.read_bytes())

    threads_json = act / "threads" / "threads_and_replies.json"
    threads_json.parent.mkdir(parents=True, exist_ok=True)
    threads_json.write_text(
        json.dumps(
            {
                "text_post_app_text_posts": [
                    {
                        "media": [
                            {
                                "uri": "media/18110053496106974.jpg",
                                "creation_timestamp": 1789331546,
                                "title": "Season opener. Bolt Up\u00e2\u009a\u00a1",
                                "text_app_post": {"is_reply": False},
                            }
                        ]
                    },
                    {
                        "media": [
                            {
                                "uri": "media/18999999999999999.jpg",
                                "creation_timestamp": 1723000010,
                                "title": "Sunset in Paris \u00e2\u0080\u0094 unforgettable! #travel @sam_photos",
                                "text_app_post": {"is_reply": False},
                            }
                        ]
                    },
                ]
            }
        ),
        encoding="utf-8",
    )

    # 6. Instagram DM thread
    dm_json = act / "messages" / "inbox" / "trae_12345" / "message_1.json"
    dm_json.parent.mkdir(parents=True, exist_ok=True)
    dm_json.write_text(
        json.dumps(
            {
                "title": "Trae",
                "participants": [{"name": "Trae"}, {"name": "Mark Krynsky"}],
                "thread_path": "inbox/trae_12345",
                "messages": [
                    {
                        "sender_name": "Trae",
                        "timestamp_ms": 1767115235303,
                        "content": "Don\u00e2\u0080\u0099t miss the game!",
                    },
                    {
                        "sender_name": "Mark Krynsky",
                        "timestamp_ms": 1767110890309,
                        "photos": [{"uri": "your_instagram_activity/messages/inbox/trae_12345/photos/pic.png"}],
                    },
                ],
            }
        ),
        encoding="utf-8",
    )

    # --- Verify Posts ---
    res_posts = registry.extract(posts_json)
    assert res_posts.extractor_name == "instagram_export"
    assert res_posts.source_platform == "instagram"
    assert len(res_posts.sub_items) == 1
    p0 = res_posts.sub_items[0]
    assert "—" in p0.chunks[0].text
    assert p0.primary_date and p0.primary_date.startswith("2024-08-")
    assert any(loc.country == "France" for loc in p0.locations)
    assert any(t.tag_type == "keyword" and t.value == "travel" for t in p0.tags)
    assert any(t.tag_type == "person" and t.value == "@sam_photos" for t in p0.tags)

    # --- Verify Stories ---
    res_stories = registry.extract(stories_json)
    assert res_stories.extractor_name == "instagram_export"
    assert len(res_stories.sub_items) == 1
    assert res_stories.sub_items[0].metadata["post_type"] == "story"

    # --- Verify Reels + SRT attachment ---
    res_reels = registry.extract(reels_json)
    assert res_reels.extractor_name == "instagram_export"
    assert len(res_reels.sub_items) == 1
    assert res_reels.sub_items[0].metadata["has_transcript"] is True
    assert any("Welcome to the stadium!" in c.text for c in res_reels.sub_items[0].chunks)

    # --- Verify Comments ---
    res_comments = registry.extract(comments_json)
    assert res_comments.extractor_name == "instagram_export"
    assert len(res_comments.sub_items) == 1
    assert any(t.tag_type == "person" and t.value == "@alex" for t in res_comments.sub_items[0].tags)

    res_hype = registry.extract(hype_json)
    assert res_hype.extractor_name == "instagram_export"
    assert len(res_hype.sub_items) == 1
    assert "Goodbye..." in res_hype.sub_items[0].chunks[0].text

    # --- Verify Threads (unique post kept, Instagram cross-post skipped) ---
    res_threads = registry.extract(threads_json)
    assert res_threads.extractor_name == "instagram_export"
    assert res_threads.source_platform == "threads"
    assert len(res_threads.sub_items) == 1
    assert res_threads.metadata["skipped_crossposts"] == 1
    assert "Bolt Up⚡" in res_threads.sub_items[0].chunks[0].text

    # --- Verify Instagram DM (NOT hijacked by FacebookExportExtractor) ---
    res_dm = registry.extract(dm_json)
    assert res_dm.extractor_name == "instagram_export"
    assert res_dm.source_platform == "instagram"
    assert res_dm.content_type == "chat_log"
    assert res_dm.title == "Instagram DM — Trae"
    assert "Don’t miss the game!" in res_dm.chunks[0].text
    assert "[Photo: pic.png]" in res_dm.chunks[0].text
    assert any(t.tag_type == "person" and t.value == "Trae" for t in res_dm.tags)

    # --- Verify Facebook Messenger outside Instagram path still routes to facebook_export ---
    fb_dm = tmp_path / "Facebook" / "messages" / "inbox" / "sam" / "message_1.json"
    fb_dm.parent.mkdir(parents=True, exist_ok=True)
    fb_dm.write_text(
        json.dumps(
            {
                "title": "Sam",
                "participants": [{"name": "Sam"}],
                "messages": [{"sender_name": "Sam", "timestamp_ms": 1700000000000, "content": "Hi"}],
            }
        ),
        encoding="utf-8",
    )
    res_fb = registry.extract(fb_dm)
    assert res_fb.extractor_name == "facebook_export"
    assert res_fb.source_platform == "facebook"

    # --- Verify Companion Media Enrichment on stripped-EXIF JPG ---
    res_photo = registry.extract(post_photo, use_exiftool=False)
    assert res_photo.extractor_name == "photo_metadata"
    assert res_photo.source_platform == "instagram"
    assert res_photo.suggested_domain == "Social Media"
    assert res_photo.primary_date and res_photo.primary_date.startswith("2024-08-")
    assert res_photo.title and "Sunset in Paris — unforgettable!" in res_photo.title
    assert any(loc.country == "France" for loc in res_photo.locations)

    # --- Verify Threads photo enrichment ---
    res_tphoto = registry.extract(threads_photo, use_exiftool=False)
    assert res_tphoto.source_platform == "threads"
    assert res_tphoto.title and "Bolt Up⚡" in res_tphoto.title

    # --- Verify Reel MP4 attaches non-matching .srt via find_video_sidecars & scanner skips stray .srt ---
    sidecars = find_video_sidecars(reel_mp4)
    assert reel_srt in sidecars
    res_vid = registry.extract(reel_mp4, use_exiftool=False)
    assert res_vid.source_platform == "instagram"
    assert res_vid.metadata["has_transcript"] is True
    assert any("Welcome to the stadium!" in c.text for c in res_vid.chunks)

    discovered = _discover_indexable_files(export_root)
    assert reel_mp4.resolve() in discovered
    assert reel_srt.resolve() not in discovered
