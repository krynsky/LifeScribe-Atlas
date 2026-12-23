"""API endpoints for Canonical People Directory, remembered aliases, merge/split, ignore, and duplicates."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/people", tags=["people"])


class IdentityCreateRequest(BaseModel):
    identifier_type: str = "alias"
    value: str = Field(min_length=1, max_length=160)
    source_platform: str = ""


class PersonCreateRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)
    preferred_name: str = ""
    relationship: str = ""
    birth_date: str | None = None
    notes: str = ""
    identities: list[IdentityCreateRequest] = Field(default_factory=list)


class PersonUpdateRequest(BaseModel):
    display_name: str | None = None
    preferred_name: str | None = None
    relationship: str | None = None
    birth_date: str | None = None
    notes: str | None = None
    status: str | None = None


class MergePeopleRequest(BaseModel):
    source_person_ids: list[str] = Field(min_length=1)
    target_person_id: str | None = None
    new_display_name: str | None = None


class DismissDuplicateRequest(BaseModel):
    person_a_id: str = Field(min_length=1)
    person_b_id: str = Field(min_length=1)


class BulkPersonStatusRequest(BaseModel):
    person_ids: list[str] = Field(min_length=1)
    status: str = Field(pattern="^(active|unreviewed|ignored)$")


class ConvertPeopleToConceptsRequest(BaseModel):
    person_ids: list[str] = Field(min_length=1)
    concept_kind: str = Field("organization", pattern="^(organization|topic|event|place|category)$")
    pref_label: str | None = None


class SplitIdentityRequest(BaseModel):
    new_display_name: str | None = None


@router.get("")
def list_people(
    request: Request,
    q: str = "",
    status: str = Query("active", pattern="^(active|unreviewed|ignored)$"),
    relationship: str = "",
    name_filter: str = Query("all", pattern="^(all|named|email_only|handles_only)$"),
    sort: str = Query("count_desc", pattern="^(count_desc|alpha_asc)$"),
    offset: int = Query(0, ge=0),
    limit: int = Query(40, ge=1, le=200),
) -> dict[str, Any]:
    return request.app.state.runtime.people.list_people(
        q=q,
        status=status,
        relationship=relationship,
        name_filter=name_filter,
        sort=sort,
        offset=offset,
        limit=limit,
    )


@router.get("/duplicates")
def get_duplicate_suggestions(
    request: Request,
    limit: int = Query(25, ge=1, le=100),
) -> dict[str, Any]:
    suggestions = request.app.state.runtime.people.get_duplicate_suggestions(limit=limit)
    return {"suggestions": suggestions, "total": len(suggestions)}


@router.post("/duplicates/dismiss")
def dismiss_duplicate_pair(payload: DismissDuplicateRequest, request: Request) -> dict[str, bool]:
    try:
        return request.app.state.runtime.people.dismiss_duplicate_pair(
            payload.person_a_id,
            payload.person_b_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/bulk-status")
def bulk_person_status(payload: BulkPersonStatusRequest, request: Request) -> dict[str, int]:
    try:
        return request.app.state.runtime.people.bulk_update_status(
            payload.person_ids,
            payload.status,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/convert-to-concepts")
def convert_people_to_concepts(
    payload: ConvertPeopleToConceptsRequest,
    request: Request,
) -> dict[str, Any]:
    try:
        return request.app.state.runtime.people.convert_people_to_concepts(
            payload.person_ids,
            concept_kind=payload.concept_kind,
            pref_label=payload.pref_label,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/sync")
def sync_people(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.people.sync_from_item_tags()


@router.post("")
def create_person(payload: PersonCreateRequest, request: Request) -> dict[str, Any]:
    try:
        return request.app.state.runtime.people.create_person(
            display_name=payload.display_name,
            preferred_name=payload.preferred_name,
            relationship=payload.relationship,
            birth_date=payload.birth_date,
            notes=payload.notes,
            identities=[i.model_dump() for i in payload.identities],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/merge")
def merge_people(payload: MergePeopleRequest, request: Request) -> dict[str, Any]:
    try:
        return request.app.state.runtime.people.merge_people(
            source_person_ids=payload.source_person_ids,
            target_person_id=payload.target_person_id,
            new_display_name=payload.new_display_name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/{person_id}")
def get_person(person_id: str, request: Request) -> dict[str, Any]:
    person = request.app.state.runtime.people.get_person(person_id)
    if not person:
        raise HTTPException(status_code=404, detail="Person not found.")
    return person


@router.patch("/{person_id}")
def update_person(person_id: str, payload: PersonUpdateRequest, request: Request) -> dict[str, Any]:
    try:
        data = {k: v for k, v in payload.model_dump().items() if v is not None}
        return request.app.state.runtime.people.update_person(person_id, data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/{person_id}/identities")
def add_identity(person_id: str, payload: IdentityCreateRequest, request: Request) -> dict[str, Any]:
    try:
        return request.app.state.runtime.people.add_identity(
            person_id,
            identifier_type=payload.identifier_type,
            value=payload.value,
            source_platform=payload.source_platform,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/{person_id}/identities/{identity_id}")
def remove_identity(person_id: str, identity_id: int, request: Request) -> dict[str, Any]:
    return request.app.state.runtime.people.remove_identity(person_id, identity_id)


@router.post("/{person_id}/identities/{identity_id}/split")
def split_identity(
    person_id: str,
    identity_id: int,
    payload: SplitIdentityRequest,
    request: Request,
) -> dict[str, Any]:
    try:
        return request.app.state.runtime.people.split_identity(
            person_id,
            identity_id,
            new_display_name=payload.new_display_name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
