"""Structured X / Twitter archive parser with scanner ignore rules, DM spam filtering, and companion media enrichment."""

from __future__ import annotations

import html
import json
import re
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

from lifescribe.extractors.geo import resolve_coordinates
from lifescribe.extractors.social_exports import (
    _chunk_lines,
    _chunk_long_text,
    _extract_hashtags_and_mentions,
    _iso_from_ts,
)
from lifescribe.extractors.text_office import decode_bytes, read_bounded_bytes
from lifescribe.extractors.types import (
    BaseExtractor,
    ExtractedChunk,
    ExtractedDate,
    ExtractedLocation,
    ExtractedSubItem,
    ExtractedTag,
    ExtractionResult,
)

_YTD_PREFIX_RE = re.compile(r"^\s*window\.YTD\.([A-Za-z0-9_]+)\.part\d+\s*=\s*", re.IGNORECASE)
_GRAILBIRD_PREFIX_RE = re.compile(r"^\s*Grailbird\.data\.tweets_[A-Za-z0-9_]+\s*=\s*", re.IGNORECASE)
_TWITTER_EPOCH_MS = 1288834974657
_MIN_TWITTER_SNOWFLAKE = 10**14

# Allow-listed .js data files inside a modern X/Twitter export's data/ directory.
# Companion files (note-tweet.js, article-metadata.js, account.js, lists-created.js,
# lists-member.js, saved-search.js) are folded automatically into their parent extractors.
_TWITTER_ALLOWED_DATA_JS_RE = re.compile(
    r"^(?:tweets(?:-part\d+)?|article|community-tweet|direct-messages(?:-part\d+)?|like(?:-part\d+)?|profile|connected-application)\.js$",
    re.IGNORECASE,
)

_TWITTER_IGNORED_MEDIA_DIRS = frozenset(
    {
        "direct_messages_group_media",
        "grok_chat_media",
        "deleted_tweets_media",
        "moments_media",
        "moments_tweets_media",
    }
)

# Per-export-root cache: {root_str: (signature, context_dict)}
_EXPORT_CONTEXT_CACHE: dict[str, tuple[tuple[tuple[str, int, int], ...], dict[str, Any]]] = {}


def _snowflake_to_iso(raw_id: str | int | None) -> str | None:
    """Decode a post-2010 Twitter Snowflake ID into an ISO-8601 UTC timestamp."""
    if raw_id is None:
        return None
    try:
        val = int(str(raw_id).strip())
    except (ValueError, TypeError):
        return None
    if val < _MIN_TWITTER_SNOWFLAKE:
        return None
    ts_ms = (val >> 22) + _TWITTER_EPOCH_MS
    try:
        dt = datetime.fromtimestamp(ts_ms / 1000.0, tz=UTC).replace(microsecond=0)
        if 2006 <= dt.year <= 2100:
            return dt.isoformat().replace("+00:00", "Z")
    except (OSError, OverflowError, ValueError):
        return None
    return None


def _clean_twitter_date(raw: Any, fallback_id: str | int | None = None) -> str | None:
    """Parse Twitter RFC-2822 or ISO dates, recovering from pre-2006 DB bugs via Snowflake ID."""
    parsed: str | None = None
    if raw is not None:
        if isinstance(raw, (int, float)):
            parsed = _iso_from_ts(raw)
        else:
            s = str(raw).strip()
            if s:
                if re.match(r"^\d{4}-\d{2}-\d{2}", s):
                    parsed = s[:19]
                    if s.endswith("Z") and len(parsed) == 19:
                        parsed += "Z"
                elif re.match(r"^\d{4}$", s):
                    parsed = s
                else:
                    try:
                        dt = parsedate_to_datetime(s)
                        if dt.tzinfo is not None:
                            dt = dt.astimezone(UTC)
                            parsed = dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")
                        else:
                            parsed = dt.replace(microsecond=0).isoformat()
                    except (TypeError, ValueError):
                        parsed = None

    if parsed:
        try:
            year = int(parsed[:4])
            if year >= 2006:
                return parsed
        except ValueError:
            pass

    return _snowflake_to_iso(fallback_id) or parsed


def _load_ytd_json(path: Path, limit: int = 128_000_000) -> Any:
    raw = decode_bytes(read_bounded_bytes(path, limit=limit))
    cleaned = _YTD_PREFIX_RE.sub("", raw, count=1)
    cleaned = _GRAILBIRD_PREFIX_RE.sub("", cleaned, count=1).strip()
    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].strip()
    return json.loads(cleaned)


def _expand_tweet_text(text: str, urls: list[dict[str, Any]] | None) -> str:
    """Unescape HTML entities and replace t.co shortlinks with expanded_url where available."""
    out = text
    for u in urls or []:
        if not isinstance(u, dict):
            continue
        short = str(u.get("url") or "").strip()
        expanded = str(u.get("expanded_url") or u.get("expanded") or "").strip()
        if short and expanded and short in out:
            out = out.replace(short, expanded)
    return html.unescape(out).strip()


def _extract_tweet_gps(tw: dict[str, Any]) -> tuple[float, float] | None:
    """Extract (lat, lon) from tweet geo or coordinates object."""
    geo_obj = tw.get("geo")
    if isinstance(geo_obj, dict) and isinstance(geo_obj.get("coordinates"), list) and len(geo_obj["coordinates"]) == 2:
        try:
            lat, lon = float(geo_obj["coordinates"][0]), float(geo_obj["coordinates"][1])
            if -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0 and (abs(lat) > 1e-6 or abs(lon) > 1e-6):
                return round(lat, 6), round(lon, 6)
        except (TypeError, ValueError):
            pass
    coord_obj = tw.get("coordinates")
    if (
        isinstance(coord_obj, dict)
        and isinstance(coord_obj.get("coordinates"), list)
        and len(coord_obj["coordinates"]) == 2
    ):
        try:
            # GeoJSON Point coordinates are [lon, lat]
            lon, lat = float(coord_obj["coordinates"][0]), float(coord_obj["coordinates"][1])
            if -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0 and (abs(lat) > 1e-6 or abs(lon) > 1e-6):
                return round(lat, 6), round(lon, 6)
        except (TypeError, ValueError):
            pass
    return None


