"""Tests for the custom X/Twitter archive extractor, ignore rules, DM spam filtering, and media enrichment."""

from __future__ import annotations

import json
from pathlib import Path

from lifescribe.extractors.media_metadata import PhotoMetadataExtractor
from lifescribe.extractors.twitter_export import (
    TwitterExportExtractor,
    find_twitter_export_root,
    is_ignored_twitter_export_file,
    lookup_twitter_media_context,
)
from PIL import Image


def _write_ytd(path: Path, var_name: str, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"window.YTD.{var_name}.part0 = " + json.dumps(payload), encoding="utf-8")


def _build_synthetic_twitter_export(root: Path) -> Path:
    data = root / "data"
    data.mkdir(parents=True, exist_ok=True)
    (root / "Your archive.html").write_text("<html></html>", encoding="utf-8")
    (root / "assets" / "js").mkdir(parents=True, exist_ok=True)
    (root / "assets" / "js" / "bundle.js").write_text("console.log('ui');", encoding="utf-8")
    (data / "manifest.js").write_text("window.__THAR_CONFIG = {}", encoding="utf-8")
    (data / "README.txt").write_text("Archive readme", encoding="utf-8")

    _write_ytd(
        data / "account.js",
        "account",
        [
            {
                "account": {
                    "accountId": "772681",
                    "username": "krynsky",
                    "accountDisplayName": "Mark Krynsky",
                    "createdAt": "2007-02-14T21:28:40.000Z",
                }
            }
        ],
    )
    _write_ytd(
        data / "profile.js",
        "profile",
        [
            {
                "profile": {
                    "description": {
                        "bio": "Building personal data projects @lifescribe_us",
                        "location": "Chatsworth, CA",
                        "website": "https://example.com",
                    }
                }
            }
        ],
    )
    _write_ytd(
        data / "lists-created.js",
        "lists_created",
        [
            {"userListInfo": {"url": "https://twitter.com/krynsky/lists/digital-legacy"}},
            {"userListInfo": {"url": "https://twitter.com/krynsky/lists/1608216828974862336"}},
        ],
    )
    _write_ytd(
        data / "lists-member.js",
        "lists_member",
        [{"userListInfo": {"url": "https://twitter.com/alice/lists/wordpress-experts"}}],
    )
    _write_ytd(
        data / "saved-search.js",
        "saved_search",
        [{"savedSearch": {"savedSearchId": "1", "query": "lifestream OR lifelogging"}}],
    )

    _write_ytd(
        data / "tweets.js",
        "tweets",
        [
            {
                "tweet": {
                    "id_str": "146742252440535040",
                    "created_at": "Mon Oct 09 00:00:00 +0000 2000",  # pre-2006 Twitter DB bug -> Snowflake is 2011-12-13
                    "full_text": "Checking in at LA &amp; testing https://t.co/abc123 #lifelogging",
                    "entities": {
                        "hashtags": [{"text": "lifelogging"}],
                        "user_mentions": [{"id_str": "999", "screen_name": "friend_alice", "name": "Alice Smith"}],
                        "urls": [{"url": "https://t.co/abc123", "expanded_url": "https://lifescribe.us/post"}],
                        "media": [{"id_str": "m1"}],
                    },
                    "geo": {"type": "Point", "coordinates": [34.2572, -118.6012]},
                }
            },
            {
                "tweet": {
                    "id_str": "1850000000000000001",
                    "created_at": "Wed Oct 16 18:00:00 +0000 2024",
                    "full_text": "This is the start of a very long note tweet that gets truncated in tweets.js...",
                    "entities": {"hashtags": [], "user_mentions": [], "urls": []},
                }
            },
            {
                "tweet": {
                    "id_str": "1850000000000000002",
                    "created_at": "Thu Oct 17 18:00:00 +0000 2024",
                    "full_text": "RT @someone_else: Viral video clip",
                    "entities": {"hashtags": [], "user_mentions": [], "urls": [], "media": [{"id_str": "m2"}]},
                }
            },
        ],
    )
    _write_ytd(
        data / "note-tweet.js",
        "note_tweet",
        [
            {
                "noteTweet": {
                    "noteTweetId": "1850000000000000001",
                    "createdAt": "2024-10-16T18:00:00.000Z",
                    "core": {
                        "text": "This is the start of a very long note tweet that gets truncated in tweets.js... and here is the complete full essay body!",
                        "urls": [],
                    },
                }
            },
            {
                "noteTweet": {
                    "noteTweetId": "1850000000000000099",
                    "createdAt": "2024-11-01T12:00:00.000Z",
                    "core": {
                        "text": "Standalone note tweet not present in tweets.js at all.",
                        "urls": [],
                    },
                }
            },
        ],
    )

    _write_ytd(
        data / "article.js",
        "article",
        [
            {
                "article": {
                    "id": "2033948413025521665",
                    "title": "The Story of LifeScribe",
                    "content": {
                        "blocks": [
                            {"type": "header-two", "text": "Why I Built It"},
                            {"type": "unstyled", "text": "Personal data deserves a permanent local home."},
                            {"type": "unordered-list-item", "text": "Local SQLite"},
                        ]
                    },
                }
            }
        ],
    )
    _write_ytd(
        data / "article-metadata.js",
        "article_metadata",
        [
            {
                "articleMetadata": {
                    "firstPublishedAtMs": "1773766658000",
                    "tweetId": "2033950900541395025",
                }
            }
        ],
    )

    _write_ytd(
        data / "direct-messages.js",
        "direct_messages",
        [
            {
                "dmConversation": {
                    "conversationId": "772681-999",
                    "messages": [
                        {
                            "messageCreate": {
                                "id": "5001",
                                "senderId": "999",
                                "recipientId": "772681",
                                "text": "Hey Mark, loved your post!",
                                "createdAt": "2024-05-01T10:00:00.000Z",
                                "mediaUrls": ["https://ton.twitter.com/dm/5001-img.jpg"],
                                "urls": [],
                            }
                        },
                        {
                            "messageCreate": {
                                "id": "5002",
                                "senderId": "772681",
                                "recipientId": "999",
                                "text": "Thanks Alice!",
                                "createdAt": "2024-05-01T10:05:00.000Z",
                                "mediaUrls": [],
                                "urls": [],
                            }
                        },
                    ],
                }
            },
            {
                "dmConversation": {
                    "conversationId": "772681-8888",
                    "messages": [
                        {
                            "messageCreate": {
                                "id": "9001",
                                "senderId": "8888",
                                "recipientId": "772681",
                                "text": "Hello, do you need a companion?",
                                "createdAt": "2025-10-01T10:00:00.000Z",
                                "mediaUrls": ["https://ton.twitter.com/dm/9001-spam.jpg"],
                                "urls": [],
                            }
                        }
                    ],
                }
            },
        ],
    )
    _write_ytd(data / "direct-messages-group.js", "direct_messages_group", [])
    _write_ytd(data / "grok-chat-item.js", "grok_chat_item", [])
    _write_ytd(data / "tweet-headers.js", "tweet_headers", [])

    _write_ytd(
        data / "like.js",
        "like",
        [
            {
                "like": {
                    "tweetId": "1850000000000000005",
                    "fullText": "Great SQLite FTS5 trick &amp; tip",
                    "expandedUrl": "https://twitter.com/i/web/status/1850000000000000005",
                }
            }
        ],
    )
    _write_ytd(
        data / "connected-application.js",
        "connected_application",
        [
            {
                "connectedApplication": {
                    "name": "FriendFeed",
                    "organization": {"name": "FriendFeed"},
                    "description": "Lifestream aggregator",
                    "approvedAt": "2009-04-14T12:00:00.000Z",
                }
            }
        ],
    )

    # Media files (EXIF-stripped PNG/JPG)
    for rel in [
        "tweets_media/146742252440535040-photo.jpg",
        "tweets_media/1850000000000000002-rtvideo.jpg",
        "direct_messages_media/5001-img.jpg",
        "direct_messages_media/9001-spam.jpg",
        "direct_messages_group_media/spam.jpg",
        "grok_chat_media/elf.jpg",
    ]:
        p = data / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (32, 32), color=(40, 80, 120)).save(p, format="JPEG")

    return root


