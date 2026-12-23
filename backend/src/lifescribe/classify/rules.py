"""Two-layer classification system: Layer A (import-time folder/signature) & Layer B (saved rules)."""

from __future__ import annotations

import os
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from lifescribe.config import utc_now_iso
from lifescribe.db.connection import Database
from lifescribe.db.repositories.items import VALID_PRIVACY_LABELS, normalize_tag, rebuild_item_fts
from lifescribe.db.repositories.people import parse_raw_person_label
from lifescribe.db.repositories.profile import normalize_identity_value
from lifescribe.db.repositories.rules import RulesRepository
from lifescribe.db.repositories.taxonomy import clean_concept_label, resolve_concept_in_tx
from lifescribe.extractors.types import ExtractedTag, ExtractionResult

CANONICAL_DOMAINS: tuple[str, ...] = (
    "Career",
    "Communication",
    "Creative & Publishing",
    "Events",
    "Finance",
    "Genealogy",
    "Health",
    "Hobbies & Sports",
    "Knowledge",
    "Personal & Family",
    "Social Media",
    "Travel & Places",
    "Unclassified",
)

CONTENT_TYPES: tuple[str, ...] = (
    "document",
    "spreadsheet",
    "presentation",
    "note",
    "blog_post",
    "email",
    "chat_log",
    "sms_log",
    "call_log",
    "voicemail",
    "bookmark",
    "location_history",
    "health_record",
    "financial_record",
    "genealogy",
    "social_post",
    "photo",
    "video",
    "audio",
    "transcript",
    "web_archive",
    "other",
)

SOURCE_PLATFORMS: tuple[str, ...] = (
    "wordpress",
    "google_timeline",
    "facebook",
    "instagram",
    "threads",
    "twitter",
    "google_buzz",
    "posterous",
    "outlook",
    "icq",
    "trillian",
    "digsby",
    "sms_backup",
    "google_voice",
    "google_contacts",
    "myheritage",
    "gedcom",
    "quicken",
    "mint",
    "simplifi",
    "schwab",
    "vanguard",
    "kaiser",
    "followmyhealth",
    "workflowy",
    "firefox",
    "delicious",
    "camera_exif",
    "local_file",
)

_FOLDER_ALIAS_MAP: dict[str, str] = {
    "bookmarks": "Bookmarks",
    "favorites": "Bookmarks",
    "delicious": "Bookmarks",
    "communication": "Communication",
    "communications": "Communication",
    "email": "Communication",
    "emails": "Communication",
    "mail": "Communication",
    "chat": "Communication",
    "chats": "Communication",
    "messages": "Communication",
    "sms": "Communication",
    "finance": "Finance",
    "finances": "Finance",
    "financial": "Finance",
    "taxes": "Finance",
    "banking": "Finance",
    "quicken": "Finance",
    "mint": "Finance",
    "simplifi": "Finance",
    "schwab": "Finance",
    "vanguard": "Finance",
    "genealogy": "Genealogy",
    "family tree": "Genealogy",
    "ancestry": "Genealogy",
    "health": "Health",
    "medical": "Health",
    "doctors": "Health",
    "kaiser": "Health",
    "knowledge": "Knowledge",
    "notes": "Knowledge",
    "reference": "Knowledge",
    "books": "Knowledge",
    "reading": "Knowledge",
    "research": "Knowledge",
    "location": "Location",
    "locations": "Location",
    "travel": "Location",
    "trips": "Location",
    "timeline": "Location",
    "media": "Media",
    "photos": "Media",
    "pictures": "Media",
    "videos": "Media",
    "camera": "Media",
    "misc": "Misc",
    "miscellaneous": "Misc",
    "unsorted": "Misc",
    "social media": "Social Media",
    "social": "Social Media",
    "facebook": "Social Media",
    "instagram": "Social Media",
    "threads": "Social Media",
    "twitter": "Social Media",
    "sports": "Sports",
    "fitness": "Sports",
    "running": "Sports",
    "websites": "Websites",
    "website": "Websites",
    "blog": "Websites",
    "blogs": "Websites",
    "wordpress": "Websites",
    "work": "Work",
    "career": "Work",
    "jobs": "Work",
    "resume": "Work",
}