def find_twitter_export_root(path: Path) -> Path | None:
    """Walk up from a file inside a modern X/Twitter export to locate the export root containing data/."""
    try:
        cur = path.resolve().parent
    except OSError:
        cur = path.parent
    for _ in range(7):
        data_dir = cur / "data"
        if data_dir.is_dir() and (
            (data_dir / "manifest.js").is_file()
            or ((data_dir / "tweets.js").is_file() and (cur / "Your archive.html").is_file())
            or ((data_dir / "tweets.js").is_file() and (data_dir / "account.js").is_file())
        ):
            return cur
        if cur.parent == cur:
            break
        cur = cur.parent
    return None


_TRAILING_TCO_RE = re.compile(r"(?:\s+https?://t\.co/[A-Za-z0-9]+)+\s*$")


def _clean_tweet_title(text: str, max_len: int = 72) -> str:
    """Build a clean single-line tweet title without trailing t.co media links or mid-word slices."""
    cleaned = _TRAILING_TCO_RE.sub("", text).strip() or text.strip()
    first_line = next((ln.strip() for ln in cleaned.splitlines() if ln.strip()), cleaned)
    if len(first_line) <= max_len:
        return first_line
    cut = first_line[:max_len].rstrip()
    if " " in cut and len(cut.rsplit(" ", 1)[0]) >= max_len // 2:
        cut = cut.rsplit(" ", 1)[0].rstrip(" ,;:-")
    return f"{cut}…"


def _extract_edit_tweet_ids(tw: dict[str, Any]) -> list[str]:
    """Return ordered editTweetIds from X/Twitter's edit_info payload, if present."""
    ei = tw.get("edit_info")
    if not isinstance(ei, dict):
        return []
    raw_ids: Any = None
    edit_block = ei.get("edit")
    if isinstance(edit_block, dict):
        eci = edit_block.get("editControlInitial")
        if isinstance(eci, dict):
            raw_ids = eci.get("editTweetIds")
    if not raw_ids:
        init_block = ei.get("initial")
        if isinstance(init_block, dict):
            raw_ids = init_block.get("editTweetIds")
    if not isinstance(raw_ids, list):
        return []
    return [str(x).strip() for x in raw_ids if str(x).strip()]


def _find_superseded_edit_ids(tweets: list[dict[str, Any]]) -> set[str]:
    """Identify historical tweet revision IDs superseded by a later edit present in the export."""
    present_ids = {str(tw.get("id_str") or tw.get("id") or "").strip() for tw in tweets}
    present_ids.discard("")
    superseded: set[str] = set()
    for tw in tweets:
        edit_ids = _extract_edit_tweet_ids(tw)
        if len(edit_ids) <= 1:
            continue
        present_in_chain = [eid for eid in edit_ids if eid in present_ids]
        if len(present_in_chain) > 1:
            superseded.update(present_in_chain[:-1])
    return superseded


