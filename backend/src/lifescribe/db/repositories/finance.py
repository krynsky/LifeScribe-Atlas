"""Repository for structured financial transactions and Finance page analytics."""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from typing import Any

from lifescribe.db.connection import Database


_SEC_NOISE_RE = re.compile(r"\s*(?:\[details\]|details)\s*$", re.IGNORECASE)
_SEC_NORM_RE = re.compile(r"[^a-z0-9]+")
_TAX_YEAR_RE = re.compile(r"(?<!\d)(19\d{2}|20\d{2})(?!\d)")

_NON_SECURITY_PATTERNS = (
    "moneylink",
    "journaled",
    "wire ",
    "ach ",
    "bank interest",
    "credit interest",
    "cash sweep",
    "transfer",
    "tfr ",
    "opening balance",
    "contribution",
    "withdrawal",
    "deposit",
    "service fee",
    "advisory fee",
    "management fee",
    "dividend reinvest",
)
_EXCLUDED_INV_ACCOUNT_PATTERNS = (
    "401(k)",
    "401k",
    "tax sheltered annuity",
    "regular share",
    "checking",
    "credit card",
    "interest account",
    "skymiles",
)
_SCHWAB_EQUIV_MINT_ACCOUNTS = {"traditional ira", "roth ira", "sep-ira", "cash", "cash - schwab"}

# Read-time guardrail: exclude Mint ETF/index-fund purchases booked under Cash / Financial
# from living-expense totals even before a full re-scan.
_MINT_CASH_ETF_GUARD = (
    "NOT (source_platform = 'mint' AND LOWER(account_name) = 'cash' "
    "AND LOWER(COALESCE(top_category, '')) = 'financial' "
    "AND (LOWER(payee) LIKE '%etf%' OR LOWER(payee) LIKE '%index fund%' "
    "OR LOWER(payee) LIKE '%vanguard%' OR LOWER(payee) LIKE '%ishares%'))"
)


def _clean_sec_name(raw: str) -> str:
    s = _SEC_NOISE_RE.sub("", (raw or "").strip())
    return re.sub(r"\s+", " ", s).strip()


def _norm_sec_key(name: str) -> str:
    s = _clean_sec_name(name).lower()
    s = re.sub(r"\b(etf iv|etf|index fund|shares|class [a-z]|fclass [a-z]|inc|corp|co|ltd|llc|fd|inv)\b", " ", s)
    return _SEC_NORM_RE.sub(" ", s).strip()


def _scope_clause(scope: str, params: list[Any], prefix: str = "") -> str:
    """Build SQL WHERE predicate for scope: 'all' | 'personal' | '<business_entity>'."""
    col = f"{prefix}business_entity"
    s = (scope or "all").strip()
    if not s or s == "all":
        return "1=1"
    if s == "personal":
        return f"{col} = ''"
    if s == "business":
        return f"{col} != ''"
    params.append(s)
    return f"{col} = ?"


def _classify_tax_doc(title: str) -> str:
    t = (title or "").lower()
    if "1099" in t:
        return "1099 Composite"
    if "gain" in t and "loss" in t:
        return "Year-End Gain / Loss"
    if "w-2" in t or "w2" in t:
        return "W-2 Statement"
    if "tax" in t:
        return "Tax Document"
    return "Statement PDF"


def _extract_tax_year(title: str, primary_date: str | None) -> int | None:
    # Prefer a tax year explicitly mentioned in the title (e.g. "1099 Composite - 2022_2023-02-10")
    m = _TAX_YEAR_RE.search(title or "")
    if m:
        return int(m.group(1))
    if primary_date and len(primary_date) >= 4 and primary_date[:4].isdigit():
        return int(primary_date[:4])
    return None


def _pick_display_payee(counts: Counter[str]) -> str:
    """Choose the cleanest display casing among case-variants (prefer Title/mixed case over ALL CAPS)."""
    if not counts:
        return ""
    best = sorted(
        counts.items(),
        key=lambda kv: (
            not (kv[0].isupper() and len(kv[0]) > 4),  # prefer mixed case over ALL CAPS
            kv[1],  # then highest frequency
            len(kv[0]),
        ),
        reverse=True,
    )
    return best[0][0]


class FinanceRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def replace_item_transactions(self, item_id: str, transactions: list[dict[str, Any]]) -> int:
        """Replace all structured financial transactions associated with an archive item."""
        with self.db.write() as conn:
            conn.execute("DELETE FROM financial_transactions WHERE item_id = ?", (item_id,))
            if not transactions:
                return 0
            rows = [
                (
                    item_id,
                    str(tx.get("tx_date") or ""),
                    int(tx.get("tx_year") or 0),
                    int(tx.get("tx_month") or 0),
                    str(tx.get("account_name") or ""),
                    str(tx.get("account_type") or "Checking"),
                    str(tx.get("business_entity") or ""),
                    str(tx.get("payee") or ""),
                    str(tx.get("category") or ""),
                    str(tx.get("top_category") or ""),
                    float(tx.get("amount") or 0.0),
                    1 if tx.get("is_transfer") else 0,
                    1 if tx.get("is_investment") else 0,
                    str(tx.get("symbol") or ""),
                    str(tx.get("security_name") or ""),
                    str(tx.get("trade_action") or ""),
                    tx.get("quantity"),
                    tx.get("unit_price"),
                    tx.get("fees"),
                    str(tx.get("memo") or ""),
                    str(tx.get("source_platform") or ""),
                )
                for tx in transactions
                if tx.get("tx_date")
            ]
            if not rows:
                return 0
            conn.executemany(
                """
                INSERT INTO financial_transactions (
                    item_id, tx_date, tx_year, tx_month, account_name, account_type,
                    business_entity, payee, category, top_category, amount,
                    is_transfer, is_investment, symbol, security_name, trade_action,
                    quantity, unit_price, fees, memo, source_platform
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                rows,
            )
            return len(rows)

    def get_overview(self, scope: str = "all") -> dict[str, Any]:
        """KPIs, available business entities, 36-year timeline, platform lifelines, tax PDFs, and accounts."""
        with self.db.read() as conn:
            # Available scopes / business entities
            entity_rows = conn.execute(
                """
                SELECT business_entity, COUNT(*) AS cnt
                FROM financial_transactions
                GROUP BY business_entity
                ORDER BY cnt DESC
                """
            ).fetchall()
            personal_count = 0
            business_entities: list[dict[str, Any]] = []
            for r in entity_rows:
                be = r["business_entity"] or ""
                if not be:
                    personal_count = int(r["cnt"])
                else:
                    business_entities.append({"name": be, "count": int(r["cnt"])})
            total_all = personal_count + sum(b["count"] for b in business_entities)

            params: list[Any] = []
            where = _scope_clause(scope, params)

            # Summary KPIs for active scope
            kpi = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS tx_count,
                    MIN(tx_date) AS min_date,
                    MAX(tx_date) AS max_date,
                    COUNT(DISTINCT account_name) AS account_count,
                    COUNT(DISTINCT CASE WHEN symbol != '' THEN symbol END) AS symbol_count,
                    ROUND(SUM(CASE WHEN is_transfer = 0 AND is_investment = 0 AND {_MINT_CASH_ETF_GUARD} AND amount > 0 THEN amount ELSE 0 END), 2) AS total_inflow,
                    ROUND(SUM(CASE WHEN is_transfer = 0 AND is_investment = 0 AND {_MINT_CASH_ETF_GUARD} AND amount < 0 THEN ABS(amount) ELSE 0 END), 2) AS total_outflow,
                    SUM(CASE WHEN is_transfer = 0 AND is_investment = 0 AND (top_category = '' OR top_category IS NULL) THEN 1 ELSE 0 END) AS blank_category_count
                FROM financial_transactions
                WHERE {where}
                """,
                params,
            ).fetchone()

            # Yearly timeline (with platform & scope splits for stacked Recharts views)
            yr_rows = conn.execute(
                f"""
                SELECT
                    tx_year,
                    COUNT(*) AS tx_count,
                    SUM(CASE WHEN business_entity != '' THEN 1 ELSE 0 END) AS biz_count,
                    SUM(CASE WHEN business_entity = '' THEN 1 ELSE 0 END) AS personal_count,
                    SUM(CASE WHEN is_investment = 1 THEN 1 ELSE 0 END) AS inv_count,
                    SUM(CASE WHEN source_platform = 'quicken' THEN 1 ELSE 0 END) AS quicken_count,
                    SUM(CASE WHEN source_platform = 'mint' THEN 1 ELSE 0 END) AS mint_count,
                    SUM(CASE WHEN source_platform = 'simplifi' THEN 1 ELSE 0 END) AS simplifi_count,
                    SUM(CASE WHEN source_platform = 'schwab' THEN 1 ELSE 0 END) AS schwab_count,
                    ROUND(SUM(CASE WHEN is_transfer = 0 AND is_investment = 0 AND {_MINT_CASH_ETF_GUARD} AND amount > 0 THEN amount ELSE 0 END), 2) AS inflow,
                    ROUND(SUM(CASE WHEN is_transfer = 0 AND is_investment = 0 AND {_MINT_CASH_ETF_GUARD} AND amount < 0 THEN ABS(amount) ELSE 0 END), 2) AS outflow
                FROM financial_transactions
                WHERE {where} AND tx_year >= 1985 AND tx_year <= 2100
                GROUP BY tx_year
                ORDER BY tx_year ASC
                """,
                params,
            ).fetchall()
            yearly = [
                {
                    "year": int(r["tx_year"]),
                    "tx_count": int(r["tx_count"]),
                    "biz_count": int(r["biz_count"] or 0),
                    "personal_count": int(r["personal_count"] or 0),
                    "inv_count": int(r["inv_count"] or 0),
                    "quicken_count": int(r["quicken_count"] or 0),
                    "mint_count": int(r["mint_count"] or 0),
                    "simplifi_count": int(r["simplifi_count"] or 0),
                    "schwab_count": int(r["schwab_count"] or 0),
                    "inflow": float(r["inflow"] or 0.0),
                    "outflow": float(r["outflow"] or 0.0),
                    "net": round(float(r["inflow"] or 0.0) - float(r["outflow"] or 0.0), 2),
                }
                for r in yr_rows
            ]

            # Platform lifelines (source coverage spans)
            plat_rows = conn.execute(
                f"""
                SELECT
                    source_platform,
                    COUNT(*) AS tx_count,
                    MIN(tx_date) AS min_date,
                    MAX(tx_date) AS max_date,
                    MIN(tx_year) AS min_year,
                    MAX(tx_year) AS max_year
                FROM financial_transactions
                WHERE {where} AND source_platform != ''
                GROUP BY source_platform
                ORDER BY min_date ASC
                """,
                params,
            ).fetchall()
            platform_lifelines = [
                {
                    "platform": r["source_platform"],
                    "tx_count": int(r["tx_count"]),
                    "min_date": r["min_date"],
                    "max_date": r["max_date"],
                    "min_year": int(r["min_year"]),
                    "max_year": int(r["max_year"]),
                }
                for r in plat_rows
            ]

            # Account groups (grouped by account_type)
            acct_rows = conn.execute(
                f"""
                SELECT
                    account_type,
                    account_name,
                    COUNT(*) AS tx_count,
                    MIN(tx_year) AS min_year,
                    MAX(tx_year) AS max_year
                FROM financial_transactions
                WHERE {where} AND account_name != ''
                GROUP BY account_type, account_name
                ORDER BY account_type ASC, tx_count DESC
                """,
                params,
            ).fetchall()
            grouped: dict[str, dict[str, Any]] = {}
            for r in acct_rows:
                at = r["account_type"] or "Other"
                if at not in grouped:
                    grouped[at] = {"account_type": at, "tx_count": 0, "accounts": []}
                grouped[at]["tx_count"] += int(r["tx_count"])
                grouped[at]["accounts"].append(
                    {
                        "name": r["account_name"],
                        "tx_count": int(r["tx_count"]),
                        "min_year": int(r["min_year"]),
                        "max_year": int(r["max_year"]),
                    }
                )
            account_groups = sorted(grouped.values(), key=lambda g: -g["tx_count"])

            # Distinct available years for dropdowns
            avail_years = [y["year"] for y in yearly]

            # All imported financial source items (CSV/QIF ledgers + historical tax/statement PDFs)
            src_rows = conn.execute(
                """
                SELECT i.id, i.title, i.source_platform, i.content_type, i.primary_date,
                       i.extension, i.extraction_status,
                       (SELECT COUNT(*) FROM financial_transactions ft WHERE ft.item_id = i.id) AS tx_count
                FROM items i
                WHERE i.domain = 'Finance' OR i.content_type = 'financial_record'
                ORDER BY COALESCE(i.primary_date, '') DESC, i.title ASC
                """
            ).fetchall()
            source_items = []
            tax_documents = []
            for r in src_rows:
                ext = (r["extension"] or "").lower()
                item_obj = {
                    "id": str(r["id"]),
                    "title": r["title"] or "",
                    "source_platform": r["source_platform"] or "local_file",
                    "content_type": r["content_type"] or "financial_record",
                    "primary_date": r["primary_date"],
                    "extension": r["extension"] or "",
                    "extraction_status": r["extraction_status"] or "ready",
                    "tx_count": int(r["tx_count"] or 0),
                }
                source_items.append(item_obj)
                if ext == ".pdf":
                    tax_documents.append(
                        {
                            "id": item_obj["id"],
                            "title": item_obj["title"],
                            "source_platform": item_obj["source_platform"],
                            "primary_date": item_obj["primary_date"],
                            "tax_year": _extract_tax_year(item_obj["title"], item_obj["primary_date"]),
                            "doc_kind": _classify_tax_doc(item_obj["title"]),
                        }
                    )
            tax_documents.sort(key=lambda d: (-(d["tax_year"] or 0), d["doc_kind"], d["title"]))

        return {
            "scope": scope,
            "totals": {
                "all": total_all,
                "personal": personal_count,
                "business_entities": business_entities,
            },
            "kpis": {
                "tx_count": int(kpi["tx_count"] or 0) if kpi else 0,
                "min_date": kpi["min_date"] if kpi else None,
                "max_date": kpi["max_date"] if kpi else None,
                "account_count": int(kpi["account_count"] or 0) if kpi else 0,
                "symbol_count": int(kpi["symbol_count"] or 0) if kpi else 0,
                "total_inflow": float(kpi["total_inflow"] or 0.0) if kpi else 0.0,
                "total_outflow": float(kpi["total_outflow"] or 0.0) if kpi else 0.0,
                "tax_doc_count": len(tax_documents),
                "blank_category_count": int(kpi["blank_category_count"] or 0) if kpi else 0,
            },
            "yearly": yearly,
            "available_years": avail_years,
            "platform_lifelines": platform_lifelines,
            "account_groups": account_groups,
            "tax_documents": tax_documents,
            "source_items": source_items,
        }

    def get_spending(
        self,
        *,
        scope: str = "all",
        year: int | None = None,
        exclude_transfers: bool = True,
        excluded_categories: list[str] | None = None,
        account_type: str | None = None,
    ) -> dict[str, Any]:
        """Spending & Income breakdown, monthly/yearly cash flow + savings rate, trends, recurring, largest purchases."""
        with self.db.read() as conn:
            params: list[Any] = []
            clauses = [_scope_clause(scope, params)]
            if year is not None:
                clauses.append("tx_year = ?")
                params.append(year)
            if exclude_transfers:
                clauses.append("is_transfer = 0")
            if account_type and account_type != "all":
                clauses.append("account_type = ?")
                params.append(account_type)
            # Exclude brokerage trades and Mint Cash/Financial ETF buys from living expenses
            clauses.append("is_investment = 0")
            clauses.append(_MINT_CASH_ETF_GUARD)

            base_where = " AND ".join(clauses)

            # All expense categories in this period (for filter modal)
            all_cat_rows = conn.execute(
                f"""
                SELECT COALESCE(NULLIF(top_category, ''), 'Uncategorized') AS cat,
                       ROUND(SUM(ABS(amount)), 2) AS total_spend,
                       COUNT(*) AS tx_count
                FROM financial_transactions
                WHERE {base_where} AND amount < 0
                GROUP BY cat
                ORDER BY total_spend DESC
                """,
                params,
            ).fetchall()
            all_categories = [
                {"name": r["cat"], "amount": float(r["total_spend"] or 0.0), "tx_count": int(r["tx_count"])}
                for r in all_cat_rows
            ]

            excl_set = {c.strip().lower() for c in (excluded_categories or []) if c.strip()}
            cat_clauses = list(clauses)
            cat_params = list(params)
            if excl_set:
                placeholders = ",".join("?" for _ in excl_set)
                cat_clauses.append(f"LOWER(COALESCE(NULLIF(top_category, ''), 'Uncategorized')) NOT IN ({placeholders})")
                cat_params.extend(sorted(excl_set))
            cat_where = " AND ".join(cat_clauses)

            # Sub-category drilldowns for top expense categories
            sub_rows = conn.execute(
                f"""
                SELECT COALESCE(NULLIF(top_category, ''), 'Uncategorized') AS top_cat,
                       COALESCE(NULLIF(category, ''), 'Uncategorized') AS full_cat,
                       ROUND(SUM(ABS(amount)), 2) AS total_spend,
                       COUNT(*) AS tx_count
                FROM financial_transactions
                WHERE {cat_where} AND amount < 0
                GROUP BY top_cat, full_cat
                ORDER BY top_cat, total_spend DESC
                """,
                cat_params,
            ).fetchall()
            subs_by_top: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for r in sub_rows:
                subs_by_top[r["top_cat"]].append(
                    {"name": r["full_cat"], "amount": float(r["total_spend"] or 0.0), "tx_count": int(r["tx_count"])}
                )

            filtered_cats = []
            for c in all_categories:
                if c["name"].lower() in excl_set:
                    continue
                filtered_cats.append(
                    {
                        **c,
                        "subcategories": subs_by_top.get(c["name"], [])[:6],
                    }
                )
            total_expenses = round(sum(c["amount"] for c in filtered_cats), 2)

            # Income categories breakdown
            inc_cat_rows = conn.execute(
                f"""
                SELECT COALESCE(NULLIF(top_category, ''), 'Uncategorized') AS cat,
                       ROUND(SUM(amount), 2) AS total_inc,
                       COUNT(*) AS tx_count
                FROM financial_transactions
                WHERE {cat_where} AND amount > 0
                GROUP BY cat
                ORDER BY total_inc DESC
                LIMIT 15
                """,
                cat_params,
            ).fetchall()
            income_categories = [
                {"name": r["cat"], "amount": float(r["total_inc"] or 0.0), "tx_count": int(r["tx_count"])}
                for r in inc_cat_rows
            ]

            # Income vs Expenses series (monthly if year is selected, else yearly)
            if year is not None:
                cf_rows = conn.execute(
                    f"""
                    SELECT tx_month AS bucket,
                           ROUND(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 2) AS income,
                           ROUND(SUM(CASE WHEN amount < 0 THEN ABS(amount) ELSE 0 END), 2) AS expenses
                    FROM financial_transactions
                    WHERE {cat_where}
                    GROUP BY tx_month
                    ORDER BY tx_month ASC
                    """,
                    cat_params,
                ).fetchall()
                by_m = {int(r["bucket"]): (float(r["income"] or 0.0), float(r["expenses"] or 0.0)) for r in cf_rows}
                month_names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
                cashflow = []
                for m in range(1, 13):
                    inc, exp = by_m.get(m, (0.0, 0.0))
                    net = round(inc - exp, 2)
                    sr = round((net / inc) * 100.0, 1) if inc > 0 else None
                    cashflow.append(
                        {
                            "label": month_names[m - 1],
                            "income": inc,
                            "expenses": exp,
                            "net": net,
                            "savings_rate": sr,
                        }
                    )
                active_months = max(1, sum(1 for c in cashflow if c["income"] > 0 or c["expenses"] > 0))
            else:
                cf_rows = conn.execute(
                    f"""
                    SELECT tx_year AS bucket,
                           ROUND(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 2) AS income,
                           ROUND(SUM(CASE WHEN amount < 0 THEN ABS(amount) ELSE 0 END), 2) AS expenses
                    FROM financial_transactions
                    WHERE {cat_where} AND tx_year >= 1990 AND tx_year <= 2100
                    GROUP BY tx_year
                    ORDER BY tx_year ASC
                    """,
                    cat_params,
                ).fetchall()
                cashflow = []
                for r in cf_rows:
                    inc = float(r["income"] or 0.0)
                    exp = float(r["expenses"] or 0.0)
                    net = round(inc - exp, 2)
                    sr = round((net / inc) * 100.0, 1) if inc > 0 else None
                    cashflow.append(
                        {
                            "label": str(r["bucket"]),
                            "income": inc,
                            "expenses": exp,
                            "net": net,
                            "savings_rate": sr,
                        }
                    )
                distinct_ym = conn.execute(
                    f"SELECT COUNT(DISTINCT tx_year || '-' || tx_month) FROM financial_transactions WHERE {cat_where}",
                    cat_params,
                ).fetchone()[0]
                active_months = max(1, int(distinct_ym or 1))

            total_income = round(sum(c["income"] for c in cashflow), 2)
            net_income = round(total_income - total_expenses, 2)
            savings_rate = round((net_income / total_income) * 100.0, 1) if total_income > 0 else None

            # Case-insensitive merchant aggregation (fixes "Most Spent" bug + merges Spectrum / SPECTRUM)
            raw_merch_rows = conn.execute(
                f"""
                SELECT payee,
                       COUNT(*) AS visits,
                       ROUND(SUM(ABS(amount)), 2) AS spend,
                       MIN(tx_date) AS first_date,
                       MAX(tx_date) AS last_date,
                       MAX(top_category) AS top_category
                FROM financial_transactions
                WHERE {cat_where} AND amount < 0
                  AND payee != ''
                  AND LOWER(TRIM(payee)) NOT IN ('opening balance', 'cash', 'transfer', 'atm withdrawal')
                GROUP BY payee
                """,
                cat_params,
            ).fetchall()

            merch_groups: dict[str, dict[str, Any]] = {}
            for r in raw_merch_rows:
                raw_name = (r["payee"] or "").strip()
                if not raw_name:
                    continue
                key = raw_name.lower()
                if key not in merch_groups:
                    merch_groups[key] = {
                        "variants": Counter(),
                        "visits": 0,
                        "spend": 0.0,
                        "first_date": r["first_date"],
                        "last_date": r["last_date"],
                        "categories": Counter(),
                    }
                g = merch_groups[key]
                v = int(r["visits"])
                g["variants"][raw_name] += v
                g["visits"] += v
                g["spend"] = round(g["spend"] + float(r["spend"] or 0.0), 2)
                if r["first_date"] and (not g["first_date"] or r["first_date"] < g["first_date"]):
                    g["first_date"] = r["first_date"]
                if r["last_date"] and (not g["last_date"] or r["last_date"] > g["last_date"]):
                    g["last_date"] = r["last_date"]
                cat_label = r["top_category"] or "Uncategorized"
                g["categories"][cat_label] += v

            merged_merchants = [
                {
                    "name": _pick_display_payee(g["variants"]),
                    "visits": g["visits"],
                    "spend": g["spend"],
                    "first_date": g["first_date"],
                    "last_date": g["last_date"],
                    "category": g["categories"].most_common(1)[0][0] if g["categories"] else "Uncategorized",
                }
                for g in merch_groups.values()
            ]
            merchants_by_visits = sorted(merged_merchants, key=lambda m: (-m["visits"], -m["spend"]))[:25]
            merchants_by_spend = sorted(merged_merchants, key=lambda m: (-m["spend"], -m["visits"]))[:25]

            # Category trends across years (always multi-year for the active scope, top 8 expense categories)
            trend_cat_names = [c["name"] for c in filtered_cats if c["name"] != "Uncategorized"][:8]
            category_trends: list[dict[str, Any]] = []
            if trend_cat_names:
                t_params: list[Any] = []
                t_clauses = [_scope_clause(scope, t_params), "is_investment = 0", _MINT_CASH_ETF_GUARD, "amount < 0"]
                if exclude_transfers:
                    t_clauses.append("is_transfer = 0")
                if account_type and account_type != "all":
                    t_clauses.append("account_type = ?")
                    t_params.append(account_type)
                placeholders = ",".join("?" for _ in trend_cat_names)
                t_clauses.append(f"COALESCE(NULLIF(top_category, ''), 'Uncategorized') IN ({placeholders})")
                t_params.extend(trend_cat_names)
                t_where = " AND ".join(t_clauses)

                t_rows = conn.execute(
                    f"""
                    SELECT tx_year,
                           COALESCE(NULLIF(top_category, ''), 'Uncategorized') AS cat,
                           ROUND(SUM(ABS(amount)), 2) AS total_spend
                    FROM financial_transactions
                    WHERE {t_where} AND tx_year >= 1990 AND tx_year <= 2100
                    GROUP BY tx_year, cat
                    ORDER BY tx_year ASC
                    """,
                    t_params,
                ).fetchall()
                by_yr: dict[int, dict[str, Any]] = {}
                for r in t_rows:
                    yr = int(r["tx_year"])
                    if yr not in by_yr:
                        by_yr[yr] = {"year": yr, **{c: 0.0 for c in trend_cat_names}}
                    by_yr[yr][r["cat"]] = float(r["total_spend"] or 0.0)
                category_trends = [by_yr[y] for y in sorted(by_yr)]

            # Recurring Bills & Subscriptions (payees appearing across >= 6 distinct months, or >= 4 in a single year)
            rec_clauses = list(cat_clauses)
            rec_params = list(cat_params)
            if year is None:
                # Focus on recent 4 years for all-time recurring bills so active subscriptions surface cleanly
                max_yr_row = conn.execute(
                    f"SELECT MAX(tx_year) FROM financial_transactions WHERE {cat_where}",
                    cat_params,
                ).fetchone()
                max_yr = int(max_yr_row[0]) if max_yr_row and max_yr_row[0] else 2026
                rec_clauses.append("tx_year >= ?")
                rec_params.append(max_yr - 3)
                min_months = 6
            else:
                min_months = 4
            rec_where = " AND ".join(rec_clauses)

            rec_rows = conn.execute(
                f"""
                SELECT LOWER(TRIM(payee)) AS norm_payee,
                       MIN(payee) AS sample_payee,
                       COUNT(*) AS tx_count,
                       COUNT(DISTINCT tx_year || '-' || tx_month) AS months_count,
                       ROUND(AVG(ABS(amount)), 2) AS avg_amount,
                       ROUND(SUM(ABS(amount)), 2) AS total_spend,
                       MIN(tx_date) AS first_date,
                       MAX(tx_date) AS last_date,
                       MAX(COALESCE(NULLIF(top_category, ''), 'Uncategorized')) AS category
                FROM financial_transactions
                WHERE {rec_where} AND amount < 0
                  AND payee != ''
                  AND LOWER(TRIM(payee)) NOT IN ('opening balance', 'cash', 'transfer', 'atm withdrawal')
                GROUP BY norm_payee
                HAVING months_count >= ?
                ORDER BY months_count DESC, total_spend DESC
                LIMIT 20
                """,
                [*rec_params, min_months],
            ).fetchall()
            recurring = []
            for r in rec_rows:
                norm_k = r["norm_payee"]
                disp_name = _pick_display_payee(merch_groups[norm_k]["variants"]) if norm_k in merch_groups else r["sample_payee"]
                recurring.append(
                    {
                        "name": disp_name,
                        "category": r["category"] or "Uncategorized",
                        "months_count": int(r["months_count"]),
                        "tx_count": int(r["tx_count"]),
                        "avg_amount": float(r["avg_amount"] or 0.0),
                        "total_spend": float(r["total_spend"] or 0.0),
                        "first_date": r["first_date"],
                        "last_date": r["last_date"],
                    }
                )

            # Notable / Largest Purchases
            largest_rows = conn.execute(
                f"""
                SELECT id, item_id, tx_date, account_name, payee,
                       COALESCE(NULLIF(category, ''), COALESCE(NULLIF(top_category, ''), 'Uncategorized')) AS category,
                       amount, source_platform
                FROM financial_transactions
                WHERE {cat_where} AND amount < 0
                ORDER BY amount ASC
                LIMIT 12
                """,
                cat_params,
            ).fetchall()
            largest_expenses = [
                {
                    "id": int(r["id"]),
                    "item_id": str(r["item_id"]),
                    "tx_date": r["tx_date"],
                    "account_name": r["account_name"],
                    "payee": r["payee"] or "—",
                    "category": r["category"],
                    "amount": float(r["amount"] or 0.0),
                    "source_platform": r["source_platform"],
                }
                for r in largest_rows
            ]

        return {
            "total_expenses": total_expenses,
            "total_income": total_income,
            "net_income": net_income,
            "savings_rate": savings_rate,
            "avg_monthly_spend": round(total_expenses / active_months, 2),
            "avg_monthly_income": round(total_income / active_months, 2),
            "categories": filtered_cats,
            "income_categories": income_categories,
            "all_categories": [c["name"] for c in all_categories],
            "cashflow": cashflow,
            "merchants": merchants_by_visits,
            "merchants_by_spend": merchants_by_spend,
            "trend_categories": trend_cat_names,
            "category_trends": category_trends,
            "recurring": recurring,
            "largest_expenses": largest_expenses,
        }

    def get_investing(
        self,
        *,
        q: str = "",
        kind: str = "all",
        account: str = "",
        year: int | None = None,
    ) -> dict[str, Any]:
        """Historical companies/securities traded, dividend income over time, buy/sell activity, and trades."""
        with self.db.read() as conn:
            rows = conn.execute(
                """
                SELECT id, item_id, tx_date, tx_year, account_name, account_type, symbol, security_name,
                       trade_action, quantity, unit_price, fees, amount, payee, category,
                       is_transfer, source_platform
                FROM financial_transactions
                WHERE is_investment = 1 AND is_transfer = 0
                ORDER BY tx_date DESC, id DESC
                """
            ).fetchall()

        # Pass 1: find Schwab coverage start date and build normalized name -> ticker map
        min_schwab_date = ""
        norm_to_symbol: dict[str, tuple[str, str]] = {}
        for r in rows:
            if r["source_platform"] == "schwab":
                d = r["tx_date"] or ""
                if d and (not min_schwab_date or d < min_schwab_date):
                    min_schwab_date = d
                sym = (r["symbol"] or "").strip().upper()
                sec = _clean_sec_name(r["security_name"] or "")
                if sym and sec:
                    nk = _norm_sec_key(sec)
                    if nk and nk not in norm_to_symbol:
                        norm_to_symbol[nk] = (sym, sec)
                    words = nk.split()
                    if len(words) >= 3:
                        short_k = " ".join(words[:4])
                        norm_to_symbol.setdefault(short_k, (sym, sec))

        alias_to_sym = {
            "vanguard total stock market": "VTI",
            "vanguard total stock market e": "VTI",
            "vanguard total bond market": "BND",
            "vanguard long term bond": "BLV",
            "vanguard intermediate term bond": "BIV",
            "vanguard intermediate term bo": "BIV",
            "vanguard small cap growth": "VBK",
            "vanguard small cap value": "VBR",
            "vanguard small cap valueetf": "VBR",
            "vanguard growth": "VUG",
            "vanguard information technology": "VGT",
            "vanguard total international stock": "VXUS",
            "schwab us dividend equity": "SCHD",
            "charles schwab": "SCHW",
            "ishares 0 3 month treasury bond": "SGOV",
            "ishares 0 to 3 mnth treasury bnd": "SGOV",
            "ishares gold": "IAU",
        }
        sym_canonical_name: dict[str, str] = {sym: sec for sym, sec in norm_to_symbol.values()}

        by_sec: dict[str, dict[str, Any]] = {}
        etf_keywords = ("etf", "index", "fund", "trust", "treasury", "bond", "money", "market", "tr ", "ix ")
        q_low = (q or "").strip().lower()
        acct_filter = (account or "").strip()

        all_accounts: set[str] = set()
        all_years: set[int] = set()
        yearly_activity: dict[int, dict[str, Any]] = {}

        for r in rows:
            acct = (r["account_name"] or "").strip()
            acct_low = acct.lower()
            plat = (r["source_platform"] or "").strip().lower()

            if any(p in acct_low for p in _EXCLUDED_INV_ACCOUNT_PATTERNS):
                continue

            if plat == "mint" and min_schwab_date and (r["tx_date"] or "") >= min_schwab_date:
                if acct_low in _SCHWAB_EQUIV_MINT_ACCOUNTS:
                    continue

            sym = (r["symbol"] or "").strip().upper()
            sec_name = _clean_sec_name(r["security_name"] or r["payee"] or sym)
            if not sec_name and not sym:
                continue

            sec_low = sec_name.lower()
            if not sym and any(p in sec_low for p in _NON_SECURITY_PATTERNS):
                continue

            if acct:
                all_accounts.add(acct)
            yr = int(r["tx_year"] or 0)
            if yr >= 1990:
                all_years.add(yr)

            if acct_filter and acct != acct_filter:
                continue
            if year is not None and yr != year:
                continue

            if not sym:
                nk = _norm_sec_key(sec_name)
                matched_sym = alias_to_sym.get(nk)
                if not matched_sym and nk in norm_to_symbol:
                    matched_sym = norm_to_symbol[nk][0]
                if not matched_sym:
                    words = nk.split()
                    if len(words) >= 3:
                        short_k = " ".join(words[:4])
                        if short_k in norm_to_symbol:
                            matched_sym = norm_to_symbol[short_k][0]
                if matched_sym:
                    sym = matched_sym
                    if matched_sym in sym_canonical_name:
                        sec_name = sym_canonical_name[matched_sym]

            key = sym or _norm_sec_key(sec_name).upper()[:40] or sec_name.upper()[:40]
            if not key:
                continue
            if key not in by_sec:
                name_low = sec_name.lower()
                is_etf = any(k in name_low for k in etf_keywords) or sym in {
                    "VTI", "BND", "VXUS", "VGT", "SGOV", "SWVXX", "SCHD", "SCHH",
                    "VBR", "VBK", "VUG", "BLV", "BIV", "IAU", "QQQ", "SPY",
                }
                by_sec[key] = {
                    "key": key,
                    "symbol": sym or "—",
                    "name": sec_name,
                    "kind": "etf" if is_etf else "company",
                    "first_date": r["tx_date"],
                    "last_date": r["tx_date"],
                    "buy_count": 0,
                    "buy_total": 0.0,
                    "sell_count": 0,
                    "sell_total": 0.0,
                    "div_count": 0,
                    "div_total": 0.0,
                    "trade_count": 0,
                    "accounts": set(),
                    "trades": [],
                }
            entry = by_sec[key]
            if plat == "schwab" and sec_name and entry["name"] != sec_name:
                entry["name"] = sec_name
            if r["tx_date"] < entry["first_date"]:
                entry["first_date"] = r["tx_date"]
            if r["tx_date"] > entry["last_date"]:
                entry["last_date"] = r["tx_date"]
            if acct:
                entry["accounts"].add(acct)

            act = (r["trade_action"] or r["category"] or "").strip()
            act_low = act.lower()
            amt = abs(float(r["amount"] or 0.0))

            if yr >= 1990:
                ya = yearly_activity.setdefault(
                    yr,
                    {
                        "year": yr,
                        "buy_count": 0,
                        "buy_total": 0.0,
                        "sell_count": 0,
                        "sell_total": 0.0,
                        "div_count": 0,
                        "div_total": 0.0,
                    },
                )
            else:
                ya = None

            if "sell" in act_low:
                entry["sell_count"] += 1
                entry["sell_total"] = round(entry["sell_total"] + amt, 2)
                if ya:
                    ya["sell_count"] += 1
                    ya["sell_total"] = round(ya["sell_total"] + amt, 2)
            elif "buy" in act_low or "reinvest shares" in act_low or "purchase" in act_low:
                entry["buy_count"] += 1
                entry["buy_total"] = round(entry["buy_total"] + amt, 2)
                if ya:
                    ya["buy_count"] += 1
                    ya["buy_total"] = round(ya["buy_total"] + amt, 2)
            elif "div" in act_low or "interest" in act_low:
                entry["div_count"] += 1
                entry["div_total"] = round(entry["div_total"] + amt, 2)
                if ya:
                    ya["div_count"] += 1
                    ya["div_total"] = round(ya["div_total"] + amt, 2)

            entry["trade_count"] += 1
            if len(entry["trades"]) < 50:
                entry["trades"].append(
                    {
                        "id": int(r["id"]),
                        "item_id": str(r["item_id"]),
                        "date": r["tx_date"],
                        "action": act or "Trade",
                        "account": r["account_name"],
                        "quantity": r["quantity"],
                        "price": r["unit_price"],
                        "amount": float(r["amount"] or 0.0),
                        "platform": r["source_platform"],
                    }
                )

        securities = []
        for entry in by_sec.values():
            if kind in ("company", "etf") and entry["kind"] != kind:
                continue
            if q_low and q_low not in f"{entry['symbol']} {entry['name']}".lower():
                continue
            securities.append(
                {
                    **entry,
                    "accounts": sorted(entry["accounts"]),
                    "total_activity": entry["buy_count"] + entry["sell_count"] + entry["div_count"],
                }
            )

        securities.sort(key=lambda s: (-(s["buy_total"] + s["sell_total"]), -s["total_activity"], s["symbol"]))

        activity_yearly = [yearly_activity[y] for y in sorted(yearly_activity)]
        dividends_yearly = [
            {"year": y["year"], "count": y["div_count"], "total": y["div_total"]}
            for y in activity_yearly
            if y["div_count"] > 0 or y["div_total"] > 0
        ]
        total_dividends = round(sum(d["total"] for d in dividends_yearly), 2)
        top_dividend_payers = sorted(
            [s for s in securities if s["div_total"] > 0],
            key=lambda s: -s["div_total"],
        )[:8]

        return {
            "total_securities": len(securities),
            "company_count": sum(1 for s in securities if s["kind"] == "company"),
            "etf_count": sum(1 for s in securities if s["kind"] == "etf"),
            "total_dividends": total_dividends,
            "accounts_list": sorted(all_accounts),
            "available_years": sorted(all_years, reverse=True),
            "dividends_yearly": dividends_yearly,
            "activity_yearly": activity_yearly,
            "top_dividend_payers": [
                {
                    "symbol": s["symbol"],
                    "name": s["name"],
                    "div_count": s["div_count"],
                    "div_total": s["div_total"],
                }
                for s in top_dividend_payers
            ],
            "securities": securities[:200],
        }

    def query_ledger(
        self,
        *,
        scope: str = "all",
        flow: str = "all",
        account_type: str = "all",
        account_name: str = "",
        category: str = "",
        year: int | None = None,
        date_from: str = "",
        date_to: str = "",
        q: str = "",
        hide_transfers: bool = True,
        sort: str = "date_desc",
        limit: int = 100,
        offset: int = 0,
    ) -> dict[str, Any]:
        """Paginated, filterable unified transaction ledger with summary totals and item_id for Inspect drawer."""
        with self.db.read() as conn:
            params: list[Any] = []
            clauses = [_scope_clause(scope, params, prefix="ft.")]
            if hide_transfers:
                clauses.append("ft.is_transfer = 0")
            if flow == "spending":
                clauses.append("ft.amount < 0")
            elif flow == "income":
                clauses.append("ft.amount > 0")
            if account_type and account_type != "all":
                clauses.append("ft.account_type = ?")
                params.append(account_type)
            if account_name:
                clauses.append("ft.account_name = ?")
                params.append(account_name)
            if category:
                if category == "Uncategorized":
                    clauses.append("(ft.top_category = '' OR ft.top_category IS NULL OR ft.top_category = 'Uncategorized')")
                else:
                    clauses.append("(ft.top_category = ? OR ft.category = ?)")
                    params.extend([category, category])
            if year is not None:
                clauses.append("ft.tx_year = ?")
                params.append(year)
            if date_from.strip():
                clauses.append("ft.tx_date >= ?")
                params.append(date_from.strip()[:10])
            if date_to.strip():
                clauses.append("ft.tx_date <= ?")
                params.append(date_to.strip()[:10])
            if q.strip():
                like = f"%{q.strip()}%"
                clauses.append(
                    "(ft.payee LIKE ? OR ft.category LIKE ? OR ft.account_name LIKE ? OR ft.memo LIKE ? OR ft.symbol LIKE ? OR ft.security_name LIKE ?)"
                )
                params.extend([like, like, like, like, like, like])

            where = " AND ".join(clauses)
            agg = conn.execute(
                f"""
                SELECT COUNT(*) AS total,
                       ROUND(SUM(CASE WHEN ft.amount > 0 THEN ft.amount ELSE 0 END), 2) AS total_inflow,
                       ROUND(SUM(CASE WHEN ft.amount < 0 THEN ABS(ft.amount) ELSE 0 END), 2) AS total_outflow
                FROM financial_transactions ft
                WHERE {where}
                """,
                params,
            ).fetchone()
            total = int(agg["total"] or 0) if agg else 0
            total_inflow = float(agg["total_inflow"] or 0.0) if agg else 0.0
            total_outflow = float(agg["total_outflow"] or 0.0) if agg else 0.0

            order_map = {
                "date_desc": "ft.tx_date DESC, ft.id DESC",
                "date_asc": "ft.tx_date ASC, ft.id ASC",
                "amount_asc": "ft.amount ASC, ft.tx_date DESC",
                "amount_desc": "ft.amount DESC, ft.tx_date DESC",
            }
            order_sql = order_map.get(sort, order_map["date_desc"])

            rows = conn.execute(
                f"""
                SELECT ft.id, ft.item_id, ft.tx_date, ft.tx_year, ft.tx_month,
                       ft.account_name, ft.account_type, ft.business_entity,
                       ft.payee, ft.category, ft.top_category, ft.amount,
                       ft.is_transfer, ft.is_investment, ft.symbol, ft.security_name,
                       ft.trade_action, ft.quantity, ft.unit_price, ft.memo,
                       ft.source_platform, i.title AS item_title
                FROM financial_transactions ft
                LEFT JOIN items i ON i.id = ft.item_id
                WHERE {where}
                ORDER BY {order_sql}
                LIMIT ? OFFSET ?
                """,
                [*params, max(1, min(limit, 500)), max(0, offset)],
            ).fetchall()

            # Distinct categories for the active scope (for Ledger dropdown)
            sc_params: list[Any] = []
            sc_where = _scope_clause(scope, sc_params)
            cat_rows = conn.execute(
                f"""
                SELECT COALESCE(NULLIF(top_category, ''), 'Uncategorized') AS cat, COUNT(*) AS cnt
                FROM financial_transactions
                WHERE {sc_where} AND is_transfer = 0
                GROUP BY cat
                ORDER BY cnt DESC
                LIMIT 60
                """,
                sc_params,
            ).fetchall()
            available_categories = [r["cat"] for r in cat_rows]

        return {
            "total": total,
            "limit": limit,
            "offset": offset,
            "summary": {
                "total_inflow": total_inflow,
                "total_outflow": total_outflow,
                "net": round(total_inflow - total_outflow, 2),
            },
            "available_categories": available_categories,
            "items": [dict(r) for r in rows],
        }
