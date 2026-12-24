"""Personal Health biometrics, workouts, and longitudinal clinical analytics API endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Query, Request

router = APIRouter(prefix="/api/health", tags=["health"])


@router.get("/overview")
def health_overview(
    request: Request,
    year: int | None = Query(default=None),
):
    return request.app.state.runtime.health.get_overview(year=year)


@router.get("/workouts")
def health_workouts(
    request: Request,
    year: int | None = Query(default=None),
    activity_type: str = Query(default=""),
    q: str = Query(default=""),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
):
    return request.app.state.runtime.health.get_workouts(
        year=year,
        activity_type=activity_type,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.get("/clinical")
def health_clinical(
    request: Request,
    record_type: str = Query(default=""),
    q: str = Query(default=""),
    provider: str = Query(default=""),
    abnormal_only: bool = Query(default=False),
    year: int | None = Query(default=None),
    limit: int = Query(default=300, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
):
    return request.app.state.runtime.health.get_clinical(
        record_type=record_type,
        q=q,
        provider=provider,
        abnormal_only=abnormal_only,
        year=year,
        limit=limit,
        offset=offset,
    )


@router.get("/day")
def health_day_vitals(
    request: Request,
    date_day: str = Query(..., min_length=10, max_length=10),
):
    return request.app.state.runtime.health.get_day_vitals(date_day=date_day)