# Ordered path/filename signatures -> (source_platform, suggested_domain, suggested_content_type)
_PATH_SIGNATURES: list[tuple[re.Pattern[str], str, str | None, str | None]] = [
    (re.compile(r"\bwordpress\b|\.wxr\b", re.I), "wordpress", "Websites", "blog_post"),
    (re.compile(r"google\s*(location|timeline)|semantic\s+location\s+history", re.I), "google_timeline", "Location", "location_history"),
    (re.compile(r"\bfacebook\b", re.I), "facebook", "Social Media", "social_post"),
    (re.compile(r"\binstagram\b", re.I), "instagram", "Social Media", "social_post"),
    (re.compile(r"\bthreads\b", re.I), "threads", "Social Media", "social_post"),
    (re.compile(r"\btwitter\b", re.I), "twitter", "Social Media", "social_post"),
    (re.compile(r"google[_\s-]?buzz", re.I), "google_buzz", "Social Media", "social_post"),
    (re.compile(r"\bposterous\b", re.I), "posterous", "Websites", "blog_post"),
    (re.compile(r"\boutlook\b|\.pst$|\.ost$", re.I), "outlook", "Communication", "email"),
    (re.compile(r"\bicq\b", re.I), "icq", "Communication", "chat_log"),
    (re.compile(r"\btrillian\b", re.I), "trillian", "Communication", "chat_log"),
    (re.compile(r"\bdigsby\b", re.I), "digsby", "Communication", "chat_log"),
    (re.compile(r"sms[_\s-]?backup", re.I), "sms_backup", "Communication", "sms_log"),
    (re.compile(r"google[_\s-]?voice", re.I), "google_voice", "Communication", "sms_log"),
    (re.compile(r"\bquicken\b|\.(?:qdf|qif|qdt|qnx|qmt|qdi|qid|qst)$", re.I), "quicken", "Finance", "financial_record"),
    (re.compile(r"\bschwab\b", re.I), "schwab", "Finance", "financial_record"),
    (re.compile(r"\bvanguard\b", re.I), "vanguard", "Finance", "financial_record"),
    (re.compile(r"\bkaiser\b", re.I), "kaiser", "Health", "health_record"),
    (re.compile(r"followmyhealth", re.I), "followmyhealth", "Health", "health_record"),
    (re.compile(r"\bworkflowy\b", re.I), "workflowy", "Knowledge", "note"),
    (re.compile(r"\bdelicious\b", re.I), "delicious", "Bookmarks", "bookmark"),
    (re.compile(r"\bfirefox\b.*bookmark", re.I), "firefox", "Bookmarks", "bookmark"),
]


def propose_domain_for_folder(folder_name: str) -> str:
    key = re.sub(r"[_\-]+", " ", folder_name.strip()).lower()
    if key in _FOLDER_ALIAS_MAP:
        return _FOLDER_ALIAS_MAP[key]
    for alias, domain in _FOLDER_ALIAS_MAP.items():
        if alias in key.split():
            return domain
    return "Unclassified"


def preview_folder(
    root_path: str | Path,
    max_files_scan: int = 50_000,
    available_domains: list[str] | None = None,
) -> dict[str, Any]:
    """Inspect a local folder or single file read-only and propose a Folder-to-Domain Mapping."""
    root = Path(root_path).expanduser().resolve()
    if not root.exists():
        raise ValueError(f"Path does not exist: {root}")
    domains_list = list(available_domains) if available_domains else list(CANONICAL_DOMAINS)

    # Single-file reference-in-place source preview
    if root.is_file():
        fsize = root.stat().st_size
        ext = root.suffix.lower() or "(no ext)"
        sig_plat, sig_dom, _sig_ctype = _detect_path_signature(str(root))
        parent_proposed = propose_domain_for_folder(root.parent.name)
        default_domain = sig_dom or (parent_proposed if parent_proposed != "Unclassified" else None)
        if default_domain and default_domain not in domains_list:
            default_domain = None
        return {
            "root_path": str(root),
            "is_file": True,
            "suggested_name": root.name,
            "total_files": 1,
            "total_bytes": fsize,
            "root_level_files": 1,
            "truncated": False,
            "default_domain": default_domain,
            "proposed_folder_domain_map": {},
            "subfolders": [],
            "extensions": [{"ext": ext, "count": 1}],
            "canonical_domains": domains_list,
        }

    if not root.is_dir():
        raise ValueError(f"Path must be a folder or file: {root}")

    ext_counts: Counter[str] = Counter()
    folder_stats: dict[str, dict[str, Any]] = {}
    root_level_files = 0
    total_files = 0
    total_bytes = 0
    truncated = False

    # Initialize top-level directories first so even empty dirs appear cleanly
    for entry in sorted(root.iterdir(), key=lambda p: p.name.lower()):
        if entry.name.startswith("."):
            continue
        if entry.is_dir():
            folder_stats[entry.name] = {
                "folder": entry.name,
                "proposed_domain": propose_domain_for_folder(entry.name),
                "file_count": 0,
                "total_bytes": 0,
                "top_extensions": Counter(),
            }

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        current = Path(dirpath)
        rel = current.relative_to(root)
        top_folder = rel.parts[0] if rel.parts else None

        for fname in filenames:
            if fname.startswith("."):
                continue
            total_files += 1
            if total_files > max_files_scan:
                truncated = True
                break
            fpath = current / fname
            try:
                fsize = fpath.stat().st_size
            except OSError:
                fsize = 0
            ext = fpath.suffix.lower() or "(no ext)"
            ext_counts[ext] += 1
            total_bytes += fsize
            if top_folder and top_folder in folder_stats:
                folder_stats[top_folder]["file_count"] += 1
                folder_stats[top_folder]["total_bytes"] += fsize
                folder_stats[top_folder]["top_extensions"][ext] += 1
            else:
                root_level_files += 1
        if truncated:
            break

    subfolders = []
    proposed_map: dict[str, str] = {}
    for name, info in sorted(folder_stats.items(), key=lambda kv: kv[0].lower()):
        top_exts = [{"ext": e, "count": c} for e, c in info["top_extensions"].most_common(5)]
        subfolders.append(
            {
                "folder": name,
                "proposed_domain": info["proposed_domain"],
                "file_count": info["file_count"],
                "total_bytes": info["total_bytes"],
                "top_extensions": top_exts,
            }
        )
        if info["proposed_domain"] != "Unclassified":
            proposed_map[name] = info["proposed_domain"]

    # Suggest a default domain if folder itself matches a media/vault domain or platform signature
    sig_plat, sig_dom, _sig_ctype = _detect_path_signature(str(root))
    root_proposed = propose_domain_for_folder(root.name)
    default_domain = (
        root_proposed
        if root_proposed != "Unclassified"
        else (sig_dom if sig_dom and sig_dom != "Unclassified" else None)
    )
    if default_domain and default_domain not in domains_list:
        default_domain = None

    return {
        "root_path": str(root),
        "is_file": False,
        "suggested_name": root.name,
        "total_files": total_files,
        "total_bytes": total_bytes,
        "root_level_files": root_level_files,
        "truncated": truncated,
        "default_domain": default_domain,
        "proposed_folder_domain_map": proposed_map,
        "subfolders": subfolders,
        "extensions": [{"ext": e, "count": c} for e, c in ext_counts.most_common(20)],
        "canonical_domains": domains_list,
    }


