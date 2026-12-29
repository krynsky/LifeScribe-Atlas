"""Sources, folder preview, scan triggering, and optional managed drag-and-drop uploads."""

from __future__ import annotations

import os
import re
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from lifescribe.classify.rules import preview_folder
from lifescribe.extractors.wordpress_archive import (
    build_xml_migration_preview,
    execute_xml_to_archive_migration,
    preview_wordpress_archive,
)

router = APIRouter(prefix="/api", tags=["sources"])

MAX_UPLOAD_FILE_BYTES = 100 * 1024 * 1024
MAX_UPLOAD_BATCH_BYTES = 1024 * 1024 * 1024


class FolderPreviewRequest(BaseModel):
    root_path: str = Field(min_length=1, max_length=4096)


class SourceCreateRequest(BaseModel):
    name: str = Field(default="", max_length=200)
    root_path: str = Field(min_length=1, max_length=4096)
    default_domain: str | None = Field(default=None, max_length=100)
    folder_domain_map: dict[str, str] = Field(default_factory=dict)
    default_tags: list[str] = Field(default_factory=list, max_length=50)
    auto_scan: bool = True
    watch_enabled: bool = True
    delete_policy: str | None = Field(default=None, max_length=40)
    tag_import_policy: str = Field(default="auto_clean", max_length=40)
    allow_overlap: bool = False
    include_drafts: bool = True


class WordPressMigrationRequest(BaseModel):
    archive_root_path: str = Field(min_length=1, max_length=4096)
    legacy_source_id: str = Field(min_length=1, max_length=100)
    new_source_name: str | None = Field(default=None, max_length=200)
    retire_legacy_source: bool = True
    include_drafts: bool = True