def test_twitter_ignore_rules(tmp_path: Path) -> None:
    root = _build_synthetic_twitter_export(tmp_path / "Twitter - Export - 2026-12-19")
    data = root / "data"

    assert find_twitter_export_root(data / "tweets.js") == root

    # Allowed data files
    for kept in [
        data / "tweets.js",
        data / "article.js",
        data / "direct-messages.js",
        data / "like.js",
        data / "profile.js",
        data / "connected-application.js",
    ]:
        assert not is_ignored_twitter_export_file(kept), f"Should NOT ignore {kept.name}"

    # Ignored viewer, companion, Tier 3, and Tier 4 files
    for ignored in [
        root / "Your archive.html",
        root / "assets" / "js" / "bundle.js",
        data / "manifest.js",
        data / "README.txt",
        data / "note-tweet.js",
        data / "article-metadata.js",
        data / "account.js",
        data / "direct-messages-group.js",
        data / "grok-chat-item.js",
        data / "tweet-headers.js",
        data / "direct_messages_group_media" / "spam.jpg",
        data / "grok_chat_media" / "elf.jpg",
        data / "tweets_media" / "1850000000000000002-rtvideo.jpg",  # RT media
        data / "direct_messages_media" / "9001-spam.jpg",  # inbound-only spam DM media
    ]:
        assert is_ignored_twitter_export_file(ignored), f"SHOULD ignore {ignored}"

    # Real user-authored media is NOT ignored
    assert not is_ignored_twitter_export_file(data / "tweets_media" / "146742252440535040-photo.jpg")
    assert not is_ignored_twitter_export_file(data / "direct_messages_media" / "5001-img.jpg")


