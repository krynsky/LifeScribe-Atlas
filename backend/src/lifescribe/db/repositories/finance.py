"""Repository for structured financial transactions and Finance page analytics."""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Any

from lifescribe.db.connection import Database


_SEC_NOISE_RE = re.compile(r"\s*(?:\[details\]|details)\s*$", re.IGNORECASE)
_SEC_NORM_RE = re.compile(r"[^a-z0-9]+")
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


def _clean_sec_name(raw: str) -> str:
    s = _SEC_NOISE_RE.sub("", (raw or "").strip())
    return re.sub(r"\s+", " ", s).strip()


def _norm_sec_key(name: str) -> str:
    s = _clean_sec_name(name).lower()
    s = re.sub(r"\b(etf iv|etf|index fund|shares|class [a-z]|fclass [a-z]|inc|corp|co|ltd|llc|fd|inv)\b", " ", s)
    return _SEC_NORM_RE.sub(" ", s).strip()


def _scope_clause(scope: str, params: list[Any]) -> str:
    """Build SQL WHERE predicate for scope: 'all' | 'personal' | '<business_entity>'."""
    s = (scope or "all").strip()
    if not s or s == "all":
        return "1=1"
    if s == "personal":
        return "business_entity = ''"
    if s == "business":
        return "business_entity != ''"
    params.append(s)
    return "business_entity = ?"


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
        """KPIs, available business entities, 36-year timeline, and Accounts grouped by Account Type."""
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
                    COUNT(DISTINCT CASE WHEN symbol != '' THEN symbol END) AS symbol_count
                FROM financial_transactions
                WHERE {where}
                """,
                params,
            ).fetchone()

            # Yearly timeline
            yr_rows = conn.execute(
                f"""
                SELECT
                    tx_year,
                    COUNT(*) AS tx_count,
                    SUM(CASE WHEN business_entity != '' THEN 1 ELSE 0 END) AS biz_count,
                    SUM(CASE WHEN is_investment = 1 THEN 1 ELSE 0 END) AS inv_count,
                    ROUND(SUM(CASE WHEN is_transfer = 0 AND is_investment = 0 AND amount > 0 THEN amount ELSE 0 END), 2) AS inflow,
                    ROUND(SUM(CASE WHEN is_transfer = 0 AND is_investment = 0 AND amount < 0 THEN ABS(amount) ELSE 0 END), 2) AS outflow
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
                    "inv_count": int(r["inv_count"] or 0),
                    "inflow": float(r["inflow"] or 0.0),
                    "outflow": float(r["outflow"] or 0.0),
                }
                for r in yr_rows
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
            source_items = [
                {
                    "id": str(r["id"]),
                    "title": r["title"] or "",
                    "source_platform": r["source_platform"] or "local_file",
                    "content_type": r["content_type"] or "financial_record",
                    "primary_date": r["primary_date"],
                    "extension": r["extension"] or "",
                    "extraction_status": r["extraction_status"] or "ready",
                    "tx_count": int(r["tx_count"] or 0),
                }
                for r in src_rows
            ]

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
            },
            "yearly": yearly,
            "available_years": avail_years,
            "account_groups": account_groups,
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
        """Spending Summary donut + subcategory drilldown + monthly/yearly Income vs Expenses + Lifetime Merchants."""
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
            # Exclude pure brokerage buy/sell/reinvest from living-expense charts
            clauses.append("is_investment = 0")

            base_where = " AND ".join(clauses)

            # All categories in this period (for filter modal)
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

            # Sub-category drilldowns for top categories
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

            # Income vs Expenses series (monthly if year is selected, else yearly!)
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
                cashflow = [
                    {
                        "label": month_names[m - 1],
                        "income": by_m.get(m, (0.0, 0.0))[0],
                        "expenses": by_m.get(m, (0.0, 0.0))[1],
                        "net": round(by_m.get(m, (0.0, 0.0))[0] - by_m.get(m, (0.0, 0.0))[1], 2),
                    }
                    for m in range(1, 13)
                ]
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
                cashflow = [
                    {
                        "label": str(r["bucket"]),
                        "income": float(r["income"] or 0.0),
                        "expenses": float(r["expenses"] or 0.0),
                        "net": round(float(r["income"] or 0.0) - float(r["expenses"] or 0.0), 2),
                    }
                    for r in cf_rows
                ]

            total_income = round(sum(c["income"] for c in cashflow), 2)

            # Top Merchants (both by visits and by spend)
            merch_rows = conn.execute(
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
                  AND LOWER(payee) NOT IN ('opening balance', 'cash', 'transfer', 'atm withdrawal')
                GROUP BY payee
                ORDER BY visits DESC
                LIMIT 25
                """,
                cat_params,
            ).fetchall()
            merchants = [
                {
                    "name": r["payee"],
                    "visits": int(r["visits"]),
                    "spend": float(r["spend"] or 0.0),
                    "first_date": r["first_date"],
                    "last_date": r["last_date"],
                    "category": r["top_category"] or "Uncategorized",
                }
                for r in merch_rows
            ]

        return {
            "total_expenses": total_expenses,
            "total_income": total_income,
            "net_income": round(total_income - total_expenses, 2),
            "categories": filtered_cats,
            "all_categories": [c["name"] for c in all_categories],
            "cashflow": cashflow,
            "merchants": merchants,
        }

    def get_investing(self, *, q: str = "", kind: str = "all") -> dict[str, Any]:
        """Historical companies/securities traded with buy/sell/dividend counts, date spans, and individual trades."""
        with self.db.read() as conn:
            rows = conn.execute(
                """
                SELECT id, item_id, tx_date, account_name, account_type, symbol, security_name,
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
                    # Also register shortened prefix variants (e.g. "vanguard total stock market")
                    words = nk.split()
                    if len(words) >= 3:
                        short_k = " ".join(words[:4])
                        norm_to_symbol.setdefault(short_k, (sym, sec))

        # Common Mint -> Schwab ticker aliases where Schwab's description includes extra words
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

        for r in rows:
            acct = (r["account_name"] or "").strip()
            acct_low = acct.lower()
            plat = (r["source_platform"] or "").strip().lower()

            # Exclude 401(k)/annuity payroll accounts and non-investment bank/credit accounts
            if any(p in acct_low for p in _EXCLUDED_INV_ACCOUNT_PATTERNS):
                continue

            # Deduplicate Mint's Schwab-account rows during the Schwab CSV coverage window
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

            # Roll up pre-2022 Mint security names onto matching Schwab tickers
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
                    "accounts": set(),
                    "trades": [],
                }
            entry = by_sec[key]
            # Prefer Schwab's canonical name if this entry was created by a Mint row first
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
            if "sell" in act_low:
                entry["sell_count"] += 1
                entry["sell_total"] = round(entry["sell_total"] + amt, 2)
            elif "buy" in act_low or "reinvest shares" in act_low or "purchase" in act_low:
                entry["buy_count"] += 1
                entry["buy_total"] = round(entry["buy_total"] + amt, 2)
            elif "div" in act_low or "interest" in act_low:
                entry["div_count"] += 1
                entry["div_total"] = round(entry["div_total"] + amt, 2)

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
        return {
            "total_securities": len(securities),
            "company_count": sum(1 for s in securities if s["kind"] == "company"),
            "etf_count": sum(1 for s in securities if s["kind"] == "etf"),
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
        q: str = "",
        hide_transfers: bool = True,
        limit: int = 100,
        offset: int = 0,
    ) -> dict[str, Any]:
        """Paginated, filterable unified transaction ledger with item_id for on-page Inspect drawer."""
        with self.db.read() as conn:
            params: list[Any] = []
            clauses = [_scope_clause(scope, params)]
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
                clauses.append("(ft.top_category = ? OR ft.category = ?)")
                params.extend([category, category])
            if year is not None:
                clauses.append("ft.tx_year = ?")
                params.append(year)
            if q.strip():
                like = f"%{q.strip()}%"
                clauses.append(
                    "(ft.payee LIKE ? OR ft.category LIKE ? OR ft.account_name LIKE ? OR ft.memo LIKE ? OR ft.symbol LIKE ? OR ft.security_name LIKE ?)"
                )
                params.extend([like, like, like, like, like, like])

            where = " AND ".join(clauses)
            total = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM financial_transactions ft WHERE {where}",
                    params,
                ).fetchone()[0]
            )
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
                ORDER BY ft.tx_date DESC, ft.id DESC
                LIMIT ? OFFSET ?
                """,
                [*params, max(1, min(limit, 500)), max(0, offset)],
            ).fetchall()

        return {
            "total": total,
            "limit": limit,
            "offset": offset,
            "items": [dict(r) for r in rows],
        }
