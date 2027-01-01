"""Reference-in-place scanner with 4-tier move relinking, incremental watcher sync, safe auto-delete, and cancellable jobs."""

from __future__ import annotations

import hashlib
import logging
import os
import queue
import threading
from pathlib import Path
from typing import Any

from lifescribe.classify.rules import build_rule_resolution_index, classify_at_import
from lifescribe.config import StorageConfig, utc_now_iso
from lifescribe.db.connection import Database
from lifescribe.db.repositories.career import CareerRepository
from lifescribe.db.repositories.finance import FinanceRepository
from lifescribe.db.repositories.health import HealthRepository
from lifescribe.db.repositories.items import ItemsRepository
from lifescribe.db.repositories.jobs import JobsRepository
from lifescribe.db.repositories.rules import RulesRepository
from lifescribe.db.repositories.settings import SettingsRepository
from lifescribe.db.repositories.sources import SourcesRepository
from lifescribe.extractors.media_metadata import (
    PHOTO_EXTENSIONS,
    VIDEO_EXTENSIONS,
    compute_photo_media_fingerprint,
    find_photo_sidecars,
    find_video_sidecars,
    generate_thumbnail,
)
from lifescribe.extractors.registry import ExtractorRegistry
from lifescribe.extractors.health_exports import (
    HealthBundleScanCache,
    find_health_bundle_companions,
    is_ignored_health_export_file,
    resolve_health_bundle_anchor,
)
from lifescribe.extractors.social_exports import is_ignored_facebook_export_file
from lifescribe.extractors.twitter_export import is_ignored_twitter_export_file
from lifescribe.extractors.wordpress_archive import (
    SUPPORTED_MANIFEST_FORMAT,
    detect_wordpress_archive,
    load_media_inventory,
    parse_manifest_item,
)

logger = logging.getLogger(__name__)

LARGE_FILE_THRESHOLD = 64 * 1024 * 1024  # 64 MB
SAMPLE_SLICE_BYTES = 1 * 1024 * 1024  # 1 MB
SIDECAR_EXTENSIONS = {".xmp", ".srt", ".vtt", ".txt"}


def compute_sidecar_hash(path: Path) -> str:
    """Compute a deterministic hash over any adjacent sidecars or multi-file bundle companions."""
    ext = path.suffix.lower()
    if ext in PHOTO_EXTENSIONS:
        sidecars = find_photo_sidecars(path)
    elif ext in VIDEO_EXTENSIONS:
        sidecars = find_video_sidecars(path)
    else:
        companions = find_health_bundle_companions(path)
        if not companions:
            return ""
        h = hashlib.sha256()
        base_dir = path.parent.resolve()
        for comp in companions:
            try:
                rel = comp.relative_to(base_dir).as_posix().lower()
            except ValueError:
                rel = comp.name.lower()
            h.update(rel.encode("utf-8"))
            h.update(b"\0")
            try:
                st = comp.stat()
                if st.st_size <= LARGE_FILE_THRESHOLD:
                    with comp.open("rb") as f:
                        while chunk := f.read(256 * 1024):
                            h.update(chunk)
                else:
                    h.update(compute_content_hash(comp).encode("ascii"))
            except OSError:
                continue
            h.update(b"\0")
        return h.hexdigest()
    if not sidecars:
        return ""
    h = hashlib.sha256()
    for sc in sorted(sidecars, key=lambda p: p.name.lower()):
        h.update(sc.name.lower().encode("utf-8"))
        try:
            with sc.open("rb") as f:
                while chunk := f.read(256 * 1024):
                    h.update(chunk)
        except OSError:
            continue
    return h.hexdigest()