def test_twitter_extractors_and_media_enrichment(tmp_path: Path) -> None:
    root = _build_synthetic_twitter_export(tmp_path / "Twitter - Export - 2026-12-19")
    data = root / "data"
    ext = TwitterExportExtractor()

    # 1. Tweets + merged note-tweets + standalone note-tweet + Snowflake date recovery + URL expansion + GPS
    res_tw = ext.extract(data / "tweets.js")
    assert res_tw.extraction_status == "ready"
    assert len(res_tw.sub_items) == 4  # 3 tweets + 1 standalone note-tweet
    t0 = res_tw.sub_items[0]
    assert t0.primary_date is not None and t0.primary_date.startswith("2011-12-14")
    assert "https://lifescribe.us/post" in t0.chunks[0].text
    assert "&amp;" not in t0.chunks[0].text
    assert len(t0.locations) == 1
    assert "United States" in (t0.locations[0].country or "")

    t1 = res_tw.sub_items[1]
    assert t1.metadata.get("note_tweet_merged") is True
    assert "complete full essay body!" in t1.chunks[0].text

    t3 = res_tw.sub_items[3]
    assert t3.sub_id == "note-tweet:1850000000000000099"
    assert "Standalone note tweet" in t3.chunks[0].text

    # 2. X Articles
    res_art = ext.extract(data / "article.js")
    assert res_art.content_type == "blog_post"
    assert res_art.suggested_domain == "Writing"
    assert len(res_art.sub_items) == 1
    assert res_art.sub_items[0].title == "The Story of LifeScribe"
    assert "## Why I Built It" in res_art.sub_items[0].chunks[0].text
    assert res_art.sub_items[0].primary_date is not None

    # 3. Direct Messages (spam filtered + offline handle resolution)
    res_dm = ext.extract(data / "direct-messages.js")
    assert len(res_dm.sub_items) == 1
    assert res_dm.metadata["skipped_inbound_only_count"] == 1
    dm_conv = res_dm.sub_items[0]
    assert "Alice Smith (@friend_alice)" in dm_conv.title
    assert "Thanks Alice!" in dm_conv.chunks[0].text

    # 4. Likes (single chunked bookmark item)
    res_lk = ext.extract(data / "like.js")
    assert res_lk.content_type == "bookmark"
    assert len(res_lk.sub_items) == 0
    assert "Great SQLite FTS5 trick & tip" in res_lk.chunks[0].text

    # 5. Profile (folds account, lists-created, lists-member, saved-search)
    res_prof = ext.extract(data / "profile.js")
    prof_text = res_prof.chunks[0].text
    assert "Mark Krynsky" in prof_text
    assert "digital-legacy" in prof_text
    assert "wordpress-experts (by @alice)" in prof_text
    assert "lifestream OR lifelogging" in prof_text

    # 6. Connected Apps
    res_apps = ext.extract(data / "connected-application.js")
    assert "2009-04-14 — FriendFeed" in res_apps.chunks[0].text

    # 7. Companion media enrichment on EXIF-stripped tweet photo
    photo_path = data / "tweets_media" / "146742252440535040-photo.jpg"
    ctx = lookup_twitter_media_context(photo_path)
    assert ctx is not None
    assert ctx["timestamp"].startswith("2011-12-14")
    assert ctx["gps"] == (34.2572, -118.6012)

    photo_res = PhotoMetadataExtractor().extract(photo_path, use_exiftool=False)
    assert photo_res.source_platform == "twitter"
    assert photo_res.suggested_domain == "Social Media"
    assert photo_res.primary_date is not None and photo_res.primary_date.startswith("2011-12-14")
    assert len(photo_res.locations) == 1

    # 8. Companion video enrichment: tweet timestamp must override export-generation MP4 CreateDate
    import struct
    from lifescribe.extractors.media_metadata import VideoMetadataExtractor

    # Build a minimal valid MP4 moov->mvhd box with creation_time = 2026-12-19T19:11:52Z
    # QuickTime epoch offset from Unix epoch (1970-01-01 - 1904-01-01) = 2082844800 seconds
    bogus_unix_ts = 1797707512  # 2026-12-19T19:11:52Z
    qt_creation = bogus_unix_ts + 2082844800
    # mvhd v0 payload: version(1)+flags(3)+creation(4)+mod(4)+timescale(4)+duration(4)+pad(4) = 24 bytes
    mvhd_payload = struct.pack(">4sIIII4s", b"\x00\x00\x00\x00", qt_creation, qt_creation, 1000, 5000, b"\x00\x00\x00\x00")
    mvhd_box = struct.pack(">I4s", 8 + len(mvhd_payload), b"mvhd") + mvhd_payload
    moov_box = struct.pack(">I4s", 8 + len(mvhd_box), b"moov") + mvhd_box

    video_path = data / "tweets_media" / "146742252440535040-video.mp4"
    video_path.write_bytes(moov_box)

    vid_res = VideoMetadataExtractor().extract(video_path, use_exiftool=False)
    assert vid_res.source_platform == "twitter"
    assert vid_res.suggested_domain == "Social Media"
    assert vid_res.primary_date is not None and vid_res.primary_date.startswith("2011-12-14")
    assert all(not d.date_value.startswith("2026-12-19") for d in vid_res.dates)
    assert vid_res.metadata.get("container_create_date", "").startswith("2026-12-19")