@dataclass
class ClassificationOutcome:
    domain: str
    domain_source: str
    content_type: str
    source_platform: str
    privacy_label: str = "private"
    extra_tags: list[ExtractedTag] = field(default_factory=list)


def _detect_path_signature(rel_path_str: str) -> tuple[str | None, str | None, str | None]:
    # Normalize underscores/hyphens to spaces so word-boundary signatures match snake_case filenames too.
    normalized = re.sub(r"[_-]+", " ", rel_path_str)
    for pattern, platform, dom, ctype in _PATH_SIGNATURES:
        if pattern.search(rel_path_str) or pattern.search(normalized):
            return platform, dom, ctype
    return None, None, None


@dataclass
class RuleResolutionIndex:
    """In-memory lookup tables linking raw tags/identities to canonical Concepts & People."""

    concept_merge_target: dict[str, str] = field(default_factory=dict)
    concept_descendants: dict[str, set[str]] = field(default_factory=dict)
    concept_labels: dict[str, str] = field(default_factory=dict)
    concept_kinds: dict[str, str] = field(default_factory=dict)
    alias_to_concept_id: dict[str, str] = field(default_factory=dict)
    person_merge_target: dict[str, str] = field(default_factory=dict)
    person_names: dict[str, str] = field(default_factory=dict)
    person_relationship: dict[str, str] = field(default_factory=dict)
    identity_to_person_id: dict[str, str] = field(default_factory=dict)

    def resolve_concept_id(self, concept_id: str) -> str:
        cur = concept_id
        visited: set[str] = set()
        while cur in self.concept_merge_target and cur not in visited:
            visited.add(cur)
            cur = self.concept_merge_target[cur]
        return cur

    def expand_concept_ids(self, concept_ids: list[str], include_descendants: bool = True) -> set[str]:
        out: set[str] = set()
        for raw_cid in concept_ids:
            cid = str(raw_cid or "").strip()
            if not cid:
                continue
            target = self.resolve_concept_id(cid)
            if include_descendants and target in self.concept_descendants:
                out.update(self.concept_descendants[target])
            else:
                out.add(target)
        return out

    def resolve_person_id(self, person_id: str) -> str:
        cur = person_id
        visited: set[str] = set()
        while cur in self.person_merge_target and cur not in visited:
            visited.add(cur)
            cur = self.person_merge_target[cur]
        return cur


