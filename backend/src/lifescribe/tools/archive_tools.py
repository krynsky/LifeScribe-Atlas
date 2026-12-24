"""Deterministic read-only tools shared by Built-in Chat and the Local MCP Server."""

from __future__ import annotations

from typing import Any

from lifescribe.db.connection import Database
from lifescribe.db.repositories.analytics import AnalyticsRepository
from lifescribe.db.repositories.finance import FinanceRepository
from lifescribe.db.repositories.genealogy import GenealogyRepository
from lifescribe.db.repositories.health import HealthRepository
from lifescribe.db.repositories.items import ItemsRepository
from lifescribe.db.repositories.people import PeopleRepository
from lifescribe.search.hybrid import HybridSearchEngine

OPENAI_TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "search_archive",
            "description": (
                "Search the user's personal archive using hybrid lexical (FTS5) + semantic search "
                "with optional structured filters (domain, content_type, source_platform, dates, country, city, tag, person_id). "
                "Returns diversified source excerpts with item_id and locators for [S1] citations."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Search query text."},
                    "domain": {"type": "string", "description": "Optional Life Domain filter (e.g. Health, Finance, Websites, Media)."},
                    "content_type": {"type": "string", "description": "Optional content_type filter (e.g. document, blog_post, email, chat_log, sms_log, photo, video, transcript)."},
                    "source_platform": {"type": "string", "description": "Optional source platform filter (e.g. wordpress, instagram, twitter, facebook, outlook, sms_backup)."},
                    "date_from": {"type": "string", "description": "Optional start ISO date or year (e.g. '2018' or '2018-01-01')."},
                    "date_to": {"type": "string", "description": "Optional end ISO date or year (e.g. '2024' or '2024-12-31')."},
                    "country": {"type": "string", "description": "Optional country name filter."},
                    "city": {"type": "string", "description": "Optional city name filter."},
                    "tag": {"type": "string", "description": "Optional keyword or category tag."},
                    "person_id": {"type": "string", "description": "Optional canonical person_id (from lookup_person) to filter items across all aliases of that person."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 25, "default": 8},
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "filter_timeline_and_places",
            "description": (
                "Inspect dated archive items, 'On This Day' memories, and geographic places/countries/cities across a time range "
                "without requiring a keyword query. Ideal for travel history, life chronology, or 'when/where' questions."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "year_from": {"type": "integer", "description": "Start year (inclusive)."},
                    "year_to": {"type": "integer", "description": "End year (inclusive)."},
                    "date_from": {"type": "string", "description": "Optional exact start date (YYYY-MM-DD) for day-level chronological feed."},
                    "date_to": {"type": "string", "description": "Optional exact end date (YYYY-MM-DD) for day-level chronological feed."},
                    "on_this_day": {"type": "string", "description": "Optional month-day ('MM-DD', e.g. '12-23') to retrieve On This Day archive items and family milestones."},
                    "country": {"type": "string", "description": "Optional country name."},
                    "city": {"type": "string", "description": "Optional city name."},
                    "domain": {"type": "string", "description": "Optional Life Domain."},
                    "content_type": {"type": "string", "description": "Optional content_type."},
                    "person_id": {"type": "string", "description": "Optional canonical person_id."},
                    "tag": {"type": "string", "description": "Optional tag label."},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_archive_stats",
            "description": (
                "Compute deterministic SQLite archive statistics and data-audit summaries grouped by overview, domain, content_type, "
                "year, decade, country, archive_health (duplicates/missing files), or mentions. "
                "For personal medical/biometrics data, use query_personal_health instead."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "group_by": {
                        "type": "string",
                        "enum": ["overview", "domain", "content_type", "year", "decade", "country", "health", "mentions"],
                        "description": "Aggregation dimension ('health' means archive data-audit health: duplicates, missing files, extraction warnings).",
                    },
                    "filters": {
                        "type": "object",
                        "properties": {
                            "domain": {"type": "string"},
                            "content_type": {"type": "string"},
                            "year_from": {"type": "integer"},
                            "year_to": {"type": "integer"},
                            "country": {"type": "string"},
                            "tag": {"type": "string"},
                        },
                    },
                },
                "required": ["group_by"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_item_details",
            "description": (
                "Fetch complete provenance, dates, locations, canonical people, tags (including verified vs unverified status), "
                "manual notes, and optionally text/transcript chunks for a specific archive item_id."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "item_id": {"type": "string", "description": "Exact item_id from search_archive or filter_timeline_and_places."},
                    "include_chunks": {"type": "boolean", "default": True},
                },
                "required": ["item_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "query_finance",
            "description": (
                "Query structured financial transactions, spending categories, income, cashflow, dividends/investing, and ledger rows "
                "from imported Schwab, Mint, Quicken, and Simplifi exports."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "section": {
                        "type": "string",
                        "enum": ["overview", "spending", "investing", "ledger"],
                        "description": "Which financial view to query.",
                    },
                    "scope": {"type": "string", "default": "all", "description": "'all', 'personal', 'business', or a specific business entity name."},
                    "year": {"type": "integer", "description": "Optional single year filter (e.g. 2024)."},
                    "q": {"type": "string", "description": "Optional payee, memo, or security search text (for ledger or investing)."},
                    "category": {"type": "string", "description": "Optional spending/income category filter (for ledger)."},
                    "account_name": {"type": "string", "description": "Optional account name filter."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 25},
                },
                "required": ["section"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "query_personal_health",
            "description": (
                "Query structured personal health data: daily biometrics (weight, body fat, sleep, steps, HRV, resting HR), "
                "workouts, longitudinal clinical records (labs, abnormal results, medications, conditions, procedures, immunizations), "
                "and single-day vitals."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "section": {
                        "type": "string",
                        "enum": ["overview", "clinical", "workouts", "day"],
                        "description": "Which personal health view to query.",
                    },
                    "year": {"type": "integer", "description": "Optional year filter."},
                    "record_type": {"type": "string", "description": "Optional clinical record type (e.g. lab, medication, condition, procedure, immunization, encounter)."},
                    "q": {"type": "string", "description": "Optional keyword filter for lab name, medication, procedure, or workout."},
                    "abnormal_only": {"type": "boolean", "default": False, "description": "If true (for clinical), return only abnormal/flagged results."},
                    "activity_type": {"type": "string", "description": "Optional workout activity type (e.g. running, cycling, walking)."},
                    "date_day": {"type": "string", "description": "Required when section='day': exact YYYY-MM-DD date."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 60, "default": 30},
                },
                "required": ["section"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "query_family_history",
            "description": (
                "Query structured genealogy & family heritage data: family tree individuals & kinship labels, "
                "ancestral places/migration, family milestones (births, marriages, deaths), and 23andMe DNA heritage."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "section": {
                        "type": "string",
                        "enum": ["overview", "tree", "places", "milestones", "heritage"],
                        "description": "Which family/genealogy view to query.",
                    },
                    "query": {"type": "string", "description": "Optional name, surname, kinship, or place filter (for tree or places)."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 60, "default": 30},
                },
                "required": ["section"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "lookup_person",
            "description": (
                "Look up canonical people in the archive directory by name, alias, email, handle, relationship, or person_id. "
                "Returns canonical person_id, aliases, item counts, communication platforms, and date span. "
                "Use the returned person_id with search_archive or filter_timeline_and_places to roll up all aliases."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Name, email, phone, or handle to search."},
                    "person_id": {"type": "string", "description": "Exact canonical person_id if already known."},
                    "relationship": {"type": "string", "description": "Optional relationship filter (e.g. spouse, parent, sibling, friend, colleague)."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 30, "default": 12},
                },
            },
        },
    },
]


class ArchiveToolService:
    """Deterministic read-only archive tools shared identically by Built-in Chat and MCP."""

    def __init__(
        self,
        db: Database,
        hybrid_search: HybridSearchEngine,
        items_repo: ItemsRepository | None = None,
        analytics_repo: AnalyticsRepository | None = None,
        finance_repo: FinanceRepository | None = None,
        health_repo: HealthRepository | None = None,
        genealogy_repo: GenealogyRepository | None = None,
        people_repo: PeopleRepository | None = None,
    ) -> None:
        self.db = db
        self.hybrid = hybrid_search
        self.items = items_repo or ItemsRepository(db)
        self.analytics = analytics_repo or AnalyticsRepository(db)
        self.finance = finance_repo or FinanceRepository(db)
        self.health = health_repo or HealthRepository(db)
        self.genealogy = genealogy_repo or GenealogyRepository(db)
        self.people = people_repo or PeopleRepository(db)

    def search_archive(
        self,
        query: str,
        *,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        country: str | None = None,
        city: str | None = None,
        tag: str | None = None,
        person_id: str | None = None,
        limit: int = 8,
    ) -> dict[str, Any]:
        capped = max(1, min(int(limit or 8), 25))
        return self.hybrid.search(
            query,
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            date_from=date_from,
            date_to=date_to,
            country=country,
            city=city,
            tag=tag,
            person_id=person_id,
            limit=capped,
        )

    def filter_timeline_and_places(
        self,
        *,
        year_from: int | None = None,
        year_to: int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        on_this_day: str | None = None,
        country: str | None = None,
        city: str | None = None,
        domain: str | None = None,
        content_type: str | None = None,
        source_platform: str | None = None,
        person_id: str | None = None,
        tag: str | None = None,
        limit: int = 20,
    ) -> dict[str, Any]:
        # Derive year bounds from date_from/date_to if not explicitly given
        if date_from and year_from is None and len(date_from) >= 4 and date_from[:4].isdigit():
            year_from = int(date_from[:4])
        if date_to and year_to is None and len(date_to) >= 4 and date_to[:4].isdigit():
            year_to = int(date_to[:4])
        elif date_from and year_to is None and len(date_from) >= 4 and date_from[:4].isdigit():
            year_to = int(date_from[:4])

        if on_this_day:
            ov = self.analytics.overview(on_this_day=on_this_day)
            otd = ov.get("on_this_day") or {}
            otd_items = [
                {
                    "item_id": it.get("id"),
                    "title": it.get("title"),
                    "domain": it.get("domain"),
                    "content_type": it.get("content_type"),
                    "primary_date": it.get("primary_date"),
                    "places": [it["place"]] if it.get("place") else [],
                    "canonical_path": "",
                }
                for it in (otd.get("items") or [])[:limit]
            ]
            return {
                "on_this_day": otd.get("month_day", on_this_day),
                "total_matching_items": otd.get("total_count", len(otd_items)),
                "distinct_years": otd.get("distinct_years", 0),
                "family_events": otd.get("family_events") or [],
                "items": otd_items,
            }

        timeline = self.analytics.timeline(
            granularity="year",
            domain=domain,
            content_type=content_type,
            year_from=year_from,
            year_to=year_to,
            country=country,
            tag=tag,
        )
        geo = self.analytics.travel_map(
            domain=domain,
            content_type=content_type,
            year_from=year_from,
            year_to=year_to,
            date_from=date_from,
            date_to=date_to,
            country=country,
            tag=tag,
        )
        listing = self.items.search_items(
            domain=domain,
            content_type=content_type,
            source_platform=source_platform,
            person_id=person_id,
            country=country,
            city=city,
            year_from=year_from,
            year_to=year_to,
            date_from=date_from,
            date_to=date_to,
            tag=tag,
            sort="date_desc",
            limit=max(1, min(int(limit or 20), 40)),
        )
        compact_items = [
            {
                "item_id": it["id"],
                "title": it["title"],
                "domain": it["domain"],
                "content_type": it["content_type"],
                "source_platform": it.get("source_platform"),
                "primary_date": it["primary_date"],
                "primary_date_type": it["primary_date_type"],
                "places": it.get("places", []),
                "canonical_path": it["canonical_path"],
            }
            for it in listing["items"]
        ]
        result: dict[str, Any] = {
            "total_matching_items": listing["total"],
            "timeline_years": timeline["series"][:40],
            "countries": geo["countries"][:30],
            "cities": geo["cities"][:30],
            "items": compact_items,
            "epistemic_note": (
                "Event dates exclude filesystem mtime. Camera GPS and timeline coordinates indicate device location, "
                "not verified presence of a specific person."
            ),
        }
        if date_from or date_to:
            feed = self.analytics.chronological_feed(
                date_from=date_from,
                date_to=date_to or date_from,
                domain=domain,
                country=country,
                tag=tag,
                sort="asc",
                limit=max(1, min(int(limit or 20) * 3, 120)),
            )
            result["chronological_days"] = feed["days"][:14]
        return result

    def get_archive_stats(
        self,
        group_by: str = "overview",
        *,
        filters: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        f = filters or {}
        common = {
            "domain": f.get("domain"),
            "content_type": f.get("content_type"),
            "year_from": f.get("year_from"),
            "year_to": f.get("year_to"),
            "country": f.get("country"),
            "tag": f.get("tag"),
        }
        if group_by == "overview":
            return self.analytics.overview(**common)
        if group_by in ("domain", "content_type"):
            dom = self.analytics.domains_breakdown(**common)
            return {
                "group_by": group_by,
                "rows": dom["domains"] if group_by == "domain" else dom["content_types"],
                "extensions": dom["extensions"][:10],
            }
        if group_by in ("year", "decade"):
            return self.analytics.timeline(granularity=group_by, **common)
        if group_by == "country":
            mp = self.analytics.travel_map(**common)
            return {
                "group_by": "country",
                "countries_count": mp["countries_count"],
                "cities_count": mp["cities_count"],
                "countries": mp["countries"],
                "cities": mp["cities"][:30],
            }
        if group_by == "health":
            hl = self.analytics.archive_health(**common)
            return {
                "group_by": "health",
                "kpis": hl["kpis"],
                "unsupported_by_ext": hl["unsupported_by_ext"],
            }
        if group_by == "mentions":
            return self.analytics.top_mentions(**common, limit=15)
        raise ValueError(f"Unsupported group_by dimension: {group_by}")

    def get_item_details(self, item_id: str, *, include_chunks: bool = True) -> dict[str, Any]:
        detail = self.items.get_detail(item_id)
        if not detail:
            return {"error": f"Item not found: {item_id}"}
        out: dict[str, Any] = {
            "item_id": detail["id"],
            "title": detail["title"],
            "canonical_path": detail["canonical_path"],
            "domain": detail["domain"],
            "domain_source": detail["domain_source"],
            "content_type": detail["content_type"],
            "source_platform": detail["source_platform"],
            "availability": detail["availability"],
            "extraction_status": detail["extraction_status"],
            "warning": detail["warning"],
            "primary_date": detail["primary_date"],
            "primary_date_type": detail["primary_date_type"],
            "word_count": detail["word_count"],
            "duration_seconds": detail["duration_seconds"],
            "user_notes": detail["user_notes"],
            "dates": detail["dates"][:25],
            "locations": detail["locations"][:25],
            "people": [
                {
                    "person_id": p.get("person_id"),
                    "display_name": p.get("display_name"),
                    "is_primary_user": bool(p.get("is_primary_user")),
                }
                for p in (detail.get("people") or [])[:30]
            ],
            "tags": [
                {
                    "tag_type": t["tag_type"],
                    "value": t["value"],
                    "source": t["source"],
                    "verified": bool(t["verified"]),
                }
                for t in detail["tags"][:40]
            ],
        }
        if include_chunks:
            out["chunks"] = [
                {
                    "chunk_id": c["id"],
                    "locator": c["locator"],
                    "text": c["text"][:1500],
                    "start_time_sec": c["start_time_sec"],
                    "end_time_sec": c["end_time_sec"],
                }
                for c in detail["chunks"][:15]
            ]
        return out

    def query_finance(
        self,
        *,
        section: str = "overview",
        scope: str = "all",
        year: int | None = None,
        q: str = "",
        category: str = "",
        account_name: str = "",
        limit: int = 25,
    ) -> dict[str, Any]:
        capped = max(1, min(int(limit or 25), 50))
        if section == "overview":
            ov = self.finance.get_overview(scope=scope)
            return {
                "section": "overview",
                "scope": scope,
                "kpis": ov.get("kpis"),
                "scopes": ov.get("scopes"),
                "available_years": ov.get("available_years"),
                "yearly": (ov.get("yearly") or [])[-20:],
                "account_groups": (ov.get("account_groups") or [])[:15],
            }
        if section == "spending":
            sp = self.finance.get_spending(scope=scope, year=year)
            return {
                "section": "spending",
                "scope": scope,
                "year": year,
                "totals": sp.get("totals"),
                "top_categories": (sp.get("categories") or sp.get("top_categories") or [])[:15],
                "top_payees": (sp.get("top_payees") or [])[:15],
                "monthly": (sp.get("monthly") or [])[:24],
                "yearly": (sp.get("yearly") or [])[-15:],
            }
        if section == "investing":
            inv = self.finance.get_investing(q=q, account=account_name, year=year)
            return {
                "section": "investing",
                "year": year,
                "kpis": inv.get("kpis"),
                "yearly_dividends": (inv.get("yearly_dividends") or [])[-15:],
                "top_securities": (inv.get("top_securities") or inv.get("securities") or [])[:15],
                "recent_actions": (inv.get("transactions") or inv.get("recent_transactions") or [])[:capped],
            }
        if section == "ledger":
            led = self.finance.query_ledger(
                scope=scope,
                account_name=account_name,
                category=category,
                year=year,
                q=q,
                limit=capped,
                offset=0,
            )
            rows = [
                {
                    "date": r.get("tx_date") or r.get("date"),
                    "payee": r.get("payee"),
                    "amount": r.get("amount"),
                    "category": r.get("top_category") or r.get("category"),
                    "account_name": r.get("account_name"),
                    "flow": r.get("flow"),
                    "memo": (r.get("memo") or "")[:120],
                    "item_id": r.get("item_id"),
                }
                for r in (led.get("items") or led.get("transactions") or led.get("rows") or [])[:capped]
            ]
            return {
                "section": "ledger",
                "total": led.get("total", len(rows)),
                "filters": {k: v for k, v in {"scope": scope, "year": year, "q": q, "category": category, "account_name": account_name}.items() if v},
                "transactions": rows,
            }
        raise ValueError(f"Unsupported finance section: {section}")

    def query_personal_health(
        self,
        *,
        section: str = "overview",
        year: int | None = None,
        record_type: str = "",
        q: str = "",
        abnormal_only: bool = False,
        activity_type: str = "",
        date_day: str = "",
        limit: int = 30,
    ) -> dict[str, Any]:
        capped = max(1, min(int(limit or 30), 60))
        if section == "overview":
            ov = self.health.get_overview(year=year)
            return {
                "section": "overview",
                "year": year,
                "kpis": ov.get("kpis"),
                "span": ov.get("span"),
                "biometrics_summary": ov.get("biometrics_summary"),
                "yearly_biometrics": (ov.get("yearly_biometrics") or [])[-15:],
                "clinical_counts": ov.get("clinical_counts"),
                "workout_summary": ov.get("workout_summary"),
            }
        if section == "clinical":
            cl = self.health.get_clinical(
                record_type=record_type,
                q=q,
                abnormal_only=abnormal_only,
                year=year,
                limit=capped,
                offset=0,
            )
            recs = [
                {
                    "date": r.get("date_day") or r.get("recorded_at") or r.get("record_date") or r.get("date"),
                    "record_type": r.get("record_type"),
                    "name": r.get("name") or r.get("title"),
                    "value": r.get("value_text") if r.get("value_text") not in (None, "") else r.get("value_num"),
                    "unit": r.get("unit"),
                    "abnormal_flag": r.get("abnormal_flag") or "",
                    "is_abnormal": bool(
                        r.get("is_abnormal")
                        or str(r.get("abnormal_flag") or "").lower() in ("high", "low", "abnormal", "detected")
                    ),
                    "provider": r.get("provider"),
                    "item_id": r.get("item_id"),
                }
                for r in (cl.get("records") or [])[:capped]
            ]
            return {
                "section": "clinical",
                "total": cl.get("total", len(recs)),
                "records": recs,
            }
        if section == "workouts":
            wk = self.health.get_workouts(
                year=year,
                activity_type=activity_type,
                q=q,
                limit=capped,
                offset=0,
            )
            rows = [
                {
                    "date": w.get("start_time") or w.get("date_day"),
                    "activity_type": w.get("activity_type"),
                    "duration_minutes": w.get("duration_minutes"),
                    "distance_km": w.get("distance_km"),
                    "calories": w.get("calories"),
                    "avg_hr": w.get("avg_hr"),
                    "source_platform": w.get("source_platform"),
                }
                for w in (wk.get("workouts") or [])[:capped]
            ]
            return {
                "section": "workouts",
                "total": wk.get("total", len(rows)),
                "workouts": rows,
            }
        if section == "day":
            if not date_day or len(date_day) != 10:
                return {"error": "date_day (YYYY-MM-DD) is required when section='day'."}
            return {"section": "day", "date_day": date_day, **self.health.get_day_vitals(date_day=date_day)}
        raise ValueError(f"Unsupported personal health section: {section}")

    def query_family_history(
        self,
        *,
        section: str = "overview",
        query: str = "",
        limit: int = 30,
    ) -> dict[str, Any]:
        capped = max(1, min(int(limit or 30), 60))
        q_low = (query or "").strip().lower()
        if section == "overview":
            ov = self.genealogy.get_overview()
            return {
                "section": "overview",
                "kpis": ov.get("kpis"),
                "upcoming_milestones": (ov.get("upcoming_milestones") or [])[:12],
                "top_places": (ov.get("top_places") or [])[:12],
                "heritage_summary": ov.get("heritage_summary"),
            }
        if section == "tree":
            tr = self.genealogy.get_tree()
            inds = tr.get("individuals") or []
            if q_low:
                inds = [
                    ind
                    for ind in inds
                    if q_low in str(ind.get("full_name") or "").lower()
                    or q_low in str(ind.get("surname") or "").lower()
                    or q_low in str(ind.get("kinship_label") or "").lower()
                    or q_low in str(ind.get("birth_place") or "").lower()
                    or q_low in str(ind.get("death_place") or "").lower()
                ]
            compact = [
                {
                    "id": ind.get("id"),
                    "full_name": ind.get("full_name"),
                    "kinship_label": ind.get("kinship_label"),
                    "birth_date": ind.get("birth_date"),
                    "birth_place": ind.get("birth_place"),
                    "death_date": ind.get("death_date"),
                    "death_place": ind.get("death_place"),
                    "is_deceased": bool(ind.get("is_deceased")),
                    "person_id": ind.get("person_id"),
                    "item_id": ind.get("item_id"),
                }
                for ind in inds[:capped]
            ]
            return {
                "section": "tree",
                "total_individuals": len(tr.get("individuals") or []),
                "matched": len(inds),
                "individuals": compact,
            }
        if section == "places":
            pl = self.genealogy.get_places()
            places = pl.get("places") or []
            if q_low:
                places = [
                    p
                    for p in places
                    if q_low in str(p.get("place") or "").lower()
                    or q_low in str(p.get("country") or "").lower()
                ]
            return {
                "section": "places",
                "total_places": len(pl.get("places") or []),
                "places": places[:capped],
            }
        if section == "milestones":
            ms = self.genealogy.get_milestones()
            events = ms.get("events") or ms.get("milestones") or []
            if q_low:
                events = [e for e in events if q_low in str(e).lower()]
            return {
                "section": "milestones",
                "total": len(events),
                "events": events[:capped],
            }
        if section == "heritage":
            return {"section": "heritage", **self.genealogy.get_heritage()}
        raise ValueError(f"Unsupported family history section: {section}")

    def lookup_person(
        self,
        *,
        query: str = "",
        person_id: str = "",
        relationship: str = "",
        limit: int = 12,
    ) -> dict[str, Any]:
        capped = max(1, min(int(limit or 12), 30))
        if person_id:
            detail = self.people.get_person(person_id)
            if not detail:
                return {"error": f"Person not found: {person_id}"}
            return {
                "person_id": detail.get("id") or person_id,
                "display_name": detail.get("display_name"),
                "preferred_name": detail.get("preferred_name"),
                "relationship": detail.get("relationship"),
                "is_primary_user": bool(detail.get("is_primary_user")),
                "birth_date": detail.get("birth_date"),
                "notes": detail.get("notes"),
                "item_count": detail.get("item_count", 0),
                "date_min": detail.get("date_min"),
                "date_max": detail.get("date_max"),
                "platforms": detail.get("platforms") or [],
                "identities": [
                    {"type": ident.get("identifier_type"), "value": ident.get("value")}
                    for ident in (detail.get("identities") or [])[:20]
                ],
            }
        listing = self.people.list_people(
            q=query,
            relationship=relationship,
            status="active",
            limit=capped,
            offset=0,
        )
        people = [
            {
                "person_id": p.get("id") or p.get("person_id"),
                "display_name": p.get("display_name") or p.get("name"),
                "relationship": p.get("relationship"),
                "is_primary_user": bool(p.get("is_primary_user")),
                "item_count": p.get("item_count", 0),
                "date_min": p.get("date_min"),
                "date_max": p.get("date_max"),
                "platforms": p.get("platforms") or [],
            }
            for p in (listing.get("people") or [])[:capped]
        ]
        return {
            "total": listing.get("total", len(people)),
            "people": people,
        }

    def dispatch(self, tool_name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        """Dispatch an LLM tool call safely to one of the deterministic read-only tools."""
        args = arguments if isinstance(arguments, dict) else {}
        if tool_name == "search_archive":
            return self.search_archive(
                query=str(args.get("query", "")),
                domain=args.get("domain"),
                content_type=args.get("content_type"),
                source_platform=args.get("source_platform"),
                date_from=args.get("date_from"),
                date_to=args.get("date_to"),
                country=args.get("country"),
                city=args.get("city"),
                tag=args.get("tag"),
                person_id=args.get("person_id"),
                limit=int(args.get("limit") or 8),
            )
        if tool_name == "filter_timeline_and_places":
            return self.filter_timeline_and_places(
                year_from=args.get("year_from"),
                year_to=args.get("year_to"),
                date_from=args.get("date_from"),
                date_to=args.get("date_to"),
                on_this_day=args.get("on_this_day"),
                country=args.get("country"),
                city=args.get("city"),
                domain=args.get("domain"),
                content_type=args.get("content_type"),
                source_platform=args.get("source_platform"),
                person_id=args.get("person_id"),
                tag=args.get("tag"),
            )
        if tool_name == "get_archive_stats":
            return self.get_archive_stats(
                group_by=str(args.get("group_by") or "overview"),
                filters=args.get("filters") if isinstance(args.get("filters"), dict) else None,
            )
        if tool_name == "get_item_details":
            return self.get_item_details(
                item_id=str(args.get("item_id", "")),
                include_chunks=bool(args.get("include_chunks", True)),
            )
        if tool_name == "query_finance":
            return self.query_finance(
                section=str(args.get("section") or "overview"),
                scope=str(args.get("scope") or "all"),
                year=args.get("year"),
                q=str(args.get("q") or ""),
                category=str(args.get("category") or ""),
                account_name=str(args.get("account_name") or ""),
                limit=int(args.get("limit") or 25),
            )
        if tool_name == "query_personal_health":
            return self.query_personal_health(
                section=str(args.get("section") or "overview"),
                year=args.get("year"),
                record_type=str(args.get("record_type") or ""),
                q=str(args.get("q") or ""),
                abnormal_only=bool(args.get("abnormal_only", False)),
                activity_type=str(args.get("activity_type") or ""),
                date_day=str(args.get("date_day") or ""),
                limit=int(args.get("limit") or 30),
            )
        if tool_name == "query_family_history":
            return self.query_family_history(
                section=str(args.get("section") or "overview"),
                query=str(args.get("query") or ""),
                limit=int(args.get("limit") or 30),
            )
        if tool_name == "lookup_person":
            return self.lookup_person(
                query=str(args.get("query") or ""),
                person_id=str(args.get("person_id") or ""),
                relationship=str(args.get("relationship") or ""),
                limit=int(args.get("limit") or 12),
            )
        raise ValueError(f"Unknown archive tool: {tool_name}")