def test_twitter_deduplicates_edit_history_and_media(tmp_path: Path) -> None:
    """Edited tweets should only index the latest revision and ignore duplicate media for earlier revisions."""
    root = tmp_path / "Twitter - Export - 2026-12-20"
    data = root / "data"
    data.mkdir(parents=True)
    (root / "Your archive.html").write_text("<html></html>", encoding="utf-8")
    _write_ytd(data / "account.js", "account", [{"account": {"accountId": "1", "username": "krynsky"}}])

    edit_ids = ["2125091852802265454", "2125092125906022509", "2125094438674563082"]
    _write_ytd(
        data / "tweets.js",
        "tweets",
        [
            {
                "tweet": {
                    "id_str": edit_ids[2],
                    "created_at": "Tue Nov 24 05:09:31 +0000 2026",
                    "full_text": "My first test with Gemini Neon — final edited version!",
                    "edit_info": {
                        "edit": {
                            "initialTweetId": edit_ids[0],
                            "editControlInitial": {"editTweetIds": edit_ids},
                        }
                    },
                    "entities": {"urls": [], "hashtags": [], "user_mentions": []},
                }
            },
            {
                "tweet": {
                    "id_str": edit_ids[1],
                    "created_at": "Tue Nov 24 05:00:19 +0000 2026",
                    "full_text": "My first test with Neon — intermediate edit",
                    "edit_info": {
                        "edit": {
                            "initialTweetId": edit_ids[0],
                            "editControlInitial": {"editTweetIds": edit_ids},
                        }
                    },
                    "entities": {"urls": [], "hashtags": [], "user_mentions": []},
                }
            },
            {
                "tweet": {
                    "id_str": edit_ids[0],
                    "created_at": "Tue Nov 24 04:59:14 +0000 2026",
                    "full_text": "My first test with Neon — initial typo version",
                    "edit_info": {"initial": {"editTweetIds": edit_ids}},
                    "entities": {"urls": [], "hashtags": [], "user_mentions": []},
                }
            },
        ],
    )

    media_dir = data / "tweets_media"
    media_dir.mkdir(parents=True)
    for tid in edit_ids:
        (media_dir / f"{tid}-JdJ0Z3Bx1SoubBI-.mp4").write_bytes(b"fake-mp4")

    ext = TwitterExportExtractor()
    res = ext.extract(data / "tweets.js")
    assert len(res.sub_items) == 1
    assert res.sub_items[0].sub_id == f"tweet:{edit_ids[2]}"
    assert "final edited version" in res.sub_items[0].chunks[0].text

    assert is_ignored_twitter_export_file(media_dir / f"{edit_ids[0]}-JdJ0Z3Bx1SoubBI-.mp4")
    assert is_ignored_twitter_export_file(media_dir / f"{edit_ids[1]}-JdJ0Z3Bx1SoubBI-.mp4")
    assert not is_ignored_twitter_export_file(media_dir / f"{edit_ids[2]}-JdJ0Z3Bx1SoubBI-.mp4")


def test_clean_tweet_title_strips_trailing_tco() -> None:
    from lifescribe.extractors.twitter_export import _clean_tweet_title

    raw = "Today I learned you can buy standing room only tickets for NFL games 😳 https://t.co/abc123XYZ"
    assert _clean_tweet_title(raw) == "Today I learned you can buy standing room only tickets for NFL games 😳"
    long_raw = "My first test with Gemini Neon. I asked it to create a clone of the Fortune Cup electronic game"
    title = _clean_tweet_title(long_raw)
    assert title.endswith("…")
    assert not title.endswith("Fort…")