def build_rule_resolution_index(db: Database) -> RuleResolutionIndex:
    """Load canonical concept hierarchy, aliases, and people directory into an in-memory index."""
    idx = RuleResolutionIndex()
    with db.read() as conn:
        # 1. Concepts & hierarchy
        concept_rows = conn.execute(
            "SELECT id, pref_label, normalized_label, concept_kind, parent_id, status, merged_into_id FROM concepts"
        ).fetchall()
        children_by_parent: dict[str, list[str]] = {}
        active_concept_ids: list[str] = []
        for r in concept_rows:
            cid = r["id"]
            if r["status"] == "merged" and r["merged_into_id"]:
                idx.concept_merge_target[cid] = r["merged_into_id"]
                continue
            idx.concept_labels[cid] = r["pref_label"]
            idx.concept_kinds[cid] = r["concept_kind"] or "topic"
            if r["status"] != "ignored":
                active_concept_ids.append(cid)
                idx.alias_to_concept_id[r["normalized_label"]] = cid
                if r["parent_id"]:
                    children_by_parent.setdefault(r["parent_id"], []).append(cid)

        # Follow merges on parent links & build transitive descendants
        for cid in active_concept_ids:
            desc: set[str] = set()
            stack = [cid]
            while stack:
                cur = stack.pop()
                if cur in desc:
                    continue
                desc.add(cur)
                for child in children_by_parent.get(cur, ()):
                    stack.append(child)
            idx.concept_descendants[cid] = desc

        for ar in conn.execute("SELECT concept_id, normalized_value FROM concept_aliases").fetchall():
            target = idx.resolve_concept_id(ar["concept_id"])
            if target in idx.concept_descendants:
                idx.alias_to_concept_id[ar["normalized_value"]] = target

        # 2. People & identities
        people_rows = conn.execute(
            "SELECT id, display_name, relationship, status, merged_into_id FROM people"
        ).fetchall()
        for r in people_rows:
            pid = r["id"]
            if r["status"] == "merged" and r["merged_into_id"]:
                idx.person_merge_target[pid] = r["merged_into_id"]
                continue
            idx.person_names[pid] = r["display_name"]
            if r["status"] == "active":
                idx.person_relationship[pid] = (r["relationship"] or "").strip().lower()
                norm_display = normalize_identity_value("name", r["display_name"] or "")
                if norm_display:
                    idx.identity_to_person_id[norm_display] = pid

        for ir in conn.execute("SELECT person_id, normalized_value FROM person_identities").fetchall():
            target = idx.resolve_person_id(ir["person_id"])
            if target in idx.person_relationship:
                idx.identity_to_person_id[ir["normalized_value"]] = target

    return idx


_CONDITION_KEYS = (
    "path_contains",
    "title_contains",
    "ext_in",
    "domain_in",
    "content_type_in",
    "source_platform_in",
    "tag_present",
    "concept_ids",
    "person_ids",
    "person_relationships",
    "text_matches",
)


def has_effective_condition(conditions: dict[str, Any] | None) -> bool:
    if not conditions:
        return False
    for key in _CONDITION_KEYS:
        val = conditions.get(key)
        if isinstance(val, str) and val.strip():
            return True
        if isinstance(val, (list, tuple, set)) and any(str(v).strip() for v in val):
            return True
    return False


def evaluate_rule_conditions(
    conditions: dict[str, Any],
    ctx: dict[str, Any],
    index: RuleResolutionIndex | None = None,
) -> bool:
    """Evaluate all conditions in a classification rule (logical AND across specified keys)."""
    if not has_effective_condition(conditions):
        return False

    path_str = str(ctx.get("canonical_path") or "").lower()
    title_str = str(ctx.get("title") or "").lower()
    ext_str = str(ctx.get("extension") or "").lower()
    domain_str = str(ctx.get("domain") or "")
    ctype_str = str(ctx.get("content_type") or "")
    platform_str = str(ctx.get("source_platform") or "")
    text_blob = str(ctx.get("text_blob") or "")
    tags_norm: set[str] = set(ctx.get("tags_norm") or ())
    item_concept_ids: set[str] = set(ctx.get("concept_ids") or ())
    item_person_ids: set[str] = set(ctx.get("person_ids") or ())
    item_person_rels: set[str] = set(ctx.get("person_relationships") or ())

    if "path_contains" in conditions and conditions["path_contains"]:
        raw = conditions["path_contains"]
        needles = [raw] if isinstance(raw, str) else list(raw)
        if not any(str(n).strip().lower() in path_str for n in needles if str(n).strip()):
            return False

    if "title_contains" in conditions and conditions["title_contains"]:
        raw = conditions["title_contains"]
        needles = [raw] if isinstance(raw, str) else list(raw)
        if not any(str(n).strip().lower() in title_str for n in needles if str(n).strip()):
            return False

    if "ext_in" in conditions and conditions["ext_in"]:
        allowed = {
            (e.lower() if e.startswith(".") else f".{e.lower()}")
            for e in conditions["ext_in"]
            if str(e).strip()
        }
        if ext_str not in allowed:
            return False

    if "domain_in" in conditions and conditions["domain_in"]:
        allowed_d = {str(d).strip().lower() for d in conditions["domain_in"] if str(d).strip()}
        if domain_str.lower() not in allowed_d:
            return False

    if "content_type_in" in conditions and conditions["content_type_in"]:
        allowed_c = {str(c).strip().lower() for c in conditions["content_type_in"] if str(c).strip()}
        if ctype_str.lower() not in allowed_c:
            return False

    if "source_platform_in" in conditions and conditions["source_platform_in"]:
        allowed_p = {str(p).strip().lower() for p in conditions["source_platform_in"] if str(p).strip()}
        if platform_str.lower() not in allowed_p:
            return False

    if "concept_ids" in conditions and conditions["concept_ids"]:
        raw_cids = conditions["concept_ids"]
        cid_list = [raw_cids] if isinstance(raw_cids, str) else list(raw_cids)
        include_desc = bool(conditions.get("include_descendants", True))
        if index is not None:
            target_cids = index.expand_concept_ids(cid_list, include_descendants=include_desc)
        else:
            target_cids = {str(c).strip() for c in cid_list if str(c).strip()}
        if not (item_concept_ids & target_cids):
            return False

    if "person_ids" in conditions and conditions["person_ids"]:
        raw_pids = conditions["person_ids"]
        pid_list = [raw_pids] if isinstance(raw_pids, str) else list(raw_pids)
        if index is not None:
            target_pids = {index.resolve_person_id(str(p).strip()) for p in pid_list if str(p).strip()}
        else:
            target_pids = {str(p).strip() for p in pid_list if str(p).strip()}
        if not (item_person_ids & target_pids):
            return False

    if "person_relationships" in conditions and conditions["person_relationships"]:
        raw_rels = conditions["person_relationships"]
        rel_list = [raw_rels] if isinstance(raw_rels, str) else list(raw_rels)
        target_rels = {str(r).strip().lower() for r in rel_list if str(r).strip()}
        if not (item_person_rels & target_rels):
            return False

    if "tag_present" in conditions and conditions["tag_present"]:
        raw = conditions["tag_present"]
        needles = [raw] if isinstance(raw, str) else list(raw)
        matched_tag = False
        for n in needles:
            norm_n = normalize_tag(str(n))
            if not norm_n:
                continue
            if norm_n in tags_norm:
                matched_tag = True
                break
            if index is not None:
                cid = index.alias_to_concept_id.get(norm_n)
                if cid and (item_concept_ids & index.expand_concept_ids([cid], include_descendants=True)):
                    matched_tag = True
                    break
        if not matched_tag:
            return False

    if "text_matches" in conditions and conditions["text_matches"]:
        pattern = str(conditions["text_matches"]).strip()
        if pattern:
            try:
                if not re.search(pattern, text_blob, re.IGNORECASE):
                    return False
            except re.error:
                if pattern.lower() not in text_blob.lower():
                    return False

    return True


