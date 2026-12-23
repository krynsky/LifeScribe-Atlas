-- Structured financial transactions table powering the dedicated Finance analytics page.
-- Populated automatically on import/re-scan by Quicken, Mint, Simplifi, Schwab, and Vanguard extractors.

CREATE TABLE IF NOT EXISTS financial_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    tx_date TEXT NOT NULL,
    tx_year INTEGER NOT NULL,
    tx_month INTEGER NOT NULL,
    account_name TEXT NOT NULL DEFAULT '',
    account_type TEXT NOT NULL DEFAULT 'Checking',
    business_entity TEXT NOT NULL DEFAULT '',
    payee TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    top_category TEXT NOT NULL DEFAULT '',
    amount REAL NOT NULL DEFAULT 0.0,
    is_transfer INTEGER NOT NULL DEFAULT 0,
    is_investment INTEGER NOT NULL DEFAULT 0,
    symbol TEXT NOT NULL DEFAULT '',
    security_name TEXT NOT NULL DEFAULT '',
    trade_action TEXT NOT NULL DEFAULT '',
    quantity REAL,
    unit_price REAL,
    fees REAL,
    memo TEXT NOT NULL DEFAULT '',
    source_platform TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_fin_tx_item ON financial_transactions(item_id);
CREATE INDEX IF NOT EXISTS idx_fin_tx_date ON financial_transactions(tx_date DESC, business_entity);
CREATE INDEX IF NOT EXISTS idx_fin_tx_year_scope ON financial_transactions(tx_year, business_entity, is_transfer);
CREATE INDEX IF NOT EXISTS idx_fin_tx_acct_type ON financial_transactions(account_type, business_entity);
CREATE INDEX IF NOT EXISTS idx_fin_tx_symbol ON financial_transactions(symbol, tx_date);
CREATE INDEX IF NOT EXISTS idx_fin_tx_top_cat ON financial_transactions(top_category, tx_year, is_transfer);