def _find_source_overlaps(candidate_root: Path, existing_sources: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Detect exact, parent, or child path overlaps against already-registered sources (case-safe on Windows)."""
    cand_norm = Path(os.path.normcase(str(candidate_root.resolve())))
    overlaps: list[dict[str, Any]] = []
    for src in existing_sources:
        raw_existing = src.get("root_path")
        if not raw_existing:
            continue
        try:
            ex_resolved = Path(raw_existing).expanduser().resolve()
            ex_norm = Path(os.path.normcase(str(ex_resolved)))
        except OSError:
            continue

        relation = ""
        if cand_norm == ex_norm:
            relation = "same"
        elif cand_norm.is_relative_to(ex_norm):
            relation = "child_of"
        elif ex_norm.is_relative_to(cand_norm):
            relation = "parent_of"

        if relation:
            overlaps.append(
                {
                    "source_id": src["id"],
                    "source_name": src["name"],
                    "root_path": str(ex_resolved),
                    "relation": relation,
                }
            )
    return overlaps


class SourceUpdateRequest(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    default_domain: str | None = Field(default=None, max_length=100)
    folder_domain_map: dict[str, str] | None = None
    default_tags: list[str] | None = Field(default=None, max_length=50)
    enabled: bool | None = None
    watch_enabled: bool | None = None
    delete_policy: str | None = Field(default=None, max_length=40)
    tag_import_policy: str | None = Field(default=None, max_length=40)


@router.get("/sources/watcher-status")
def watcher_status(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.watcher.get_status()


@router.post("/sources/preview")
def preview_source_folder(request: Request, body: FolderPreviewRequest) -> dict[str, Any]:
    rt = request.app.state.runtime
    domains = rt.settings.get_domains()
    result = preview_folder(body.root_path, available_domains=domains)
    candidate_root = Path(result["root_path"]).expanduser().resolve()
    overlaps = _find_source_overlaps(candidate_root, rt.sources.list_sources())
    result["overlaps"] = overlaps
    result["has_overlap"] = bool(overlaps)
    wp_archive = preview_wordpress_archive(candidate_root)
    if wp_archive is not None:
        result["wordpress_archive"] = wp_archive
        if wp_archive.get("valid"):
            result["suggested_domain"] = "Creative & Publishing"
            # Check if an existing WordPress XML source can be migrated in-place
            with rt.db.read() as conn:
                legacy_rows = conn.execute(
                    """
                    SELECT s.id, s.name, s.root_path, COUNT(i.id) AS item_count
                    FROM sources s
                    JOIN items i ON i.source_id = s.id
                    WHERE i.source_platform = 'wordpress' AND i.extractor_name = 'wordpress_wxr'
                    GROUP BY s.id
                    """
                ).fetchall()
            if legacy_rows:
                wp_archive["legacy_xml_sources"] = [dict(r) for r in legacy_rows]
    return result


@router.get("/sources")
def list_sources(request: Request) -> list[dict[str, Any]]:
    return request.app.state.runtime.sources.list_sources()


@router.post("/sources")
def create_source(request: Request, body: SourceCreateRequest) -> dict[str, Any]:
    rt = request.app.state.runtime
    root = Path(body.root_path).expanduser().resolve()
    if not root.exists() or not (root.is_dir() or root.is_file()):
        raise ValueError(f"Source path does not exist or is not a folder/file: {root}")

    # Safeguard: prevent accidental duplicate indexing from nested/overlapping source folders
    overlaps = _find_source_overlaps(root, rt.sources.list_sources())
    if overlaps:
        exact_or_child = [o for o in overlaps if o["relation"] in ("same", "child_of")]
        if exact_or_child:
            first = exact_or_child[0]
            if first["relation"] == "same":
                raise HTTPException(
                    status_code=409,
                    detail=f"This path is already registered as source '{first['source_name']}' ({first['root_path']}). Rescan that source instead.",
                )
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot add overlapping source: '{root}' is already inside registered source "
                    f"'{first['source_name']}' ({first['root_path']}). Rescan that source instead to avoid duplicate records."
                ),
            )
        if not body.allow_overlap:
            names = ", ".join(f"'{o['source_name']}'" for o in overlaps[:5])
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot add parent folder '{root}' because it already contains registered source(s): {names}. "
                    "Remove the nested source(s) first or keep importing individual folders to avoid duplicate records."
                ),
            )

    effective_delete_policy = body.delete_policy or str(rt.settings.get("default_delete_policy", "auto_delete"))
    folder_map = dict(body.folder_domain_map or {})
    if preview_wordpress_archive(root) is not None:
        folder_map["__include_drafts"] = body.include_drafts
    source = rt.sources.create(
        name=body.name or root.name,
        root_path=str(root),
        mode="reference",
        default_domain=body.default_domain,
        folder_domain_map=folder_map,
        default_tags=body.default_tags,
        watch_enabled=body.watch_enabled,
        delete_policy=effective_delete_policy,
        tag_import_policy=body.tag_import_policy,
    )
    rt.watcher.sync_sources()
    job = rt.scanner.enqueue_scan(source["id"]) if body.auto_scan else None
    return {"source": source, "job": job}


@router.patch("/sources/{source_id}")
def update_source(request: Request, source_id: str, body: SourceUpdateRequest) -> dict[str, Any]:
    rt = request.app.state.runtime
    kwargs: dict[str, Any] = {}
    fields = body.model_fields_set
    if "name" in fields:
        kwargs["name"] = body.name
    if "default_domain" in fields:
        kwargs["default_domain"] = body.default_domain
    if "folder_domain_map" in fields:
        kwargs["folder_domain_map"] = body.folder_domain_map
    if "default_tags" in fields:
        kwargs["default_tags"] = body.default_tags
    if "enabled" in fields:
        kwargs["enabled"] = body.enabled
    if "watch_enabled" in fields:
        kwargs["watch_enabled"] = body.watch_enabled
    if "tag_import_policy" in fields:
        kwargs["tag_import_policy"] = body.tag_import_policy
    if "delete_policy" in fields:
        kwargs["delete_policy"] = body.delete_policy
    updated = rt.sources.update(source_id, **kwargs)
    if not updated:
        raise HTTPException(status_code=404, detail="Source not found.")
    rt.watcher.sync_sources()
    return updated


@router.delete("/sources/{source_id}")
def delete_source(request: Request, source_id: str) -> dict[str, Any]:
    rt = request.app.state.runtime
    deleted = rt.sources.delete(source_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Source not found.")
    rt.watcher.sync_sources()
    return {"deleted": True, "source_id": source_id}


@router.post("/sources/{source_id}/scan")
def trigger_scan(request: Request, source_id: str) -> dict[str, Any]:
    rt = request.app.state.runtime
    if not rt.sources.get(source_id):
        raise HTTPException(status_code=404, detail="Source not found.")
    return rt.scanner.enqueue_scan(source_id)


@router.post("/sources/wordpress-archive/migration-preview")
def preview_wp_xml_migration(request: Request, body: WordPressMigrationRequest) -> dict[str, Any]:
    rt = request.app.state.runtime
    try:
        return build_xml_migration_preview(
            rt.db,
            Path(body.archive_root_path),
            body.legacy_source_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/sources/wordpress-archive/migrate")
def run_wp_xml_migration(request: Request, body: WordPressMigrationRequest) -> dict[str, Any]:
    rt = request.app.state.runtime
    gen_thumbs = bool(rt.settings.get("generate_thumbnails", True))
    try:
        result = execute_xml_to_archive_migration(
            db=rt.db,
            items_repo=rt.items,
            sources_repo=rt.sources,
            storage=rt.storage,
            archive_root=Path(body.archive_root_path),
            legacy_source_id=body.legacy_source_id,
            new_source_name=body.new_source_name,
            retire_legacy_source=body.retire_legacy_source,
            include_drafts=body.include_drafts,
            gen_thumbs=gen_thumbs,
        )
        rt.watcher.sync_sources()
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/uploads")
async def upload_files(
    request: Request,
    files: list[UploadFile] = File(...),
) -> dict[str, Any]:
    """Optional managed copy-on-import for browser drag-and-drop uploads only."""
    if not files:
        raise ValueError("No files provided.")
    if len(files) > 500:
        raise ValueError("Upload at most 500 files at once; register a local folder for larger collections.")

    rt = request.app.state.runtime
    uploads_root = rt.storage.uploads_dir.resolve()
    batch_dir = uploads_root / uuid.uuid4().hex
    batch_dir.mkdir(parents=True, exist_ok=True)
    total_bytes = 0
    saved_count = 0

    try:
        for uploaded in files:
            parts = [
                p
                for p in (uploaded.filename or "unnamed").replace("\\", "/").split("/")
                if p not in ("", ".", "..")
            ]
            safe_parts = [re.sub(r"[^\w .()\-]", "_", p)[:160].strip(". ") or "unnamed" for p in parts]
            dest = batch_dir.joinpath(*safe_parts)
            if not dest.resolve().is_relative_to(batch_dir.resolve()):
                raise ValueError("Invalid upload path.")
            if dest.exists():
                dest = dest.with_stem(f"{dest.stem}_{uuid.uuid4().hex[:6]}")
            dest.parent.mkdir(parents=True, exist_ok=True)
            file_bytes = 0
            with dest.open("wb") as out:
                while chunk := await uploaded.read(1024 * 1024):
                    file_bytes += len(chunk)
                    total_bytes += len(chunk)
                    if file_bytes > MAX_UPLOAD_FILE_BYTES or total_bytes > MAX_UPLOAD_BATCH_BYTES:
                        raise ValueError("Uploads are limited to 100 MB per file and 1 GB per batch.")
                    out.write(chunk)
            saved_count += 1
    except BaseException:
        for p in sorted(batch_dir.rglob("*"), reverse=True):
            if p.is_file():
                p.unlink(missing_ok=True)
            elif p.is_dir():
                p.rmdir()
        batch_dir.rmdir()
        raise
    finally:
        for uploaded in files:
            await uploaded.close()

    # Reuse or register the managed uploads source
    existing = rt.sources.get_by_root_path(str(uploads_root))
    if not existing:
        existing = rt.sources.create(
            name="Browser Uploads",
            root_path=str(uploads_root),
            mode="managed_upload",
            default_domain="Misc",
            default_tags=["uploaded"],
        )
    job = rt.scanner.enqueue_scan(existing["id"])
    return {"source": existing, "job": job, "uploaded_files": saved_count, "total_bytes": total_bytes}