def _get_export_context(export_root: Path) -> dict[str, Any]:
    """Load and cache shared per-export metadata (owner account, user_id map, RT/DM filters, media context)."""
    root_key = str(export_root.resolve())
    data_dir = export_root / "data"
    watched_names = ("account.js", "tweets.js", "community-tweet.js", "direct-messages.js")
    sig_items: list[tuple[str, int, int]] = []
    for name in watched_names:
        p = data_dir / name
        try:
            st = p.stat()
            sig_items.append((name, int(st.st_size), int(st.st_mtime)))
        except OSError:
            continue
    signature = tuple(sig_items)
    cached = _EXPORT_CONTEXT_CACHE.get(root_key)
    if cached and cached[0] == signature:
        return cached[1]

    owner_id = ""
    owner_username = ""
    owner_display_name = ""
    user_id_map: dict[str, tuple[str, str]] = {}
    non_authored_rt_ids: set[str] = set()
    superseded_edit_ids: set[str] = set()
    seen_tweets_for_edits: list[dict[str, Any]] = []
    participated_dm_msg_ids: set[str] = set()
    tweet_media_context: dict[str, dict[str, Any]] = {}
    dm_media_context: dict[str, dict[str, Any]] = {}

    # 1. account.js
    acc_path = data_dir / "account.js"
    if acc_path.is_file():
        try:
            acc_rows = _load_ytd_json(acc_path, limit=1_000_000)
            if isinstance(acc_rows, list) and acc_rows and isinstance(acc_rows[0], dict):
                acc = acc_rows[0].get("account") if isinstance(acc_rows[0].get("account"), dict) else {}
                owner_id = str(acc.get("accountId") or "").strip()
                owner_username = str(acc.get("username") or "").strip()
                owner_display_name = str(acc.get("accountDisplayName") or "").strip()
                if owner_id and owner_username:
                    user_id_map[owner_id] = (owner_username, owner_display_name or owner_username)
        except Exception:
            pass

    self_rt_prefix = f"rt @{owner_username.lower()}:" if owner_username else ""

    # 2. tweets.js (+ tweets-part*.js) & community-tweet.js
    tweet_files = sorted(data_dir.glob("tweets*.js"))
    ct_path = data_dir / "community-tweet.js"
    if ct_path.is_file():
        tweet_files.append(ct_path)
    for tf in tweet_files:
        if tf.name.lower() == "tweet-headers.js":
            continue
        try:
            rows = _load_ytd_json(tf)
        except Exception:
            continue
        if not isinstance(rows, list):
            continue
        is_comm = tf.name.lower() == "community-tweet.js"
        for entry in rows:
            if not isinstance(entry, dict):
                continue
            tw = entry.get("tweet")
            if not isinstance(tw, dict):
                continue
            tid = str(tw.get("id_str") or tw.get("id") or "").strip()
            seen_tweets_for_edits.append(tw)
            raw_text = str(tw.get("full_text") or tw.get("text") or "").strip()
            entities = tw.get("entities") if isinstance(tw.get("entities"), dict) else {}
            for um in entities.get("user_mentions") or []:
                if isinstance(um, dict):
                    uid = str(um.get("id_str") or um.get("id") or "").strip()
                    sn = str(um.get("screen_name") or "").strip()
                    nm = str(um.get("name") or "").strip()
                    if uid and sn and uid not in user_id_map:
                        user_id_map[uid] = (sn, nm or sn)
            ruid = str(tw.get("in_reply_to_user_id_str") or "").strip()
            rsn = str(tw.get("in_reply_to_screen_name") or "").strip()
            if ruid and rsn and ruid not in user_id_map:
                user_id_map[ruid] = (rsn, rsn)

            is_other_rt = raw_text.startswith("RT @") and (
                not self_rt_prefix or not raw_text.lower().startswith(self_rt_prefix)
            )
            if tid and is_other_rt:
                non_authored_rt_ids.add(tid)

            ext_ent = tw.get("extended_entities") if isinstance(tw.get("extended_entities"), dict) else {}
            has_media = bool(ext_ent.get("media") or entities.get("media"))
            if tid and has_media and not is_other_rt:
                dt = _clean_twitter_date(tw.get("created_at"), fallback_id=tid)
                caption = _expand_tweet_text(raw_text, entities.get("urls"))
                gps = _extract_tweet_gps(tw)
                tweet_media_context[tid] = {
                    "platform": "twitter",
                    "post_type": "community_tweet" if is_comm else "tweet",
                    "timestamp": dt,
                    "caption": caption,
                    "gps": gps,
                }

    superseded_edit_ids = _find_superseded_edit_ids(seen_tweets_for_edits)
    for old_tid in superseded_edit_ids:
        tweet_media_context.pop(old_tid, None)

    # 3. direct-messages.js (+ direct-messages-part*.js)
    for dmf in sorted(data_dir.glob("direct-messages*.js")):
        if "group" in dmf.name.lower() or "header" in dmf.name.lower():
            continue
        try:
            convs = _load_ytd_json(dmf)
        except Exception:
            continue
        if not isinstance(convs, list):
            continue
        for c in convs:
            if not isinstance(c, dict):
                continue
            conv = c.get("dmConversation")
            if not isinstance(conv, dict):
                continue
            msgs = [
                m["messageCreate"]
                for m in (conv.get("messages") or [])
                if isinstance(m, dict) and isinstance(m.get("messageCreate"), dict)
            ]
            if not msgs:
                continue
            if owner_id and not any(str(m.get("senderId") or "") == owner_id for m in msgs):
                continue
            for m in msgs:
                mid = str(m.get("id") or "").strip()
                if not mid:
                    continue
                participated_dm_msg_ids.add(mid)
                if m.get("mediaUrls"):
                    dt = _clean_twitter_date(m.get("createdAt"), fallback_id=mid)
                    txt = _expand_tweet_text(str(m.get("text") or ""), m.get("urls"))
                    sid = str(m.get("senderId") or "")
                    sender_label = _format_user_id(sid, owner_id, user_id_map)
                    dm_media_context[mid] = {
                        "platform": "twitter",
                        "post_type": "direct_message",
                        "timestamp": dt,
                        "caption": f"Twitter DM ({sender_label}): {txt}" if txt else f"Twitter DM media ({sender_label})",
                        "gps": None,
                    }

    ctx = {
        "owner_id": owner_id,
        "owner_username": owner_username,
        "owner_display_name": owner_display_name,
        "user_id_map": user_id_map,
        "non_authored_rt_ids": non_authored_rt_ids,
        "superseded_edit_ids": superseded_edit_ids,
        "participated_dm_msg_ids": participated_dm_msg_ids,
        "tweet_media_context": tweet_media_context,
        "dm_media_context": dm_media_context,
    }
    _EXPORT_CONTEXT_CACHE[root_key] = (signature, ctx)
    return ctx


def _format_user_id(uid: str, owner_id: str, user_id_map: dict[str, tuple[str, str]]) -> str:
    if not uid:
        return "Unknown"
    if owner_id and uid == owner_id:
        if uid in user_id_map:
            sn, nm = user_id_map[uid]
            return f"{nm} (@{sn})" if nm and nm.lower() != sn.lower() else f"@{sn}"
        return "You"
    if uid in user_id_map:
        sn, nm = user_id_map[uid]
        return f"{nm} (@{sn})" if nm and nm.lower() != sn.lower() else f"@{sn}"
    return f"User {uid}"


def is_ignored_twitter_export_file(path: Path) -> bool:
    """Return True if path is a viewer asset, empty/redundant/telemetry JS file, or spam/RT media inside a Twitter/X export."""
    export_root = find_twitter_export_root(path)
    if export_root is None:
        return False
    try:
        rel = path.resolve().relative_to(export_root.resolve())
    except (OSError, ValueError):
        return False

    parts = [p.lower() for p in rel.parts]
    if not parts:
        return False

    top = parts[0]
    # 1. Ignore Twitter's offline React viewer assets/ (6,200+ JS/CSS/font/SVG files) and root HTML/txt
    if top == "assets":
        return True
    if len(parts) == 1:
        return True

    if top != "data":
        return False

    # 2. Root-level files in data/
    if len(parts) == 2:
        fname = parts[1]
        if not _TWITTER_ALLOWED_DATA_JS_RE.match(fname):
            return True
        return False

    # 3. Media subdirectories in data/
    subdir = parts[1]
    if subdir in _TWITTER_IGNORED_MEDIA_DIRS:
        return True

    if subdir == "direct_messages_media":
        ctx = _get_export_context(export_root)
        participated = ctx["participated_dm_msg_ids"]
        if participated:
            mid = path.name.split("-", 1)[0]
            if mid not in participated:
                return True
        return False

    if subdir in ("tweets_media", "community_tweet_media"):
        ctx = _get_export_context(export_root)
        tid = path.name.split("-", 1)[0]
        if subdir == "tweets_media" and tid in ctx["non_authored_rt_ids"]:
            return True
        if tid in ctx["superseded_edit_ids"]:
            return True
        return False

    return False


