"""Unit tests for FinanceRepository analytics, guardrails, and ledger filters."""

from __future__ import annotations

from pathlib import Path

from lifescribe.db.connection import Database
from lifescribe.db.repositories.finance import FinanceRepository


def _seed_db(tmp_path: Path) -> tuple[Database, FinanceRepository]:
    db = Database(tmp_path / "test_finance.sqlite3")
    db.run_migrations()
    repo = FinanceRepository(db)

    with db.write() as conn:
        conn.execute(
            """
            INSERT INTO sources (id, name, root_path, enabled, created_at)
            VALUES ('src1', 'Finance Exports', '/tmp/fin', 1, '2026-01-01T00:00:00Z')
            """
        )
        conn.execute(
            """
            INSERT INTO items (id, source_id, content_hash, canonical_path, title, extension,
                               content_type, source_platform, domain, primary_date, word_count,
                               availability, extraction_status, imported_at, updated_at)
            VALUES
              ('item_mint', 'src1', 'h1', '/tmp/fin/mint.csv', 'Mint Transactions', '.csv', 'financial_record', 'mint', 'Finance', '2024-03-10', 100, 'available', 'ready', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
              ('item_schwab', 'src1', 'h2', '/tmp/fin/schwab.csv', 'Schwab History', '.csv', 'financial_record', 'schwab', 'Finance', '2025-06-15', 100, 'available', 'ready', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
              ('item_1099', 'src1', 'h3', '/tmp/fin/1099_2022.pdf', '1099 Composite and Year-End Summary - 2022_2023-02-10', '.pdf', 'financial_record', 'schwab', 'Finance', '2023-02-10', 50, 'available', 'ready', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
            """
        )

    mint_txs = [
        # Case-variant recurring merchant: Spectrum / SPECTRUM (6 months)
        {"tx_date": "2024-01-05", "tx_year": 2024, "tx_month": 1, "account_name": "Checking", "account_type": "Checking", "payee": "Spectrum", "category": "Utilities:Internet", "top_category": "Utilities", "amount": -80.0, "source_platform": "mint"},
        {"tx_date": "2024-02-05", "tx_year": 2024, "tx_month": 2, "account_name": "Checking", "account_type": "Checking", "payee": "SPECTRUM", "category": "Utilities:Internet", "top_category": "Utilities", "amount": -80.0, "source_platform": "mint"},
        {"tx_date": "2024-03-05", "tx_year": 2024, "tx_month": 3, "account_name": "Checking", "account_type": "Checking", "payee": "Spectrum", "category": "Utilities:Internet", "top_category": "Utilities", "amount": -80.0, "source_platform": "mint"},
        {"tx_date": "2024-04-05", "tx_year": 2024, "tx_month": 4, "account_name": "Checking", "account_type": "Checking", "payee": "SPECTRUM", "category": "Utilities:Internet", "top_category": "Utilities", "amount": -80.0, "source_platform": "mint"},
        {"tx_date": "2024-05-05", "tx_year": 2024, "tx_month": 5, "account_name": "Checking", "account_type": "Checking", "payee": "Spectrum", "category": "Utilities:Internet", "top_category": "Utilities", "amount": -80.0, "source_platform": "mint"},
        {"tx_date": "2024-06-05", "tx_year": 2024, "tx_month": 6, "account_name": "Checking", "account_type": "Checking", "payee": "Spectrum", "category": "Utilities:Internet", "top_category": "Utilities", "amount": -80.0, "source_platform": "mint"},
        # High-dollar, 1-visit merchant (tests Most Spent fix)
        {"tx_date": "2024-03-15", "tx_year": 2024, "tx_month": 3, "account_name": "Checking", "account_type": "Checking", "payee": "Oro Coast Builders", "category": "Home:Home Improvement", "top_category": "Home", "amount": -16000.0, "source_platform": "mint"},
        # Mint ETF buy booked under Cash / Financial with is_investment=0 (must be excluded from living expenses!)
        {"tx_date": "2024-03-10", "tx_year": 2024, "tx_month": 3, "account_name": "Cash", "account_type": "Checking", "payee": "VANGUARD GROWTH ETF", "category": "Financial", "top_category": "Financial", "amount": -19912.94, "is_investment": 0, "source_platform": "mint"},
        # Income
        {"tx_date": "2024-01-15", "tx_year": 2024, "tx_month": 1, "account_name": "Checking", "account_type": "Checking", "payee": "Employer Payroll", "category": "Paycheck", "top_category": "Paycheck", "amount": 25000.0, "source_platform": "mint"},
    ]
    repo.replace_item_transactions("item_mint", mint_txs)

    schwab_txs = [
        {"tx_date": "2024-06-15", "tx_year": 2024, "tx_month": 6, "account_name": "Roth IRA", "account_type": "Retirement", "payee": "VTI", "category": "Buy", "top_category": "Buy", "amount": -5000.0, "is_investment": 1, "symbol": "VTI", "security_name": "Vanguard Total Stock Market ETF", "trade_action": "Buy", "quantity": 20.0, "unit_price": 250.0, "source_platform": "schwab"},
        {"tx_date": "2024-12-20", "tx_year": 2024, "tx_month": 12, "account_name": "Roth IRA", "account_type": "Retirement", "payee": "VTI", "category": "Cash Dividend", "top_category": "Cash Dividend", "amount": 450.0, "is_investment": 1, "symbol": "VTI", "security_name": "Vanguard Total Stock Market ETF", "trade_action": "Cash Dividend", "source_platform": "schwab"},
        {"tx_date": "2025-12-20", "tx_year": 2025, "tx_month": 12, "account_name": "Roth IRA", "account_type": "Retirement", "payee": "VTI", "category": "Cash Dividend", "top_category": "Cash Dividend", "amount": 620.0, "is_investment": 1, "symbol": "VTI", "security_name": "Vanguard Total Stock Market ETF", "trade_action": "Cash Dividend", "source_platform": "schwab"},
    ]
    repo.replace_item_transactions("item_schwab", schwab_txs)

    return db, repo


