"""API endpoints for Phase C: 2-level Life Domains & SKOS-lite Controlled Tag Vocabulary."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/taxonomy", tags=["taxonomy"])


# --- 2-Level Life Domains ---


class DomainCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    parent_id: str | None = None


class DomainUpdateRequest(BaseModel):
    name: str | None = Field(default=None, max_length=80)
    parent_id: str | None = None


@router.get("/domains")
def list_domains_tree(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.taxonomy.list_domains_tree()


@router.post("/domains")
def create_domain(payload: DomainCreateRequest, request: Request) -> dict[str, Any]:
    try:
        return request.app.state.runtime.taxonomy.create_domain(
            name=payload.name,
            parent_id=payload.parent_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.patch("/domains/{domain_id}")
def update_domain(domain_id: str, payload: DomainUpdateRequest, request: Request) -> dict[str, Any]:
    try:
        fields = payload.model_fields_set
        kwargs: dict[str, Any] = {}
        if "name" in fields and payload.name is not None:
            kwargs["name"] = payload.name
        if "parent_id" in fields:
            kwargs["parent_id"] = payload.parent_id
        return request.app.state.runtime.taxonomy.update_domain(domain_id, **kwargs)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/domains/{domain_id}")
def delete_domain(
    domain_id: str,
    request: Request,
    reassign_to: str = Query("Unclassified", max_length=80),
) -> dict[str, Any]:
    try:
        return request.app.state.runtime.taxonomy.delete_domain(domain_id, reassign_to=reassign_to)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/domains/life-pillars")
def adopt_life_pillars(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.taxonomy.reset_to_life_pillars()


# --- SKOS-Lite Controlled Tag Vocabulary ---


class ConceptCreateRequest(BaseModel):
    pref_label: str = Field(min_length=1, max_length=120)
    concept_kind: str = "topic"
    parent_id: str | None = None
    status: str = "canonical"
    aliases: list[str] = Field(default_factory=list)


class ConceptUpdateRequest(BaseModel):
    pref_label: str | None = Field(default=None, max_length=120)
    concept_kind: str | None = None
    parent_id: str | None = None
    status: str | None = None


class BulkConceptStatusRequest(BaseModel):
    concept_ids: list[str] = Field(min_length=1)
    status: str = Field(pattern="^(canonical|unreviewed|ignored)$")


class BulkConceptParentRequest(BaseModel):
    concept_ids: list[str] = Field(min_length=1)
    parent_id: str | None = None
    new_parent_label: str | None = Field(default=None, max_length=120)
    also_approve: bool = False


class ConvertConceptsToPeopleRequest(BaseModel):
    concept_ids: list[str] = Field(min_length=1)


class MergeConceptsRequest(BaseModel):
    source_ids: list[str] = Field(min_length=1)
    target_id: str = Field(min_length=1)


class AliasCreateRequest(BaseModel):
    value: str = Field(min_length=1, max_length=120)


@router.get("/concepts")
def list_concepts(
    request: Request,
    q: str = "",
    status: str = Query("active", pattern="^(all|active|canonical|unreviewed|ignored)$"),
    concept_kind: str = "",
    hide_people: bool = False,
    people_filter: str = Query("all", pattern="^(all|non_people|people_only)$"),
    sort: str = Query("count_desc", pattern="^(count_desc|alpha_asc)$"),
    offset: int = Query(0, ge=0),
    limit: int = Query(40, ge=1, le=200),
) -> dict[str, Any]:
    return request.app.state.runtime.taxonomy.list_concepts(
        q=q,
        status=status,
        concept_kind=concept_kind,
        hide_people=hide_people,
        people_filter=people_filter,
        sort=sort,
        offset=offset,
        limit=limit,
    )


@router.get("/concepts/tree")
def get_concepts_tree(
    request: Request,
    status: str = Query("active", pattern="^(all|active|canonical|unreviewed|ignored)$"),
    q: str = "",
    concept_kind: str = "",
    hide_people: bool = False,
    people_filter: str = Query("all", pattern="^(all|non_people|people_only)$"),
) -> dict[str, Any]:
    return request.app.state.runtime.taxonomy.get_concepts_tree(
        status=status,
        q=q,
        concept_kind=concept_kind,
        hide_people=hide_people,
        people_filter=people_filter,
    )


@router.get("/concepts/people-matches")
def list_people_matching_concepts(request: Request) -> dict[str, Any]:
    matches = request.app.state.runtime.taxonomy.list_people_matching_concepts()
    return {"matches": matches, "total": len(matches)}


@router.post("/concepts/ignore-people-matches")
def ignore_people_matching_concepts(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.taxonomy.ignore_people_matching_concepts()


@router.post("/concepts/convert-to-people")
def convert_concepts_to_people(
    payload: ConvertConceptsToPeopleRequest,
    request: Request,
) -> dict[str, Any]:
    try:
        return request.app.state.runtime.taxonomy.convert_concepts_to_people(payload.concept_ids)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/concepts/{concept_id}")
def get_concept_detail(concept_id: str, request: Request) -> dict[str, Any]:
    detail = request.app.state.runtime.taxonomy.get_concept_detail(concept_id)
    if not detail:
        raise HTTPException(status_code=404, detail="Vocabulary term not found.")
    return detail


@router.post("/concepts")
def create_concept(payload: ConceptCreateRequest, request: Request) -> dict[str, Any]:
    try:
        return request.app.state.runtime.taxonomy.create_concept(
            pref_label=payload.pref_label,
            concept_kind=payload.concept_kind,
            parent_id=payload.parent_id,
            status=payload.status,
            aliases=payload.aliases,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.patch("/concepts/{concept_id}")
def update_concept(concept_id: str, payload: ConceptUpdateRequest, request: Request) -> dict[str, Any]:
    try:
        fields = payload.model_fields_set
        kwargs: dict[str, Any] = {}
        if "pref_label" in fields:
            kwargs["pref_label"] = payload.pref_label
        if "concept_kind" in fields:
            kwargs["concept_kind"] = payload.concept_kind
        if "parent_id" in fields:
            kwargs["parent_id"] = payload.parent_id
        if "status" in fields:
            kwargs["status"] = payload.status
        return request.app.state.runtime.taxonomy.update_concept(concept_id, **kwargs)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/concepts/bulk-status")
def bulk_concept_status(payload: BulkConceptStatusRequest, request: Request) -> dict[str, int]:
    try:
        return request.app.state.runtime.taxonomy.bulk_update_status(
            payload.concept_ids,
            payload.status,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/concepts/bulk-parent")
def bulk_concept_parent(payload: BulkConceptParentRequest, request: Request) -> dict[str, Any]:
    try:
        return request.app.state.runtime.taxonomy.bulk_set_parent(
            payload.concept_ids,
            parent_id=payload.parent_id,
            new_parent_label=payload.new_parent_label,
            also_approve=payload.also_approve,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/concepts/merge")
def merge_concepts(payload: MergeConceptsRequest, request: Request) -> dict[str, Any]:
    try:
        return request.app.state.runtime.taxonomy.merge_concepts(
            payload.source_ids,
            payload.target_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/concepts/{concept_id}/aliases")
def add_concept_alias(concept_id: str, payload: AliasCreateRequest, request: Request) -> dict[str, Any]:
    try:
        return request.app.state.runtime.taxonomy.add_alias(concept_id, payload.value)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/concepts/{concept_id}/aliases/{alias_id}")
def remove_concept_alias(concept_id: str, alias_id: int, request: Request) -> dict[str, bool]:
    return request.app.state.runtime.taxonomy.remove_alias(concept_id, alias_id)


@router.post("/concepts/sync")
def sync_concepts(request: Request) -> dict[str, int]:
    return request.app.state.runtime.taxonomy.sync_from_item_tags()
