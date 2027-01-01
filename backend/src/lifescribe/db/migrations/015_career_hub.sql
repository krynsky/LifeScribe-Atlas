-- Career Hub: structured roles/positions, SSA & tax earnings history, credentials/recommendations,
-- and lightweight cross-source company links (e.g., Partner/Owner metadata & Finance business_entity glue).

CREATE TABLE IF NOT EXISTS career_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    company TEXT NOT NULL,
    normalized_company TEXT NOT NULL,
    title TEXT NOT NULL,
    employment_type TEXT NOT NULL DEFAULT 'employee', -- 'employee' | 'partner' | 'founder' | 'advisor' | 'freelance'
    start_date TEXT NOT NULL DEFAULT '',
    end_date TEXT NOT NULL DEFAULT '',
    start_year INTEGER,
    end_year INTEGER,
    is_current INTEGER NOT NULL DEFAULT 0,
    location TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    source_platform TEXT NOT NULL DEFAULT '',         -- 'linkedin' | 'resume' | 'business_card' | 'finance'
    dedupe_key TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_career_positions_item ON career_positions(item_id);
CREATE INDEX IF NOT EXISTS idx_career_positions_company ON career_positions(normalized_company);
CREATE INDEX IF NOT EXISTS idx_career_positions_years ON career_positions(start_year, end_year);

CREATE TABLE IF NOT EXISTS career_earnings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    tax_year INTEGER NOT NULL,
    ss_earnings REAL,
    medicare_earnings REAL,
    w2_wages REAL,
    k1_income REAL,
    agi REAL,
    employer_name TEXT NOT NULL DEFAULT '',
    source_kind TEXT NOT NULL DEFAULT 'ssa',          -- 'ssa' | 'w2' | 'tax_return' | 'k1' | 'paystub'
    source_platform TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_career_earnings_item ON career_earnings(item_id);
CREATE INDEX IF NOT EXISTS idx_career_earnings_year ON career_earnings(tax_year);

CREATE TABLE IF NOT EXISTS career_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                               -- 'education' | 'certification' | 'honor' | 'skill' | 'recommendation'
    title TEXT NOT NULL,
    organization TEXT NOT NULL DEFAULT '',
    person_name TEXT NOT NULL DEFAULT '',
    issued_date TEXT NOT NULL DEFAULT '',
    end_date TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    source_platform TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_career_credentials_item ON career_credentials(item_id);
CREATE INDEX IF NOT EXISTS idx_career_credentials_kind ON career_credentials(kind);

CREATE TABLE IF NOT EXISTS career_company_links (
    normalized_company TEXT PRIMARY KEY,
    display_company TEXT NOT NULL DEFAULT '',
    employment_type TEXT NOT NULL DEFAULT '',         -- '' (auto) | 'employee' | 'partner' | 'founder'
    equity_pct TEXT NOT NULL DEFAULT '',
    entity_type TEXT NOT NULL DEFAULT '',
    finance_business_entity TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT ''
);
