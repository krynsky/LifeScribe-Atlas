"""Items explorer, FTS5 search, facets, manual annotations, bulk triage, thumbnails, and originals."""

from __future__ import annotations

import io
import mimetypes
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from PIL import Image, ImageOps
from pydantic import BaseModel, Field

from lifescribe.classify.rules import CONTENT_TYPES, SOURCE_PLATFORMS
from lifescribe.extractors.media_metadata import (
    AUDIO_EXTENSIONS,
    PHOTO_EXTENSIONS,
    VIDEO_EXTENSIONS,
    generate_thumbnail,
)

router = APIRouter(prefix="/api/items", tags=["items"])


class ManualTagInput(BaseModel):
    tag_type: str = Field(default="keyword", max_length=40)
    value: str = Field(min_length=1, max_length=200)


class ManualDateInput(BaseModel):
    date_value: str = Field(min_length=4, max_length=40)
    date_type: str = Field(default="document_date", max_length=40)


class ManualLocationInput(BaseModel):
    latitude: float | None = None
    longitude: float | None = None
    country: str | None = Field(default=None, max_length=120)
    region: str | None = Field(default=None, max_length=120)
    city: str | None = Field(default=None, max_length=120)
    place_label: str | None = Field(default=None, max_length=240)
    visited_at: str | None = Field(default=None, max_length=40)


class ItemAnnotationsRequest(BaseModel):
    domain: str | None = Field(default=None, max_length=100)
    privacy_label: str | None = Field(default=None, max_length=40)
    user_notes: str | None = Field(default=None, max_length=20000)
    manual_tags: list[ManualTagInput] | None = Field(default=None, max_length=150)
    manual_dates: list[ManualDateInput] | None = Field(default=None, max_length=50)
    manual_locations: list[ManualLocationInput] | None = Field(default=None, max_length=50)


class BulkTriageRequest(BaseModel):
    item_ids: list[str] = Field(min_length=1, max_length=1000)
    domain: str | None = Field(default=None, max_length=100)
    privacy_label: str | None = Field(default=None, max_length=40)
    add_tags: list[ManualTagInput] | None = Field(default=None, max_length=50)
    remove_tags: list[str] | None = Field(default=None, max_length=50)


class PurgeMissingRequest(BaseModel):
    item_ids: list[str] | None = Field(default=None, max_length=5000)
    source_id: str | None = Field(default=None, max_length=100)