def _normalize_action_tags(raw_tags: Any) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    if not raw_tags:
        return out
    items = [raw_tags] if isinstance(raw_tags, (str, dict)) else list(raw_tags)
    for entry in items:
        if isinstance(entry, str) and entry.strip():
            out.append(("keyword", entry.strip()))
        elif isinstance(entry, dict) and str(entry.get("value", "")).strip():
            out.append((str(entry.get("tag_type", "keyword")).strip() or "keyword", str(entry["value"]).strip()))
    return out


def classify_at_import(
    *,
    file_path: Path,
    root_path: Path,
    source: dict[str, Any],
    extraction: ExtractionResult,
    saved_rules: list[dict[str, Any]],
    default_privacy_label: str = "private",
    resolution_index: RuleResolutionIndex | None = None,
    available_domains: list[str] | None = None,
) -> ClassificationOutcome:
    """Layer A (folder map + format/path signatures) followed by Layer B (saved rules)."""
    try:
        resolved_root = root_path.resolve()
        resolved_file = file_path.resolve()
        if resolved_root.is_file() or resolved_file == resolved_root:
            rel_str = resolved_file.name
            top_folder = None
        else:
            rel = resolved_file.relative_to(resolved_root)
            rel_str = str(rel).replace("\\", "/")
            top_folder = rel.parts[0] if len(rel.parts) > 1 else None
    except ValueError:
        rel_str = file_path.name
        top_folder = None

    sig_platform, sig_domain, sig_ctype = _detect_path_signature(rel_str)
    if not sig_platform and root_path:
        root_name = root_path.name
        if root_name:
            sig_platform, sig_domain, sig_ctype = _detect_path_signature(f"{root_name}/{rel_str}")

    # 1. Resolve source_platform
    source_platform = extraction.source_platform or "local_file"
    if source_platform == "local_file" and sig_platform:
        source_platform = sig_platform

    # 2. Resolve domain & domain_source
    folder_map: dict[str, str] = source.get("folder_domain_map") or {}
    mapped_folder_domain = None
    if top_folder:
        # Exact match first, then case-insensitive fallback
        if top_folder in folder_map and folder_map[top_folder]:
            mapped_folder_domain = folder_map[top_folder]
        else:
            for k, v in folder_map.items():
                if k.lower() == top_folder.lower() and v:
                    mapped_folder_domain = v
                    break

    valid_domain_map: dict[str, str] | None = (
        {d.lower(): d for d in available_domains if d} if available_domains is not None else None
    )

    def _valid_auto_domain(cand: str | None) -> str | None:
        if not cand:
            return None
        if valid_domain_map is None:
            return cand
        return valid_domain_map.get(cand.strip().lower())

    valid_ext_domain = _valid_auto_domain(extraction.suggested_domain)
    valid_sig_domain = _valid_auto_domain(sig_domain)

    if mapped_folder_domain:
        domain = mapped_folder_domain
        domain_source = "folder_rule"
    elif valid_ext_domain:
        domain = valid_ext_domain
        domain_source = "signature"
    elif valid_sig_domain:
        domain = valid_sig_domain
        domain_source = "signature"
    elif source.get("default_domain"):
        domain = str(source["default_domain"])
        domain_source = "folder_rule"
    else:
        domain = "Unclassified"
        domain_source = "auto"

    # 3. Resolve content_type
    content_type = extraction.content_type or "document"
    if content_type in {"document", "other", "web_archive"} and sig_ctype:
        content_type = sig_ctype
    elif content_type == "document":
        if domain == "Health":
            content_type = "health_record"
        elif domain == "Finance":
            content_type = "financial_record"
        elif domain == "Genealogy":
            content_type = "genealogy"

    # 4. Source default tags
    extra_tags: list[ExtractedTag] = []
    for raw_tag in source.get("default_tags") or []:
        if isinstance(raw_tag, str) and raw_tag.strip():
            extra_tags.append(ExtractedTag(tag_type="keyword", value=raw_tag.strip(), source="folder_rule"))

    privacy_label = default_privacy_label if default_privacy_label in VALID_PRIVACY_LABELS else "private"

    # 5. Layer B: Apply enabled saved rules in priority order
    text_blob = "\n".join([extraction.title or file_path.stem, *(c.text for c in extraction.chunks[:15])])
    tags_norm = {normalize_tag(t.value) for t in extraction.tags} | {normalize_tag(t.value) for t in extra_tags}
    resolved_concept_ids: set[str] = set()
    resolved_person_ids: set[str] = set()
    resolved_person_rels: set[str] = set()

    if resolution_index is not None:
        for t in [*extraction.tags, *extra_tags]:
            if t.tag_type == "person":
                display, _ptype, idents = parse_raw_person_label(t.value, source=t.source, source_platform=source_platform)
                candidates = [normalize_identity_value(itype, ival) for itype, ival in idents]
                if display:
                    candidates.append(normalize_identity_value("name", display))
                candidates.append(normalize_identity_value("name", t.value))
                for cand in candidates:
                    pid = resolution_index.identity_to_person_id.get(cand)
                    if pid:
                        resolved_person_ids.add(pid)
                        rel = resolution_index.person_relationship.get(pid, "")
                        if rel:
                            resolved_person_rels.add(rel)
            else:
                cleaned = clean_concept_label(t.value)
                parts = [p.strip() for p in cleaned.split("|") if p.strip()] if "|" in cleaned else [cleaned]
                for part in parts:
                    cid = resolution_index.alias_to_concept_id.get(normalize_tag(part))
                    if cid:
                        resolved_concept_ids.add(cid)

    for rule in saved_rules:
        if not rule.get("enabled", True):
            continue
        ctx = {
            "canonical_path": str(file_path.resolve()),
            "title": extraction.title or file_path.stem,
            "extension": file_path.suffix.lower(),
            "domain": domain,
            "content_type": content_type,
            "source_platform": source_platform,
            "text_blob": text_blob,
            "tags_norm": tags_norm,
            "concept_ids": resolved_concept_ids,
            "person_ids": resolved_person_ids,
            "person_relationships": resolved_person_rels,
        }
        if evaluate_rule_conditions(rule.get("conditions") or {}, ctx, index=resolution_index):
            actions = rule.get("actions") or {}
            if actions.get("set_domain"):
                domain = str(actions["set_domain"]).strip()
                domain_source = "custom_rule"
            if actions.get("set_content_type"):
                content_type = str(actions["set_content_type"]).strip()
            if actions.get("set_privacy_label") in VALID_PRIVACY_LABELS:
                privacy_label = str(actions["set_privacy_label"])
            for raw_cid in actions.get("add_concept_ids") or []:
                cid = resolution_index.resolve_concept_id(str(raw_cid)) if resolution_index else str(raw_cid)
                label = resolution_index.concept_labels.get(cid) if resolution_index else None
                if label:
                    extra_tags.append(ExtractedTag(tag_type="keyword", value=label, source="custom_rule"))
                    tags_norm.add(normalize_tag(label))
                    resolved_concept_ids.add(cid)
            for ttype, tval in _normalize_action_tags(actions.get("add_tags")):
                extra_tags.append(ExtractedTag(tag_type=ttype, value=tval, source="custom_rule"))
                tags_norm.add(normalize_tag(tval))
                if resolution_index:
                    cid = resolution_index.alias_to_concept_id.get(normalize_tag(tval))
                    if cid:
                        resolved_concept_ids.add(cid)

    return ClassificationOutcome(
        domain=domain,
        domain_source=domain_source,
        content_type=content_type,
        source_platform=source_platform,
        privacy_label=privacy_label,
        extra_tags=extra_tags,
    )


