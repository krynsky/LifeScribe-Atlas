"""Finance analytics & unified ledger API endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Query, Request

router = APIRouter(prefix="/api/finance", tags=["finance"])


@router.get("/overview")
def finance_overview(
    request: Request,
    scope: str = Query(default="all"),
):
    return request.app.state.runtime.finance.get_overview(scope=scope)


@router.get("/spending")
def finance_spending(
    request: Request,
    scope: str = Query(default="all"),
    year: int | None = Query(default=None),
    exclude_transfers: bool = Query(default=True),
    excluded_categories: str = Query(default=""),
    account_type: str = Query(default="all"),
):
    excl_list = [c.strip() for c in excluded_categories.split(",") if c.strip()] if excluded_categories else []
    return request.app.state.runtime.finance.get_spending(
        scope=scope,
        year=year,
        exclude_transfers=exclude_transfers,
        excluded_categories=excl_list,
        account_type=account_type,
    )


@router.get("/investing")
def finance_investing(
    request: Request,
    q: str = Query(default=""),
    kind: str = Query(default="all"),
    account: str = Query(default=""),
    year: int | None = Query(default=None),
):
    return request.app.state.runtime.finance.get_investing(
        q=q,
        kind=kind,
        account=account,
        year=year,
    )


@router.get("/ledger")
def finance_ledger(
    request: Request,
    scope: str = Query(default="all"),
    flow: str = Query(default="all"),
    account_type: str = Query(default="all"),
    account_name: str = Query(default=""),
    category: str = Query(default=""),
    year: int | None = Query(default=None),
    date_from: str = Query(default=""),
    date_to: str = Query(default=""),
    q: str = Query(default=""),
    hide_transfers: bool = Query(default=True),
    sort: str = Query(default="date_desc"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
):
    return request.app.state.runtime.finance.query_ledger(
        scope=scope,
        flow=flow,
        account_type=account_type,
        account_name=account_name,
        category=category,
        year=year,
        date_from=date_from,
        date_to=date_to,
        q=q,
        hide_transfers=hide_transfers,
        sort=sort,
        limit=limit,
        offset=offset,
    )