@router.get("")
def search_items(
    request: Request,
    q: str = Query("", max_length=2000),
    domain: str | None = None,
    content_type: str | None = None,
    content_types: str | None = None,
    source_platform: str | None = None,
    extension: str | None = None,
    extraction_status: str | None = None,
    availability: str | None = None,
    source_id: str | None = None,
    privacy_label: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    month_day: str | None = Query(default=None, pattern=r"^\d{2}-\d{2}$"),
    country: str | None = None,
    city: str | None = None,
    tag: str | None = None,
    tag_type: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
    unclassified_only: bool = False,
    include_children: bool = True,
    exclude_containers: bool = False,
    has_text: bool = False,
    has_notes: bool = False,
    has_location: bool = False,
    include_preview: bool = False,
    search_mode: str = Query("lexical", pattern="^(lexical|hybrid)$"),
    sort: str = Query("relevance", pattern="^(relevance|date_desc|date_asc|updated_desc|title_asc|size_desc)$"),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
) -> dict[str, Any]:
    rt = request.app.state.runtime
    parsed_types = [t.strip() for t in content_types.split(",") if t.strip()] if content_types else None

    if search_mode == "hybrid" and q.strip():
        if rt.hybrid.is_semantic_configured():
            where_clauses, where_params = rt.items._build_search_where(
                domain=domain,
                content_type=content_type,
                content_types=parsed_types,
                source_platform=source_platform,
                extension=extension,
                extraction_status=extraction_status,
                availability=availability,
                source_id=source_id,
                privacy_label=privacy_label,
                year_from=year_from,
                year_to=year_to,
                date_from=date_from,
                date_to=date_to,
                month_day=month_day,
                country=country,
                city=city,
                tag=tag,
                tag_type=tag_type,
                person_id=person_id,
                concept_id=concept_id,
                unclassified_only=unclassified_only,
                include_children=include_children,
                exclude_containers=exclude_containers,
                has_text=has_text,
                has_notes=has_notes,
                has_location=has_location,
            )
            hybrid_cap = 200
            hybrid_res = rt.hybrid.search(
                q.strip(),
                extra_where_clauses=where_clauses,
                extra_params=where_params,
                limit=hybrid_cap,
                max_per_item=1,
                use_semantic=True,
            )
            if hybrid_res.get("semantic_used"):
                hits = hybrid_res.get("hits", [])
                snippets: dict[str, str] = {}
                match_sources: dict[str, list[str]] = {}
                match_chunk_ids: dict[str, int] = {}
                ordered_ids: list[str] = []
                for h in hits:
                    iid = str(h.get("item_id") or "")
                    if not iid or iid in snippets:
                        continue
                    ordered_ids.append(iid)
                    snippets[iid] = str(h.get("snippet") or h.get("text") or "")[:300]
                    match_sources[iid] = list(h.get("match_sources") or ["lexical"])
                    cid = h.get("chunk_id")
                    if cid is not None:
                        match_chunk_ids[iid] = int(cid)

                hydrated = rt.items.hydrate_items_by_ids(
                    ordered_ids,
                    include_preview=include_preview,
                    snippets=snippets,
                    match_sources=match_sources,
                    match_chunk_ids=match_chunk_ids,
                )
                if sort == "date_desc":
                    hydrated.sort(
                        key=lambda it: (
                            it.get("primary_date") is None,
                            "" if it.get("primary_date") is None else str(it.get("primary_date")),
                        ),
                        reverse=False,
                    )
                    # Sort non-null dates descending, nulls last, deterministic id tie-breaker
                    non_null = [it for it in hydrated if it.get("primary_date")]
                    nulls = [it for it in hydrated if not it.get("primary_date")]
                    non_null.sort(key=lambda it: (str(it.get("primary_date")), str(it.get("title") or "")), reverse=True)
                    nulls.sort(key=lambda it: (str(it.get("title") or "").lower(), str(it["id"])))
                    hydrated = non_null + nulls
                elif sort == "date_asc":
                    hydrated.sort(
                        key=lambda it: (
                            0 if it.get("primary_date") else 1,
                            str(it.get("primary_date") or ""),
                            str(it.get("title") or "").lower(),
                            str(it["id"]),
                        )
                    )
                elif sort == "title_asc":
                    hydrated.sort(key=lambda it: (str(it.get("title") or "").lower(), str(it["id"])))
                elif sort == "size_desc":
                    hydrated.sort(key=lambda it: (-int(it.get("file_size") or 0), str(it.get("title") or "").lower(), str(it["id"])))
                elif sort == "updated_desc":
                    hydrated.sort(key=lambda it: (str(it.get("updated_at") or ""), str(it["id"])), reverse=True)

                total = len(hydrated)
                return {
                    "total": total,
                    "offset": offset,
                    "limit": limit,
                    "semantic_used": True,
                    "bounded_total": total >= hybrid_cap,
                    "items": hydrated[offset : offset + limit],
                }

        # Lexical fallback when semantic embeddings are not configured or unavailable:
        # shares identical filter semantics, exact stable totals, and full pagination with lexical search.
        lex_res = rt.items.search_items(
            q=q,
            domain=domain,
            content_type=content_type,
            content_types=parsed_types,
            source_platform=source_platform,
            extension=extension,
            extraction_status=extraction_status,
            availability=availability,
            source_id=source_id,
            privacy_label=privacy_label,
            year_from=year_from,
            year_to=year_to,
            date_from=date_from,
            date_to=date_to,
            month_day=month_day,
            country=country,
            city=city,
            tag=tag,
            tag_type=tag_type,
            person_id=person_id,
            concept_id=concept_id,
            unclassified_only=unclassified_only,
            include_children=include_children,
            exclude_containers=exclude_containers,
            has_text=has_text,
            has_notes=has_notes,
            has_location=has_location,
            include_preview=include_preview,
            sort=sort,
            offset=offset,
            limit=limit,
        )
        lex_res["semantic_used"] = False
        return lex_res

    return rt.items.search_items(
        q=q,
        domain=domain,
        content_type=content_type,
        content_types=parsed_types,
        source_platform=source_platform,
        extension=extension,
        extraction_status=extraction_status,
        availability=availability,
        source_id=source_id,
        privacy_label=privacy_label,
        year_from=year_from,
        year_to=year_to,
        date_from=date_from,
        date_to=date_to,
        month_day=month_day,
        country=country,
        city=city,
        tag=tag,
        tag_type=tag_type,
        person_id=person_id,
        concept_id=concept_id,
        unclassified_only=unclassified_only,
        include_children=include_children,
        exclude_containers=exclude_containers,
        has_text=has_text,
        has_notes=has_notes,
        has_location=has_location,
        include_preview=include_preview,
        sort=sort,
        offset=offset,
        limit=limit,
    )