def enrich_rules(db: Database, rules: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Attach resolved canonical Tag and Person labels to rules for human-readable UI rendering."""
    if not rules:
        return []
    idx = build_rule_resolution_index(db)
    enriched: list[dict[str, Any]] = []
    for r in rules:
        cond = r.get("conditions") or {}
        act = r.get("actions") or {}

        cond_concepts = []
        for raw_cid in cond.get("concept_ids") or []:
            cid = idx.resolve_concept_id(str(raw_cid))
            cond_concepts.append(
                {
                    "id": cid,
                    "pref_label": idx.concept_labels.get(cid, str(raw_cid)),
                    "concept_kind": idx.concept_kinds.get(cid, "topic"),
                }
            )

        add_concepts = []
        for raw_cid in act.get("add_concept_ids") or []:
            cid = idx.resolve_concept_id(str(raw_cid))
            add_concepts.append(
                {
                    "id": cid,
                    "pref_label": idx.concept_labels.get(cid, str(raw_cid)),
                    "concept_kind": idx.concept_kinds.get(cid, "topic"),
                }
            )

        cond_people = []
        for raw_pid in cond.get("person_ids") or []:
            pid = idx.resolve_person_id(str(raw_pid))
            cond_people.append(
                {
                    "id": pid,
                    "display_name": idx.person_names.get(pid, str(raw_pid)),
                    "relationship": idx.person_relationship.get(pid, ""),
                }
            )

        out = dict(r)
        out["resolved"] = {
            "concepts": cond_concepts,
            "add_concepts": add_concepts,
            "people": cond_people,
        }
        enriched.append(out)
    return enriched


def _load_item_contexts(
    db: Database,
    *,
    need_text: bool = False,
    index: RuleResolutionIndex | None = None,
) -> list[dict[str, Any]]:
    idx = index or build_rule_resolution_index(db)
    with db.read() as conn:
        items = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, canonical_path, title, extension, domain, domain_source,
                       content_type, source_platform, privacy_label, user_notes
                FROM items
                """
            ).fetchall()
        ]
        tags_by_item: dict[str, set[str]] = {it["id"]: set() for it in items}
        for tr in conn.execute("SELECT item_id, normalized_value FROM item_tags").fetchall():
            if tr["item_id"] in tags_by_item:
                tags_by_item[tr["item_id"]].add(tr["normalized_value"])

        concepts_by_item: dict[str, set[str]] = {it["id"]: set() for it in items}
        for cr in conn.execute(
            """
            SELECT ic.item_id, ic.concept_id
            FROM item_concepts ic
            JOIN concepts c ON c.id = ic.concept_id
            WHERE c.status != 'ignored'
            """
        ).fetchall():
            if cr["item_id"] in concepts_by_item:
                concepts_by_item[cr["item_id"]].add(idx.resolve_concept_id(cr["concept_id"]))

        people_by_item: dict[str, set[str]] = {it["id"]: set() for it in items}
        rels_by_item: dict[str, set[str]] = {it["id"]: set() for it in items}
        for pr in conn.execute(
            """
            SELECT ip.item_id, ip.person_id
            FROM item_people ip
            JOIN people p ON p.id = ip.person_id
            WHERE p.status != 'ignored'
            """
        ).fetchall():
            if pr["item_id"] in people_by_item:
                pid = idx.resolve_person_id(pr["person_id"])
                people_by_item[pr["item_id"]].add(pid)
                rel = idx.person_relationship.get(pid, "")
                if rel:
                    rels_by_item[pr["item_id"]].add(rel)

        text_by_item: dict[str, str] = {}
        if need_text:
            for ch in conn.execute("SELECT item_id, text FROM chunks ORDER BY chunk_index ASC").fetchall():
                cur = text_by_item.get(ch["item_id"], "")
                if len(cur) < 20000:
                    text_by_item[ch["item_id"]] = (cur + "\n" + ch["text"]) if cur else ch["text"]

        for it in items:
            it["tags_norm"] = tags_by_item[it["id"]]
            it["concept_ids"] = concepts_by_item[it["id"]]
            it["person_ids"] = people_by_item[it["id"]]
            it["person_relationships"] = rels_by_item[it["id"]]
            it["text_blob"] = "\n".join(filter(None, [it["title"], it["user_notes"], text_by_item.get(it["id"], "")]))
        return items


