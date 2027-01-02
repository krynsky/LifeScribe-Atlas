"""FastAPI analytics router serving all five automatic (LLM-free) visualizations and offline GeoJSON."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse

from lifescribe.extractors.geo import COUNTRIES_GEOJSON

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


@router.get("/overview")
def analytics_overview(
    request: Request,
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    country: str | None = None,
    tag: str | None = None,
    include_self: bool = False,
    on_this_day: str | None = Query(default=None, pattern=r"^\d{2}-\d{2}$"),
    otd_seed: int = Query(default=0, ge=0, le=10000),
    photo_mode: str = Query(default="recent", pattern="^(recent|random)$"),
    photo_seed: int = Query(default=0, ge=0, le=10000),
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.overview(
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        year_from=year_from,
        year_to=year_to,
        country=country,
        tag=tag,
        include_self=include_self,
        on_this_day=on_this_day,
        otd_seed=otd_seed,
        photo_mode=photo_mode,
        photo_seed=photo_seed,
    )


@router.get("/timeline")
def analytics_timeline(
    request: Request,
    granularity: str = Query("year", pattern="^(decade|year|month)$"),
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.timeline(
        granularity=granularity,
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        year_from=year_from,
        year_to=year_to,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
    )


@router.get("/timeline/feed")
def analytics_timeline_feed(
    request: Request,
    date_from: str | None = None,
    date_to: str | None = None,
    time_from: str | None = None,
    time_to: str | None = None,
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
    include_items: bool = True,
    include_locations: bool = True,
    include_health: bool = True,
    include_finance: bool = False,
    include_family: bool = True,
    sort: str = Query("asc", pattern="^(asc|desc)$"),
    limit: int = Query(500, ge=1, le=2000),
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.chronological_feed(
        date_from=date_from,
        date_to=date_to,
        time_from=time_from,
        time_to=time_to,
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
        include_items=include_items,
        include_locations=include_locations,
        include_health=include_health,
        include_finance=include_finance,
        include_family=include_family,
        sort=sort,
        limit=limit,
    )


@router.get("/timeline/activity")
def analytics_timeline_activity(
    request: Request,
    year: int | None = Query(default=None, ge=1800, le=2100),
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.timeline_activity(
        year=year,
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
    )


@router.get("/timeline/year-review")
def analytics_timeline_year_review(
    request: Request,
    year: int = Query(..., ge=1800, le=2100),
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.timeline_year_review(
        year=year,
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
    )


@router.get("/timeline/gap-explain")
def analytics_timeline_gap_explain(
    request: Request,
    year: int = Query(..., ge=1800, le=2100),
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.timeline_gap_explain(
        year=year,
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
    )


@router.get("/timeline/on-this-day")
def analytics_timeline_on_this_day(
    request: Request,
    month_day: str | None = Query(default=None, pattern=r"^\d{2}-\d{2}$"),
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
    limit_per_year: int = Query(default=12, ge=1, le=50),
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.timeline_on_this_day(
        month_day=month_day,
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
        limit_per_year=limit_per_year,
    )


@router.get("/map/facets")
def analytics_map_facets(request: Request) -> dict[str, Any]:
    return request.app.state.runtime.analytics.map_facets()


@router.get("/map")
def analytics_map(
    request: Request,
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    time_from: str | None = None,
    time_to: str | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
    bbox: str | None = None,
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.travel_map(
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        year_from=year_from,
        year_to=year_to,
        date_from=date_from,
        date_to=date_to,
        time_from=time_from,
        time_to=time_to,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
        bbox=bbox,
    )


@router.get("/map/detail")
def analytics_map_detail(
    request: Request,
    date_from: str | None = None,
    date_to: str | None = None,
    time_from: str | None = None,
    time_to: str | None = None,
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
    bbox: str | None = None,
    include_tracks: bool = True,
    max_events: int = Query(2000, ge=1, le=5000),
    max_track_points: int = Query(10000, ge=1, le=25000),
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.map_detail(
        date_from=date_from,
        date_to=date_to,
        time_from=time_from,
        time_to=time_to,
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
        bbox=bbox,
        include_tracks=include_tracks,
        max_events=max_events,
        max_track_points=max_track_points,
    )


@router.get("/map/trips")
def analytics_map_trips(
    request: Request,
    year: int | None = None,
    category: str | None = Query(default=None, pattern="^(all|international|domestic|day_trip)$"),
    min_distance_km: float = Query(90.0, ge=10.0, le=1000.0),
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.map_trips(
        year=year,
        category=category,
        min_distance_km=min_distance_km,
    )


@router.get("/map/trip-dossier")
def analytics_map_trip_dossier(
    request: Request,
    date_from: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_to: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    title: str | None = None,
    places: str | None = None,
) -> dict[str, Any]:
    place_list = [p.strip() for p in places.split(",") if p.strip()] if places else []
    return request.app.state.runtime.analytics.map_trip_dossier(
        date_from=date_from,
        date_to=date_to,
        title=title,
        places=place_list,
    )


@router.get("/world-geojson")
def analytics_world_geojson() -> FileResponse:
    """Serve bundled Natural Earth 1:50m country polygons locally for 100% offline map rendering."""
    if not COUNTRIES_GEOJSON.is_file():
        raise HTTPException(status_code=404, detail="Offline Natural Earth countries GeoJSON not found.")
    return FileResponse(COUNTRIES_GEOJSON, media_type="application/geo+json")


@router.get("/domains")
def analytics_domains(
    request: Request,
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
    metric: str = Query("items", pattern="^(items|words|bytes|records)$"),
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.domains_breakdown(
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        year_from=year_from,
        year_to=year_to,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
        metric=metric,
    )


@router.get("/health")
def analytics_health(
    request: Request,
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    country: str | None = None,
    tag: str | None = None,
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.archive_health(
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        year_from=year_from,
        year_to=year_to,
        country=country,
        tag=tag,
    )


@router.get("/mentions")
def analytics_mentions(
    request: Request,
    domain: str | None = None,
    content_type: str | None = None,
    source_platform: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    country: str | None = None,
    tag: str | None = None,
    person_id: str | None = None,
    concept_id: str | None = None,
    include_self: bool = False,
    canonical_only: bool = False,
    limit: int = Query(25, ge=1, le=100),
) -> dict[str, Any]:
    return request.app.state.runtime.analytics.top_mentions(
        domain=domain,
        content_type=content_type,
        source_platform=source_platform,
        year_from=year_from,
        year_to=year_to,
        country=country,
        tag=tag,
        person_id=person_id,
        concept_id=concept_id,
        include_self=include_self,
        canonical_only=canonical_only,
        limit=limit,
    )
