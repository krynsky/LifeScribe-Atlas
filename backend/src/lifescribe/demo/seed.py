"""Deterministic fictional 'Alicia Smith' sample archive generator for LifeScribe Atlas."""

from __future__ import annotations

import hashlib
import json
import math
import shutil
import sqlite3
import struct
import wave
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageOps

from lifescribe.config import StorageConfig, utc_now_iso
from lifescribe.db.connection import Database
from lifescribe.db.repositories.profile import normalize_identity_value
from lifescribe.db.repositories.taxonomy import LIFE_PILLARS_PRESET
from lifescribe.demo.seed_structured import seed_finance, seed_genealogy_and_dna, seed_health

DEMO_PERSONA_NAME = "Alicia Smith"
DEMO_SEED_VERSION = "2026.2-alicia-smith"
ASSETS_DIR = Path(__file__).resolve().parent / "assets"


def _epoch_sec(iso_ts: str) -> int:
    s = iso_ts.strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp())
    except ValueError:
        return 0


def _create_fallback_photo(dest: Path, palette: tuple[str, str, str], label: str) -> None:
    """Create a tasteful atmospheric landscape placeholder if generated asset is unavailable."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    w, h = 1200, 800
    img = Image.new("RGB", (w, h), palette[0])
    draw = ImageDraw.Draw(img)
    # Soft layered sky/mountain bands
    draw.rectangle((0, 0, w, int(h * 0.55)), fill=palette[0])
    draw.polygon([(0, int(h * 0.62)), (320, int(h * 0.36)), (760, int(h * 0.58)), (w, int(h * 0.40)), (w, h), (0, h)], fill=palette[1])
    draw.polygon([(0, int(h * 0.74)), (480, int(h * 0.52)), (920, int(h * 0.68)), (w, int(h * 0.58)), (w, h), (0, h)], fill=palette[2])
    draw.ellipse((int(w * 0.72), int(h * 0.14), int(w * 0.80), int(h * 0.26)), fill="#fef3c7")
    img.save(dest, format="JPEG", quality=85, optimize=True)


def _prepare_demo_photo(asset_stem: str, dest_orig: Path, dest_thumb: Path, fallback_palette: tuple[str, str, str]) -> int:
    """Copy & optimize a demo photo into demo_files + thumbnails and return file size in bytes."""
    dest_orig.parent.mkdir(parents=True, exist_ok=True)
    dest_thumb.parent.mkdir(parents=True, exist_ok=True)

    src_candidates = [ASSETS_DIR / f"{asset_stem}.png", ASSETS_DIR / f"{asset_stem}.jpg", ASSETS_DIR / f"{asset_stem}.jpeg"]
    src = next((p for p in src_candidates if p.is_file()), None)
    if src is not None:
        with Image.open(src) as im:
            rgb = ImageOps.exif_transpose(im).convert("RGB")
            # Save reasonably sized original JPEG (~1200px wide) for crisp fast loading
            orig = rgb.copy()
            orig.thumbnail((1280, 960), Image.Resampling.LANCZOS)
            orig.save(dest_orig, format="JPEG", quality=84, optimize=True)
            # Save 480px thumbnail
            thumb = rgb.copy()
            thumb.thumbnail((480, 480), Image.Resampling.LANCZOS)
            thumb.save(dest_thumb, format="JPEG", quality=80, optimize=True)
    else:
        _create_fallback_photo(dest_orig, fallback_palette, asset_stem)
        with Image.open(dest_orig) as im:
            thumb = im.copy()
            thumb.thumbnail((480, 480), Image.Resampling.LANCZOS)
            thumb.save(dest_thumb, format="JPEG", quality=80, optimize=True)
    return dest_orig.stat().st_size


def _create_demo_voicemail_wav(dest: Path) -> int:
    """Generate a pleasant 3-second warm melodic chime WAV so the in-place audio player works cleanly."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    sr = 16000
    duration = 3.0
    n_samples = int(sr * duration)
    freqs = [(0.0, 0.7, 523.25), (0.7, 1.4, 659.25), (1.4, 2.2, 783.99), (2.2, 3.0, 1046.50)]
    with wave.open(str(dest), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        frames = bytearray()
        for i in range(n_samples):
            t = i / sr
            val = 0.0
            for t0, t1, freq in freqs:
                if t0 <= t < t1:
                    local_t = t - t0
                    env = math.sin(math.pi * min(1.0, local_t / (t1 - t0))) * math.exp(-local_t * 1.4)
                    val = 0.25 * env * (math.sin(2 * math.pi * freq * t) + 0.3 * math.sin(4 * math.pi * freq * t))
                    break
            frames.extend(struct.pack("<h", int(max(-1.0, min(1.0, val)) * 32767)))
        wf.writeframes(bytes(frames))
    return dest.stat().st_size


def ensure_demo_archive(target_dir: Path, *, force_rebuild: bool = False) -> Path:
    """Ensure the Alicia Smith demo archive exists in target_dir; build it if missing or outdated."""
    marker = target_dir / ".demo_seed_version"
    db_file = target_dir / "archive.sqlite3"
    if not force_rebuild and db_file.is_file() and marker.is_file():
        if marker.read_text(encoding="utf-8").strip() == DEMO_SEED_VERSION:
            return target_dir
    return seed_demo_archive(target_dir)


def seed_demo_archive(target_dir: Path) -> Path:
    """Create a fresh, complete, schema-accurate SQLite demo archive for Alicia Smith."""
    target_dir = target_dir.resolve()
    if target_dir.exists():
        # Remove previous DB & demo files cleanly (leave logs if locked)
        for sub in ("archive.sqlite3", "archive.sqlite3-wal", "archive.sqlite3-shm", "demo_files", "thumbnails"):
            p = target_dir / sub
            if p.is_dir():
                shutil.rmtree(p, ignore_errors=True)
            elif p.is_file():
                p.unlink(missing_ok=True)

    cfg = StorageConfig(
        data_dir=target_dir,
        source="explicit",
        needs_setup=False,
        bootstrap_path=target_dir / "bootstrap.json",
        env_override=False,
    )
    cfg.ensure_layout()
    demo_files_dir = target_dir / "demo_files"
    demo_files_dir.mkdir(parents=True, exist_ok=True)
    photos_dir = demo_files_dir / "Photos"
    audio_dir = demo_files_dir / "Audio"
    docs_dir = demo_files_dir / "Documents"
    chats_dir = demo_files_dir / "Chats"
    for d in (photos_dir, audio_dir, docs_dir, chats_dir):
        d.mkdir(parents=True, exist_ok=True)

    db = Database(cfg.db_path, load_vec=False)
    now = utc_now_iso()

    with db.write() as conn:
        # 1. Settings & Life Domains (flat top-level pillars)
        conn.execute(
            "INSERT OR REPLACE INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)",
            ("life_domains", json.dumps(list(LIFE_PILLARS_PRESET)), now),
        )
        conn.execute(
            "INSERT OR REPLACE INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)",
            ("profile_onboarding_dismissed", json.dumps(True), now),
        )
        for idx, dom_name in enumerate(LIFE_PILLARS_PRESET):
            conn.execute(
                """
                INSERT OR IGNORE INTO life_domains(id, name, parent_id, sort_order, is_system, created_at, updated_at)
                VALUES (?, ?, NULL, ?, ?, ?, ?)
                """,
                (f"dom_{idx:02d}", dom_name, idx, 1 if dom_name == "Unclassified" else 0, now, now),
            )

        # 2. Sources (8 realistic import sources)
        sources_spec = [
            ("src_photos", "Photos & Travel Library", str(photos_dir), "Travel & Places", ["photos", "travel"]),
            ("src_chats", "Messages, Slack & IRC Logs", str(chats_dir), "Communication", ["messages"]),
            ("src_email", "Email Archive (Outlook & Gmail)", str(docs_dir / "Email"), "Communication", ["email"]),
            ("src_timeline", "Google Timeline Location History", str(docs_dir / "GoogleTimeline"), "Travel & Places", ["location-history"]),
            ("src_family", "Family Tree & 23andMe DNA", str(demo_files_dir / "23andMe"), "Genealogy", ["family"]),
            ("src_finance", "Quicken & Schwab Finance Exports", str(demo_files_dir / "Finance"), "Finance", ["finance"]),
            ("src_health", "Oura, Google Health & Pacific Medical", str(demo_files_dir / "Health"), "Health", ["health"]),
            ("src_studio", "Cascadia Spatial Studio & Writing", str(docs_dir / "Studio"), "Career", ["architecture"]),
        ]
        for sid, sname, spath, sdom, stags in sources_spec:
            conn.execute(
                """
                INSERT INTO sources(
                    id, name, root_path, mode, default_domain, folder_domain_map_json, default_tags_json,
                    enabled, watch_enabled, delete_policy, tag_import_policy, last_scanned_at, created_at
                ) VALUES (?, ?, ?, 'reference', ?, '{}', ?, 1, 1, 'auto_delete', 'auto_clean', ?, ?)
                """,
                (sid, sname, spath, sdom, json.dumps(stags), now, now),
            )

        # 3. Canonical People Directory (Alicia Smith primary user + 18 recurring people)
        people_spec: list[dict[str, Any]] = [
            dict(
                key="alicia", id="person_alicia", name="Alicia Smith", pref="Alicia", given="Alicia", fam="Smith",
                primary=1, rel="self", bdate="1986-05-14", bplace="Portland, Oregon, USA", status="active",
                bio="Landscape architect, urban designer, trail runner, and founder of Cascadia Spatial Studio in Seattle.",
                homes=[
                    {"city": "Portland", "region": "Oregon", "country": "United States of America", "start_year": 1986, "end_year": 2004, "is_current": False},
                    {"city": "San Francisco", "region": "California", "country": "United States of America", "start_year": 2004, "end_year": 2011, "is_current": False},
                    {"city": "Seattle", "region": "Washington", "country": "United States of America", "start_year": 2012, "end_year": None, "is_current": True},
                ],
                chapters=[
                    {"id": "ch1", "title": "Portland Childhood", "start_year": 1986, "end_year": 2004, "notes": "Growing up in Laurelhurst, sketching bridges and parks."},
                    {"id": "ch2", "title": "San Francisco University & Grad School", "start_year": 2004, "end_year": 2011, "notes": "B.A. Architecture & M.L.A. Urban Landscape Design."},
                    {"id": "ch3", "title": "Seattle — Pacific Urban Design", "start_year": 2012, "end_year": 2020, "notes": "Waterfront transit plazas, Bainbridge ferries, met Daniel."},
                    {"id": "ch4", "title": "Cascadia Spatial Studio & Family", "start_year": 2021, "end_year": 2026, "notes": "Founded studio with Priya; welcomed Maya in Ballard."},
                ],
                ids=[
                    ("name", "Alicia Smith", ""),
                    ("email", "alicia.smith@example.com", "gmail"),
                    ("handle", "@aliciasmith", "instagram"),
                    ("alias", "alicia", "slack"),
                    ("phone", "+12065550101", "google_voice"),
                ],
            ),
            dict(key="sam", id="person_sam", name="Sam Rivera", pref="Sam", given="Sam", fam="Rivera",
                 primary=0, rel="friend", bdate="1986-02-18", bplace="San Diego, California", status="active",
                 bio="Grad school best friend, ferry companion, and marine photographer in Seattle.",
                 ids=[("name", "Sam Rivera", ""), ("email", "sam.rivera@example.com", "gmail"), ("phone", "+12065550142", "google_voice"), ("alias", "sam_r", "irc")]),
            dict(key="daniel", id="person_daniel", name="Daniel Park", pref="Daniel", given="Daniel", fam="Park",
                 primary=0, rel="spouse", bdate="1985-09-08", bplace="Seattle, Washington", status="active",
                 bio="Spouse, acoustic engineer, sourdough baker, and travel partner.",
                 ids=[("name", "Daniel Park", ""), ("email", "daniel.park@example.com", "gmail"), ("phone", "+12065550118", "google_voice"), ("alias", "daniel", "slack")]),
            dict(key="maya", id="person_maya", name="Maya Smith-Park", pref="Maya", given="Maya", fam="Smith-Park",
                 primary=0, rel="child", bdate="2022-03-22", bplace="Seattle, Washington", status="active",
                 bio="Daughter — loves ferry boats, botanical gardens, and tide pools.",
                 ids=[("name", "Maya Smith-Park", ""), ("alias", "Maya", "")]),
            dict(key="robert", id="person_robert", name="Robert Smith", pref="Dad", given="Robert", fam="Smith",
                 primary=0, rel="parent", bdate="1958-04-02", bplace="Chicago, Illinois", status="active",
                 bio="Father, retired civil engineer in Portland.",
                 ids=[("name", "Robert Smith", ""), ("email", "robert.smith@example.com", "outlook"), ("phone", "+15035550199", "google_voice")]),
            dict(key="elena", id="person_elena", name="Elena Rossi-Smith", pref="Mom", given="Elena", fam="Rossi-Smith",
                 primary=0, rel="parent", bdate="1960-07-24", bplace="Boston, Massachusetts", status="active",
                 bio="Mother, art teacher, family historian and keeper of Abruzzo recipes.",
                 ids=[("name", "Elena Rossi-Smith", ""), ("email", "elena.rossi@example.com", "gmail"), ("phone", "+15035550198", "google_voice")]),
            dict(key="marcus", id="person_marcus", name="Marcus Smith", pref="Marcus", given="Marcus", fam="Smith",
                 primary=0, rel="sibling", bdate="1989-11-03", bplace="Portland, Oregon", status="active",
                 bio="Younger brother, product designer living in Austin, Texas.",
                 ids=[("name", "Marcus Smith", ""), ("email", "marcus.smith@example.com", "gmail"), ("phone", "+15125550177", "google_voice")]),
            dict(key="claire", id="person_claire", name="Claire Bennett", pref="Claire", given="Claire", fam="Bennett",
                 primary=0, rel="family", bdate="1990-06-19", bplace="Austin, Texas", status="active",
                 bio="Sister-in-law and botanical illustrator.",
                 ids=[("name", "Claire Bennett", ""), ("email", "claire.bennett@example.com", "gmail")]),
            dict(key="arthur", id="person_arthur", name="Arthur Smith", pref="Grandpa Arthur", given="Arthur", fam="Smith",
                 primary=0, rel="family", bdate="1930-09-17", bplace="Chicago, Illinois", status="active",
                 bio="Paternal grandfather, railroad draftsman who inspired Alicia's love of technical drawing.",
                 ids=[("name", "Arthur Smith", "")]),
            dict(key="margaret", id="person_margaret", name="Margaret O'Connor", pref="Grandma Margaret", given="Margaret", fam="O'Connor",
                 primary=0, rel="family", bdate="1933-03-19", bplace="Dublin, Ireland", status="active",
                 bio="Paternal grandmother, pediatric nurse born in Dublin.",
                 ids=[("name", "Margaret O'Connor", "")]),
            dict(key="marco", id="person_marco", name="Marco Rossi", pref="Nonno Marco", given="Marco", fam="Rossi",
                 primary=0, rel="family", bdate="1931-05-06", bplace="L'Aquila, Abruzzo, Italy", status="active",
                 bio="Maternal grandfather, master stone mason from L'Aquila, Abruzzo.",
                 ids=[("name", "Marco Rossi", "")]),
            dict(key="sofia", id="person_sofia", name="Sofia Conti", pref="Nonna Sofia", given="Sofia", fam="Conti",
                 primary=0, rel="family", bdate="1935-12-11", bplace="Naples, Campania, Italy", status="active",
                 bio="Maternal grandmother from Naples.",
                 ids=[("name", "Sofia Conti", "")]),
            dict(key="priya", id="person_priya", name="Priya Patel", pref="Priya", given="Priya", fam="Patel",
                 primary=0, rel="colleague", bdate="1987-08-11", bplace="Bellevue, Washington", status="active",
                 bio="Co-founder & senior landscape architect at Cascadia Spatial Studio.",
                 ids=[("name", "Priya Patel", ""), ("email", "priya@cascadiaspatial.example", "outlook"), ("alias", "priya_p", "slack")]),
            dict(key="liam", id="person_liam", name="Liam O'Malley", pref="Liam", given="Liam", fam="O'Malley",
                 primary=0, rel="colleague", bdate="1984-01-29", bplace="Tacoma, Washington", status="active",
                 bio="Stormwater civil engineer collaborating on the Seattle Waterfront Park.",
                 ids=[("name", "Liam O'Malley", ""), ("email", "liam.omalley@example.com", "outlook"), ("alias", "liam_eng", "slack")]),
            dict(key="hannah", id="person_hannah", name="Hannah Kim", pref="Hannah", given="Hannah", fam="Kim",
                 primary=0, rel="friend", bdate="1988-04-27", bplace="Seattle, Washington", status="active",
                 bio="Trail running & Olympic Peninsula hiking buddy.",
                 ids=[("name", "Hannah Kim", ""), ("phone", "+12065550164", "google_voice"), ("email", "hannah.kim@example.com", "gmail")]),
            dict(key="carlos", id="person_carlos", name="Carlos Mendez", pref="Carlos", given="Carlos", fam="Mendez",
                 primary=0, rel="friend", bdate="1983-10-05", bplace="Lisbon, Portugal", status="active",
                 bio="Architectural photographer met during the 2018 Kyoto design residency; hosted Alicia in Lisbon.",
                 ids=[("name", "Carlos Mendez", ""), ("email", "carlos.mendez@example.com", "gmail"), ("handle", "@carlos_arch", "instagram")]),
            dict(key="dr_nguyen", id="person_dr_nguyen", name="Dr. Rachel Nguyen", pref="Dr. Nguyen", given="Rachel", fam="Nguyen",
                 primary=0, rel="other", bdate=None, bplace="", status="active",
                 bio="Primary care physician at Pacific Medical Seattle.",
                 ids=[("name", "Dr. Rachel Nguyen", ""), ("email", "rnguyen@pacificmed.example", "outlook")]),
            # Unreviewed brand/org handle so People -> Social Handle Triage shows real workflow
            dict(key="seattleparks", id="person_handle_seattleparks", name="@seattleparks", pref="", given="", fam="",
                 primary=0, rel="", bdate=None, bplace="", status="unreviewed", bio="",
                 ids=[("handle", "@seattleparks", "instagram")]),
            # Intentional near-duplicate so People -> Duplicates tab showcases merge workflow
            dict(key="sam_dup", id="person_sam_dup", name="Sam R.", pref="", given="Sam", fam="R.",
                 primary=0, rel="friend", bdate=None, bplace="", status="active", bio="",
                 ids=[("name", "Sam R.", "irc")]),
        ]

        people_by_key: dict[str, str] = {}
        person_display_by_key: dict[str, str] = {}
        for p in people_spec:
            people_by_key[p["key"]] = p["id"]
            person_display_by_key[p["key"]] = p["name"]
            conn.execute(
                """
                INSERT INTO people(
                    id, display_name, preferred_name, given_name, family_name, legal_name,
                    is_primary_user, relationship, birth_date, birth_place, pronouns, bio, notes,
                    home_locations_json, life_chapters_json, share_profile_with_cloud_ai, status,
                    created_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    p["id"], p["name"], p["pref"], p["given"], p["fam"],
                    "Alicia Marie Smith" if p["primary"] else "",
                    p["primary"], p["rel"], p["bdate"], p["bplace"], "", p["bio"], "",
                    json.dumps(p.get("homes") or []), json.dumps(p.get("chapters") or []),
                    0, p["status"], now, now,
                ),
            )
            for itype, raw_val, plat in p["ids"]:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO person_identities(
                        person_id, identifier_type, raw_value, normalized_value, source_platform, confidence, created_at
                    ) VALUES (?,?,?,?,?,?,?)
                    """,
                    (p["id"], itype, raw_val, normalize_identity_value(itype, raw_val), plat, "manual", now),
                )

        # 4. Controlled Vocabulary (Hierarchical Concepts & Aliases)
        concepts_spec = [
            ("con_travel", "Travel", "topic", None, "canonical", ["trips", "vacation"]),
            ("con_japan", "Japan", "place", "con_travel", "canonical", ["kyoto-trip", "tokyo"]),
            ("con_portugal", "Portugal", "place", "con_travel", "canonical", ["lisbon"]),
            ("con_italy", "Italy", "place", "con_travel", "canonical", ["abruzzo", "rome"]),
            ("con_pnw", "Pacific Northwest", "place", "con_travel", "canonical", ["pnw", "puget-sound"]),
            ("con_arch", "Architecture", "topic", None, "canonical", ["urban-design", "landscape"]),
            ("con_waterfront", "Waterfront Park", "event", "con_arch", "canonical", ["cascadia-waterfront"]),
            ("con_studio", "Cascadia Spatial Studio", "organization", "con_arch", "canonical", ["studio"]),
            ("con_outdoors", "Outdoors", "topic", None, "canonical", ["nature"]),
            ("con_hiking", "Hiking", "topic", "con_outdoors", "canonical", ["trail-running", "olympic-np"]),
            ("con_ferry", "Bainbridge Ferry", "place", "con_pnw", "canonical", ["puget-sound-ferry"]),
            ("con_family", "Family", "topic", None, "canonical", ["relatives"]),
            ("con_wedding", "Napa Wedding", "event", "con_family", "canonical", ["wedding"]),
            ("con_heritage", "Heritage & DNA", "topic", "con_family", "canonical", ["genealogy", "ancestry", "23andme"]),
            ("con_health", "Health & Wellness", "topic", None, "canonical", ["labs", "sleep", "fitness"]),
            ("con_finance", "Personal Finance", "topic", None, "canonical", ["investing", "budgeting", "taxes"]),
            ("con_photo", "Photography", "topic", None, "canonical", ["photos", "film"]),
            # Two unreviewed concepts so Tags -> Needs Review shows curation queue
            ("con_unrev_1", "sketchbook-scan", "topic", None, "unreviewed", []),
            ("con_unrev_2", "espresso-notes", "topic", None, "unreviewed", []),
        ]
        concept_lookup: dict[str, str] = {}
        for cid, label, kind, parent_id, status, aliases in concepts_spec:
            norm = label.lower()
            concept_lookup[norm] = cid
            conn.execute(
                """
                INSERT INTO concepts(id, pref_label, normalized_label, concept_kind, parent_id, status, description, created_at, updated_at)
                VALUES (?,?,?,?,?,?,?,?,?)
                """,
                (cid, label, norm, kind, parent_id, status, "", now, now),
            )
            for al in aliases:
                anorm = al.lower()
                concept_lookup[anorm] = cid
                conn.execute(
                    """
                    INSERT OR IGNORE INTO concept_aliases(concept_id, raw_value, normalized_value, source_platform, created_at)
                    VALUES (?,?,?,?,?)
                    """,
                    (cid, al, anorm, "", now),
                )

        # Helper to insert an item + dates + locations + tags + people + concepts + chunks + FTS5
        def add_item(
            *,
            item_id: str,
            source_id: str,
            canonical_path: str,
            title: str,
            extension: str,
            mime_type: str,
            domain: str,
            content_type: str,
            source_platform: str,
            primary_date: str,
            primary_date_type: str = "created",
            file_size: int = 24000,
            word_count: int = 120,
            duration_seconds: float | None = None,
            metadata: dict[str, Any] | None = None,
            user_notes: str = "",
            domain_source: str = "folder_rule",
            privacy_label: str = "private",
            chunks: list[tuple[str, str]] | None = None,
            tags: list[tuple[str, str]] | None = None,
            people_keys: list[str] | None = None,
            locations: list[dict[str, Any]] | None = None,
            track_points: list[tuple[float, float, str]] | None = None,
        ) -> str:
            chash = hashlib.sha256(f"{item_id}:{canonical_path}".encode()).hexdigest()
            conn.execute(
                """
                INSERT INTO items(
                    id, source_id, parent_item_id, content_hash, sidecar_hash, canonical_path,
                    title, extension, mime_type, file_size, file_mtime, availability, extraction_status,
                    extractor_name, warning, domain, domain_source, content_type, source_platform,
                    privacy_label, primary_date, primary_date_type, word_count, duration_seconds,
                    metadata_json, user_notes, embedding_status, imported_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    item_id, source_id, None, chash, "", canonical_path,
                    title, extension, mime_type, file_size, _epoch_sec(primary_date), "available", "ready",
                    "demo_extractor", "", domain, domain_source, content_type, source_platform,
                    privacy_label, primary_date, primary_date_type, word_count, duration_seconds,
                    json.dumps(metadata or {}, ensure_ascii=False), user_notes, "ready", now, now,
                ),
            )
            conn.execute(
                "INSERT INTO item_paths(item_id, path, source_id, is_current, first_seen_at, last_seen_at) VALUES (?,?,?,1,?,?)",
                (item_id, canonical_path, source_id, now, now),
            )
            if primary_date and len(primary_date) >= 4:
                yr = int(primary_date[:4]) if primary_date[:4].isdigit() else None
                mo = int(primary_date[5:7]) if len(primary_date) >= 7 and primary_date[5:7].isdigit() else None
                dday = primary_date[:10] if len(primary_date) >= 10 else None
                conn.execute(
                    "INSERT INTO item_dates(item_id, date_value, date_year, date_month, date_type, source, date_day) VALUES (?,?,?,?,?,?,?)",
                    (item_id, primary_date, yr, mo, primary_date_type, "export", dday),
                )

            tag_strs: list[str] = []
            for ttype, tval in (tags or []):
                tnorm = tval.strip().lower()
                tag_strs.append(tval)
                conn.execute(
                    "INSERT OR IGNORE INTO item_tags(item_id, tag_type, value, normalized_value, source, verified) VALUES (?,?,?,?,?,1)",
                    (item_id, ttype, tval, tnorm, "export"),
                )
                cid = concept_lookup.get(tnorm)
                if cid:
                    conn.execute(
                        "INSERT OR IGNORE INTO item_concepts(item_id, concept_id, raw_label, normalized_label, source, verified) VALUES (?,?,?,?,?,1)",
                        (item_id, cid, tval, tnorm, "export"),
                    )

            for pkey in (people_keys or []):
                pid = people_by_key.get(pkey)
                pname = person_display_by_key.get(pkey)
                if pid and pname:
                    role = "in_photo" if content_type == "photo" else "participant"
                    tag_strs.append(pname)
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO item_people(
                            item_id, person_id, raw_label, normalized_label, identifier_type, role, source, verified
                        ) VALUES (?,?,?,?,?,?,?,1)
                        """,
                        (item_id, pid, pname, pname.lower(), "name", role, "export"),
                    )

            for loc in (locations or []):
                vat = loc.get("visited_at") or primary_date
                dday = vat[:10] if vat and len(vat) >= 10 else (primary_date[:10] if len(primary_date) >= 10 else None)
                start_ts = _epoch_sec(vat) if vat else None
                end_at = loc.get("visited_end_at")
                end_ts = _epoch_sec(end_at) if end_at else start_ts
                conn.execute(
                    """
                    INSERT INTO item_locations(
                        item_id, latitude, longitude, country, region, city, place_label,
                        visited_at, source, verified, location_kind, visited_end_at, date_day,
                        start_ts, end_ts, end_latitude, end_longitude, activity_type, distance_meters, metadata_json
                    ) VALUES (?,?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?)
                    """,
                    (
                        item_id, loc.get("lat"), loc.get("lon"), loc.get("country"), loc.get("region"),
                        loc.get("city"), loc.get("place_label"), vat, loc.get("source", "exif_gps"),
                        loc.get("kind", "point"), end_at, dday, start_ts, end_ts,
                        loc.get("end_lat"), loc.get("end_lon"), loc.get("activity_type"),
                        loc.get("distance_meters"), json.dumps(loc.get("metadata") or {}),
                    ),
                )

            if track_points:
                for tidx, (tlat, tlon, trec) in enumerate(track_points):
                    conn.execute(
                        """
                        INSERT INTO location_track_points(
                            item_id, track_index, latitude, longitude, altitude, recorded_at, date_day, recorded_ts, source
                        ) VALUES (?,?,?,?,0.0,?,?,?,'google_timeline')
                        """,
                        (item_id, tidx, tlat, tlon, trec, trec[:10], _epoch_sec(trec)),
                    )

            tags_joined = " ".join(tag_strs)
            for cidx, (locator, ctext) in enumerate(chunks or []):
                cur = conn.execute(
                    "INSERT INTO chunks(item_id, chunk_index, locator, text) VALUES (?,?,?,?)",
                    (item_id, cidx, locator, ctext),
                )
                chunk_id = cur.lastrowid
                conn.execute(
                    "INSERT INTO chunks_fts(text, title, domain, content_type, tags_text, item_id, chunk_id) VALUES (?,?,?,?,?,?,?)",
                    (ctext, title, domain, content_type, tags_joined, item_id, str(chunk_id)),
                )
            return item_id

        # 5. Prepare Photo Assets & Photo Items (6 hero generated photos + secondary cropped/story photos)
        photo_specs = [
            (
                "demo_photo_seattle_ferry", "seattle-ferry-skyline",
                "Seattle Skyline from the Bainbridge Ferry Deck",
                "2016-07-16T10:18:00-07:00", "Travel & Places", "apple_photos",
                dict(lat=47.6142, lon=-122.4185, country="United States of America", region="Washington", city="Seattle",
                     place_label="Puget Sound — Seattle to Bainbridge Ferry", metadata={"utc_offset_minutes": -420}),
                ["alicia", "sam"], [("place", "Pacific Northwest"), ("place", "Bainbridge Ferry"), ("topic", "Photography")],
                "Clear July morning crossing Elliott Bay with Sam Rivera. Mount Rainier faintly visible past the cranes.",
                ("#38bdf8", "#0369a1", "#1e293b"),
            ),
            (
                "demo_photo_kyoto_maple", "kyoto-autumn-temple",
                "Kiyomizu-dera Pagoda in Autumn Maples, Kyoto",
                "2018-10-18T15:42:00+09:00", "Travel & Places", "apple_photos",
                dict(lat=34.9949, lon=135.7850, country="Japan", region="Kyoto", city="Kyoto",
                     place_label="Kiyomizu-dera Temple, Higashiyama", metadata={"utc_offset_minutes": 540}),
                ["alicia", "carlos"], [("place", "Japan"), ("topic", "Architecture"), ("topic", "Photography")],
                "Golden afternoon light catching crimson maples around the timber joinery. Sketched the terrace drainage channels right after taking this.",
                ("#f59e0b", "#b91c1c", "#451a03"),
            ),
            (
                "demo_photo_napa_wedding", "napa-vineyard-sunset",
                "Napa Valley Vineyard Dinner — Alicia & Daniel's Wedding",
                "2019-10-12T18:25:00-07:00", "Personal & Family", "apple_photos",
                dict(lat=38.5025, lon=-122.4694, country="United States of America", region="California", city="St. Helena",
                     place_label="Meadowood Vineyard Terrace, Napa Valley", metadata={"utc_offset_minutes": -420}),
                ["alicia", "daniel", "robert", "elena", "marcus", "claire", "sam"],
                [("event", "Napa Wedding"), ("topic", "Family"), ("topic", "Photography")],
                "Long wooden farm tables glowing under warm string lights just after sunset. Marcus gave the funniest toast.",
                ("#fbbf24", "#d97706", "#3f6212"),
            ),
            (
                "demo_photo_lisbon_tram", "lisbon-tram-coast",
                "Alfama Tram 28 Winding Toward the Tagus River, Lisbon",
                "2022-05-14T11:15:00+01:00", "Travel & Places", "apple_photos",
                dict(lat=38.7117, lon=-9.1303, country="Portugal", region="Lisbon", city="Lisbon",
                     place_label="Miradouro de Santa Luzia, Alfama", metadata={"utc_offset_minutes": 60}),
                ["alicia", "daniel", "carlos"], [("place", "Portugal"), ("topic", "Architecture"), ("topic", "Travel")],
                "Birthday morning walk through Alfama with Daniel and Carlos studying limestone paving patterns and tiled facades.",
                ("#fde047", "#ea580c", "#0284c7"),
            ),
            (
                "demo_photo_olympic_ridge", "pacific-coast-trail",
                "Hurricane Ridge Trail Overlook, Olympic National Park",
                "2023-07-22T10:05:00-07:00", "Hobbies & Sports", "apple_photos",
                dict(lat=47.9691, lon=-123.4986, country="United States of America", region="Washington", city="Port Angeles",
                     place_label="Hurricane Ridge Trail, Olympic National Park", metadata={"utc_offset_minutes": -420}),
                ["alicia", "hannah", "daniel"], [("topic", "Hiking"), ("place", "Pacific Northwest"), ("topic", "Outdoors")],
                "11.2 km ridge hike with Hannah Kim and Daniel. Crisp cedar air and endless layered peaks.",
                ("#34d399", "#047857", "#1e3a8a"),
            ),
            (
                "demo_photo_abruzzo_hills", "italy-abruzzo-hills",
                "L'Aquila Stone Hilltown — Nonno Marco's Hometown, Abruzzo",
                "2024-04-19T16:40:00+02:00", "Genealogy", "apple_photos",
                dict(lat=42.3498, lon=13.3995, country="Italy", region="Abruzzo", city="L'Aquila",
                     place_label="Piazza del Duomo & Apennine Foothills, L'Aquila", metadata={"utc_offset_minutes": 120}),
                ["alicia", "elena", "daniel", "maya"], [("place", "Italy"), ("topic", "Heritage & DNA"), ("topic", "Family")],
                "Walked the stone alleyways where Grandfather Marco Rossi grew up in the 1930s. Brought Mom and little Maya along.",
                ("#fb923c", "#a16207", "#0f766e"),
            ),
        ]

        for pid, stem, title, dt, dom, plat, loc, pkeys, tags, note, pal in photo_specs:
            orig_p = photos_dir / f"{pid}.jpg"
            thumb_p = cfg.thumbnails_dir / f"{pid}.jpg"
            fsize = _prepare_demo_photo(stem, orig_p, thumb_p, pal)
            add_item(
                item_id=pid,
                source_id="src_photos",
                canonical_path=str(orig_p),
                title=title,
                extension=".jpg",
                mime_type="image/jpeg",
                domain=dom,
                content_type="photo",
                source_platform=plat,
                primary_date=dt,
                primary_date_type="captured",
                file_size=fsize,
                word_count=len(note.split()),
                metadata={"camera": "Fujifilm X-T4", "lens": "XF 23mm f/2", "utc_offset_minutes": loc["metadata"]["utc_offset_minutes"]},
                user_notes=note,
                domain_source="manual",
                chunks=[("Caption & EXIF", f"{title}. {note} Location: {loc['place_label']}, {loc['city']}, {loc['country']}.")],
                tags=tags,
                people_keys=pkeys,
                locations=[loc],
            )

        # Extra seasonal & On-This-Day photos reusing the crisp generated assets so photo walls look abundant
        extra_photos = [
            ("demo_photo_dec24_2019", "napa-vineyard-sunset", "Christmas Eve Candlelight Dinner in Portland", "2019-12-24T19:15:00-08:00", "Personal & Family",
             dict(lat=45.5231, lon=-122.6765, country="United States of America", region="Oregon", city="Portland", place_label="Laurelhurst Family Home, Portland", metadata={"utc_offset_minutes": -480}),
             ["alicia", "daniel", "robert", "elena", "marcus"], [("topic", "Family")], "First holiday season after our Napa wedding. Mom made Nonna Sofia's handmade ravioli."),
            ("demo_photo_dec24_2022", "pacific-coast-trail", "Winter Evergreen Walk with Baby Maya — Discovery Park", "2022-12-24T11:20:00-08:00", "Personal & Family",
             dict(lat=47.6573, lon=-122.4055, country="United States of America", region="Washington", city="Seattle", place_label="Discovery Park Bluff Trail, Seattle", metadata={"utc_offset_minutes": -480}),
             ["alicia", "daniel", "maya"], [("topic", "Family"), ("place", "Pacific Northwest")], "Crisp December morning walk above Puget Sound with 9-month-old Maya bundled in her carrier."),
            ("demo_photo_dec24_2025", "seattle-ferry-skyline", "Winter Solstice Ferry Lights Crossing Elliott Bay", "2025-12-24T16:30:00-08:00", "Travel & Places",
             dict(lat=47.6062, lon=-122.3560, country="United States of America", region="Washington", city="Seattle", place_label="Elliott Bay Ferry Crossing", metadata={"utc_offset_minutes": -480}),
             ["alicia", "daniel", "maya", "sam"], [("place", "Bainbridge Ferry"), ("topic", "Family")], "Taking Maya on her favorite ferry ride across the sound before Christmas Eve dinner."),
            ("demo_photo_kyoto_2018_gion", "kyoto-autumn-temple", "Evening Timber Lanterns in Gion, Kyoto", "2018-10-19T18:05:00+09:00", "Travel & Places",
             dict(lat=35.0037, lon=135.7786, country="Japan", region="Kyoto", city="Kyoto", place_label="Hanamikoji Street, Gion", metadata={"utc_offset_minutes": 540}),
             ["alicia", "carlos"], [("place", "Japan"), ("topic", "Architecture")], "Studying warm cedar screens and rainwater chains along Gion's pedestrian lanes."),
            ("demo_photo_waterfront_2025", "seattle-ferry-skyline", "Seattle Waterfront Park Site Survey — Morning Light", "2025-06-12T08:45:00-07:00", "Career",
             dict(lat=47.6075, lon=-122.3401, country="United States of America", region="Washington", city="Seattle", place_label="Pier 62 Waterfront Promenade, Seattle", metadata={"utc_offset_minutes": -420}),
             ["alicia", "priya", "liam"], [("event", "Waterfront Park"), ("topic", "Architecture")], "Field walk with Priya and Liam reviewing native intertidal plantings and boardwalk sightlines."),
            ("demo_photo_rome_2024", "italy-abruzzo-hills", "Roman Travertine Courtyard Sketch, Trastevere", "2024-04-17T14:20:00+02:00", "Travel & Places",
             dict(lat=41.8897, lon=12.4694, country="Italy", region="Lazio", city="Rome", place_label="Piazza di Santa Maria in Trastevere", metadata={"utc_offset_minutes": 120}),
             ["alicia", "daniel", "elena"], [("place", "Italy"), ("topic", "Architecture")], "Afternoon espresso and fountain measurements before driving east to Abruzzo."),
            ("demo_photo_porto_2022", "lisbon-tram-coast", "Douro River Terraces & Azulejo Tiles, Porto", "2022-05-17T17:10:00+01:00", "Travel & Places",
             dict(lat=41.1406, lon=-8.6130, country="Portugal", region="Porto", city="Porto", place_label="Ribeira Waterfront, Porto", metadata={"utc_offset_minutes": 60}),
             ["alicia", "daniel"], [("place", "Portugal"), ("topic", "Travel")], "Golden hour along the Ribeira promenade after touring the Casa da Musica."),
            ("demo_photo_sf_2010", "pacific-coast-trail", "Marin Headlands Mist — Grad School Field Studio", "2010-05-14T15:30:00-07:00", "Knowledge",
             dict(lat=37.8270, lon=-122.4995, country="United States of America", region="California", city="Sausalito", place_label="Marin Headlands Trail", metadata={"utc_offset_minutes": -420}),
             ["alicia", "sam"], [("topic", "Architecture"), ("topic", "Hiking")], "24th birthday studio site walk overlooking the Golden Gate with Sam."),
        ]
        for pid, stem, title, dt, dom, loc, pkeys, tags, note in extra_photos:
            orig_p = photos_dir / f"{pid}.jpg"
            thumb_p = cfg.thumbnails_dir / f"{pid}.jpg"
            fsize = _prepare_demo_photo(stem, orig_p, thumb_p, ("#0f766e", "#1d4ed8", "#1e293b"))
            add_item(
                item_id=pid,
                source_id="src_photos",
                canonical_path=str(orig_p),
                title=title,
                extension=".jpg",
                mime_type="image/jpeg",
                domain=dom,
                content_type="photo",
                source_platform="apple_photos",
                primary_date=dt,
                primary_date_type="captured",
                file_size=fsize,
                word_count=len(note.split()),
                metadata={"camera": "Fujifilm X-T4", "utc_offset_minutes": loc["metadata"]["utc_offset_minutes"]},
                user_notes=note,
                chunks=[("Caption & EXIF", f"{title}. {note}")],
                tags=tags,
                people_keys=pkeys,
                locations=[loc],
            )

        # 6. Signature July 16, 2016 Bainbridge Ferry Day — SMS + Google Timeline GPS Track + Social Post!
        sms_ferry = chats_dir / "SMS_Sam_Rivera_2016-07.txt"
        sms_ferry_text = (
            "[2016-07-16 09:12] Sam Rivera: Meet you by the ferry! Grabbing two oat cortados at the Colman Dock stand.\n"
            "[2016-07-16 09:14] Alicia Smith: Perfect — just walking down Madison St now. Bringing the Fujifilm and my sketchbook.\n"
            "[2016-07-16 09:38] Sam Rivera: Boarding upper deck starboard side, killer view of the skyline today.\n"
            "[2016-07-16 10:19] Alicia Smith: Just got the best shot of downtown and Mount Rainier from the railing!\n"
            "[2016-07-16 12:25] Sam Rivera: Harbour Public House has a patio table overlooking the marina — worth the wait.\n"
            "[2016-07-16 15:40] Alicia Smith: Thanks for the best Saturday on Bainbridge. Let's do Hurricane Ridge next summer!\n"
        )
        sms_ferry.write_text(sms_ferry_text, encoding="utf-8")
        add_item(
            item_id="demo_sms_sam_ferry_2016",
            source_id="src_chats",
            canonical_path=str(sms_ferry),
            title="SMS Thread with Sam Rivera — Bainbridge Ferry Saturday",
            extension=".txt",
            mime_type="text/plain",
            domain="Communication",
            content_type="sms_log",
            source_platform="google_voice",
            primary_date="2016-07-16T09:12:00-07:00",
            primary_date_type="created",
            word_count=len(sms_ferry_text.split()),
            metadata={"owner_name": "Alicia Smith", "participants": ["Alicia Smith", "Sam Rivera"]},
            chunks=[("2016-07-16 Messages", sms_ferry_text)],
            tags=[("place", "Bainbridge Ferry"), ("place", "Pacific Northwest")],
            people_keys=["alicia", "sam"],
        )

        # Voicemail with playable WAV audio (Wedding congrats from Dad & Mom!)
        vm_wav = audio_dir / "voicemail_napa_congrats.wav"
        vm_size = _create_demo_voicemail_wav(vm_wav)
        vm_txt = audio_dir / "voicemail_napa_congrats.txt"
        vm_transcript = (
            "Voicemail from Robert Smith & Elena Rossi-Smith (Oct 13, 2019 · 08:42 AM):\n"
            "\"Hey Alicia and Daniel! Mom and I are still smiling from last night under the vineyard lights. "
            "Seeing both families together in Napa meant the world to us. Have an amazing breakfast before "
            "your drive up the coast — love you both so much!\""
        )
        vm_txt.write_text(vm_transcript, encoding="utf-8")
        add_item(
            item_id="demo_voicemail_parents_wedding",
            source_id="src_chats",
            canonical_path=str(vm_wav),
            title="Voicemail from Robert & Elena — Morning After the Wedding",
            extension=".wav",
            mime_type="audio/wav",
            domain="Personal & Family",
            content_type="voicemail",
            source_platform="google_voice",
            primary_date="2019-10-13T08:42:00-07:00",
            primary_date_type="created",
            file_size=vm_size,
            word_count=len(vm_transcript.split()),
            duration_seconds=3.0,
            metadata={"paired_audio_file": str(vm_wav), "caller": "Robert Smith"},
            chunks=[("00:00–00:03 Transcript", vm_transcript)],
            tags=[("event", "Napa Wedding"), ("topic", "Family")],
            people_keys=["alicia", "daniel", "robert", "elena"],
        )

        # Call log entry
        add_item(
            item_id="demo_call_log_elena_2024",
            source_id="src_chats",
            canonical_path=str(chats_dir / "Call_Log_Elena_2024-04.txt"),
            title="Phone Call with Elena Rossi-Smith — Planning Abruzzo Heritage Trip",
            extension=".txt",
            mime_type="text/plain",
            domain="Personal & Family",
            content_type="call_log",
            source_platform="google_voice",
            primary_date="2024-03-28T19:15:00-07:00",
            duration_seconds=1840.0,
            word_count=48,
            chunks=[("Call Notes", "30m 40s call with Mom going through Nonno Marco's old L'Aquila street addresses and Aunt Lucia's trattoria recommendations before our April flight to Rome.")],
            tags=[("place", "Italy"), ("topic", "Heritage & DNA"), ("topic", "Family")],
            people_keys=["alicia", "elena", "marco"],
        )

        # Multi-day Slack Channel Log (Cascadia Spatial Studio — Waterfront Park!)
        slack_log = chats_dir / "Slack_waterfront_park_2025.txt"
        slack_text = (
            "[2025-06-11 09:05] Priya Patel: Morning team! City Parks just approved our native kelp & rain-garden terrace concept for Pier 62.\n"
            "[2025-06-11 09:08] Alicia Smith: Huge win!! Liam, did the stormwater retention math clear their engineering review?\n"
            "[2025-06-11 09:14] Liam O'Malley: Cleared with 18% extra surge capacity. Bioswales capture 94% of peak November runoff.\n"
            "[2025-06-11 09:19] Priya Patel: Let's walk the site tomorrow at 8:30 AM before the cruise ships dock so we can shoot sightlines.\n"
            "[2025-06-12 08:52] Alicia Smith: Just wrapped the morning walk at Pier 62 — uploaded the Elliot Bay light photos to the archive.\n"
            "[2025-06-12 10:15] Liam O'Malley: Those cedar bench elevations look awesome against the ferry lane.\n"
            "[2025-06-14 14:30] Priya Patel: Presentation deck is locked for Tuesday's public design commission!\n"
            "[2025-06-14 14:34] Alicia Smith: Couldn't ask for a better crew. Grabbing celebratory coffee in Ballard after?\n"
        )
        slack_log.write_text(slack_text, encoding="utf-8")
        add_item(
            item_id="demo_slack_waterfront_2025",
            source_id="src_chats",
            canonical_path=str(slack_log),
            title="#waterfront-park — Cascadia Spatial Studio (Slack)",
            extension=".txt",
            mime_type="text/plain",
            domain="Career",
            content_type="chat",
            source_platform="slack",
            primary_date="2025-06-11T09:05:00-07:00",
            word_count=len(slack_text.split()),
            metadata={"owner_name": "Alicia Smith", "channel": "#waterfront-park"},
            chunks=[("June 11–14, 2025", slack_text)],
            tags=[("event", "Waterfront Park"), ("organization", "Cascadia Spatial Studio"), ("topic", "Architecture")],
            people_keys=["alicia", "priya", "liam"],
        )

        # Classic IRC Chat Log (Grad School & Travel friends)
        irc_log = chats_dir / "IRC_design_friends_2018.txt"
        irc_text = (
            "[2018-10-17 21:14] sam_r: how is kyoto treating you?! saw the maple photos from higashiyama\n"
            "[2018-10-17 21:16] alicia: surreal. met Carlos Mendez at the wooden joinery workshop and we walked 19,000 steps today\n"
            "[2018-10-17 21:18] sam_r: classic alicia — turning vacation into an architectural field study\n"
            "[2018-10-17 21:20] alicia: guilty! bringing back a matchbook and hojicha tea for our next bainbridge ferry day\n"
            "[2018-10-18 22:05] alicia: Kiyomizu-dera at golden hour today might be my favorite photograph I've ever taken.\n"
            "[2018-10-18 22:07] sam_r: save a high-res print for the studio wall!\n"
        )
        irc_log.write_text(irc_text, encoding="utf-8")
        add_item(
            item_id="demo_irc_kyoto_2018",
            source_id="src_chats",
            canonical_path=str(irc_log),
            title="#design-crew IRC Log — Kyoto Autumn Trip",
            extension=".txt",
            mime_type="text/plain",
            domain="Communication",
            content_type="chat",
            source_platform="irc",
            primary_date="2018-10-17T21:14:00+09:00",
            word_count=len(irc_text.split()),
            metadata={"owner_nick": "alicia", "channel": "#design-crew"},
            chunks=[("Oct 17–18, 2018", irc_text)],
            tags=[("place", "Japan"), ("topic", "Travel"), ("topic", "Photography")],
            people_keys=["alicia", "sam", "carlos"],
        )

        # Multi-day SMS with Daniel Park (Family & Maya milestones)
        sms_daniel = chats_dir / "SMS_Daniel_Park_2022_2026.txt"
        sms_daniel_text = (
            "[2022-03-22 06:14] Daniel Park: She's here!! Maya Smith-Park, 7 lbs 9 oz, already wide-eyed looking around the room.\n"
            "[2022-03-22 09:30] Alicia Smith: Still can't believe she's ours. Mom and Dad are already driving up I-5 from Portland.\n"
            "[2023-07-22 12:15] Daniel Park: Just met Hannah at the Hurricane Ridge visitor lot — hot soup is ready in the thermos!\n"
            "[2024-04-19 18:10] Alicia Smith: Found the stone fountain in L'Aquila that Nonno Marco used to describe. Mom got teary-eyed.\n"
            "[2026-03-22 08:05] Daniel Park: Happy 4th birthday to Maya! Blueberry pancakes are on the griddle.\n"
            "[2026-12-24 08:40] Alicia Smith: Packing the camera and wool mittens — ready for our Christmas Eve Ballard ferry run!\n"
        )
        sms_daniel.write_text(sms_daniel_text, encoding="utf-8")
        add_item(
            item_id="demo_sms_daniel_family",
            source_id="src_chats",
            canonical_path=str(sms_daniel),
            title="Messages with Daniel Park — Family Milestones (2022–2026)",
            extension=".txt",
            mime_type="text/plain",
            domain="Personal & Family",
            content_type="sms_log",
            source_platform="google_voice",
            primary_date="2026-03-22T08:05:00-07:00",
            word_count=len(sms_daniel_text.split()),
            metadata={"owner_name": "Alicia Smith"},
            chunks=[("2022–2026 Highlights", sms_daniel_text)],
            tags=[("topic", "Family"), ("place", "Pacific Northwest")],
            people_keys=["alicia", "daniel", "maya", "hannah"],
        )

        # Duplicate Sam R. chat item (gives Sam R. duplicate suggestion a real linked item!)
        add_item(
            item_id="demo_irc_sam_dup_2015",
            source_id="src_chats",
            canonical_path=str(chats_dir / "IRC_seattle_2015.txt"),
            title="#pnw-arch IRC — Weekend Coffee Meetup",
            extension=".txt",
            mime_type="text/plain",
            domain="Communication",
            content_type="chat",
            source_platform="irc",
            primary_date="2015-09-12T10:00:00-07:00",
            word_count=32,
            metadata={"owner_nick": "alicia"},
            chunks=[("2015-09-12", "[2015-09-12 10:00] Sam R.: Heading to Victrola Coffee on Pike if you want to sketch transit plazas!\n[2015-09-12 10:04] alicia: On my way!")],
            tags=[("topic", "Architecture"), ("place", "Pacific Northwest")],
            people_keys=["alicia", "sam_dup"],
        )

        # 7. Emails (Outlook & Gmail)
        emails_spec = [
            (
                "demo_email_kyoto_carlos", "gmail", "Travel & Places", "2018-10-08T14:22:00-07:00",
                "Re: Kyoto Timber Joinery Walk & Autumn Itinerary",
                "From: Carlos Mendez <carlos.mendez@example.com>\nTo: Alicia Smith <alicia.smith@example.com>\nDate: Mon, 8 Oct 2018 14:22:00 -0700\nSubject: Re: Kyoto Timber Joinery Walk & Autumn Itinerary\n\n"
                "Hi Alicia,\n\nExcited you're flying into Tokyo on the 12th! Once you take the Shinkansen to Kyoto on Oct 16, "
                "let's meet outside Kiyomizu-dera at 3pm for golden hour. The maple foliage in Higashiyama is peaking early this year. "
                "I also booked us two seats at the cedar joinery studio near Gion.\n\nSee you in Japan!\nCarlos",
                ["alicia", "carlos"], [("place", "Japan"), ("topic", "Architecture"), ("topic", "Travel")],
            ),
            (
                "demo_email_napa_venue", "gmail", "Personal & Family", "2019-09-18T11:05:00-07:00",
                "Final Timeline & String Light Layout — Oct 12 Napa Wedding",
                "From: Alicia Smith <alicia.smith@example.com>\nTo: Daniel Park <daniel.park@example.com>, Elena Rossi-Smith <elena.rossi@example.com>\nDate: Wed, 18 Sep 2019 11:05:00 -0700\nSubject: Final Timeline & String Light Layout — Oct 12 Napa Wedding\n\n"
                "Hi everyone,\n\nAttached is our site plan for the Meadowood vineyard terrace on October 12. "
                "Ceremony at 4:30 PM under the oaks, farm-table dinner under the string lights at 6:15 PM, and Marcus's toast at 7:30 PM. "
                "Sam Rivera is bringing his medium-format camera for golden hour portraits!\n\nLove,\nAlicia",
                ["alicia", "daniel", "elena", "marcus", "sam"], [("event", "Napa Wedding"), ("topic", "Family")],
            ),
            (
                "demo_email_studio_launch", "outlook", "Career", "2021-01-14T09:30:00-08:00",
                "Cascadia Spatial Studio — Incorporation & First Seattle Parks RFP",
                "From: Priya Patel <priya@cascadiaspatial.example>\nTo: Alicia Smith <alicia.smith@example.com>\nDate: Thu, 14 Jan 2021 09:30:00 -0800\nSubject: Cascadia Spatial Studio — Incorporation & First Seattle Parks RFP\n\n"
                "Alicia,\n\nWe are officially incorporated! Our Ballard coworking drafting loft keys arrive Monday, "
                "and Seattle Parks just shortlisted us for the Waterfront Promenade native bioswale pilot.\n\nHere's to building our own studio!\nPriya",
                ["alicia", "priya"], [("organization", "Cascadia Spatial Studio"), ("event", "Waterfront Park"), ("topic", "Architecture")],
            ),
            (
                "demo_email_lisbon_carlos", "gmail", "Travel & Places", "2022-04-28T16:45:00-07:00",
                "Lisbon & Porto Architectural Walks — May 2022",
                "From: Carlos Mendez <carlos.mendez@example.com>\nTo: Alicia Smith <alicia.smith@example.com>, Daniel Park <daniel.park@example.com>\nDate: Thu, 28 Apr 2022 16:45:00 -0700\nSubject: Lisbon & Porto Architectural Walks — May 2022\n\n"
                "Happy early birthday Alicia! I mapped out a slow morning route starting at Miradouro de Santa Luzia "
                "along the Tram 28 cobblestones down to the Tagus riverfront, plus a train ride north to Porto's Ribeira terraces.\n\nWarmly,\nCarlos",
                ["alicia", "daniel", "carlos"], [("place", "Portugal"), ("topic", "Architecture"), ("topic", "Travel")],
            ),
            (
                "demo_email_abruzzo_mom", "gmail", "Genealogy", "2024-04-02T20:10:00-07:00",
                "Nonno Marco's Birth Record & L'Aquila Notes for Our Italy Trip",
                "From: Elena Rossi-Smith <elena.rossi@example.com>\nTo: Alicia Smith <alicia.smith@example.com>, Marcus Smith <marcus.smith@example.com>\nDate: Tue, 2 Apr 2024 20:10:00 -0700\nSubject: Nonno Marco's Birth Record & L'Aquila Notes for Our Italy Trip\n\n"
                "Alicia,\n\nI found Papa's 1931 birth certificate copy from L'Aquila (Abruzzo) and his father Giovanni's olive grove notes. "
                "It also matches your 23andMe Abruzzo recent ancestor region! Let's visit Piazza del Duomo and Trattoria Gran Sasso on April 19.\n\nLove, Mom",
                ["alicia", "elena", "marcus", "marco"], [("place", "Italy"), ("topic", "Heritage & DNA"), ("topic", "Family")],
            ),
            (
                "demo_email_annual_labs", "outlook", "Health", "2026-09-16T10:12:00-07:00",
                "2026 Annual Lab Results — Great Improvement Across the Board",
                "From: Dr. Rachel Nguyen <rnguyen@pacificmed.example>\nTo: Alicia Smith <alicia.smith@example.com>\nDate: Wed, 16 Sep 2026 10:12:00 -0700\nSubject: 2026 Annual Lab Results — Great Improvement Across the Board\n\n"
                "Hi Alicia,\n\nYour September panel is back and looks fantastic: LDL is down to 86 mg/dL (from 118 in 2021), "
                "HDL climbed to 71 mg/dL, Vitamin D is steady at 51 ng/mL, and HbA1c is 5.1%. "
                "Keep up the trail running and Vitamin D3 through winter!\n\nBest,\nDr. Rachel Nguyen, MD",
                ["alicia", "dr_nguyen"], [("topic", "Health & Wellness")],
            ),
        ]
        for eid, plat, dom, dt, subj, body, pkeys, tags in emails_spec:
            ep = docs_dir / f"{eid}.eml"
            ep.write_text(body, encoding="utf-8")
            add_item(
                item_id=eid,
                source_id="src_email",
                canonical_path=str(ep),
                title=subj,
                extension=".eml",
                mime_type="message/rfc822",
                domain=dom,
                content_type="email",
                source_platform=plat,
                primary_date=dt,
                word_count=len(body.split()),
                chunks=[("Email Body", body)],
                tags=tags,
                people_keys=pkeys,
            )

        # 8. Journals, WordPress Essays, Social Posts, Bookmarks, Studio Docs (rich multi-year spread 2008–2026!)
        writings_spec = [
            (
                "demo_journal_sf_2008", "src_studio", "Knowledge", "journal", "local_file", "2008-11-04T22:10:00-08:00",
                "Grad School Studio Journal — Designing Resilient Waterfronts",
                "Spent six hours in the studio pinning up tidal marsh sections for San Francisco Bay. "
                "Grandpa Arthur mailed me one of his 1960s railroad ink compasses from Portland with a note: "
                "'Good lines respect the land they cross.' Sam Rivera and I celebrated finishing midterms with burritos in the Mission.",
                ["alicia", "arthur", "sam"], [("topic", "Architecture"), ("topic", "Family")],
                dict(lat=37.7749, lon=-122.4194, country="United States of America", region="California", city="San Francisco", place_label="Mission District Studio, San Francisco", metadata={"utc_offset_minutes": -480}),
            ),
            (
                "demo_blog_bainbridge_2016", "src_studio", "Creative & Publishing", "social_post", "wordpress", "2016-07-18T19:30:00-07:00",
                "Notes from the Bainbridge Ferry: How Water Shapes Seattle's Urban Edge",
                "Last Saturday Sam Rivera and I caught the 9:45 AM ferry out of Colman Dock. "
                "Standing on the upper deck watching the downtown skyline recede against Mount Rainier reminded me why I moved north: "
                "a city feels completely different when public transit glides across salt water.",
                ["alicia", "sam"], [("place", "Bainbridge Ferry"), ("topic", "Architecture"), ("place", "Pacific Northwest")],
                dict(lat=47.6262, lon=-122.5212, country="United States of America", region="Washington", city="Bainbridge Island", place_label="Bainbridge Island Ferry Terminal", metadata={"utc_offset_minutes": -420}),
            ),
            (
                "demo_ig_kyoto_2018", "src_photos", "Social Media", "social_post", "instagram", "2018-10-18T19:00:00+09:00",
                "Instagram — Autumn Maples & Cedar Joinery in Kyoto",
                "Crimson maples framing centuries-old mortise-and-tenon beams at Kiyomizu-dera. "
                "19,000 steps through Higashiyama with @carlos_arch and zero regrets. #kyoto #architecture #japan",
                ["alicia", "carlos"], [("place", "Japan"), ("topic", "Architecture"), ("topic", "Photography")],
                dict(lat=34.9949, lon=135.7850, country="Japan", region="Kyoto", city="Kyoto", place_label="Kiyomizu-dera, Kyoto", metadata={"utc_offset_minutes": 540}),
            ),
            (
                "demo_ig_seattleparks_2025", "src_photos", "Social Media", "social_post", "instagram", "2025-06-15T11:20:00-07:00",
                "Instagram — Pier 62 Bioswale Concept Approved with @seattleparks",
                "Thrilled to share our native kelp & rain-garden terrace design for the Seattle Waterfront with @seattleparks "
                "and the Cascadia Spatial Studio team!",
                ["alicia", "priya", "seattleparks"], [("event", "Waterfront Park"), ("organization", "Cascadia Spatial Studio")],
                dict(lat=47.6075, lon=-122.3401, country="United States of America", region="Washington", city="Seattle", place_label="Pier 62, Seattle Waterfront", metadata={"utc_offset_minutes": -420}),
            ),
            (
                "demo_journal_maya_2022", "src_studio", "Personal & Family", "journal", "local_file", "2022-03-25T21:15:00-07:00",
                "Journal — Bringing Maya Home to Ballard",
                "Three days old and sleeping peacefully beside the cedar window seat Daniel built. "
                "Mom and Dad drove up from Portland with fresh daffodils and a framed photo of Nonno Marco and Nonna Sofia.",
                ["alicia", "daniel", "maya", "robert", "elena"], [("topic", "Family"), ("place", "Pacific Northwest")],
                dict(lat=47.6677, lon=-122.3847, country="United States of America", region="Washington", city="Seattle", place_label="Ballard Home, Seattle", metadata={"utc_offset_minutes": -420}),
            ),
            (
                "demo_doc_waterfront_brief", "src_studio", "Career", "document", "local_file", "2025-05-20T15:00:00-07:00",
                "Cascadia Waterfront Park — Ecological Design Brief (2025)",
                "Executive Summary: Cascadia Spatial Studio proposes a 1.4-kilometer terraced shoreline park connecting Colman Dock "
                "to Pier 62 using salvaged Douglas fir seating, intertidal salmon habitat shelves, and permeable basalt pavers. "
                "Lead Architects: Alicia Smith, Priya Patel. Stormwater Engineering: Liam O'Malley.",
                ["alicia", "priya", "liam"], [("event", "Waterfront Park"), ("organization", "Cascadia Spatial Studio"), ("topic", "Architecture"), ("topic", "sketchbook-scan")],
                None,
            ),
            (
                "demo_bookmark_japan_joinery", "src_studio", "Knowledge", "bookmark", "local_file", "2024-11-08T13:10:00-08:00",
                "Bookmark — Traditional Japanese Wood Joinery (Kigumi) Interactive Atlas",
                "Saved reference on nail-free hinoki and cedar joinery tolerances, inspired by our 2018 Kyoto workshop with Carlos Mendez. "
                "URL: https://example.org/kigumi-joinery-atlas",
                ["alicia", "carlos"], [("place", "Japan"), ("topic", "Architecture")],
                None,
            ),
            (
                "demo_note_espresso_2025", "src_studio", "Hobbies & Sports", "note", "local_file", "2025-02-14T08:15:00-08:00",
                "Ballard & Capitol Hill Coffee Roaster Tasting Notes",
                "Favorite morning cortados: Victrola Coffee (Pike St), Lighthouse Roasters (Fremont), and Colman Dock ferry kiosk before catching the 9:45 AM boat to Bainbridge.",
                ["alicia", "daniel", "sam"], [("place", "Pacific Northwest"), ("topic", "espresso-notes")],
                None,
            ),
            (
                "demo_journal_abruzzo_2024", "src_studio", "Genealogy", "journal", "local_file", "2024-04-20T21:40:00+02:00",
                "Travel Journal — Walking Nonno Marco's Streets in L'Aquila",
                "Standing in Piazza del Duomo with Mom, Daniel, and 2-year-old Maya felt like closing a 90-year circle. "
                "The limestone lintels and mountain light matched the exact stories Grandfather Marco used to tell in Boston. "
                "We toasted him over saffron risotto at Trattoria Gran Sasso.",
                ["alicia", "elena", "daniel", "maya", "marco"], [("place", "Italy"), ("topic", "Heritage & DNA"), ("topic", "Family")],
                dict(lat=42.3498, lon=13.3995, country="Italy", region="Abruzzo", city="L'Aquila", place_label="L'Aquila Historic Center, Abruzzo", metadata={"utc_offset_minutes": 120}),
            ),
            (
                "demo_journal_dec24_2026", "src_studio", "Personal & Family", "journal", "local_file", "2026-12-24T07:50:00-08:00",
                "Year-End Reflection — 40 Years in Perspective",
                "Turning 40 this May made me look back across Portland, San Francisco, Seattle, Kyoto, Lisbon, and Abruzzo. "
                "Having our family tree, health labs, studio projects, and 10 years of ferry trips connected in one quiet local archive "
                "makes every chapter feel vivid and close.",
                ["alicia", "daniel", "maya", "robert", "elena"], [("topic", "Family"), ("place", "Pacific Northwest")],
                dict(lat=47.6677, lon=-122.3847, country="United States of America", region="Washington", city="Seattle", place_label="Ballard Home, Seattle", metadata={"utc_offset_minutes": -480}),
            ),
        ]
        for wid, sid, dom, ctype, plat, dt, title, text, pkeys, tags, loc in writings_spec:
            wp = docs_dir / f"{wid}.md"
            wp.write_text(f"# {title}\n\n{text}\n", encoding="utf-8")
            add_item(
                item_id=wid,
                source_id=sid,
                canonical_path=str(wp),
                title=title,
                extension=".md",
                mime_type="text/markdown",
                domain=dom,
                content_type=ctype,
                source_platform=plat,
                primary_date=dt,
                word_count=len(text.split()),
                chunks=[("Full Text", text)],
                tags=tags,
                people_keys=pkeys,
                locations=[loc] if loc else [],
            )

        # 9. Google Timeline Location History Items + Multi-City Visits & GPS Tracks (powers MapPage, Trips, Local Time Gradients!)
        tl_dir = docs_dir / "GoogleTimeline"
        tl_dir.mkdir(parents=True, exist_ok=True)
        tl_specs = [
            (
                "demo_timeline_bainbridge_2016",
                "Google Timeline — Bainbridge Island Ferry Saturday (Jul 16, 2016)",
                "2016-07-16T09:15:00-07:00",
                [
                    dict(lat=47.6026, lon=-122.3393, country="United States of America", region="Washington", city="Seattle",
                         place_label="Colman Dock — Seattle Ferry Terminal", visited_at="2016-07-16T09:15:00-07:00",
                         visited_end_at="2016-07-16T09:42:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                    dict(lat=47.6231, lon=-122.5105, country="United States of America", region="Washington", city="Bainbridge Island",
                         place_label="Bainbridge Island Ferry Terminal", visited_at="2016-07-16T09:45:00-07:00",
                         visited_end_at="2016-07-16T10:30:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                    dict(lat=47.6248, lon=-122.5186, country="United States of America", region="Washington", city="Bainbridge Island",
                         place_label="Harbour Public House, Winslow", visited_at="2016-07-16T12:15:00-07:00",
                         visited_end_at="2016-07-16T13:55:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                    dict(lat=47.6695, lon=-122.5364, country="United States of America", region="Washington", city="Bainbridge Island",
                         place_label="Bloedel Reserve Gardens", visited_at="2016-07-16T14:20:00-07:00",
                         visited_end_at="2016-07-16T16:10:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                ],
                [
                    (47.6026, -122.3393, "2016-07-16T09:40:00-07:00"),
                    (47.6085, -122.3780, "2016-07-16T09:55:00-07:00"),
                    (47.6142, -122.4185, "2016-07-16T10:18:00-07:00"),
                    (47.6195, -122.4680, "2016-07-16T10:28:00-07:00"),
                    (47.6231, -122.5105, "2016-07-16T10:35:00-07:00"),
                    (47.6248, -122.5186, "2016-07-16T12:15:00-07:00"),
                    (47.6695, -122.5364, "2016-07-16T14:20:00-07:00"),
                ],
                ["alicia", "sam"], [("place", "Bainbridge Ferry"), ("place", "Pacific Northwest")],
            ),
            (
                "demo_timeline_japan_2018",
                "Google Timeline — Tokyo & Kyoto Autumn Design Trip (Oct 2018)",
                "2018-10-13T10:00:00+09:00",
                [
                    dict(lat=35.6595, lon=139.7004, country="Japan", region="Tokyo", city="Tokyo",
                         place_label="Shibuya Crossing & Meiji Jingu", visited_at="2018-10-13T10:00:00+09:00",
                         visited_end_at="2018-10-13T15:30:00+09:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 540}),
                    dict(lat=35.6263, lon=139.7751, country="Japan", region="Tokyo", city="Tokyo",
                         place_label="Odaiba Waterfront & Architecture Pavilion", visited_at="2018-10-14T13:15:00+09:00",
                         visited_end_at="2018-10-14T17:00:00+09:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 540}),
                    dict(lat=35.0168, lon=135.6713, country="Japan", region="Kyoto", city="Kyoto",
                         place_label="Arashiyama Bamboo Grove", visited_at="2018-10-17T08:30:00+09:00",
                         visited_end_at="2018-10-17T11:45:00+09:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 540}),
                    dict(lat=34.9949, lon=135.7850, country="Japan", region="Kyoto", city="Kyoto",
                         place_label="Kiyomizu-dera Temple, Higashiyama", visited_at="2018-10-18T14:40:00+09:00",
                         visited_end_at="2018-10-18T17:10:00+09:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 540}),
                    dict(lat=35.0037, lon=135.7786, country="Japan", region="Kyoto", city="Kyoto",
                         place_label="Hanamikoji Street, Gion", visited_at="2018-10-18T17:50:00+09:00",
                         visited_end_at="2018-10-18T20:45:00+09:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 540}),
                ],
                [
                    (35.0168, 135.6713, "2018-10-18T09:15:00+09:00"),
                    (35.0116, 135.7300, "2018-10-18T11:30:00+09:00"),
                    (35.0037, 135.7786, "2018-10-18T13:45:00+09:00"),
                    (34.9949, 135.7850, "2018-10-18T15:40:00+09:00"),
                    (35.0037, 135.7786, "2018-10-18T18:10:00+09:00"),
                ],
                ["alicia", "carlos"], [("place", "Japan"), ("topic", "Travel")],
            ),
            (
                "demo_timeline_napa_2019",
                "Google Timeline — Napa Valley Wedding Weekend (Oct 2019)",
                "2019-10-11T14:00:00-07:00",
                [
                    dict(lat=38.2975, lon=-122.2869, country="United States of America", region="California", city="Napa",
                         place_label="Oxbow Public Market, Napa", visited_at="2019-10-11T14:00:00-07:00",
                         visited_end_at="2019-10-11T16:15:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                    dict(lat=38.5025, lon=-122.4694, country="United States of America", region="California", city="St. Helena",
                         place_label="Meadowood Vineyard Terrace", visited_at="2019-10-12T15:00:00-07:00",
                         visited_end_at="2019-10-12T23:10:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                    dict(lat=38.5788, lon=-122.5797, country="United States of America", region="California", city="Calistoga",
                         place_label="Calistoga Hot Springs Morning Brunch", visited_at="2019-10-13T10:30:00-07:00",
                         visited_end_at="2019-10-13T13:00:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                ],
                [
                    (38.2975, -122.2869, "2019-10-12T13:30:00-07:00"),
                    (38.4021, -122.3610, "2019-10-12T14:15:00-07:00"),
                    (38.5025, -122.4694, "2019-10-12T15:00:00-07:00"),
                ],
                ["alicia", "daniel", "robert", "elena", "marcus"], [("event", "Napa Wedding"), ("topic", "Family")],
            ),
            (
                "demo_timeline_portugal_2022",
                "Google Timeline — Lisbon & Porto Architecture Trip (May 2022)",
                "2022-05-12T10:00:00+01:00",
                [
                    dict(lat=38.7117, lon=-9.1303, country="Portugal", region="Lisbon", city="Lisbon",
                         place_label="Miradouro de Santa Luzia, Alfama", visited_at="2022-05-14T10:30:00+01:00",
                         visited_end_at="2022-05-14T13:15:00+01:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 60}),
                    dict(lat=38.6916, lon=-9.2160, country="Portugal", region="Lisbon", city="Lisbon",
                         place_label="MAAT Museum & Belém Waterfront", visited_at="2022-05-14T15:00:00+01:00",
                         visited_end_at="2022-05-14T18:20:00+01:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 60}),
                    dict(lat=41.1406, lon=-8.6130, country="Portugal", region="Porto", city="Porto",
                         place_label="Ribeira & Dom Luís I Bridge, Porto", visited_at="2022-05-17T15:30:00+01:00",
                         visited_end_at="2022-05-17T20:15:00+01:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 60}),
                ],
                [
                    (38.7117, -9.1303, "2022-05-14T10:30:00+01:00"),
                    (38.7075, -9.1365, "2022-05-14T13:30:00+01:00"),
                    (38.6960, -9.1940, "2022-05-14T14:40:00+01:00"),
                    (38.6916, -9.2160, "2022-05-14T15:10:00+01:00"),
                ],
                ["alicia", "daniel", "carlos"], [("place", "Portugal"), ("topic", "Travel")],
            ),
            (
                "demo_timeline_olympic_2023",
                "Google Timeline — Olympic Peninsula & Hurricane Ridge (Jul 2023)",
                "2023-07-21T16:00:00-07:00",
                [
                    dict(lat=48.1181, lon=-123.4307, country="United States of America", region="Washington", city="Port Angeles",
                         place_label="Port Angeles Harbor", visited_at="2023-07-21T16:30:00-07:00",
                         visited_end_at="2023-07-21T19:45:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                    dict(lat=47.9691, lon=-123.4986, country="United States of America", region="Washington", city="Port Angeles",
                         place_label="Hurricane Ridge Trailhead", visited_at="2023-07-22T08:15:00-07:00",
                         visited_end_at="2023-07-22T12:15:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                    dict(lat=48.0596, lon=-123.8065, country="United States of America", region="Washington", city="Port Angeles",
                         place_label="Lake Crescent Lodge", visited_at="2023-07-22T13:30:00-07:00",
                         visited_end_at="2023-07-22T16:00:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                ],
                [
                    (48.1181, -123.4307, "2023-07-22T07:30:00-07:00"),
                    (47.9691, -123.4986, "2023-07-22T08:20:00-07:00"),
                    (47.9510, -123.4710, "2023-07-22T10:05:00-07:00"),
                    (47.9691, -123.4986, "2023-07-22T11:45:00-07:00"),
                    (48.0596, -123.8065, "2023-07-22T13:30:00-07:00"),
                ],
                ["alicia", "daniel", "hannah"], [("topic", "Hiking"), ("place", "Pacific Northwest")],
            ),
            (
                "demo_timeline_italy_2024",
                "Google Timeline — Rome & Abruzzo Heritage Trip (Apr 2024)",
                "2024-04-17T10:00:00+02:00",
                [
                    dict(lat=41.8897, lon=12.4694, country="Italy", region="Lazio", city="Rome",
                         place_label="Trastevere, Rome", visited_at="2024-04-17T11:30:00+02:00",
                         visited_end_at="2024-04-17T18:00:00+02:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 120}),
                    dict(lat=41.8902, lon=12.4922, country="Italy", region="Lazio", city="Rome",
                         place_label="Colosseum & Roman Forum", visited_at="2024-04-18T09:30:00+02:00",
                         visited_end_at="2024-04-18T13:45:00+02:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 120}),
                    dict(lat=42.3498, lon=13.3995, country="Italy", region="Abruzzo", city="L'Aquila",
                         place_label="Piazza del Duomo, L'Aquila", visited_at="2024-04-19T14:30:00+02:00",
                         visited_end_at="2024-04-19T21:15:00+02:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 120}),
                    dict(lat=42.4446, lon=13.5594, country="Italy", region="Abruzzo", city="L'Aquila",
                         place_label="Campo Imperatore, Gran Sasso", visited_at="2024-04-20T10:30:00+02:00",
                         visited_end_at="2024-04-20T14:20:00+02:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": 120}),
                ],
                [
                    (41.8902, 12.4922, "2024-04-19T11:00:00+02:00"),
                    (42.0920, 12.9150, "2024-04-19T12:40:00+02:00"),
                    (42.3498, 13.3995, "2024-04-19T14:30:00+02:00"),
                    (42.4446, 13.5594, "2024-04-20T10:30:00+02:00"),
                ],
                ["alicia", "daniel", "elena", "maya"], [("place", "Italy"), ("topic", "Heritage & DNA")],
            ),
            (
                "demo_timeline_seattle_2025",
                "Google Timeline — Seattle & Austin Family Visits (2025)",
                "2025-06-12T08:30:00-07:00",
                [
                    dict(lat=47.6677, lon=-122.3847, country="United States of America", region="Washington", city="Seattle",
                         place_label="Cascadia Spatial Studio, Ballard", visited_at="2025-06-12T08:00:00-07:00",
                         visited_end_at="2025-06-12T08:20:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                    dict(lat=47.6075, lon=-122.3401, country="United States of America", region="Washington", city="Seattle",
                         place_label="Pier 62 Waterfront Promenade", visited_at="2025-06-12T08:40:00-07:00",
                         visited_end_at="2025-06-12T10:50:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                    dict(lat=30.2672, lon=-97.7431, country="United States of America", region="Texas", city="Austin",
                         place_label="Lady Bird Lake Trail (Visiting Marcus & Claire)", visited_at="2025-11-26T09:30:00-06:00",
                         visited_end_at="2025-11-26T12:15:00-06:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -360}),
                    dict(lat=49.2827, lon=-123.1207, country="Canada", region="British Columbia", city="Vancouver",
                         place_label="Stanley Park Seawall (Visiting Uncle Thomas)", visited_at="2025-08-16T11:00:00-07:00",
                         visited_end_at="2025-08-16T15:30:00-07:00", source="google_timeline", kind="visit", metadata={"utc_offset_minutes": -420}),
                ],
                [
                    (47.6677, -122.3847, "2025-06-12T08:20:00-07:00"),
                    (47.6380, -122.3620, "2025-06-12T08:30:00-07:00"),
                    (47.6075, -122.3401, "2025-06-12T08:40:00-07:00"),
                ],
                ["alicia", "priya", "marcus", "claire"], [("place", "Pacific Northwest"), ("topic", "Travel")],
            ),
        ]
        for tid, title, dt, locs, tpts, pkeys, tags in tl_specs:
            tp = tl_dir / f"{tid}.json"
            tp.write_text(json.dumps({"title": title, "visits": len(locs)}, indent=2), encoding="utf-8")
            places_summary = ", ".join(l["place_label"] for l in locs)
            add_item(
                item_id=tid,
                source_id="src_timeline",
                canonical_path=str(tp),
                title=title,
                extension=".json",
                mime_type="application/json",
                domain="Travel & Places",
                content_type="location_history",
                source_platform="google_timeline",
                primary_date=dt,
                word_count=len(places_summary.split()) + 12,
                chunks=[("Visited Places", f"{title}. Places visited: {places_summary}.")],
                tags=tags,
                people_keys=pkeys,
                locations=locs,
                track_points=tpts,
            )

        # 10. Structured Datasets: Genealogy + 23andMe DNA, Finance (2016–2026), Health (2021–2026)
        seed_genealogy_and_dna(
            conn, now=now, demo_files_dir=demo_files_dir, thumbnails_dir=cfg.thumbnails_dir,
            source_id="src_family", people_by_key=people_by_key, add_item_fn=add_item,
        )
        seed_finance(
            conn, demo_files_dir=demo_files_dir, source_id="src_finance", add_item_fn=add_item,
        )
        seed_health(
            conn, demo_files_dir=demo_files_dir, source_id="src_health", add_item_fn=add_item,
        )

        # 11. Classification Rules (4 active rules for Workspace -> Rules)
        rules_spec = [
            ("rule_01", "Route Cascadia Studio docs to Career", 10, {"path_contains": "Studio"}, {"set_domain": "Career", "add_tags": ["architecture"]}),
            ("rule_02", "Tag Pacific Medical & Oura exports as Health", 20, {"path_contains": "Health"}, {"set_domain": "Health", "add_tags": ["health"]}),
            ("rule_03", "Tag 23andMe & GEDCOM files as Genealogy", 30, {"path_contains": "23andMe"}, {"set_domain": "Genealogy", "add_tags": ["heritage"]}),
            ("rule_04", "Route Quicken & Schwab ledgers to Finance", 40, {"path_contains": "Finance"}, {"set_domain": "Finance", "add_tags": ["finance"]}),
        ]
        for rid, rname, prio, conds, acts in rules_spec:
            conn.execute(
                "INSERT INTO classification_rules(id, name, priority, enabled, conditions_json, actions_json, created_at) VALUES (?,?,?,1,?,?,?)",
                (rid, rname, prio, json.dumps(conds), json.dumps(acts), now),
            )

        # 12. Sample Pending AI Suggestions (for Workspace -> Rules -> AI Triage tab)
        conn.execute(
            """
            INSERT INTO ai_suggestions(
                id, item_id, status, suggested_domain, suggested_content_type, suggested_tags_json,
                suggested_date, rationale, model, created_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?)
            """,
            (
                "aisug_01", "demo_note_espresso_2025", "pending", "Travel & Places", "note",
                json.dumps(["Seattle", "Coffee"]),
                "2025-02-14", "Mentions Seattle coffee shops and the Colman Dock ferry kiosk.", "demo-local-llm", now,
            ),
        )

        # 13. Sample Pre-Populated Chat Sessions (with real citations pointing to Alicia's items!)
        conn.execute(
            "INSERT INTO chat_sessions(id, title, provider_id, model, created_at, updated_at) VALUES (?,?,?,?,?,?)",
            ("demo_chat_ferry", "Who was on the Bainbridge ferry in July 2016?", "demo", "Atlas Demo Assistant", now, now),
        )
        ferry_citations = [
            {"item_id": "demo_sms_sam_ferry_2016", "title": "SMS Thread with Sam Rivera — Bainbridge Ferry Saturday", "domain": "Communication", "primary_date": "2016-07-16T09:12:00-07:00", "content_type": "sms_log", "locator": "2016-07-16 Messages", "snippet": "[2016-07-16 09:12] Sam Rivera: Meet you by the ferry! Grabbing two oat cortados at the Colman Dock stand."},
            {"item_id": "demo_timeline_bainbridge_2016", "title": "Google Timeline — Bainbridge Island Ferry Saturday (Jul 16, 2016)", "domain": "Travel & Places", "primary_date": "2016-07-16T09:15:00-07:00", "content_type": "location_history", "locator": "Visited Places", "snippet": "Colman Dock → Bainbridge Island Ferry Terminal (9:45 AM) → Harbour Public House → Bloedel Reserve Gardens."},
            {"item_id": "demo_photo_seattle_ferry", "title": "Seattle Skyline from the Bainbridge Ferry Deck", "domain": "Travel & Places", "primary_date": "2016-07-16T10:18:00-07:00", "content_type": "photo", "locator": "Caption & EXIF", "snippet": "Clear July morning crossing Elliott Bay with Sam Rivera. Mount Rainier faintly visible past the cranes."},
        ]
        conn.execute(
            "INSERT INTO chat_messages(id, session_id, role, content, citations_json, tool_calls_json, created_at) VALUES (?,?,?,?,?,?,?)",
            ("demo_msg_1", "demo_chat_ferry", "user", "Who was on the Bainbridge Island ferry with me on July 16, 2016?", "[]", "[]", now),
        )
        conn.execute(
            "INSERT INTO chat_messages(id, session_id, role, content, citations_json, tool_calls_json, created_at) VALUES (?,?,?,?,?,?,?)",
            (
                "demo_msg_2", "demo_chat_ferry", "assistant",
                "You crossed Puget Sound with **Sam Rivera** on Saturday, **July 16, 2016**:\n\n"
                "- **9:12 AM (SMS)**: Sam texted *\"Meet you by the ferry! Grabbing two oat cortados at the Colman Dock stand.\"* [1]\n"
                "- **9:45 AM (Google Timeline)**: Your location history tracks the crossing from **Colman Dock** to the **Bainbridge Island Ferry Terminal**, followed by lunch at **Harbour Public House** ($54.80) and an afternoon at **Bloedel Reserve Gardens** [2].\n"
                "- **10:18 AM (Photo)**: You captured *Seattle Skyline from the Bainbridge Ferry Deck* on your Fujifilm X-T4 from the upper deck railing [3].\n\n"
                "Click any citation below to inspect the original record right on this page.",
                json.dumps(ferry_citations),
                json.dumps([{"tool": "search_archive", "args": {"date_from": "2016-07-16", "date_to": "2016-07-16"}, "summary": "Found 5 matching records on 2016-07-16"}]),
                now,
            ),
        )

        # 13b. Career Hub demo records for Alicia Smith (100% synthetic)
        career_pos_spec = [
            ("demo_doc_waterfront_brief", "Cascadia Spatial Studio", "cascadia spatial studio", "Co-Founder & Principal Landscape Architect", "founder", "Jan 2021", "", 2021, None, 1, "Seattle, WA", "Co-founded ecological landscape architecture & urban design studio with Priya Patel. Leading waterfront parks, greenways, and public-realm master plans.", "linkedin", "cascadia|cofounder|2021"),
            ("demo_doc_waterfront_brief", "Puget Sound Urban Design", "puget sound urban design", "Senior Landscape Architect", "employee", "Mar 2016", "Dec 2020", 2016, 2020, 0, "Seattle, WA", "Directed civic park renovations, transit plaza greening, and shoreline habitat restoration projects across King County.", "linkedin", "puget|senior|2016"),
            ("demo_doc_waterfront_brief", "Northwest Civic Landscapes", "northwest civic landscapes", "Project Landscape Architect", "employee", "Jun 2012", "Feb 2016", 2012, 2016, 0, "Portland, OR", "Managed site grading, native planting specifications, and community design charrettes for municipal parks.", "linkedin", "northwest|project|2012"),
            ("demo_doc_waterfront_brief", "Greenway Planning Associates", "greenway planning associates", "Landscape Designer", "employee", "Sep 2009", "May 2012", 2009, 2012, 0, "Bellingham, WA", "Prepared CAD construction sets, trail corridor studies, and watershed visual impact assessments.", "resume", "greenway|designer|2009"),
        ]
        conn.executemany(
            """
            INSERT INTO career_positions(
                item_id, company, normalized_company, title, employment_type,
                start_date, end_date, start_year, end_year, is_current,
                location, description, source_platform, dedupe_key
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            career_pos_spec,
        )
        conn.execute(
            """
            INSERT OR REPLACE INTO career_company_links(
                normalized_company, display_company, employment_type,
                equity_pct, entity_type, finance_business_entity, notes, updated_at
            ) VALUES (?,?,?,?,?,?,?,?)
            """,
            (
                "cascadia spatial studio",
                "Cascadia Spatial Studio",
                "founder",
                "50%",
                "LLC (Partnership)",
                "Cascadia Spatial Studio",
                "Co-founded with Priya Patel in January 2021.",
                now,
            ),
        )
        ssa_demo_rows = [
            (2009, 46200, 46200), (2010, 52400, 52400), (2011, 56800, 56800), (2012, 64500, 64500),
            (2013, 71200, 71200), (2014, 76800, 76800), (2015, 83400, 83400), (2016, 94500, 94500),
            (2017, 102000, 102000), (2018, 110500, 110500), (2019, 118800, 118800), (2020, 124200, 124200),
            (2021, 132000, 132000), (2022, 147000, 151800), (2023, 160200, 164500), (2024, 168600, 171200),
            (2025, 174500, 174500),
        ]
        conn.executemany(
            """
            INSERT INTO career_earnings(
                item_id, tax_year, ss_earnings, medicare_earnings,
                source_kind, source_platform
            ) VALUES (?,?,?,?,?,?)
            """,
            [("demo_doc_waterfront_brief", yr, ss, med, "ssa", "ssa") for yr, ss, med in ssa_demo_rows],
        )
        demo_creds = [
            ("demo_doc_waterfront_brief", "education", "Master of Landscape Architecture (MLA)", "University of Washington", "", "2007", "2009", "", "Urban Ecological Design Studio; Puget Sound Estuary Fellowship", "linkedin"),
            ("demo_doc_waterfront_brief", "certification", "LEED AP Neighborhood Development", "U.S. Green Building Council", "", "2015", "", "", "Active credential", "linkedin"),
            ("demo_doc_waterfront_brief", "honor", "ASLA Honor Award — Waterfront Urban Design", "American Society of Landscape Architects", "", "2024", "", "", "Recognized for the Seattle Waterfront terraced shoreline design.", "linkedin"),
            ("demo_doc_waterfront_brief", "skill", "Urban Design", "", "", "", "", "", "", "linkedin"),
            ("demo_doc_waterfront_brief", "skill", "Landscape Architecture", "", "", "", "", "", "", "linkedin"),
            ("demo_doc_waterfront_brief", "skill", "GIS & Spatial Analysis", "", "", "", "", "", "", "linkedin"),
            ("demo_doc_waterfront_brief", "skill", "Ecological Restoration", "", "", "", "", "", "", "linkedin"),
            ("demo_doc_waterfront_brief", "recommendation", "Co-Founder & Senior Landscape Architect", "Cascadia Spatial Studio", "Priya Patel", "2025-03-10", "", "", "Alicia combines ecological rigor with an extraordinary eye for how people actually inhabit public spaces. Building Cascadia Spatial Studio together has been the highlight of my career.", "linkedin"),
        ]
        conn.executemany(
            """
            INSERT INTO career_credentials(
                item_id, kind, title, organization, person_name,
                issued_date, end_date, url, description, source_platform
            ) VALUES (?,?,?,?,?,?,?,?,?,?)
            """,
            demo_creds,
        )

        # 14. Completed Scan Job record so Workspace -> Import shows clean history
        conn.execute(
            "INSERT INTO jobs(id, job_type, status, payload_json, created_at, updated_at) VALUES (?,?,?,?,?,?)",
            ("demo_job_01", "scan", "completed", json.dumps({"source_name": "Alicia Smith Sample Archive", "processed": 42, "indexed": 42}), now, now),
        )

    (target_dir / ".demo_seed_version").write_text(DEMO_SEED_VERSION, encoding="utf-8")
    return target_dir
