"""API endpoints for structured Genealogy / Family Tree graph, person linking, and offline portrait cache."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel

router = APIRouter(prefix="/api/genealogy", tags=["genealogy"])


class LinkPersonRequest(BaseModel):
    person_id: str | None = None


@router.get("/overview")
def get_genealogy_overview(
    request: Request,
    photo_mode: str = Query(default="recent"),
    photo_seed: int = Query(default=0),
    today: str | None = Query(default=None),
) -> dict[str, Any]:
    return request.app.state.runtime.genealogy.get_overview(
        photo_mode=photo_mode,
        photo_seed=photo_seed,
        today=today,
    )


@router.get("/tree")
def get_family_tree(
    request: Request,
    item_id: str | None = Query(default=None),
) -> dict[str, Any]:
    return request.app.state.runtime.genealogy.get_tree(item_id=item_id)


@router.get("/places")
def get_genealogy_places(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.genealogy.get_places()


@router.get("/milestones")
def get_genealogy_milestones(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.genealogy.get_milestones()


@router.get("/heritage")
def get_genealogy_heritage(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.genealogy.get_heritage()


@router.patch("/individuals/{individual_id}/link")
def link_individual(
    individual_id: str,
    payload: LinkPersonRequest,
    request: Request,
) -> dict[str, Any]:
    try:
        updated = request.app.state.runtime.genealogy.link_individual_to_person(
            individual_id,
            payload.person_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not updated:
        raise HTTPException(status_code=404, detail="Genealogy individual not found.")
    return updated


@router.post("/cache-portraits")
def cache_portraits(request: Request) -> dict[str, int]:
    return request.app.state.runtime.genealogy.cache_portrait_photos()


@router.get("/individuals/{individual_id}/photo")
def get_individual_photo(individual_id: str, request: Request) -> FileResponse:
    genealogy = request.app.state.runtime.genealogy
    tree = genealogy.get_tree()
    ind = next((i for i in tree["individuals"] if i["id"] == individual_id), None)
    if not ind:
        raise HTTPException(status_code=404, detail="Portrait not cached.")
    p = genealogy.resolve_portrait_path(individual_id, ind.get("local_photo_path"))
    if not p:
        raise HTTPException(status_code=404, detail="Portrait file missing.")
    return FileResponse(p, media_type="image/jpeg")