def lookup_twitter_media_context(path: Path) -> dict[str, Any] | None:
    """Return companion tweet/DM metadata (timestamp, caption, gps) for a media file inside a Twitter/X export."""
    export_root = find_twitter_export_root(path)
    if export_root is None:
        return None
    try:
        rel = path.resolve().relative_to(export_root.resolve())
    except (OSError, ValueError):
        return None
    parts = [p.lower() for p in rel.parts]
    if len(parts) < 3 or parts[0] != "data":
        return None

    subdir = parts[1]
    ctx = _get_export_context(export_root)
    item_id = path.name.split("-", 1)[0]

    if subdir in ("tweets_media", "community_tweet_media"):
        hit = ctx["tweet_media_context"].get(item_id)
        if hit:
            return hit
        # Fallback: decode Snowflake timestamp from filename prefix if available
        sf_dt = _snowflake_to_iso(item_id)
        return {"platform": "twitter", "post_type": "tweet", "timestamp": sf_dt, "caption": "", "gps": None}

    if subdir == "direct_messages_media":
        hit = ctx["dm_media_context"].get(item_id)
        if hit:
            return hit
        sf_dt = _snowflake_to_iso(item_id)
        return {"platform": "twitter", "post_type": "direct_message", "timestamp": sf_dt, "caption": "", "gps": None}

    if subdir == "profile_media":
        return {
            "platform": "twitter",
            "post_type": "profile_media",
            "timestamp": None,
            "caption": f"X / Twitter Profile Media ({ctx.get('owner_username') or 'account'})",
            "gps": None,
        }

    return None


def _render_draftjs_blocks(content: Any) -> str:
    """Convert X Article Draft.js content.blocks into clean Markdown/plain text."""
    if not isinstance(content, dict):
        return ""
    blocks = content.get("blocks")
    if not isinstance(blocks, list):
        return ""
    lines: list[str] = []
    ol_idx = 0
    for blk in blocks:
        if not isinstance(blk, dict):
            continue
        btype = str(blk.get("type") or "unstyled")
        text = html.unescape(str(blk.get("text") or "")).strip()
        if not text:
            ol_idx = 0
            continue
        if btype == "ordered-list-item":
            ol_idx += 1
            lines.append(f"{ol_idx}. {text}")
            continue
        ol_idx = 0
        if btype == "header-one":
            lines.append(f"# {text}")
        elif btype == "header-two":
            lines.append(f"## {text}")
        elif btype == "header-three":
            lines.append(f"### {text}")
        elif btype == "unordered-list-item":
            lines.append(f"- {text}")
        elif btype == "blockquote":
            lines.append(f"> {text}")
        elif btype == "code-block":
            lines.append(f"```\n{text}\n```")
        else:
            lines.append(text)
    return "\n\n".join(lines)