@router.get("/facets")
def get_facets(
    request: Request,
    q: str = Query("", max_length=2000),
    domain: str | None = None,
    content_type: str | None = None,
    content_types: str | None = None,
    source_platform: str | None = None,
    extension: str | None = None,
    extraction_status: str | None = None,
    availability: str | None = None,
    source_id: str | None = None,
    privacy_label: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    month_day: str | None = Query(default=None, pattern=r"^\d{2}-\d{2}$"),
    country: str | None = None,
    city: str | None = None,
    tag: str | None = None,
    tag_type: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
    unclassified_only: bool = False,
    include_children: bool = True,
    exclude_containers: bool = False,
    has_text: bool = False,
    has_notes: bool = False,
    has_location: bool = False,
) -> dict[str, Any]:
    rt = request.app.state.runtime
    parsed_types = [t.strip() for t in content_types.split(",") if t.strip()] if content_types else None
    facets = rt.items.get_facets(
        q=q,
        domain=domain,
        content_type=content_type,
        content_types=parsed_types,
        source_platform=source_platform,
        extension=extension,
        extraction_status=extraction_status,
        availability=availability,
        source_id=source_id,
        privacy_label=privacy_label,
        year_from=year_from,
        year_to=year_to,
        date_from=date_from,
        date_to=date_to,
        month_day=month_day,
        country=country,
        city=city,
        tag=tag,
        tag_type=tag_type,
        person_id=person_id,
        concept_id=concept_id,
        unclassified_only=unclassified_only,
        include_children=include_children,
        exclude_containers=exclude_containers,
        has_text=has_text,
        has_notes=has_notes,
        has_location=has_location,
    )
    facets["canonical_domains"] = rt.settings.get_domains()
    facets["canonical_content_types"] = list(CONTENT_TYPES)
    facets["canonical_platforms"] = list(SOURCE_PLATFORMS)
    return facets


@router.get("/histogram")
def get_histogram(
    request: Request,
    q: str = Query("", max_length=2000),
    domain: str | None = None,
    content_type: str | None = None,
    content_types: str | None = None,
    source_platform: str | None = None,
    extension: str | None = None,
    extraction_status: str | None = None,
    availability: str | None = None,
    source_id: str | None = None,
    privacy_label: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    month_day: str | None = Query(default=None, pattern=r"^\d{2}-\d{2}$"),
    country: str | None = None,
    city: str | None = None,
    tag: str | None = None,
    tag_type: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
    unclassified_only: bool = False,
    include_children: bool = True,
    exclude_containers: bool = False,
    has_text: bool = False,
    has_notes: bool = False,
    has_location: bool = False,
) -> dict[str, Any]:
    parsed_types = [t.strip() for t in content_types.split(",") if t.strip()] if content_types else None
    return request.app.state.runtime.items.get_histogram(
        q=q,
        domain=domain,
        content_type=content_type,
        content_types=parsed_types,
        source_platform=source_platform,
        extension=extension,
        extraction_status=extraction_status,
        availability=availability,
        source_id=source_id,
        privacy_label=privacy_label,
        year_from=year_from,
        year_to=year_to,
        date_from=date_from,
        date_to=date_to,
        month_day=month_day,
        country=country,
        city=city,
        tag=tag,
        tag_type=tag_type,
        person_id=person_id,
        concept_id=concept_id,
        unclassified_only=unclassified_only,
        include_children=include_children,
        exclude_containers=exclude_containers,
        has_text=has_text,
        has_notes=has_notes,
        has_location=has_location,
    )