def _item_would_change(
    m: dict[str, Any],
    actions: dict[str, Any],
    idx: RuleResolutionIndex,
    *,
    respect_manual: bool = True,
) -> bool:
    if not actions:
        return not (respect_manual and m["domain_source"] == "manual")
    if actions.get("set_domain"):
        target_domain = str(actions["set_domain"]).strip()
        if not (respect_manual and m["domain_source"] == "manual") and m["domain"] != target_domain:
            return True
    if actions.get("set_content_type"):
        if m["content_type"] != str(actions["set_content_type"]).strip():
            return True
    if actions.get("set_privacy_label") in VALID_PRIVACY_LABELS:
        if m["privacy_label"] != str(actions["set_privacy_label"]):
            return True
    for raw_cid in actions.get("add_concept_ids") or []:
        cid = idx.resolve_concept_id(str(raw_cid))
        if cid not in m["concept_ids"]:
            return True
    for _ttype, tval in _normalize_action_tags(actions.get("add_tags")):
        if normalize_tag(tval) not in m["tags_norm"]:
            return True
    return False


def preview_rule(
    db: Database,
    conditions: dict[str, Any],
    limit: int = 25,
    actions: dict[str, Any] | None = None,
    respect_manual: bool = True,
) -> dict[str, Any]:
    """Preview which existing archive items match a rule's conditions."""
    idx = build_rule_resolution_index(db)
    need_text = bool(conditions.get("text_matches"))
    contexts = _load_item_contexts(db, need_text=need_text, index=idx)
    matches = [c for c in contexts if evaluate_rule_conditions(conditions, c, index=idx)]
    manual_locked = sum(1 for m in matches if m["domain_source"] == "manual")
    would_change = sum(1 for m in matches if _item_would_change(m, actions or {}, idx, respect_manual=respect_manual))
    samples = [
        {
            "id": m["id"],
            "title": m["title"],
            "canonical_path": m["canonical_path"],
            "domain": m["domain"],
            "domain_source": m["domain_source"],
            "content_type": m["content_type"],
            "source_platform": m["source_platform"],
            "extension": m["extension"],
        }
        for m in matches[:limit]
    ]
    return {
        "match_count": len(matches),
        "manual_locked_count": manual_locked,
        "would_change_count": would_change,
        "samples": samples,
    }


