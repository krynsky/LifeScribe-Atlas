"""Tests for upgraded Facebook Takeout JSON extractor, ignore rules, and AVIF/AAC media support."""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image

from lifescribe.extractors.registry import ExtractorRegistry
from lifescribe.extractors.social_exports import is_ignored_facebook_export_file
from lifescribe.ingest.scanner import _discover_indexable_files


def _make_blank_jpg(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (64, 64), color=(100, 140, 180)).save(path, format="JPEG")


def test_facebook_export_no_400_cap_and_all_structured_types(tmp_path: Path) -> None:
    registry = ExtractorRegistry()
    export_root = tmp_path / "Facebook - Export - 2026-12-18"
    act = export_root / "your_facebook_activity"
    act.mkdir(parents=True, exist_ok=True)

    # 1. >400 posts to verify the legacy 400-record cap is removed, AND empty stubs / "is twittering:" are skipped
    posts_file = act / "posts" / "your_posts__check_ins__photos_and_videos_1.json"
    posts_file.parent.mkdir(parents=True, exist_ok=True)
    posts_payload = [
        {"timestamp": 1600000000 + i * 60, "data": [{"post": f"Post number {i} #journal"}]}
        for i in range(520)
    ] + [
        {"timestamp": 1600100000, "data": [{}], "title": "Mark Krynsky updated his status."},
        {"timestamp": 1600100060, "data": [{"post": "is twittering: cross-posted tweet"}], "title": "Mark Krynsky updated his status."},
    ]
    posts_file.write_text(json.dumps(posts_payload), encoding="utf-8")

    res_posts = registry.extract(posts_file)
    assert res_posts.extractor_name == "facebook_export"
    assert res_posts.source_platform == "facebook"
    assert len(res_posts.sub_items) == 520

    # 2. Notes (notes_v2)
    notes_file = act / "other_activity" / "notes.json"
    notes_file.parent.mkdir(parents=True, exist_ok=True)
    notes_file.write_text(
        json.dumps(
            {
                "notes_v2": [
                    {
                        "title": "My First Essay",
                        "text": "Writing about tech \u00e2\u0080\u0094 great memories.",
                        "created_timestamp": 1315530699,
                        "updated_timestamp": 1682290063,
                        "tags": [{"name": "Jane Doe"}],
                    }
                ]
            }
        ),
        encoding="utf-8",
    )
    res_notes = registry.extract(notes_file)
    assert res_notes.extractor_name == "facebook_export"
    assert res_notes.content_type == "note"
    assert res_notes.suggested_domain == "Writing"
    assert len(res_notes.sub_items) == 1
    assert res_notes.sub_items[0].title == "My First Essay"
    assert "—" in res_notes.sub_items[0].chunks[0].text
    assert any(t.tag_type == "person" and t.value == "Jane Doe" for t in res_notes.sub_items[0].tags)

    # 3. Group posts, Group comments, Stories, Saved items
    for rel, key, expected_ct in [
        ("groups/group_posts_and_comments.json", "group_posts_v2", "social_post"),
        ("groups/your_comments_in_groups.json", "group_comments_v2", "social_post"),
        ("stories/archived_stories.json", "archived_stories_v2", "social_post"),
        ("saved_items_and_collections/your_saved_items.json", "saves_v2", "bookmark"),
    ]:
        p = act / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(
            json.dumps(
                {
                    key: [
                        {
                            "timestamp": 1700000000,
                            "title": f"Entry for {key}",
                            "attachments": [{"data": [{"external_context": {"name": "Article", "url": "https://example.com"}}]}],
                        }
                    ]
                }
            ),
            encoding="utf-8",
        )
        r = registry.extract(p)
        assert r.extractor_name == "facebook_export"
        assert r.content_type == expected_ct
        assert len(r.sub_items) == 1
        assert "https://example.com" in r.sub_items[0].chunks[0].text

    # 4. Friends (friends_v2)
    friends_file = export_root / "connections" / "friends" / "your_friends.json"
    friends_file.parent.mkdir(parents=True, exist_ok=True)
    friends_file.write_text(
        json.dumps({"friends_v2": [{"name": "Alice Smith", "timestamp": 1500000000}]}),
        encoding="utf-8",
    )
    res_friends = registry.extract(friends_file)
    assert res_friends.extractor_name == "facebook_export"
    assert "Alice Smith" in res_friends.chunks[0].text
    assert any(t.tag_type == "person" and t.value == "Alice Smith" for t in res_friends.tags)

    # 5. Profile (profile_v2)
    prof_file = export_root / "personal_information" / "profile_information" / "profile_information.json"
    prof_file.parent.mkdir(parents=True, exist_ok=True)
    prof_file.write_text(
        json.dumps(
            {
                "profile_v2": {
                    "name": {"full_name": "Mark Krynsky"},
                    "birthday": {"year": 1966, "month": 5, "day": 29},
                    "hometown": {"name": "Chicago, Illinois"},
                    "relationship": {"status": "Married", "partner": "Esther", "timestamp": 1433582504},
                    "work_experiences": [{"employer": "Acme", "title": "Architect", "start_timestamp": 1651345200}],
                }
            }
        ),
        encoding="utf-8",
    )
    res_prof = registry.extract(prof_file)
    assert res_prof.extractor_name == "facebook_export"
    assert "Mark Krynsky" in res_prof.chunks[0].text
    assert "Chicago, Illinois" in res_prof.chunks[0].text
    assert any(t.tag_type == "person" and t.value == "Esther" for t in res_prof.tags)

    # 6. Events (your_events_v2 & event_responses_v2)
    ev_file = act / "events" / "your_events.json"
    ev_file.parent.mkdir(parents=True, exist_ok=True)
    ev_file.write_text(
        json.dumps({"your_events_v2": [{"name": "Friendsgiving Cruise", "start_timestamp": 1731697200}]}),
        encoding="utf-8",
    )
    res_ev = registry.extract(ev_file)
    assert res_ev.extractor_name == "facebook_export"
    assert len(res_ev.sub_items) == 1
    assert res_ev.sub_items[0].title == "Friendsgiving Cruise"

    ev_resp = act / "events" / "your_event_responses.json"
    ev_resp.write_text(
        json.dumps({"event_responses_v2": {"events_joined": [{"name": "Concert", "start_timestamp": 1764993600}]}}),
        encoding="utf-8",
    )
    res_evr = registry.extract(ev_resp)
    assert res_evr.extractor_name == "facebook_export"
    assert "Concert" in res_evr.chunks[0].text

    # 7. Newer Meta label_values format (wall posts + tagged photos)
    wall_file = act / "posts" / "posts_on_other_pages_and_profiles.json"
    wall_file.write_text(
        json.dumps(
            [
                {
                    "timestamp": 1737747242,
                    "media": [],
                    "label_values": [{"label": "Message", "value": "Happy Birthday, Kevin!"}],
                }
            ]
        ),
        encoding="utf-8",
    )
    res_wall = registry.extract(wall_file)
    assert res_wall.extractor_name == "facebook_export"
    assert len(res_wall.sub_items) == 1
    assert "Happy Birthday, Kevin!" in res_wall.sub_items[0].chunks[0].text

    # 8. Messenger thread with media attachment placeholders
    msg_file = act / "messages" / "inbox" / "friend_123" / "message_1.json"
    msg_file.parent.mkdir(parents=True, exist_ok=True)
    msg_file.write_text(
        json.dumps(
            {
                "title": "Friend",
                "participants": [{"name": "Friend"}],
                "messages": [
                    {
                        "sender_name": "Friend",
                        "timestamp_ms": 1700000000000,
                        "photos": [{"uri": "your_facebook_activity/messages/inbox/friend_123/photos/pic.jpg"}],
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    res_msg = registry.extract(msg_file)
    assert res_msg.extractor_name == "facebook_export"
    assert "[Photo: pic.jpg]" in res_msg.chunks[0].text


def test_facebook_ignore_rules_and_avif_aac_support(tmp_path: Path) -> None:
    registry = ExtractorRegistry()
    export_root = tmp_path / "Facebook - Export - 2026-12-18"
    act = export_root / "your_facebook_activity"
    act.mkdir(parents=True, exist_ok=True)

    # Ignored files (Part 3)
    ignored_paths = [
        export_root / "ads_information" / "ads_viewed.json",
        export_root / "connections" / "followers" / "who_you've_followed.json",
        export_root / "connections" / "friends" / "rejected_friend_requests.json",
        act / "posts" / "album" / "0.json",
        act / "posts" / "your_uncategorized_photos.json",
        act / "posts" / "edits_you_made_to_posts.json",
        act / "pages" / "pages_you've_liked.json",
        act / "facebook_marketplace" / "items_sold.json",
        act / "facebook_payments" / "payment_history.json",
        act / "messages" / "ai_conversations.json",
        act / "events" / "event_invitations.json",
        act / "comments_and_reactions" / "likes_and_reactions.json",
        act / "comments_and_reactions" / "comments.json",
        act / "groups" / "your_comments_in_groups.json",
        act / "saved_items_and_collections" / "your_saved_items.json",
        act / "stories" / "archived_stories.json",
        act / "posts" / "posts_on_other_pages_and_profiles.json",
        act / "posts" / "check-ins.json",
        act / "events" / "events_you_hosted.json",
        act / "events" / "tickets_purchased.json",
        act / "activity_you're_tagged_in" / "photos_and_videos_you're_tagged_in.json",
        act / "your_places" / "cities_you_have_checked_into.json",
        export_root / "personal_information" / "profile_information" / "confirmed_emails.json",
        export_root / "personal_information" / "profile_information" / "profile_update_history.json",
        export_root / "personal_information" / "profile_information" / "your_experiences.json",
        export_root / "personal_information" / "profile_information" / "books.json",
    ]
    for p in ignored_paths:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("{}", encoding="utf-8")
        assert is_ignored_facebook_export_file(p) is True

    # Kept files (Part 2 + AVIF photo + AAC audio)
    kept_notes = act / "other_activity" / "notes.json"
    kept_notes.parent.mkdir(parents=True, exist_ok=True)
    kept_notes.write_text(json.dumps({"notes_v2": []}), encoding="utf-8")

    kept_avif = act / "posts" / "media" / "Photos" / "photo1.avif"
    _make_blank_jpg(kept_avif)

    kept_aac = act / "messages" / "inbox" / "chat_1" / "audio" / "clip.aac"
    kept_aac.parent.mkdir(parents=True, exist_ok=True)
    kept_aac.write_bytes(b"\xff\xf1\x50\x80\x00\x1f\xfc")

    assert is_ignored_facebook_export_file(kept_notes) is False
    assert is_ignored_facebook_export_file(kept_avif) is False
    assert is_ignored_facebook_export_file(kept_aac) is False

    # Scanner discovery skips all ignored files and keeps the rest
    discovered = set(_discover_indexable_files(export_root))
    for p in ignored_paths:
        assert p.resolve() not in discovered
    assert kept_notes.resolve() in discovered
    assert kept_avif.resolve() in discovered
    assert kept_aac.resolve() in discovered

    # AVIF handled by photo_metadata with source_platform="facebook"
    res_avif = registry.extract(kept_avif, use_exiftool=False)
    assert res_avif.extractor_name == "photo_metadata"
    assert res_avif.source_platform == "facebook"
    assert res_avif.suggested_domain == "Social Media"

    # AAC handled as audio metadata_only (not unsupported)
    res_aac = registry.extract(kept_aac, use_exiftool=False)
    assert res_aac.content_type == "audio"
    assert res_aac.extraction_status == "metadata_only"