@router.get("/people")
def list_people(
    request: Request,
    q: str = Query("", max_length=200),
    content_types: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    relationship: str | None = None,
    sort: str = Query("count_desc", pattern="^(count_desc|recent_desc|alpha_asc)$"),
    exclude_containers: bool = True,
    has_text: bool = True,
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=300),
) -> dict[str, Any]:
    parsed_types = [t.strip() for t in content_types.split(",") if t.strip()] if content_types else None
    return request.app.state.runtime.items.list_people(
        q=q,
        content_types=parsed_types,
        date_from=date_from,
        date_to=date_to,
        relationship=relationship,
        sort=sort,
        exclude_containers=exclude_containers,
        has_text=has_text,
        offset=offset,
        limit=limit,
    )


@router.post("/bulk-triage")
def bulk_triage(request: Request, body: BulkTriageRequest) -> dict[str, Any]:
    updated = request.app.state.runtime.items.bulk_triage(
        body.item_ids,
        domain=body.domain,
        privacy_label=body.privacy_label,
        add_tags=[t.model_dump() for t in body.add_tags] if body.add_tags is not None else None,
        remove_tags=body.remove_tags,
    )
    return {"updated": updated}


@router.post("/purge-missing")
def purge_missing_items(request: Request, body: PurgeMissingRequest) -> dict[str, Any]:
    """Permanently delete imported data for missing items (never deletes original files or offline items)."""
    rt = request.app.state.runtime
    if body.item_ids is not None:
        # Restrict purge to items that are actually marked missing so available/offline items aren't accidentally dropped
        all_missing = set(rt.items.list_missing_ids(source_id=body.source_id))
        target_ids = [iid for iid in body.item_ids if iid in all_missing]
    else:
        target_ids = rt.items.list_missing_ids(source_id=body.source_id)
    res = rt.items.delete_items(target_ids, thumbnails_dir=rt.storage.thumbnails_dir)
    return res


@router.get("/{item_id}")
def get_item(
    request: Request,
    item_id: str,
    chunk_offset: int = Query(0, ge=0),
    chunk_limit: int = Query(200, ge=1, le=1000),
    around_chunk_id: int | None = Query(default=None, ge=1),
    q: str | None = Query(default=None, max_length=2000),
    child_offset: int = Query(0, ge=0),
    child_limit: int = Query(200, ge=1, le=1000),
) -> dict[str, Any]:
    item = request.app.state.runtime.items.get_detail(
        item_id,
        chunk_offset=chunk_offset,
        chunk_limit=chunk_limit,
        around_chunk_id=around_chunk_id,
        match_query=q,
        child_offset=child_offset,
        child_limit=child_limit,
    )
    if not item:
        raise HTTPException(status_code=404, detail="Item not found.")
    return item


@router.get("/{item_id}/chunks")
def get_item_chunks(
    request: Request,
    item_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=1000),
    around_chunk_id: int | None = Query(default=None, ge=1),
    q: str | None = Query(default=None, max_length=2000),
) -> dict[str, Any]:
    res = request.app.state.runtime.items.get_item_chunks(
        item_id,
        offset=offset,
        limit=limit,
        around_chunk_id=around_chunk_id,
        match_query=q,
    )
    if not res:
        raise HTTPException(status_code=404, detail="Item not found.")
    return res


@router.get("/{item_id}/children")
def get_item_children(
    request: Request,
    item_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=1000),
) -> dict[str, Any]:
    res = request.app.state.runtime.items.get_item_children(
        item_id,
        offset=offset,
        limit=limit,
    )
    if not res:
        raise HTTPException(status_code=404, detail="Item not found.")
    return res