def test_overview_lifelines_and_tax_documents(tmp_path: Path) -> None:
    _, repo = _seed_db(tmp_path)
    ov = repo.get_overview(scope="personal")

    assert ov["kpis"]["tax_doc_count"] == 1
    assert len(ov["tax_documents"]) == 1
    assert ov["tax_documents"][0]["tax_year"] == 2022
    assert ov["tax_documents"][0]["doc_kind"] == "1099 Composite"

    platforms = {p["platform"] for p in ov["platform_lifelines"]}
    assert platforms == {"mint", "schwab"}
    yr_2024 = next(y for y in ov["yearly"] if y["year"] == 2024)
    assert yr_2024["mint_count"] == 9
    assert yr_2024["schwab_count"] == 2


def test_spending_guardrail_case_merging_and_most_spent(tmp_path: Path) -> None:
    _, repo = _seed_db(tmp_path)
    sp = repo.get_spending(scope="personal", year=2024)

    # Mint Cash/Financial VANGUARD GROWTH ETF must be excluded from living expenses
    assert sp["total_expenses"] == 16480.0  # 6*80 + 16000
    assert sp["total_income"] == 25000.0
    assert sp["savings_rate"] == 34.1

    # Case-insensitive merge: Spectrum + SPECTRUM -> single merchant with 6 visits
    by_visits = {m["name"].lower(): m for m in sp["merchants"]}
    assert "spectrum" in by_visits
    assert by_visits["spectrum"]["name"] == "Spectrum"
    assert by_visits["spectrum"]["visits"] == 6
    assert by_visits["spectrum"]["spend"] == 480.0

    # Most Spent puts Oro Coast Builders #1
    assert sp["merchants_by_spend"][0]["name"] == "Oro Coast Builders"
    assert sp["merchants_by_spend"][0]["spend"] == 16000.0

    # Recurring detects Spectrum (6 months)
    assert any(r["name"] == "Spectrum" and r["months_count"] == 6 for r in sp["recurring"])
    assert sp["largest_expenses"][0]["payee"] == "Oro Coast Builders"


def test_investing_dividends_and_filters(tmp_path: Path) -> None:
    _, repo = _seed_db(tmp_path)
    inv = repo.get_investing()
    assert inv["total_dividends"] == 1070.0
    assert [d["year"] for d in inv["dividends_yearly"]] == [2024, 2025]
    assert inv["top_dividend_payers"][0]["symbol"] == "VTI"

    inv_2025 = repo.get_investing(year=2025, account="Roth IRA")
    assert inv_2025["total_dividends"] == 620.0
    assert len(inv_2025["securities"]) == 1


def test_ledger_date_range_sort_and_summary(tmp_path: Path) -> None:
    _, repo = _seed_db(tmp_path)
    res = repo.query_ledger(scope="personal", date_from="2024-03-15", date_to="2024-03-15")
    assert res["total"] == 1
    assert res["items"][0]["payee"] == "Oro Coast Builders"
    assert res["summary"]["total_outflow"] == 16000.0
    assert res["summary"]["net"] == -16000.0

    sorted_exp = repo.query_ledger(scope="personal", year=2024, sort="amount_asc")
    assert sorted_exp["items"][0]["payee"] == "VANGUARD GROWTH ETF"