def compute_content_hash(path: Path, sidecar_hash: str = "") -> str:
    """Full SHA-256 for files <= 64 MB; fast composite hash for files > 64 MB."""
    size = path.stat().st_size
    h = hashlib.sha256()
    if size <= LARGE_FILE_THRESHOLD:
        with path.open("rb") as f:
            while chunk := f.read(1024 * 1024):
                h.update(chunk)
        return h.hexdigest()

    # Composite fingerprint: size + first 1MB + middle 1MB + last 1MB + sidecar hash
    h.update(f"composite-v1:{size}:".encode())
    with path.open("rb") as f:
        h.update(f.read(SAMPLE_SLICE_BYTES))
        mid = max(0, (size // 2) - (SAMPLE_SLICE_BYTES // 2))
        f.seek(mid)
        h.update(f.read(SAMPLE_SLICE_BYTES))
        tail = max(0, size - SAMPLE_SLICE_BYTES)
        f.seek(tail)
        h.update(f.read(SAMPLE_SLICE_BYTES))
    if sidecar_hash:
        h.update(sidecar_hash.encode("ascii"))
    return "c:" + h.hexdigest()


def resolve_sidecar_parents(sidecar_path: Path) -> list[Path]:
    """If path is a photo/video sidecar or health bundle companion, find matching owning anchor file(s)."""
    health_anchor = resolve_health_bundle_anchor(sidecar_path)
    if health_anchor is not None:
        return [health_anchor]

    ext = sidecar_path.suffix.lower()
    if ext not in SIDECAR_EXTENSIONS:
        return []
    parent = sidecar_path.parent
    if not parent.is_dir():
        return []

    parents: list[Path] = []
    name = sidecar_path.name
    lower_name = name.lower()

    # Case 1: Double-extension sidecar like photo.jpg.xmp or clip.mp4.srt
    if ext in {".xmp", ".srt", ".vtt"}:
        base_candidate = parent / name[: -len(ext)]
        base_ext = base_candidate.suffix.lower()
        if ext == ".xmp" and base_ext in (PHOTO_EXTENSIONS | VIDEO_EXTENSIONS) and base_candidate.is_file():
            parents.append(base_candidate.resolve())
        elif ext in {".srt", ".vtt"} and base_ext in VIDEO_EXTENSIONS and base_candidate.is_file():
            parents.append(base_candidate.resolve())

    # Case 2: Stem-matching sidecar like photo.xmp, clip.srt, clip.transcript.txt, clip.txt
    if lower_name.endswith(".transcript.txt"):
        stem = name[: -len(".transcript.txt")]
        allowed_exts = VIDEO_EXTENSIONS
    else:
        stem = sidecar_path.stem
        allowed_exts = (PHOTO_EXTENSIONS | VIDEO_EXTENSIONS) if ext == ".xmp" else VIDEO_EXTENSIONS

    try:
        for sibling in parent.iterdir():
            if not sibling.is_file():
                continue
            if sibling.suffix.lower() in allowed_exts and sibling.stem.lower() == stem.lower():
                rp = sibling.resolve()
                if rp not in parents:
                    parents.append(rp)
    except OSError:
        pass
    return parents


_SQLITE_INT64_MASK = 0x7FFF_FFFF_FFFF_FFFF


def _stat_identity(st: os.stat_result) -> tuple[int | None, int | None]:
    """Return signed 63-bit-safe (st_dev, st_ino) values for SQLite INTEGER columns.

    On Windows with Python 3.12+, st_dev is an unsigned 64-bit volume serial that can
    exceed SQLite's signed 64-bit INTEGER max (2^63 - 1).
    """
    raw_dev = getattr(st, "st_dev", 0)
    raw_ino = getattr(st, "st_ino", 0)
    fdev = (int(raw_dev) & _SQLITE_INT64_MASK) if raw_dev else None
    fino = (int(raw_ino) & _SQLITE_INT64_MASK) if raw_ino else None
    return fdev, fino


def _is_hidden_relative(fpath: Path, root: Path) -> bool:
    try:
        rel = fpath.relative_to(root)
        return any(part.startswith(".") for part in rel.parts)
    except ValueError:
        return fpath.name.startswith(".")


def _discover_indexable_files(
    root: Path,
    include_hidden: bool = False,
    excluded_roots: list[Path] | None = None,
) -> list[Path]:
    """Walk root folder, skipping sidecars belonging to adjacent media and any nested child-source roots."""
    excl_norms = [Path(os.path.normcase(str(p.resolve()))) for p in (excluded_roots or [])]
    discovered: list[Path] = []
    health_cache = HealthBundleScanCache()
    for dirpath, dirnames, filenames in os.walk(root):
        if not include_hidden:
            dirnames[:] = [d for d in dirnames if not d.startswith(".")]
            filenames = [f for f in filenames if not f.startswith(".")]

        folder = Path(dirpath)
        if excl_norms:
            # Prune subdirectories that are themselves registered as separate child Sources
            kept_dirs: list[str] = []
            for d in dirnames:
                d_norm = Path(os.path.normcase(str((folder / d).resolve())))
                if any(d_norm == ex or d_norm.is_relative_to(ex) for ex in excl_norms):
                    continue
                kept_dirs.append(d)
            dirnames[:] = kept_dirs

        all_paths = [folder / f for f in filenames]
        attached_sidecars: set[Path] = set()

        for p in all_paths:
            ext = p.suffix.lower()
            if ext in PHOTO_EXTENSIONS:
                for sc in find_photo_sidecars(p):
                    attached_sidecars.add(sc.resolve())
            elif ext in VIDEO_EXTENSIONS:
                for sc in find_video_sidecars(p):
                    attached_sidecars.add(sc.resolve())

        for p in all_paths:
            rp = p.resolve()
            if rp in attached_sidecars:
                continue
            if (
                is_ignored_facebook_export_file(rp)
                or is_ignored_twitter_export_file(rp)
                or is_ignored_health_export_file(rp, cache=health_cache)
            ):
                continue
            if excl_norms:
                p_norm = Path(os.path.normcase(str(rp)))
                if any(p_norm == ex or p_norm.is_relative_to(ex) for ex in excl_norms):
                    continue
            discovered.append(rp)

    discovered.sort(key=lambda p: str(p).lower())
    return discovered


class _RelinkIndex:
    """In-memory multi-tier lookup index for matching moved/renamed (and possibly metadata-edited) files."""

    def __init__(self, source_id: str, candidates: list[dict[str, Any]]) -> None:
        self.source_id = source_id
        self.claimed_ids: set[str] = set()
        self._by_ino: dict[tuple[int, int], list[dict[str, Any]]] = {}
        self._by_hash: dict[str, list[dict[str, Any]]] = {}
        self._by_media_fp: dict[str, list[dict[str, Any]]] = {}
        self._seen_ids: set[str] = set()

        # Sort so same-source candidates are always preferred before cross-source candidates
        ordered = sorted(candidates, key=lambda r: (0 if r.get("source_id") == source_id else 1))
        for row in ordered:
            self.add(row)

    def add(self, row: dict[str, Any]) -> None:
        iid = row["id"]
        if iid in self._seen_ids:
            return
        self._seen_ids.add(iid)
        fdev = row.get("file_dev")
        fino = row.get("file_ino")
        if fdev and fino:
            self._by_ino.setdefault((int(fdev), int(fino)), []).append(row)
        ch = row.get("content_hash")
        if ch:
            self._by_hash.setdefault(str(ch), []).append(row)
        mfp = row.get("media_fingerprint")
        if mfp:
            self._by_media_fp.setdefault(str(mfp), []).append(row)

    @property
    def has_media_fingerprints(self) -> bool:
        return bool(self._by_media_fp)

    def _pick(self, rows: list[dict[str, Any]] | None) -> dict[str, Any] | None:
        if not rows:
            return None
        for r in rows:
            if r["id"] not in self.claimed_ids:
                return r
        return None

    def match(
        self,
        *,
        file_dev: int | None,
        file_ino: int | None,
        content_hash: str,
        media_fingerprint: str = "",
    ) -> tuple[dict[str, Any] | None, str]:
        """Match in priority order: (dev, ino) -> content_hash -> photo media_fingerprint."""
        if file_dev and file_ino:
            hit = self._pick(self._by_ino.get((int(file_dev), int(file_ino))))
            if hit:
                return hit, "inode"
        if content_hash:
            hit = self._pick(self._by_hash.get(content_hash))
            if hit:
                return hit, "content_hash"
        if media_fingerprint:
            hit = self._pick(self._by_media_fp.get(media_fingerprint))
            if hit:
                return hit, "media_fingerprint"
        return None, ""

    def claim(self, item_id: str) -> None:
        self.claimed_ids.add(item_id)


class ScanManager:
    """Reference-in-place scanner with 4-tier move relinking, incremental watcher sync, safe auto-delete, and job queue."""

    def __init__(
        self,
        storage: StorageConfig,
        db: Database,
        registry: ExtractorRegistry | None = None,
    ) -> None:
        self.storage = storage
        self.db = db
        self.registry = registry or ExtractorRegistry()
        self.sources_repo = SourcesRepository(db)
        self.items_repo = ItemsRepository(db)
        self.finance_repo = FinanceRepository(db)
        self.career_repo = CareerRepository(db)
        self.health_repo = HealthRepository(db)
        self.rules_repo = RulesRepository(db)
        self.jobs_repo = JobsRepository(db)
        self.settings_repo = SettingsRepository(db)

        self._queue: queue.Queue[tuple[Any, ...] | None] = queue.Queue()
        self._cancel_events: dict[str, threading.Event] = {}
        self._lock = threading.Lock()
        self._pause_event = threading.Event()
        self._pause_event.set()  # set = running, clear = paused
        self._idle_event = threading.Event()
        self._idle_event.set()
        self._stopped = False

        # Mark any orphaned running/queued jobs from a previous crash as interrupted
        self.jobs_repo.mark_interrupted_on_startup()

        self._worker = threading.Thread(target=self._worker_loop, name="lifescribe-scanner", daemon=True)
        self._worker.start()

    def pause(self, timeout: float = 15.0) -> None:
        """Pause background scan worker and wait until any active step yields/finishes."""
        self._pause_event.clear()
        self._idle_event.wait(timeout=timeout)

    def resume(self) -> None:
        self._pause_event.set()

    def close(self) -> None:
        self._stopped = True
        with self._lock:
            for ev in self._cancel_events.values():
                ev.set()
        self._pause_event.set()
        self._queue.put(None)
        if self._worker.is_alive():
            self._worker.join(timeout=5.0)

    def enqueue_scan(self, source_id: str) -> dict[str, Any]:
        source = self.sources_repo.get(source_id)
        if not source:
            raise ValueError(f"Source not found: {source_id}")
        job = self.jobs_repo.create(
            "scan",
            payload={
                "source_id": source_id,
                "source_name": source["name"],
                "root_path": source["root_path"],
                "discovered": 0,
                "processed": 0,
                "added": 0,
                "updated": 0,
                "moved": 0,
                "skipped": 0,
                "missing": 0,
                "deleted": 0,
                "offline": 0,
                "failed": 0,
                "mass_delete_guard_triggered": False,
            },
            status="queued",
        )
        with self._lock:
            self._cancel_events[job["id"]] = threading.Event()
        self._queue.put(("scan", job["id"], source_id))
        return job

    def enqueue_watch_sync(
        self,
        source_id: str,
        *,
        changed_paths: list[str],
        deleted_paths: list[str],
        moved_pairs: list[tuple[str, str]],
    ) -> None:
        """Queue an incremental watcher reconciliation batch onto the serialized scanner thread."""
        if self._stopped:
            return
        self._queue.put(("watch_sync", source_id, list(changed_paths), list(deleted_paths), list(moved_pairs)))

    def cancel_job(self, job_id: str) -> dict[str, Any] | None:
        job = self.jobs_repo.get(job_id)
        if not job:
            return None
        with self._lock:
            ev = self._cancel_events.get(job_id)
            if ev:
                ev.set()
        if job["status"] == "queued":
            return self.jobs_repo.update(job_id, status="cancelled")
        return job

    def _worker_loop(self) -> None:
        while not self._stopped:
            self._pause_event.wait()
            try:
                task = self._queue.get(timeout=0.5)
            except queue.Empty:
                continue
            if task is None:
                break
            self._idle_event.clear()
            kind = task[0]
            try:
                if kind == "scan":
                    _, job_id, source_id = task
                    try:
                        self.scan_source_sync(source_id, job_id=job_id)
                    except Exception as exc:
                        logger.exception("Scan job %s failed", job_id)
                        self.jobs_repo.update(job_id, status="failed", payload_patch={"error": str(exc)})
                    finally:
                        with self._lock:
                            self._cancel_events.pop(job_id, None)
                elif kind == "watch_sync":
                    _, source_id, changed_paths, deleted_paths, moved_pairs = task
                    try:
                        self.reconcile_paths_sync(
                            source_id,
                            changed_paths=changed_paths,
                            deleted_paths=deleted_paths,
                            moved_pairs=moved_pairs,
                        )
                    except Exception:
                        logger.exception("Watcher incremental sync failed for source %s", source_id)
            finally:
                self._idle_event.set()
                self._queue.task_done()

    def _apply_missing_policy(
        self,
        *,
        source: dict[str, Any],
        missing_ids: list[str],
        total_source_items: int,
        guard_threshold: int,
        stats: dict[str, Any],
    ) -> None:
        """Apply source delete_policy with mass-deletion circuit breaker protection."""
        if not missing_ids:
            return
        policy = str(source.get("delete_policy") or "auto_delete")
        if policy == "auto_delete":
            ratio = len(missing_ids) / max(1, total_source_items)
            if (
                guard_threshold > 0
                and total_source_items >= 10
                and len(missing_ids) >= guard_threshold
                and ratio > 0.25
            ):
                # Safety circuit breaker: mark missing and alert user rather than silently purging a large fraction
                self.items_repo.mark_availability(missing_ids, "missing")
                stats["missing"] += len(missing_ids)
                stats["mass_delete_guard_triggered"] = True
                logger.warning(
                    "Mass-deletion guard triggered for source %s (%d/%d items missing); marked missing for review.",
                    source["name"],
                    len(missing_ids),
                    total_source_items,
                )
            else:
                res = self.items_repo.delete_items(missing_ids, thumbnails_dir=self.storage.thumbnails_dir)
                stats["deleted"] += int(res["deleted"])
        else:
            self.items_repo.mark_availability(missing_ids, "missing")
            stats["missing"] += len(missing_ids)

    def scan_source_sync(self, source_id: str, job_id: str | None = None) -> dict[str, Any]:
        """Run a full reference-in-place scan + reconciliation synchronously (also used by worker thread)."""
        source = self.sources_repo.get(source_id)
        if not source:
            raise ValueError(f"Source not found: {source_id}")

        if job_id is None:
            job = self.jobs_repo.create(
                "scan",
                payload={"source_id": source_id, "source_name": source["name"], "root_path": source["root_path"]},
                status="running",
            )
            job_id = job["id"]
        else:
            job = self.jobs_repo.get(job_id)
            if job and job["status"] == "cancelled":
                return job
            self.jobs_repo.update(job_id, status="running")

        with self._lock:
            cancel_event = self._cancel_events.setdefault(job_id, threading.Event())

        stats: dict[str, Any] = {
            "source_id": source_id,
            "source_name": source["name"],
            "root_path": source["root_path"],
            "discovered": 0,
            "processed": 0,
            "added": 0,
            "updated": 0,
            "moved": 0,
            "skipped": 0,
            "missing": 0,
            "deleted": 0,
            "offline": 0,
            "failed": 0,
            "sub_items": 0,
            "offline_root": False,
            "mass_delete_guard_triggered": False,
        }

        settings = self.settings_repo.get_all()
        guard_threshold = int(settings.get("mass_delete_guard_threshold", 50))

        root = Path(source["root_path"])
        if not root.exists():
            # If this was a single-file source whose parent folder still exists, apply missing/delete policy;
            # if the parent/volume is unreachable, ALWAYS mark 'offline' and NEVER auto-delete!
            existing_rows_check = self.items_repo.list_top_level_for_source(source_id)
            if (
                root.parent.exists()
                and len(existing_rows_check) == 1
                and existing_rows_check[0]["canonical_path"] == str(root)
            ):
                self._apply_missing_policy(
                    source=source,
                    missing_ids=[existing_rows_check[0]["id"]],
                    total_source_items=1,
                    guard_threshold=guard_threshold,
                    stats=stats,
                )
            else:
                offline_count = self.items_repo.mark_source_offline(source_id)
                stats["offline"] = offline_count
                stats["offline_root"] = True
            self.jobs_repo.update(job_id, status="completed", payload_patch=stats)
            return self.jobs_repo.get(job_id) or stats

        include_hidden = bool(settings.get("scan_hidden_files", False))
        use_exiftool = bool(settings.get("use_exiftool", True))
        gen_thumbs = bool(settings.get("generate_thumbnails", True))
        default_privacy = str(settings.get("default_privacy_label", "private"))
        saved_rules = self.rules_repo.list_rules(enabled_only=True)
        self._rule_resolution_index = build_rule_resolution_index(self.db)

        # Dedicated manifest-driven ingestion for WordPress Markdown Archive Kit vaults
        if root.is_dir():
            wp_det = detect_wordpress_archive(root)
            if wp_det is not None:
                if not wp_det.get("valid"):
                    stats["failed"] += 1
                    stats["error"] = wp_det.get("error") or "Invalid WordPress Markdown Archive."
                    self.jobs_repo.update(job_id, status="failed", payload_patch=stats)
                    return self.jobs_repo.get(job_id) or stats
                return self._scan_wordpress_archive_sync(
                    source=source,
                    root=root,
                    job_id=job_id,
                    wp_det=wp_det,
                    stats=stats,
                    cancel_event=cancel_event,
                    gen_thumbs=gen_thumbs,
                )

        existing_rows = self.items_repo.list_top_level_for_source(source_id)
        existing_by_path: dict[str, dict[str, Any]] = {r["canonical_path"]: r for r in existing_rows}

        if root.is_file():
            discovered_files = [root.resolve()]
        elif root.is_dir():
            # Exclude any nested child folders/files registered as separate Sources to prevent double-indexing
            root_norm = Path(os.path.normcase(str(root.resolve())))
            child_source_roots: list[Path] = []
            for other in self.sources_repo.list_sources():
                if other["id"] == source_id or not other.get("root_path"):
                    continue
                try:
                    other_p = Path(other["root_path"]).expanduser().resolve()
                    other_norm = Path(os.path.normcase(str(other_p)))
                    if other_norm != root_norm and other_norm.is_relative_to(root_norm):
                        child_source_roots.append(other_p)
                except OSError:
                    continue
            discovered_files = _discover_indexable_files(
                root,
                include_hidden=include_hidden,
                excluded_roots=child_source_roots,
            )
        else:
            discovered_files = []
        discovered_set = {str(p) for p in discovered_files}
        stats["discovered"] = len(discovered_files)
        self.jobs_repo.update(job_id, payload_patch=stats)

        # Missing candidates from this scan + cross-source previously missing/offline items
        missing_candidates_by_path: dict[str, dict[str, Any]] = {
            p: row
            for p, row in existing_by_path.items()
            if p not in discovered_set and row["availability"] != "missing"
        }
        relink_candidates = list(missing_candidates_by_path.values())
        relink_candidates.extend(self.items_repo.list_relink_candidates())
        relink_index = _RelinkIndex(source_id, relink_candidates)

        for idx, fpath in enumerate(discovered_files, 1):
            if cancel_event.is_set() or self._stopped:
                self.jobs_repo.update(job_id, status="cancelled", payload_patch=stats)
                return self.jobs_repo.get(job_id) or stats
            self._pause_event.wait()

            path_str = str(fpath)
            try:
                st = fpath.stat()
                fsize = int(st.st_size)
                fmtime = float(st.st_mtime)
                fdev, fino = _stat_identity(st)
            except OSError:
                stats["failed"] += 1
                stats["processed"] = idx
                continue

            sidecar_hash = compute_sidecar_hash(fpath)
            existing = existing_by_path.get(path_str)

            # 1. Fast skip unchanged file (unless a newly registered/upgraded extractor now claims it)
            needs_extractor_upgrade = existing is not None and (
                (
                    (
                        existing.get("extraction_status") == "unsupported"
                        or existing.get("extractor_name") == "unsupported_inventory"
                    )
                    and self.registry.select(fpath).name != existing.get("extractor_name")
                )
                or (
                    existing.get("extractor_name") == "linkedin_export"
                    and '"posts_count"' not in (existing.get("metadata_json") or "")
                )
            )
            if (
                existing is not None
                and not needs_extractor_upgrade
                and existing["file_size"] == fsize
                and existing["file_mtime"] is not None
                and abs(float(existing["file_mtime"]) - fmtime) < 0.01
                and (existing["sidecar_hash"] or "") == sidecar_hash
            ):
                if existing["availability"] != "available":
                    self.items_repo.mark_availability([existing["id"]], "available")
                stats["skipped"] += 1
                stats["processed"] = idx
                if idx % 25 == 0:
                    self.jobs_repo.update(job_id, payload_patch=stats)
                continue

            try:
                content_hash = compute_content_hash(fpath, sidecar_hash)
            except OSError:
                stats["failed"] += 1
                stats["processed"] = idx
                continue

            media_fp = ""
            is_photo = fpath.suffix.lower() in PHOTO_EXTENSIONS
            if is_photo:
                media_fp = compute_photo_media_fingerprint(fpath)

            # 2. Moved or renamed file? (4-tier cascade: inode -> content_hash -> photo pixel fingerprint, same or cross-source)
            if existing is None:
                moved_item, match_reason = relink_index.match(
                    file_dev=fdev,
                    file_ino=fino,
                    content_hash=content_hash,
                    media_fingerprint=media_fp if (is_photo and relink_index.has_media_fingerprints) else "",
                )
                if moved_item is not None:
                    relink_index.claim(moved_item["id"])
                    missing_candidates_by_path.pop(moved_item["canonical_path"], None)
                    self.items_repo.relink_moved_item(
                        item_id=moved_item["id"],
                        source_id=source_id,
                        new_path=path_str,
                        new_title=fpath.stem,
                        file_size=fsize,
                        file_mtime=fmtime,
                        sidecar_hash=sidecar_hash,
                        file_dev=fdev,
                        file_ino=fino,
                    )
                    # If bytes or sidecar changed alongside the move (e.g., XMP added + moved!), re-extract in place preserving manual!
                    needs_refresh = (
                        match_reason != "content_hash"
                        or (moved_item.get("content_hash") or "") != content_hash
                        or (moved_item.get("sidecar_hash") or "") != sidecar_hash
                    )
                    if needs_refresh:
                        self._extract_and_persist(
                            fpath=fpath,
                            root=root,
                            source=source,
                            existing_item_id=moved_item["id"],
                            content_hash=content_hash,
                            sidecar_hash=sidecar_hash,
                            file_size=fsize,
                            file_mtime=fmtime,
                            file_dev=fdev,
                            file_ino=fino,
                            media_fingerprint=media_fp,
                            saved_rules=saved_rules,
                            default_privacy=default_privacy,
                            use_exiftool=use_exiftool,
                            gen_thumbs=gen_thumbs,
                            stats=stats,
                        )
                    stats["moved"] += 1
                    stats["processed"] = idx
                    if idx % 25 == 0:
                        self.jobs_repo.update(job_id, payload_patch=stats)
                    continue

            # 3. Updated in place OR newly discovered file
            is_update = existing is not None
            self._extract_and_persist(
                fpath=fpath,
                root=root,
                source=source,
                existing_item_id=existing["id"] if existing else None,
                content_hash=content_hash,
                sidecar_hash=sidecar_hash,
                file_size=fsize,
                file_mtime=fmtime,
                file_dev=fdev,
                file_ino=fino,
                media_fingerprint=media_fp,
                saved_rules=saved_rules,
                default_privacy=default_privacy,
                use_exiftool=use_exiftool,
                gen_thumbs=gen_thumbs,
                stats=stats,
            )
            if is_update:
                stats["updated"] += 1
            else:
                stats["added"] += 1
            stats["processed"] = idx
            if idx % 10 == 0:
                self.jobs_repo.update(job_id, payload_patch=stats)

        # 4. Handle remaining missing files according to source delete_policy (+ circuit breaker)
        remaining_missing_ids = [
            row["id"]
            for row in missing_candidates_by_path.values()
            if row["id"] not in relink_index.claimed_ids
        ]
        self._apply_missing_policy(
            source=source,
            missing_ids=remaining_missing_ids,
            total_source_items=len(existing_rows),
            guard_threshold=guard_threshold,
            stats=stats,
        )

        self.sources_repo.mark_scanned(source_id, utc_now_iso())
        self.jobs_repo.update(job_id, status="completed", payload_patch=stats)
        return self.jobs_repo.get(job_id) or stats

    def reconcile_paths_sync(
        self,
        source_id: str,
        *,
        changed_paths: list[str],
        deleted_paths: list[str],
        moved_pairs: list[tuple[str, str]],
    ) -> dict[str, Any]:
        """Incrementally reconcile a debounced batch of OS filesystem events for one source."""
        source = self.sources_repo.get(source_id)
        if not source or not source.get("enabled", True):
            return {"skipped_source": True}

        root = Path(source["root_path"])
        if not root.exists():
            # Volume/folder went offline — NEVER auto-delete!
            offline_count = self.items_repo.mark_source_offline(source_id)
            if offline_count > 0:
                self.jobs_repo.create(
                    "watch_sync",
                    payload={
                        "source_id": source_id,
                        "source_name": source["name"],
                        "root_path": source["root_path"],
                        "added": 0,
                        "updated": 0,
                        "moved": 0,
                        "skipped": 0,
                        "missing": 0,
                        "deleted": 0,
                        "offline": offline_count,
                        "failed": 0,
                        "offline_root": True,
                        "mass_delete_guard_triggered": False,
                    },
                    status="completed",
                )
            return {"offline": offline_count, "offline_root": True}

        # WordPress Markdown Archive Kit vaults are manifest-driven; rescan via manifest
        if root.is_dir() and detect_wordpress_archive(root) is not None:
            self.scan_source_sync(source["id"])
            return {"status": "updated", "item": self.items_repo.get_detail(item_id)}

        settings = self.settings_repo.get_all()
        include_hidden = bool(settings.get("scan_hidden_files", False))
        use_exiftool = bool(settings.get("use_exiftool", True))
        gen_thumbs = bool(settings.get("generate_thumbnails", True))
        default_privacy = str(settings.get("default_privacy_label", "private"))
        guard_threshold = int(settings.get("mass_delete_guard_threshold", 50))
        saved_rules = self.rules_repo.list_rules(enabled_only=True)
        self._rule_resolution_index = build_rule_resolution_index(self.db)

        stats: dict[str, Any] = {
            "source_id": source_id,
            "source_name": source["name"],
            "root_path": source["root_path"],
            "added": 0,
            "updated": 0,
            "moved": 0,
            "skipped": 0,
            "missing": 0,
            "deleted": 0,
            "offline": 0,
            "failed": 0,
            "sub_items": 0,
            "offline_root": False,
            "mass_delete_guard_triggered": False,
        }

        existing_rows = self.items_repo.list_top_level_for_source(source_id)
        existing_by_path: dict[str, dict[str, Any]] = {r["canonical_path"]: r for r in existing_rows}

        # Step A: Process direct OS move/rename events first (files AND whole folders!)
        handled_changed: set[str] = set()
        handled_deleted: set[str] = set()

        for old_raw, new_raw in moved_pairs:
            old_p = Path(old_raw).resolve()
            new_p = Path(new_raw).resolve()
            old_str, new_str = str(old_p), str(new_p)

            # Check if a whole directory was moved/renamed
            if new_p.is_dir():
                count = self.items_repo.relink_moved_directory(
                    source_id=source_id,
                    old_dir=old_str,
                    new_dir=new_str,
                )
                if count > 0:
                    stats["moved"] += count
                    existing_rows = self.items_repo.list_top_level_for_source(source_id)
                    existing_by_path = {r["canonical_path"]: r for r in existing_rows}
                continue

            # If a sidecar was moved/renamed, mark both old and new sidecar parents as changed
            old_sc_parents = resolve_sidecar_parents(old_p)
            new_sc_parents = resolve_sidecar_parents(new_p)
            if old_sc_parents or new_sc_parents:
                for p in old_sc_parents + new_sc_parents:
                    changed_paths.append(str(p))
                handled_deleted.add(old_str)
                handled_changed.add(new_str)
                continue

            # Regular file move within watched source
            moved_row = existing_by_path.get(old_str)
            if moved_row is not None and new_p.is_file():
                try:
                    st = new_p.stat()
                    fsize = int(st.st_size)
                    fmtime = float(st.st_mtime)
                    fdev, fino = _stat_identity(st)
                    sidecar_hash = compute_sidecar_hash(new_p)
                    self.items_repo.relink_moved_item(
                        item_id=moved_row["id"],
                        source_id=source_id,
                        new_path=new_str,
                        new_title=new_p.stem,
                        file_size=fsize,
                        file_mtime=fmtime,
                        sidecar_hash=sidecar_hash,
                        file_dev=fdev,
                        file_ino=fino,
                    )
                    existing_by_path.pop(old_str, None)
                    moved_row["canonical_path"] = new_str
                    existing_by_path[new_str] = moved_row
                    handled_deleted.add(old_str)

                    # If file content or sidecar also changed during the move, refresh metadata in place
                    if (
                        moved_row["file_size"] != fsize
                        or moved_row["file_mtime"] is None
                        or abs(float(moved_row["file_mtime"]) - fmtime) >= 0.01
                        or (moved_row.get("sidecar_hash") or "") != sidecar_hash
                    ):
                        content_hash = compute_content_hash(new_p, sidecar_hash)
                        media_fp = compute_photo_media_fingerprint(new_p) if new_p.suffix.lower() in PHOTO_EXTENSIONS else ""
                        self._extract_and_persist(
                            fpath=new_p,
                            root=root,
                            source=source,
                            existing_item_id=moved_row["id"],
                            content_hash=content_hash,
                            sidecar_hash=sidecar_hash,
                            file_size=fsize,
                            file_mtime=fmtime,
                            file_dev=fdev,
                            file_ino=fino,
                            media_fingerprint=media_fp,
                            saved_rules=saved_rules,
                            default_privacy=default_privacy,
                            use_exiftool=use_exiftool,
                            gen_thumbs=gen_thumbs,
                            stats=stats,
                        )
                    handled_changed.add(new_str)
                    stats["moved"] += 1
                except OSError:
                    stats["failed"] += 1

        # Step B: Normalize deleted_paths & expand sidecars to their parent media files
        effective_changed: list[Path] = []
        seen_changed: set[str] = set()

        def _add_changed(p: Path) -> None:
            rp = p.resolve()
            ps = str(rp)
            if ps in handled_changed or ps in seen_changed:
                return
            if not include_hidden and _is_hidden_relative(rp, root):
                return
            if (
                is_ignored_facebook_export_file(rp)
                or is_ignored_twitter_export_file(rp)
                or is_ignored_health_export_file(rp)
            ):
                return
            seen_changed.add(ps)
            effective_changed.append(rp)

        pending_missing_by_path: dict[str, dict[str, Any]] = {}
        for d_raw in deleted_paths:
            dp = Path(d_raw).resolve()
            ds = str(dp)
            if ds in handled_deleted:
                continue
            # If the path exists again (atomic save temp-swap!), treat as changed instead of deleted
            if dp.exists():
                if dp.is_file():
                    _add_changed(dp)
                continue
            # If a sidecar was deleted, refresh its parent photo/video instead of deleting anything
            sc_parents = resolve_sidecar_parents(dp)
            if sc_parents:
                for p in sc_parents:
                    _add_changed(p)
                continue
            # Direct file deletion
            if ds in existing_by_path:
                pending_missing_by_path[ds] = existing_by_path[ds]
            else:
                # Could be a deleted directory — gather any indexed items that lived underneath it
                prefix = ds.rstrip("\\/")
                for path_key, row in existing_by_path.items():
                    if path_key.startswith(prefix + "\\") or path_key.startswith(prefix + "/"):
                        if not Path(path_key).exists():
                            pending_missing_by_path[path_key] = row

        for c_raw in changed_paths:
            cp = Path(c_raw).resolve()
            if not cp.is_file():
                continue
            # Check if this path is an attached sidecar for an adjacent photo/video
            sc_parents = resolve_sidecar_parents(cp)
            if sc_parents:
                for p in sc_parents:
                    _add_changed(p)
                continue
            _add_changed(cp)

        # Build 4-tier relink index from batch-deleted items + cross-source previously missing/offline items
        relink_candidates = list(pending_missing_by_path.values())
        relink_candidates.extend(self.items_repo.list_relink_candidates())
        relink_index = _RelinkIndex(source_id, relink_candidates)

        # Step C: Process added & updated paths (resolving cut-and-paste / cross-folder moves before deleting!)
        for fpath in effective_changed:
            if self._stopped:
                break
            path_str = str(fpath)
            if not fpath.is_file():
                continue
            try:
                st = fpath.stat()
                fsize = int(st.st_size)
                fmtime = float(st.st_mtime)
                fdev, fino = _stat_identity(st)
            except OSError:
                stats["failed"] += 1
                continue

            sidecar_hash = compute_sidecar_hash(fpath)
            existing = existing_by_path.get(path_str)

            # Fast skip unchanged
            if (
                existing is not None
                and existing["file_size"] == fsize
                and existing["file_mtime"] is not None
                and abs(float(existing["file_mtime"]) - fmtime) < 0.01
                and (existing["sidecar_hash"] or "") == sidecar_hash
            ):
                if existing["availability"] != "available":
                    self.items_repo.mark_availability([existing["id"]], "available")
                stats["skipped"] += 1
                continue

            try:
                content_hash = compute_content_hash(fpath, sidecar_hash)
            except OSError:
                stats["failed"] += 1
                continue

            is_photo = fpath.suffix.lower() in PHOTO_EXTENSIONS
            media_fp = compute_photo_media_fingerprint(fpath) if is_photo else ""

            if existing is None:
                moved_item, match_reason = relink_index.match(
                    file_dev=fdev,
                    file_ino=fino,
                    content_hash=content_hash,
                    media_fingerprint=media_fp if (is_photo and relink_index.has_media_fingerprints) else "",
                )
                if moved_item is not None:
                    relink_index.claim(moved_item["id"])
                    pending_missing_by_path.pop(moved_item["canonical_path"], None)
                    self.items_repo.relink_moved_item(
                        item_id=moved_item["id"],
                        source_id=source_id,
                        new_path=path_str,
                        new_title=fpath.stem,
                        file_size=fsize,
                        file_mtime=fmtime,
                        sidecar_hash=sidecar_hash,
                        file_dev=fdev,
                        file_ino=fino,
                    )
                    needs_refresh = (
                        match_reason != "content_hash"
                        or (moved_item.get("content_hash") or "") != content_hash
                        or (moved_item.get("sidecar_hash") or "") != sidecar_hash
                    )
                    if needs_refresh:
                        self._extract_and_persist(
                            fpath=fpath,
                            root=root,
                            source=source,
                            existing_item_id=moved_item["id"],
                            content_hash=content_hash,
                            sidecar_hash=sidecar_hash,
                            file_size=fsize,
                            file_mtime=fmtime,
                            file_dev=fdev,
                            file_ino=fino,
                            media_fingerprint=media_fp,
                            saved_rules=saved_rules,
                            default_privacy=default_privacy,
                            use_exiftool=use_exiftool,
                            gen_thumbs=gen_thumbs,
                            stats=stats,
                        )
                    stats["moved"] += 1
                    continue

            is_update = existing is not None
            self._extract_and_persist(
                fpath=fpath,
                root=root,
                source=source,
                existing_item_id=existing["id"] if existing else None,
                content_hash=content_hash,
                sidecar_hash=sidecar_hash,
                file_size=fsize,
                file_mtime=fmtime,
                file_dev=fdev,
                file_ino=fino,
                media_fingerprint=media_fp,
                saved_rules=saved_rules,
                default_privacy=default_privacy,
                use_exiftool=use_exiftool,
                gen_thumbs=gen_thumbs,
                stats=stats,
            )
            if is_update:
                stats["updated"] += 1
            else:
                stats["added"] += 1

        # Step D: Process any genuinely deleted paths (re-verifying root still exists and files are absent)
        if root.exists():
            remaining_missing_ids = [
                row["id"]
                for p_str, row in pending_missing_by_path.items()
                if row["id"] not in relink_index.claimed_ids and not Path(p_str).exists()
            ]
            self._apply_missing_policy(
                source=source,
                missing_ids=remaining_missing_ids,
                total_source_items=len(existing_rows),
                guard_threshold=guard_threshold,
                stats=stats,
            )

        any_change = (
            stats["added"] + stats["updated"] + stats["moved"] + stats["deleted"] + stats["missing"] + stats["failed"]
        ) > 0
        if any_change:
            self.sources_repo.mark_scanned(source_id, utc_now_iso())
            self.jobs_repo.create("watch_sync", payload=stats, status="completed")
        return stats

    def rescan_item_sync(self, item_id: str) -> dict[str, Any]:
        """Force immediate re-extraction of a single item (even if mtime/size did not change)."""
        item = self.items_repo.get_detail(item_id)
        if not item:
            raise ValueError(f"Item not found: {item_id}")
        if item.get("parent_item_id"):
            raise ValueError("Cannot rescan a virtual child record directly; rescan its parent file.")

        source = self.sources_repo.get(item["source_id"])
        if not source:
            raise ValueError(f"Source not found for item: {item['source_id']}")

        root = Path(source["root_path"])
        fpath = Path(item["canonical_path"])

        if not root.exists():
            self.items_repo.mark_availability([item_id], "offline")
            return {"status": "offline", "item": self.items_repo.get_detail(item_id)}

        if not fpath.is_file():
            policy = str(source.get("delete_policy") or "auto_delete")
            if policy == "auto_delete":
                self.items_repo.delete_items([item_id], thumbnails_dir=self.storage.thumbnails_dir)
                return {"status": "deleted", "item_id": item_id}
            self.items_repo.mark_availability([item_id], "missing")
            return {"status": "missing", "item": self.items_repo.get_detail(item_id)}

        # WordPress Markdown Archive Kit vaults are manifest-driven; rescan via manifest
        if root.is_dir() and detect_wordpress_archive(root) is not None:
            self.scan_source_sync(source["id"])
            return {"status": "updated", "item": self.items_repo.get_detail(item_id)}

        settings = self.settings_repo.get_all()
        use_exiftool = bool(settings.get("use_exiftool", True))
        gen_thumbs = bool(settings.get("generate_thumbnails", True))
        default_privacy = str(settings.get("default_privacy_label", "private"))
        saved_rules = self.rules_repo.list_rules(enabled_only=True)
        self._rule_resolution_index = build_rule_resolution_index(self.db)

        st = fpath.stat()
        fsize = int(st.st_size)
        fmtime = float(st.st_mtime)
        fdev, fino = _stat_identity(st)
        sidecar_hash = compute_sidecar_hash(fpath)
        content_hash = compute_content_hash(fpath, sidecar_hash)
        media_fp = compute_photo_media_fingerprint(fpath) if fpath.suffix.lower() in PHOTO_EXTENSIONS else ""
        stats: dict[str, Any] = {"failed": 0, "sub_items": 0}

        self._extract_and_persist(
            fpath=fpath,
            root=root,
            source=source,
            existing_item_id=item_id,
            content_hash=content_hash,
            sidecar_hash=sidecar_hash,
            file_size=fsize,
            file_mtime=fmtime,
            file_dev=fdev,
            file_ino=fino,
            media_fingerprint=media_fp,
            saved_rules=saved_rules,
            default_privacy=default_privacy,
            use_exiftool=use_exiftool,
            gen_thumbs=gen_thumbs,
            stats=stats,
        )
        return {"status": "updated", "item": self.items_repo.get_detail(item_id)}

    def _extract_and_persist(
        self,
        *,
        fpath: Path,
        root: Path,
        source: dict[str, Any],
        existing_item_id: str | None,
        content_hash: str,
        sidecar_hash: str,
        file_size: int,
        file_mtime: float,
        file_dev: int | None = None,
        file_ino: int | None = None,
        media_fingerprint: str = "",
        saved_rules: list[dict[str, Any]],
        default_privacy: str,
        use_exiftool: bool,
        gen_thumbs: bool,
        stats: dict[str, Any],
    ) -> str:
        extraction = self.registry.extract(fpath, use_exiftool=use_exiftool)
        if extraction.extraction_status == "failed":
            stats["failed"] += 1

        available_domains = self.settings_repo.get_domains()
        valid_domain_map = {d.lower(): d for d in available_domains if d}

        outcome = classify_at_import(
            file_path=fpath,
            root_path=root,
            source=source,
            extraction=extraction,
            saved_rules=saved_rules,
            default_privacy_label=default_privacy,
            resolution_index=getattr(self, "_rule_resolution_index", None),
            available_domains=available_domains,
        )

        all_tags = [t.to_dict() for t in extraction.tags] + [t.to_dict() for t in outcome.extra_tags]
        item_id = self.items_repo.upsert_scanned_item(
            existing_item_id=existing_item_id,
            source_id=source["id"],
            parent_item_id=None,
            content_hash=content_hash,
            sidecar_hash=sidecar_hash,
            canonical_path=str(fpath),
            title=extraction.title or fpath.stem,
            extension=fpath.suffix.lower(),
            mime_type=extraction.mime_type,
            file_size=file_size,
            file_mtime=file_mtime,
            file_dev=file_dev,
            file_ino=file_ino,
            media_fingerprint=media_fingerprint,
            extraction_status=extraction.extraction_status,
            extractor_name=extraction.extractor_name,
            warning=extraction.warning,
            domain=outcome.domain,
            domain_source=outcome.domain_source,
            content_type=outcome.content_type,
            source_platform=outcome.source_platform,
            privacy_label=outcome.privacy_label,
            primary_date=extraction.primary_date,
            primary_date_type=extraction.primary_date_type,
            word_count=extraction.word_count,
            duration_seconds=extraction.duration_seconds,
            metadata=extraction.metadata,
            dates=[d.to_dict() for d in extraction.dates],
            locations=[loc.to_dict() for loc in extraction.locations],
            tags=all_tags,
            chunks=[c.to_dict() for c in extraction.chunks],
            track_points=[tp.to_dict() for tp in extraction.track_points],
        )

        # Persist structured financial transactions (Quicken, Mint, Simplifi, Schwab, Vanguard)
        if extraction.financial_transactions:
            self.finance_repo.replace_item_transactions(
                item_id,
                [tx.to_dict() for tx in extraction.financial_transactions],
            )
        elif existing_item_id is not None:
            self.finance_repo.replace_item_transactions(item_id, [])

        # Persist structured personal health metrics, workouts, and clinical/genetic records
        if extraction.health_daily_metrics:
            self.health_repo.replace_item_daily_metrics(
                item_id,
                [m.to_dict() for m in extraction.health_daily_metrics],
            )
        elif existing_item_id is not None:
            self.health_repo.replace_item_daily_metrics(item_id, [])

        if extraction.health_workouts:
            self.health_repo.replace_item_workouts(
                item_id,
                [w.to_dict() for w in extraction.health_workouts],
            )
        elif existing_item_id is not None:
            self.health_repo.replace_item_workouts(item_id, [])

        if extraction.health_clinical_records:
            self.health_repo.replace_item_clinical_records(
                item_id,
                [r.to_dict() for r in extraction.health_clinical_records],
            )
        elif existing_item_id is not None:
            self.health_repo.replace_item_clinical_records(item_id, [])

        # Persist structured Career Hub positions, SSA/tax earnings, and credentials
        if extraction.career_positions:
            self.career_repo.replace_item_positions(
                item_id,
                [p.to_dict() for p in extraction.career_positions],
            )
        elif existing_item_id is not None:
            self.career_repo.replace_item_positions(item_id, [])

        if extraction.career_earnings:
            self.career_repo.replace_item_earnings(
                item_id,
                [e.to_dict() for e in extraction.career_earnings],
            )
        elif existing_item_id is not None:
            self.career_repo.replace_item_earnings(item_id, [])

        if extraction.career_credentials:
            self.career_repo.replace_item_credentials(
                item_id,
                [c.to_dict() for c in extraction.career_credentials],
            )
        elif existing_item_id is not None:
            self.career_repo.replace_item_credentials(item_id, [])

        # Generate lightweight content-hashed JPEG thumbnail for photos (max 600px)
        if gen_thumbs and fpath.suffix.lower() in PHOTO_EXTENSIONS:
            thumb_dest = self.storage.thumbnails_dir / f"{content_hash.replace(':', '_')}.jpg"
            generate_thumbnail(fpath, thumb_dest, max_dim=600)

        # Persist extracted sub-items in batched transactions (e.g. WordPress WXR posts or Outlook PST/OST emails)
        if extraction.sub_items:
            self.items_repo.delete_auto_children(item_id)
            child_records: list[dict[str, Any]] = []
            for sub in extraction.sub_items:
                sub_hash = hashlib.sha256(f"{content_hash}:{sub.sub_id}".encode()).hexdigest()
                valid_sub_suggested = (
                    valid_domain_map.get(sub.suggested_domain.strip().lower())
                    if sub.suggested_domain
                    else None
                )
                sub_domain = outcome.domain if outcome.domain != "Unclassified" else (valid_sub_suggested or "Unclassified")
                sub_domain_source = (
                    outcome.domain_source
                    if outcome.domain != "Unclassified"
                    else ("signature" if valid_sub_suggested else "auto")
                )
                child_records.append(
                    {
                        "source_id": source["id"],
                        "parent_item_id": item_id,
                        "content_hash": sub_hash,
                        "canonical_path": f"{fpath}#{sub.sub_id}",
                        "title": sub.title,
                        "extension": fpath.suffix.lower(),
                        "mime_type": extraction.mime_type,
                        "file_mtime": file_mtime,
                        "extraction_status": sub.extraction_status,
                        "extractor_name": extraction.extractor_name,
                        "warning": sub.warning,
                        "domain": sub_domain,
                        "domain_source": sub_domain_source,
                        "content_type": sub.content_type,
                        "source_platform": sub.source_platform,
                        "privacy_label": outcome.privacy_label,
                        "primary_date": sub.primary_date,
                        "primary_date_type": sub.primary_date_type,
                        "word_count": sum(len(c.text.split()) for c in sub.chunks),
                        "metadata": sub.metadata,
                        "dates": [d.to_dict() for d in sub.dates],
                        "locations": [loc.to_dict() for loc in sub.locations],
                        "tags": [t.to_dict() for t in sub.tags],
                        "chunks": [c.to_dict() for c in sub.chunks],
                    }
                )
            stats["sub_items"] += self.items_repo.insert_auto_children_batch(child_records)

        return item_id

    def _scan_wordpress_archive_sync(
        self,
        *,
        source: dict[str, Any],
        root: Path,
        job_id: str,
        wp_det: dict[str, Any],
        stats: dict[str, Any],
        cancel_event: threading.Event,
        gen_thumbs: bool,
    ) -> dict[str, Any]:
        """Manifest-driven incremental scanner for WordPress Markdown Archive Kit folders."""
        source_id = source["id"]
        manifest = wp_det["manifest"]
        site_url = str(wp_det.get("site") or "")
        entries = [e for e in (manifest.get("items") or []) if isinstance(e, dict) and e.get("wordpress_id") is not None]
        folder_map = source.get("folder_domain_map") or {}
        include_drafts = folder_map.get("__include_drafts", True) is not False
        default_domain = (source.get("default_domain") or "").strip() or "Creative & Publishing"
        default_tags = [str(t).strip() for t in (source.get("default_tags") or []) if str(t).strip()]

        media_inventory = load_media_inventory(root, manifest)
        existing_by_key = self.items_repo.list_wp_archive_items_by_source(source_id)

        stats["discovered"] = len(entries)
        stats["wordpress_archive"] = {
            "site": site_url,
            "site_name": wp_det.get("site_name") or "",
            "checksum_mismatches": 0,
            "drafts_skipped": 0,
        }
        self.jobs_repo.update(job_id, payload_patch=stats)

        for idx, entry in enumerate(entries, 1):
            if cancel_event.is_set() or self._stopped:
                self.jobs_repo.update(job_id, status="cancelled", payload_patch=stats)
                return self.jobs_repo.get(job_id) or stats

            status_raw = str(entry.get("status") or "publish").strip().lower()
            is_public = bool(entry.get("public", status_raw == "publish"))
            if not include_drafts and (not is_public or status_raw != "publish"):
                stats["wordpress_archive"]["drafts_skipped"] += 1
                stats["processed"] = idx
                continue

            try:
                parsed = parse_manifest_item(
                    root,
                    entry,
                    site_url=site_url,
                    media_inventory=media_inventory,
                )
            except Exception as exc:
                logger.warning("WordPress archive item parse failed (wp_id=%s): %s", entry.get("wordpress_id"), exc)
                stats["failed"] += 1
                stats["processed"] = idx
                continue

            if parsed.local_checksum_mismatch:
                stats["wordpress_archive"]["checksum_mismatches"] += 1

            key = (parsed.site_url, parsed.wordpress_id)
            existing = existing_by_key.get(key)

            # Fast incremental skip when per-article hash & path are unchanged
            if (
                existing is not None
                and existing.get("content_hash") == parsed.content_hash
                and existing.get("canonical_path") == parsed.canonical_path
                and existing.get("availability") == "available"
            ):
                stats["skipped"] += 1
                stats["processed"] = idx
                if idx % 25 == 0:
                    self.jobs_repo.update(job_id, payload_patch=stats)
                continue

            is_update = existing is not None
            was_moved = bool(existing and existing.get("canonical_path") != parsed.canonical_path)
            target_domain = (
                existing["domain"]
                if (existing and existing.get("domain_source") == "manual")
                else default_domain
            )
            target_domain_source = (
                "manual" if (existing and existing.get("domain_source") == "manual") else "signature"
            )

            all_tags = [t.to_dict() for t in parsed.tags]
            for dt in default_tags:
                all_tags.append({"tag_type": "keyword", "value": dt, "source": "folder_rule", "verified": False})

            item_id = self.items_repo.upsert_scanned_item(
                existing_item_id=existing["id"] if existing else None,
                source_id=source_id,
                parent_item_id=None,
                content_hash=parsed.content_hash,
                sidecar_hash=parsed.comments_sha256,
                canonical_path=parsed.canonical_path,
                title=parsed.title,
                extension=".md",
                mime_type="text/markdown",
                file_size=parsed.file_size,
                file_mtime=parsed.file_mtime,
                extraction_status="ready",
                extractor_name="wordpress_markdown_archive",
                warning=parsed.warning,
                domain=target_domain,
                domain_source=target_domain_source,
                content_type=parsed.content_type,
                source_platform="wordpress",
                privacy_label=parsed.privacy_label,
                primary_date=parsed.primary_date,
                primary_date_type=parsed.primary_date_type,
                word_count=parsed.word_count,
                duration_seconds=None,
                metadata=parsed.metadata,
                dates=[d.to_dict() for d in parsed.dates],
                locations=[],
                tags=all_tags,
                chunks=[c.to_dict() for c in parsed.chunks],
                track_points=[],
            )

            self.items_repo.upsert_article_body(
                item_id,
                format=SUPPORTED_MANIFEST_FORMAT,
                site_url=parsed.site_url,
                wordpress_id=parsed.wordpress_id,
                markdown_body=parsed.markdown_body,
                comments=parsed.comments,
                embeds=parsed.embeds,
                links=parsed.links,
                media_map=parsed.media_map,
                body_sha256=parsed.body_sha256,
                text_sha256=parsed.text_sha256,
                comments_sha256=parsed.comments_sha256,
                source_html_sha256=parsed.source_html_sha256,
                file_sha256=parsed.file_sha256,
                local_checksum_mismatch=parsed.local_checksum_mismatch,
            )

            # Generate lightweight thumbnail for featured image (in-place asset, zero asset copy)
            featured_rel = parsed.metadata.get("featured_image")
            if gen_thumbs and featured_rel:
                feat_p = (root.resolve() / str(featured_rel)).resolve()
                if feat_p.is_relative_to(root.resolve()) and feat_p.is_file() and feat_p.suffix.lower() in PHOTO_EXTENSIONS:
                    thumb_dest = self.storage.thumbnails_dir / f"{parsed.content_hash.replace(':', '_')}.jpg"
                    if not thumb_dest.exists():
                        generate_thumbnail(feat_p, thumb_dest, max_dim=600)

            if was_moved:
                stats["moved"] += 1
            if is_update:
                stats["updated"] += 1
            else:
                stats["added"] += 1
            stats["processed"] = idx
            if idx % 20 == 0:
                self.jobs_repo.update(job_id, payload_patch=stats)

        self.sources_repo.mark_scanned(source_id, utc_now_iso())
        self.jobs_repo.update(job_id, status="completed", payload_patch=stats)
        return self.jobs_repo.get(job_id) or stats