@router.patch("/{item_id}")
def patch_item_annotations(request: Request, item_id: str, body: ItemAnnotationsRequest) -> dict[str, Any]:
    rt = request.app.state.runtime
    fields = body.model_fields_set
    kwargs: dict[str, Any] = {}
    if "domain" in fields:
        kwargs["domain"] = body.domain
    if "privacy_label" in fields:
        kwargs["privacy_label"] = body.privacy_label
    if "user_notes" in fields:
        kwargs["user_notes"] = body.user_notes
    if "manual_tags" in fields and body.manual_tags is not None:
        kwargs["manual_tags"] = [t.model_dump() for t in body.manual_tags]
    if "manual_dates" in fields and body.manual_dates is not None:
        kwargs["manual_dates"] = [d.model_dump() for d in body.manual_dates]
    if "manual_locations" in fields and body.manual_locations is not None:
        kwargs["manual_locations"] = [loc.model_dump() for loc in body.manual_locations]

    updated = rt.items.update_manual_annotations(item_id, **kwargs)
    if not updated:
        raise HTTPException(status_code=404, detail="Item not found.")
    return updated


@router.post("/{item_id}/rescan")
def rescan_single_item(request: Request, item_id: str) -> dict[str, Any]:
    """Force re-extraction of a single item in place (refreshes XMP/EXIF/text while preserving manual annotations and OCR)."""
    rt = request.app.state.runtime
    if not rt.items.get_detail(item_id):
        raise HTTPException(status_code=404, detail="Item not found.")
    return rt.scanner.rescan_item_sync(item_id)


@router.delete("/{item_id}")
def delete_single_item(request: Request, item_id: str) -> dict[str, Any]:
    """Delete a single item and all its imported data from the index (original file on disk is never touched)."""
    rt = request.app.state.runtime
    res = rt.items.delete_items([item_id], thumbnails_dir=rt.storage.thumbnails_dir)
    if res["deleted"] == 0:
        raise HTTPException(status_code=404, detail="Item not found.")
    return {**res, "deleted": True, "item_id": item_id}


def _resolve_verified_original(item: dict[str, Any]) -> Path | None:
    """Resolve item's canonical file path and verify it stays strictly within its registered source root."""
    if item.get("parent_item_id"):
        return None
    source_root = item.get("source_root_path")
    canonical = item.get("canonical_path")
    if not source_root or not canonical:
        return None
    try:
        root_p = Path(source_root).resolve()
        file_p = Path(canonical).resolve()
        if not file_p.is_relative_to(root_p):
            return None
        if not file_p.is_file():
            return None
        return file_p
    except OSError:
        return None