class TwitterExportExtractor(BaseExtractor):
    """Parses X/Twitter archives (tweets + note-tweets, X Articles, filtered DMs, likes, profile, connected apps, legacy Grailbird)."""

    name = "twitter_export"
    priority = 19

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        ext = path.suffix.lower()
        if ext not in (".js", ".json"):
            return False
        head = sniff_bytes.decode("utf-8", errors="ignore")
        if _YTD_PREFIX_RE.match(head) or _GRAILBIRD_PREFIX_RE.match(head):
            return True
        if ext == ".json" and '"tweet"' in head and '"full_text"' in head:
            return True
        return False

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=128_000_000))
        ytd_match = _YTD_PREFIX_RE.match(raw)
        ytd_type = ytd_match.group(1).lower() if ytd_match else ""
        cleaned = _YTD_PREFIX_RE.sub("", raw, count=1)
        cleaned = _GRAILBIRD_PREFIX_RE.sub("", cleaned, count=1).strip()
        if cleaned.endswith(";"):
            cleaned = cleaned[:-1].strip()
        rows = json.loads(cleaned)
        if not isinstance(rows, list):
            raise ValueError("Twitter/X export payload must be a list.")

        low_name = path.name.lower()
        export_root = find_twitter_export_root(path)

        if ytd_type == "article" or low_name == "article.js":
            return self._extract_articles(path, rows, export_root)
        if ytd_type in ("direct_messages", "direct_message") or low_name.startswith("direct-messages"):
            return self._extract_direct_messages(path, rows, export_root)
        if ytd_type == "like" or low_name.startswith("like"):
            return self._extract_likes(path, rows)
        if ytd_type == "profile" or low_name == "profile.js":
            return self._extract_profile(path, rows, export_root)
        if ytd_type == "connected_application" or low_name == "connected-application.js":
            return self._extract_connected_apps(path, rows)
        if ytd_type == "note_tweet" or low_name == "note-tweet.js":
            return self._extract_note_tweets_standalone(path, rows)

        return self._extract_tweets(path, rows, export_root)

    def _load_companion_note_tweets(self, export_root: Path | None) -> list[dict[str, Any]]:
        if export_root is None:
            return []
        nt_path = export_root / "data" / "note-tweet.js"
        if not nt_path.is_file():
            return []
        try:
            rows = _load_ytd_json(nt_path, limit=32_000_000)
        except Exception:
            return []
        out: list[dict[str, Any]] = []
        for entry in rows if isinstance(rows, list) else []:
            if not isinstance(entry, dict):
                continue
            nt = entry.get("noteTweet")
            if not isinstance(nt, dict):
                continue
            core = nt.get("core") if isinstance(nt.get("core"), dict) else {}
            text = _expand_tweet_text(str(core.get("text") or ""), core.get("urls"))
            if not text:
                continue
            out.append(
                {
                    "id": str(nt.get("noteTweetId") or ""),
                    "created_at": _clean_twitter_date(nt.get("createdAt"), fallback_id=nt.get("noteTweetId")),
                    "text": text,
                    "prefix": text[:50],
                    "matched": False,
                }
            )
        return out

    def _extract_tweets(self, path: Path, rows: list[Any], export_root: Path | None) -> ExtractionResult:
        is_community = path.name.lower() == "community-tweet.js"
        ctx = _get_export_context(export_root) if export_root is not None else {}
        owner_username = str(ctx.get("owner_username") or "").lower()
        self_rt_prefix = f"rt @{owner_username}:" if owner_username else ""

        # Merge companion note-tweet.js when parsing main tweets.js
        note_tweets = self._load_companion_note_tweets(export_root) if path.name.lower() == "tweets.js" else []
        note_by_prefix: dict[str, list[dict[str, Any]]] = {}
        for nt in note_tweets:
            if len(nt["prefix"]) >= 20:
                note_by_prefix.setdefault(nt["prefix"], []).append(nt)

        superseded_edit_ids: set[str] = set(ctx.get("superseded_edit_ids") or ())
        local_tweets: list[dict[str, Any]] = []
        for entry in rows:
            if not isinstance(entry, dict):
                continue
            if "tweet" in entry and isinstance(entry["tweet"], dict):
                local_tweets.append(entry["tweet"])
            elif ("text" in entry or "full_text" in entry) and ("id_str" in entry or "created_at" in entry):
                local_tweets.append(entry)
        superseded_edit_ids |= _find_superseded_edit_ids(local_tweets)

        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        all_locations: list[ExtractedLocation] = []
        summary_lines: list[str] = []
        kind_counts = {"original": 0, "reply": 0, "retweet": 0, "note_merged": 0}

        for idx, entry in enumerate(rows):
            if not isinstance(entry, dict):
                continue
            tw: dict[str, Any] | None = None
            if "tweet" in entry and isinstance(entry["tweet"], dict):
                tw = entry["tweet"]
            elif ("text" in entry or "full_text" in entry) and ("id_str" in entry or "created_at" in entry):
                tw = entry

            if tw is None:
                continue

            tid = str(tw.get("id_str") or tw.get("id") or idx + 1)
            if tid in superseded_edit_ids:
                continue
            raw_text = str(tw.get("full_text") or tw.get("text") or "").strip()
            if not raw_text:
                continue
            entities = tw.get("entities") if isinstance(tw.get("entities"), dict) else {}
            text = _expand_tweet_text(raw_text, entities.get("urls"))
            dt = _clean_twitter_date(tw.get("created_at"), fallback_id=tid)

            # Merge full long-form note-tweet text if this tweet is a truncated prefix
            note_merged = False
            if note_by_prefix and len(text) >= 20:
                candidates = note_by_prefix.get(text[:50])
                if candidates:
                    for cand in candidates:
                        if not cand["matched"] and len(cand["text"]) >= len(text):
                            text = cand["text"]
                            cand["matched"] = True
                            note_merged = True
                            kind_counts["note_merged"] += 1
                            break

            if raw_text.startswith("RT @") and (not self_rt_prefix or not raw_text.lower().startswith(self_rt_prefix)):
                tweet_kind = "retweet"
            elif tw.get("in_reply_to_status_id_str") or tw.get("in_reply_to_user_id_str"):
                tweet_kind = "reply"
            else:
                tweet_kind = "original"
            kind_counts[tweet_kind] += 1

            if dt:
                all_dates.append(ExtractedDate(date_value=dt, date_type="published_date", source="export"))

            tag_dedup: dict[tuple[str, str], ExtractedTag] = {}
            for t in _extract_hashtags_and_mentions(text):
                tag_dedup[(t.tag_type, t.value.lower())] = t
            for ht in entities.get("hashtags") or []:
                if isinstance(ht, dict) and ht.get("text"):
                    val = str(ht["text"])
                    tag_dedup[("keyword", val.lower())] = ExtractedTag(
                        tag_type="keyword", value=val, source="export", verified=False
                    )
            for um in entities.get("user_mentions") or []:
                if isinstance(um, dict) and um.get("screen_name"):
                    val = f"@{um['screen_name']}"
                    tag_dedup[("person", val.lower())] = ExtractedTag(
                        tag_type="person", value=val, source="export", verified=False
                    )

            tweet_locs: list[ExtractedLocation] = []
            gps = _extract_tweet_gps(tw)
            if gps is not None:
                lat, lon = gps
                resolved = resolve_coordinates(lat, lon)
                loc = ExtractedLocation(
                    latitude=lat,
                    longitude=lon,
                    country=resolved.country,
                    region=resolved.region,
                    city=resolved.city,
                    place_label=resolved.place_label,
                    visited_at=dt,
                    source="export",
                    verified=False,
                )
                tweet_locs.append(loc)
                all_locations.append(loc)

            title = _clean_tweet_title(text)
            summary_lines.append(f"{dt[:10] if dt else 'Undated'} [{tweet_kind}] — {title}")
            sub_meta: dict[str, Any] = {
                "tweet_id": tid,
                "tweet_kind": tweet_kind,
                "favorite_count": tw.get("favorite_count"),
                "retweet_count": tw.get("retweet_count"),
            }
            if note_merged:
                sub_meta["note_tweet_merged"] = True
            if is_community:
                sub_meta["is_community_tweet"] = True

            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"tweet:{tid}",
                    title=title,
                    content_type="social_post",
                    source_platform="twitter",
                    suggested_domain="Social Media",
                    primary_date=dt,
                    primary_date_type="published_date" if dt else None,
                    chunks=[ExtractedChunk(locator=f"Tweet {tid}", text=text)],
                    dates=[ExtractedDate(date_value=dt, date_type="published_date", source="export")] if dt else [],
                    locations=tweet_locs,
                    tags=list(tag_dedup.values()),
                    metadata=sub_meta,
                )
            )

        # Emit any standalone note-tweets that weren't in tweets.js
        standalone_notes = 0
        for nt in note_tweets:
            if nt["matched"]:
                continue
            standalone_notes += 1
            nid = nt["id"] or f"note-{standalone_notes}"
            dt = nt["created_at"]
            text = nt["text"]
            if dt:
                all_dates.append(ExtractedDate(date_value=dt, date_type="published_date", source="export"))
            title = text[:72].splitlines()[0]
            summary_lines.append(f"{dt[:10] if dt else 'Undated'} [note_tweet] — {title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"note-tweet:{nid}",
                    title=title,
                    content_type="social_post",
                    source_platform="twitter",
                    suggested_domain="Social Media",
                    primary_date=dt,
                    primary_date_type="published_date" if dt else None,
                    chunks=_chunk_long_text(text, max_chars=2000, locator_prefix=f"Note Tweet {nid}"),
                    dates=[ExtractedDate(date_value=dt, date_type="published_date", source="export")] if dt else [],
                    tags=_extract_hashtags_and_mentions(text),
                    metadata={"note_tweet_id": nid, "tweet_kind": "note_tweet"},
                )
            )

        all_dates_sorted = sorted({d.date_value for d in all_dates})
        label = "X / Twitter Community Tweets" if is_community else f"X / Twitter Archive — {path.stem}"
        chunks = [
            ExtractedChunk(
                locator="Twitter/X Export Summary",
                text=(
                    f"{label} ({len(sub_items)} tweets: {kind_counts['original']} original, "
                    f"{kind_counts['reply']} replies, {kind_counts['retweet']} retweets, "
                    f"{kind_counts['note_merged']} note-tweets merged, {standalone_notes} standalone note-tweets, "
                    f"{len(all_locations)} geotagged):\n"
                    + "\n".join(summary_lines[:100])
                ),
            )
        ]
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="social_post",
            source_platform="twitter",
            suggested_domain="Social Media",
            title=label,
            primary_date=all_dates_sorted[0] if all_dates_sorted else None,
            primary_date_type="published_date" if all_dates_sorted else None,
            chunks=chunks,
            dates=all_dates[:200],
            locations=all_locations[:200],
            metadata={
                "record_count": len(rows),
                "tweet_count": len(sub_items),
                "original_count": kind_counts["original"],
                "reply_count": kind_counts["reply"],
                "retweet_count": kind_counts["retweet"],
                "note_merged_count": kind_counts["note_merged"],
                "standalone_note_count": standalone_notes,
                "geotagged_count": len(all_locations),
            },
            sub_items=sub_items,
        )

    def _extract_note_tweets_standalone(self, path: Path, rows: list[Any]) -> ExtractionResult:
        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        summary_lines: list[str] = []
        for idx, entry in enumerate(rows):
            if not isinstance(entry, dict) or not isinstance(entry.get("noteTweet"), dict):
                continue
            nt = entry["noteTweet"]
            core = nt.get("core") if isinstance(nt.get("core"), dict) else {}
            text = _expand_tweet_text(str(core.get("text") or ""), core.get("urls"))
            if not text:
                continue
            nid = str(nt.get("noteTweetId") or idx + 1)
            dt = _clean_twitter_date(nt.get("createdAt"), fallback_id=nid)
            if dt:
                all_dates.append(ExtractedDate(date_value=dt, date_type="published_date", source="export"))
            title = text[:72].splitlines()[0]
            summary_lines.append(f"{dt[:10] if dt else 'Undated'} — {title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"note-tweet:{nid}",
                    title=title,
                    content_type="social_post",
                    source_platform="twitter",
                    suggested_domain="Social Media",
                    primary_date=dt,
                    primary_date_type="published_date" if dt else None,
                    chunks=_chunk_long_text(text, max_chars=2000, locator_prefix=f"Note Tweet {nid}"),
                    dates=[ExtractedDate(date_value=dt, date_type="published_date", source="export")] if dt else [],
                    tags=_extract_hashtags_and_mentions(text),
                    metadata={"note_tweet_id": nid, "tweet_kind": "note_tweet"},
                )
            )
        all_dates_sorted = sorted({d.date_value for d in all_dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="social_post",
            source_platform="twitter",
            suggested_domain="Social Media",
            title=f"X / Twitter Note Tweets ({len(sub_items)})",
            primary_date=all_dates_sorted[0] if all_dates_sorted else None,
            primary_date_type="published_date" if all_dates_sorted else None,
            chunks=_chunk_lines(summary_lines, batch_size=60, prefix="Note Tweets")
            or [ExtractedChunk(locator="Note Tweets", text="X / Twitter Note Tweets (0)")],
            dates=all_dates[:200],
            metadata={"note_tweet_count": len(sub_items)},
            sub_items=sub_items,
        )

    def _extract_articles(self, path: Path, rows: list[Any], export_root: Path | None) -> ExtractionResult:
        # Load companion article-metadata.js for publish timestamps
        meta_rows: list[dict[str, Any]] = []
        if export_root is not None:
            meta_path = export_root / "data" / "article-metadata.js"
            if meta_path.is_file():
                try:
                    loaded = _load_ytd_json(meta_path, limit=4_000_000)
                    if isinstance(loaded, list):
                        meta_rows = [
                            m["articleMetadata"]
                            for m in loaded
                            if isinstance(m, dict) and isinstance(m.get("articleMetadata"), dict)
                        ]
                except Exception:
                    pass

        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        summary_lines: list[str] = []

        for idx, entry in enumerate(rows):
            if not isinstance(entry, dict) or not isinstance(entry.get("article"), dict):
                continue
            art = entry["article"]
            aid = str(art.get("id") or idx + 1)
            title = html.unescape(str(art.get("title") or f"X Article {idx + 1}")).strip()
            body = _render_draftjs_blocks(art.get("content"))
            meta = meta_rows[idx] if idx < len(meta_rows) else {}
            pub_ms = meta.get("firstPublishedAtMs") or meta.get("createdAtMs")
            dt = _iso_from_ts(pub_ms) or _snowflake_to_iso(aid)
            if dt:
                all_dates.append(ExtractedDate(date_value=dt, date_type="published_date", source="export"))
            full_text = f"# {title}\n\n{body}" if body else title
            summary_lines.append(f"{dt[:10] if dt else 'Undated'} — {title}")
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"x-article:{aid}",
                    title=title,
                    content_type="blog_post",
                    source_platform="twitter",
                    suggested_domain="Writing",
                    primary_date=dt,
                    primary_date_type="published_date" if dt else None,
                    chunks=_chunk_long_text(full_text, max_chars=2000, locator_prefix="Article"),
                    dates=[ExtractedDate(date_value=dt, date_type="published_date", source="export")] if dt else [],
                    tags=_extract_hashtags_and_mentions(body),
                    metadata={
                        "article_id": aid,
                        "tweet_id": meta.get("tweetId"),
                        "word_count": len(body.split()),
                    },
                )
            )

        all_dates_sorted = sorted({d.date_value for d in all_dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="blog_post",
            source_platform="twitter",
            suggested_domain="Writing",
            title=f"X Articles ({len(sub_items)})",
            primary_date=all_dates_sorted[0] if all_dates_sorted else None,
            primary_date_type="published_date" if all_dates_sorted else None,
            chunks=_chunk_lines(summary_lines, batch_size=50, prefix="Articles")
            or [ExtractedChunk(locator="Articles", text="X Articles (0)")],
            dates=all_dates[:200],
            metadata={"article_count": len(sub_items)},
            sub_items=sub_items,
        )

    def _extract_direct_messages(self, path: Path, rows: list[Any], export_root: Path | None) -> ExtractionResult:
        ctx = _get_export_context(export_root) if export_root is not None else {}
        owner_id = str(ctx.get("owner_id") or "")
        user_id_map: dict[str, tuple[str, str]] = ctx.get("user_id_map") or {}

        sub_items: list[ExtractedSubItem] = []
        all_dates: list[ExtractedDate] = []
        summary_lines: list[str] = []
        skipped_inbound_spam = 0

        for idx, entry in enumerate(rows):
            if not isinstance(entry, dict) or not isinstance(entry.get("dmConversation"), dict):
                continue
            conv = entry["dmConversation"]
            cid = str(conv.get("conversationId") or f"dm-{idx + 1}")
            msgs = [
                m["messageCreate"]
                for m in (conv.get("messages") or [])
                if isinstance(m, dict) and isinstance(m.get("messageCreate"), dict)
            ]
            if not msgs:
                continue

            # Filter out inbound-only spam conversations where the account owner never replied
            if owner_id and not any(str(m.get("senderId") or "") == owner_id for m in msgs):
                skipped_inbound_spam += 1
                continue

            msgs.sort(key=lambda m: str(m.get("createdAt") or ""))
            participant_ids: list[str] = []
            for m in msgs:
                for k in ("senderId", "recipientId"):
                    pid = str(m.get(k) or "").strip()
                    if pid and pid not in participant_ids:
                        participant_ids.append(pid)

            other_labels = [
                _format_user_id(pid, owner_id, user_id_map)
                for pid in participant_ids
                if not owner_id or pid != owner_id
            ]
            thread_label = ", ".join(other_labels[:3]) if other_labels else f"Conversation {cid}"

            lines: list[str] = []
            conv_dates: list[ExtractedDate] = []
            for m in msgs:
                dt = _clean_twitter_date(m.get("createdAt"), fallback_id=m.get("id"))
                if dt:
                    conv_dates.append(ExtractedDate(date_value=dt, date_type="sent_date", source="export"))
                    all_dates.append(ExtractedDate(date_value=dt, date_type="sent_date", source="export"))
                sender = _format_user_id(str(m.get("senderId") or ""), owner_id, user_id_map)
                txt = _expand_tweet_text(str(m.get("text") or ""), m.get("urls"))
                parts: list[str] = []
                if txt:
                    parts.append(txt)
                for mu in m.get("mediaUrls") or []:
                    if isinstance(mu, str) and mu.strip():
                        parts.append(f"[Media: {mu.rsplit('/', 1)[-1]}]")
                if parts:
                    dt_prefix = dt[:16].replace("T", " ") if dt else ""
                    lines.append(f"[{dt_prefix}] {sender}: {' '.join(parts)}")

            if not lines:
                continue

            tags: list[ExtractedTag] = []
            for pid in participant_ids:
                if pid in user_id_map:
                    sn, _ = user_id_map[pid]
                    tags.append(ExtractedTag(tag_type="person", value=f"@{sn}", source="export", verified=False))

            conv_date_vals = sorted({d.date_value for d in conv_dates})
            summary_lines.append(
                f"{conv_date_vals[0][:10] if conv_date_vals else 'Undated'} — {thread_label} ({len(lines)} msgs)"
            )
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"twitter-dm:{cid}",
                    title=f"X DM — {thread_label}",
                    content_type="chat_log",
                    source_platform="twitter",
                    suggested_domain="Social Media",
                    primary_date=conv_date_vals[0] if conv_date_vals else None,
                    primary_date_type="sent_date" if conv_date_vals else None,
                    chunks=_chunk_lines(lines, batch_size=40, prefix="Messages"),
                    dates=conv_dates[:200],
                    tags=tags,
                    metadata={
                        "conversation_id": cid,
                        "message_count": len(lines),
                        "participants": other_labels,
                    },
                )
            )

        all_dates_sorted = sorted({d.date_value for d in all_dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="chat_log",
            source_platform="twitter",
            suggested_domain="Social Media",
            title=f"X / Twitter Direct Messages ({len(sub_items)} conversations)",
            primary_date=all_dates_sorted[0] if all_dates_sorted else None,
            primary_date_type="sent_date" if all_dates_sorted else None,
            chunks=_chunk_lines(summary_lines, batch_size=60, prefix="DM Conversations")
            or [ExtractedChunk(locator="DM Conversations", text="X / Twitter Direct Messages (0 conversations)")],
            dates=all_dates[:200],
            metadata={
                "conversation_count": len(sub_items),
                "skipped_inbound_only_count": skipped_inbound_spam,
            },
            sub_items=sub_items,
        )

    def _extract_likes(self, path: Path, rows: list[Any]) -> ExtractionResult:
        lines: list[str] = []
        for entry in rows:
            if not isinstance(entry, dict) or not isinstance(entry.get("like"), dict):
                continue
            lk = entry["like"]
            tid = str(lk.get("tweetId") or "").strip()
            txt = html.unescape(str(lk.get("fullText") or "")).strip()
            url = str(lk.get("expandedUrl") or "").strip()
            if not txt and not url:
                continue
            sf_dt = _snowflake_to_iso(tid)
            yr_prefix = f"[{sf_dt[:10]}] " if sf_dt else ""
            row_text = f"{yr_prefix}{txt}"
            if url:
                row_text += f" ({url})"
            lines.append(row_text)

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="bookmark",
            source_platform="twitter",
            suggested_domain="Social Media",
            title=f"X / Twitter Likes ({len(lines)})",
            chunks=_chunk_lines(lines, batch_size=50, prefix="Liked Tweets")
            or [ExtractedChunk(locator="Liked Tweets", text="X / Twitter Likes (0)")],
            metadata={"like_count": len(lines)},
        )

    def _extract_profile(self, path: Path, rows: list[Any], export_root: Path | None) -> ExtractionResult:
        prof = rows[0].get("profile") if rows and isinstance(rows[0], dict) and isinstance(rows[0].get("profile"), dict) else {}
        desc = prof.get("description") if isinstance(prof.get("description"), dict) else {}
        lines: list[str] = []
        dates: list[ExtractedDate] = []
        tags: list[ExtractedTag] = []

        display_name = ""
        username = ""
        if export_root is not None:
            acc_path = export_root / "data" / "account.js"
            if acc_path.is_file():
                try:
                    acc_rows = _load_ytd_json(acc_path, limit=1_000_000)
                    acc = acc_rows[0]["account"] if acc_rows and isinstance(acc_rows[0], dict) else {}
                    display_name = str(acc.get("accountDisplayName") or "").strip()
                    username = str(acc.get("username") or "").strip()
                    created = _clean_twitter_date(acc.get("createdAt"))
                    if display_name:
                        lines.append(f"Name: {display_name}")
                        tags.append(ExtractedTag(tag_type="person", value=display_name, source="export", verified=False))
                    if username:
                        lines.append(f"Handle: @{username}")
                        tags.append(ExtractedTag(tag_type="person", value=f"@{username}", source="export", verified=False))
                    if acc.get("accountId"):
                        lines.append(f"Account ID: {acc['accountId']}")
                    if created:
                        lines.append(f"Joined: {created[:10]}")
                        dates.append(ExtractedDate(date_value=created, date_type="created_date", source="export"))
                except Exception:
                    pass

        bio = html.unescape(str(desc.get("bio") or "")).strip()
        if bio:
            lines.append(f"Bio: {bio}")
            tags.extend(_extract_hashtags_and_mentions(bio))
        loc = str(desc.get("location") or "").strip()
        if loc:
            lines.append(f"Location: {loc}")
        web = str(desc.get("website") or "").strip()
        if web:
            lines.append(f"Website: {web}")

        # Fold in companion biographical context: lists-created.js, lists-member.js, saved-search.js
        if export_root is not None:
            data_dir = export_root / "data"
            lc_path = data_dir / "lists-created.js"
            if lc_path.is_file():
                try:
                    lc = _load_ytd_json(lc_path, limit=2_000_000)
                    slugs = [
                        u.rsplit("/", 1)[-1]
                        for x in lc
                        if isinstance(x, dict)
                        for u in [str((x.get("userListInfo") or {}).get("url") or "")]
                        if u and not re.search(r"/lists/\d+$", u)
                    ]
                    if slugs:
                        lines.append("\nLists Created: " + ", ".join(dict.fromkeys(slugs)))
                        for sl in dict.fromkeys(slugs):
                            tags.append(ExtractedTag(tag_type="topic", value=sl, source="export", verified=False))
                except Exception:
                    pass

            lm_path = data_dir / "lists-member.js"
            if lm_path.is_file():
                try:
                    lm = _load_ytd_json(lm_path, limit=4_000_000)
                    named_member: list[str] = []
                    for x in lm:
                        u = str((x.get("userListInfo") or {}).get("url") or "") if isinstance(x, dict) else ""
                        m = re.search(r"twitter\.com/([^/]+)/lists/([^/]+)$", u)
                        if m and not m.group(2).isdigit():
                            named_member.append(f"{m.group(2)} (by @{m.group(1)})")
                    if named_member:
                        lines.append(f"\nListed By Others ({len(named_member)} named lists):")
                        lines.append(", ".join(named_member[:150]))
                except Exception:
                    pass

            ss_path = data_dir / "saved-search.js"
            if ss_path.is_file():
                try:
                    ss = _load_ytd_json(ss_path, limit=1_000_000)
                    queries = [
                        str((x.get("savedSearch") or {}).get("query") or "").strip()
                        for x in ss
                        if isinstance(x, dict)
                    ]
                    queries = [q for q in queries if q]
                    if queries:
                        lines.append("\nSaved Searches:")
                        for q in queries:
                            lines.append(f"- {q}")
                except Exception:
                    pass

        title_who = f"{display_name} (@{username})" if display_name and username else (f"@{username}" if username else "Profile")
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="document",
            source_platform="twitter",
            suggested_domain="Social Media",
            title=f"X / Twitter Profile — {title_who}",
            primary_date=dates[0].date_value if dates else None,
            primary_date_type=dates[0].date_type if dates else None,
            chunks=_chunk_long_text("\n".join(lines) or "X / Twitter Profile", max_chars=2500, locator_prefix="Profile"),
            dates=dates,
            tags=list({(t.tag_type, t.value.lower()): t for t in tags}.values()),
            metadata={"username": username, "display_name": display_name, "location": loc},
        )

    def _extract_connected_apps(self, path: Path, rows: list[Any]) -> ExtractionResult:
        entries: list[tuple[str, str]] = []
        dates: list[ExtractedDate] = []
        for entry in rows:
            if not isinstance(entry, dict) or not isinstance(entry.get("connectedApplication"), dict):
                continue
            app = entry["connectedApplication"]
            name = str(app.get("name") or "").strip()
            if not name:
                continue
            org = str((app.get("organization") or {}).get("name") or "").strip()
            desc = str(app.get("description") or "").strip()
            dt = _clean_twitter_date(app.get("approvedAt"))
            if dt:
                dates.append(ExtractedDate(date_value=dt, date_type="created_date", source="export"))
            label = f"{name} ({org})" if org and org.lower() != name.lower() else name
            if desc:
                label += f" — {desc[:120]}"
            entries.append((dt[:10] if dt else "Undated", label))

        entries.sort(key=lambda r: (r[0], r[1].lower()))
        lines = [f"{dt} — {label}" for dt, label in entries]
        date_vals = sorted({d.date_value for d in dates})
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            mime_type="application/json",
            content_type="document",
            source_platform="twitter",
            suggested_domain="Social Media",
            title=f"X / Twitter Connected Applications ({len(lines)})",
            primary_date=date_vals[0] if date_vals else None,
            primary_date_type="created_date" if date_vals else None,
            chunks=_chunk_lines(lines, batch_size=60, prefix="Connected Apps")
            or [ExtractedChunk(locator="Connected Apps", text="X / Twitter Connected Applications (0)")],
            dates=dates[:200],
            metadata={"app_count": len(lines)},
        )