def apply_rule(db: Database, rule: dict[str, Any], *, respect_manual: bool = True) -> dict[str, Any]:
    """Apply a single classification rule retroactively across the archive."""
    idx = build_rule_resolution_index(db)
    conditions = rule.get("conditions") or {}
    actions = rule.get("actions") or {}
    need_text = bool(conditions.get("text_matches"))
    contexts = _load_item_contexts(db, need_text=need_text, index=idx)
    matches = [c for c in contexts if evaluate_rule_conditions(conditions, c, index=idx)]

    now = utc_now_iso()
    updated_count = 0
    skipped_manual = 0
    add_tags = _normalize_action_tags(actions.get("add_tags"))
    add_concept_ids = [idx.resolve_concept_id(str(cid)) for cid in (actions.get("add_concept_ids") or []) if str(cid).strip()]

    with db.write() as conn:
        for m in matches:
            item_id = m["id"]
            changed = False
            if actions.get("set_domain"):
                target_domain = str(actions["set_domain"]).strip()
                if respect_manual and m["domain_source"] == "manual":
                    skipped_manual += 1
                elif m["domain"] != target_domain or m["domain_source"] != "custom_rule":
                    conn.execute(
                        "UPDATE items SET domain = ?, domain_source = 'custom_rule', updated_at = ? WHERE id = ?",
                        (target_domain, now, item_id),
                    )
                    changed = True
            if actions.get("set_content_type"):
                target_ct = str(actions["set_content_type"]).strip()
                if m["content_type"] != target_ct:
                    conn.execute(
                        "UPDATE items SET content_type = ?, updated_at = ? WHERE id = ?",
                        (target_ct, now, item_id),
                    )
                    changed = True
            if actions.get("set_privacy_label") in VALID_PRIVACY_LABELS:
                target_priv = str(actions["set_privacy_label"])
                if m["privacy_label"] != target_priv:
                    conn.execute(
                        "UPDATE items SET privacy_label = ?, updated_at = ? WHERE id = ?",
                        (target_priv, now, item_id),
                    )
                    changed = True
            for cid in add_concept_ids:
                label = idx.concept_labels.get(cid)
                if not label:
                    continue
                cur_ic = conn.execute(
                    """
                    INSERT OR IGNORE INTO item_concepts (item_id, concept_id, raw_label, normalized_label, source, verified)
                    VALUES (?, ?, ?, ?, 'custom_rule', 0)
                    """,
                    (item_id, cid, label, normalize_tag(label)),
                )
                cur_it = conn.execute(
                    """
                    INSERT OR IGNORE INTO item_tags (item_id, tag_type, value, normalized_value, source, verified)
                    VALUES (?, 'keyword', ?, ?, 'custom_rule', 0)
                    """,
                    (item_id, label, normalize_tag(label)),
                )
                if cur_ic.rowcount > 0 or cur_it.rowcount > 0:
                    changed = True
            for ttype, tval in add_tags:
                cur = conn.execute(
                    """
                    INSERT OR IGNORE INTO item_tags (item_id, tag_type, value, normalized_value, source, verified)
                    VALUES (?, ?, ?, ?, 'custom_rule', 0)
                    """,
                    (item_id, ttype, tval, normalize_tag(tval)),
                )
                cid = resolve_concept_in_tx(
                    conn,
                    item_id=item_id,
                    raw_label=tval,
                    tag_type=ttype,
                    source="manual",
                    verified=False,
                    default_status="canonical",
                )
                if cur.rowcount > 0 or (cid and cid not in m["concept_ids"]):
                    changed = True
            if changed:
                rebuild_item_fts(conn, item_id)
                updated_count += 1

    return {
        "rule_id": rule.get("id"),
        "rule_name": rule.get("name"),
        "matched": len(matches),
        "updated": updated_count,
        "skipped_manual_domain": skipped_manual,
    }


def apply_all_rules(db: Database, *, respect_manual: bool = True) -> dict[str, Any]:
    rules = RulesRepository(db).list_rules(enabled_only=True)
    results = [apply_rule(db, r, respect_manual=respect_manual) for r in rules]
    return {
        "rules_evaluated": len(rules),
        "total_updated": sum(r["updated"] for r in results),
        "details": results,
    }