@router.get("/{item_id}/thumbnail")
def get_thumbnail(request: Request, item_id: str) -> Response:
    rt = request.app.state.runtime
    item = rt.items.get_detail(item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found.")
    if item["extension"].lower() not in PHOTO_EXTENSIONS:
        raise HTTPException(status_code=404, detail="No thumbnail available for this item type.")

    safe_hash = item["content_hash"].replace(":", "_")
    cached = rt.storage.thumbnails_dir / f"{safe_hash}.jpg"
    if cached.is_file():
        return FileResponse(cached, media_type="image/jpeg")

    orig = _resolve_verified_original(item)
    if not orig:
        raise HTTPException(status_code=404, detail="Original image is unavailable.")

    if generate_thumbnail(orig, cached, max_dim=600) and cached.is_file():
        return FileResponse(cached, media_type="image/jpeg")

    # In-memory fallback if cache write failed
    try:
        with Image.open(orig) as im:
            im = ImageOps.exif_transpose(im)
            im.thumbnail((600, 600))
            buf = io.BytesIO()
            im.convert("RGB").save(buf, format="JPEG", quality=82)
        return Response(buf.getvalue(), media_type="image/jpeg")
    except Exception:
        raise HTTPException(status_code=422, detail="Could not generate image preview.") from None


@router.get("/{item_id}/original")
def get_original(request: Request, item_id: str) -> FileResponse:
    rt = request.app.state.runtime
    item = rt.items.get_detail(item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found.")
    orig = _resolve_verified_original(item)
    if not orig:
        raise HTTPException(status_code=404, detail="Original file is offline, missing, or virtual.")
    return FileResponse(orig, media_type="application/octet-stream", filename=orig.name)


@router.get("/{item_id}/audio")
def get_audio(request: Request, item_id: str) -> FileResponse:
    """Stream an audio item or a paired sibling audio recording (e.g. Google Voice voicemail MP3) in-place."""
    rt = request.app.state.runtime
    item = rt.items.get_detail(item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found.")
    orig = _resolve_verified_original(item)
    if not orig:
        raise HTTPException(status_code=404, detail="Original file is offline, missing, or virtual.")

    target: Path | None = None
    if orig.suffix.lower() in AUDIO_EXTENSIONS:
        target = orig
    else:
        meta = item.get("metadata") or {}
        paired = meta.get("paired_audio_file") if isinstance(meta, dict) else None
        if isinstance(paired, str) and paired.strip():
            try:
                root_p = Path(item["source_root_path"]).resolve()
                cand = (orig.parent / Path(paired).name).resolve()
                if cand.is_relative_to(root_p) and cand.is_file() and cand.suffix.lower() in AUDIO_EXTENSIONS:
                    target = cand
            except OSError:
                target = None

    if not target:
        raise HTTPException(status_code=404, detail="No playable audio file associated with this item.")
    mime = mimetypes.guess_type(target.name)[0] or "audio/mpeg"
    return FileResponse(target, media_type=mime, filename=target.name)


@router.get("/{item_id}/media/{media_index}")
def get_linked_media(request: Request, item_id: str, media_index: int) -> FileResponse:
    """Serve a linked photo, video, or audio file referenced in metadata.media_uris (e.g. Instagram, WordPress Archive)."""
    rt = request.app.state.runtime
    item = rt.items.get_detail(item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found.")

    meta = item.get("metadata") or {}
    media_uris = meta.get("media_uris") if isinstance(meta, dict) else None
    if not isinstance(media_uris, list) or media_index < 0 or media_index >= len(media_uris):
        raise HTTPException(status_code=404, detail="Linked media index not found.")

    rel_uri = str(media_uris[media_index] or "").strip().lstrip("/")
    source_root = item.get("source_root_path")
    if not rel_uri or not source_root:
        raise HTTPException(status_code=404, detail="Linked media unavailable.")

    allowed_exts = PHOTO_EXTENSIONS | VIDEO_EXTENSIONS | AUDIO_EXTENSIONS | {".svg"}
    target: Path | None = None
    try:
        root_p = Path(source_root).resolve()
        candidates = [(root_p / rel_uri).resolve()]
        # Also support nested export roots (e.g. when the parent folder was registered as the Source)
        canonical = str(item.get("canonical_path") or "").split("#", 1)[0]
        if canonical:
            from lifescribe.extractors.instagram_export import find_instagram_export_root

            ig_root = find_instagram_export_root(Path(canonical))
            if ig_root:
                candidates.append((ig_root / rel_uri).resolve())

        for cand in candidates:
            if cand.is_relative_to(root_p) and cand.is_file() and cand.suffix.lower() in allowed_exts:
                target = cand
                break
    except OSError:
        target = None

    if not target:
        raise HTTPException(status_code=404, detail="Linked media file is offline or missing.")

    ext = target.suffix.lower()
    explicit_mimes = {
        ".webp": "image/webp",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".gif": "image/gif",
        ".svg": "image/svg+xml",
        ".mp4": "video/mp4",
        ".webm": "video/webm",
        ".mov": "video/quicktime",
        ".m4v": "video/x-m4v",
        ".mp3": "audio/mpeg",
        ".m4a": "audio/mp4",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".flac": "audio/flac",
        ".aac": "audio/aac",
        ".opus": "audio/opus",
    }
    mime = explicit_mimes.get(ext) or mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    return FileResponse(target, media_type=mime, filename=target.name)
