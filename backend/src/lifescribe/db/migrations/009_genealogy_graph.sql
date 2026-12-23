-- Structured genealogy graph (individuals & families) linked non-destructively to canonical People Directory.

CREATE TABLE IF NOT EXISTS genealogy_individuals (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    xref TEXT NOT NULL,
    display_name TEXT NOT NULL,
    given_name TEXT NOT NULL DEFAULT '',
    surname TEXT NOT NULL DEFAULT '',
    married_surname TEXT NOT NULL DEFAULT '',
    nickname TEXT NOT NULL DEFAULT '',
    sex TEXT NOT NULL DEFAULT '',
    birth_date TEXT,
    birth_date_raw TEXT NOT NULL DEFAULT '',
    birth_place TEXT NOT NULL DEFAULT '',
    death_date TEXT,
    death_date_raw TEXT NOT NULL DEFAULT '',
    death_place TEXT NOT NULL DEFAULT '',
    is_deceased INTEGER NOT NULL DEFAULT 0,
    occupations_json TEXT NOT NULL DEFAULT '[]',
    residences_json TEXT NOT NULL DEFAULT '[]',
    emails_json TEXT NOT NULL DEFAULT '[]',
    description_json TEXT NOT NULL DEFAULT '{}',
    notes TEXT NOT NULL DEFAULT '',
    famc_xrefs_json TEXT NOT NULL DEFAULT '[]',
    fams_xrefs_json TEXT NOT NULL DEFAULT '[]',
    primary_photo_url TEXT NOT NULL DEFAULT '',
    local_photo_path TEXT NOT NULL DEFAULT '',
    person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    kinship_label TEXT NOT NULL DEFAULT '',
    kinship_category TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(item_id, xref)
);

CREATE INDEX IF NOT EXISTS idx_genealogy_individuals_item ON genealogy_individuals(item_id);
CREATE INDEX IF NOT EXISTS idx_genealogy_individuals_person ON genealogy_individuals(person_id);

CREATE TABLE IF NOT EXISTS genealogy_families (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    xref TEXT NOT NULL,
    husband_xref TEXT,
    wife_xref TEXT,
    children_xrefs_json TEXT NOT NULL DEFAULT '[]',
    marriage_date TEXT,
    marriage_date_raw TEXT NOT NULL DEFAULT '',
    marriage_place TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(item_id, xref)
);

CREATE INDEX IF NOT EXISTS idx_genealogy_families_item ON genealogy_families(item_id);
