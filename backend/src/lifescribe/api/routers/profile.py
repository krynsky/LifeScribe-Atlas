"""API endpoints for the Primary User ("Archive Subject") Profile and onboarding state."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/profile", tags=["profile"])


class HomeLocationPayload(BaseModel):
    city: str = ""
    region: str = ""
    country: str = ""
    start_year: int | None = None
    end_year: int | None = None
    is_current: bool = False


class LifeChapterPayload(BaseModel):
    id: str | None = None
    title: str
    start_year: int | None = None
    end_year: int | None = None
    notes: str = ""


class IdentityPayload(BaseModel):
    identifier_type: str = "alias"
    value: str
    source_platform: str = ""


class ProfileUpdateRequest(BaseModel):
    display_name: str
    legal_name: str = ""
    preferred_name: str = ""
    birth_date: str | None = None
    birth_place: str = ""
    pronouns: str = ""
    bio: str = ""
    home_locations: list[HomeLocationPayload] = Field(default_factory=list)
    life_chapters: list[LifeChapterPayload] = Field(default_factory=list)
    share_profile_with_cloud_ai: bool = False
    identities: list[IdentityPayload] = Field(default_factory=list)


@router.get("")
def get_profile(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.profile.get_profile()


@router.put("")
def update_profile(payload: ProfileUpdateRequest, request: Request) -> dict[str, Any]:
    try:
        return request.app.state.runtime.profile.save_profile(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/dismiss-onboarding")
def dismiss_onboarding(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.profile.dismiss_onboarding()
