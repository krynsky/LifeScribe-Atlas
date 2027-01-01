"""Career Hub API endpoints (job history, SSA/tax earnings, partner ventures, business cards, work media)."""

from __future__ import annotations

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel

router = APIRouter(prefix="/api/career", tags=["career"])


class CompanyLinkPayload(BaseModel):
    normalized_company: str
    display_company: str = ""
    employment_type: str = ""  # '' (auto) | 'employee' | 'partner' | 'founder' | 'advisor' | 'freelance'
    equity_pct: str = ""
    entity_type: str = ""
    finance_business_entity: str = ""
    notes: str = ""


@router.get("/overview")
def career_overview(
    request: Request,
    scope: str = Query(default="all"),
):
    return request.app.state.runtime.career.get_overview(scope=scope)


@router.patch("/company-link")
def update_company_link(request: Request, payload: CompanyLinkPayload):
    return request.app.state.runtime.career.upsert_company_link(
        payload.normalized_company,
        display_company=payload.display_company,
        employment_type=payload.employment_type,
        equity_pct=payload.equity_pct,
        entity_type=payload.entity_type,
        finance_business_entity=payload.finance_business_entity,
        notes=payload.notes,
    )
