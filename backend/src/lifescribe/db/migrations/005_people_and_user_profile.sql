-- Phase A (Identity Foundation): Canonical people directory, alias/identifier resolution,
-- primary user profile, item-person links, and country-name normalization backfill.

CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    preferred_name TEXT NOT NULL DEFAULT '',
    given_name TEXT NOT NULL DEFAULT '',
    family_name TEXT NOT NULL DEFAULT '',
    is_primary_user INTEGER NOT NULL DEFAULT 0,
    relationship TEXT NOT NULL DEFAULT '',        -- 'self' | 'spouse' | 'parent' | 'child' | 'sibling' | 'family' | 'friend' | 'colleague' | 'other'
    birth_date TEXT,                              -- ISO-8601 YYYY-MM-DD
    birth_place TEXT NOT NULL DEFAULT '',
    pronouns TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    home_locations_json TEXT NOT NULL DEFAULT '[]',
    life_chapters_json TEXT NOT NULL DEFAULT '[]',
    share_profile_with_cloud_ai INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',        -- 'active' | 'unreviewed' | 'ignored' | 'merged'
    merged_into_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_people_single_primary
    ON people(is_primary_user)
    WHERE is_primary_user = 1;

CREATE INDEX IF NOT EXISTS idx_people_status ON people(status);
CREATE INDEX IF NOT EXISTS idx_people_display_name ON people(lower(display_name));

CREATE TABLE IF NOT EXISTS person_identities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    identifier_type TEXT NOT NULL,                -- 'name' | 'alias' | 'email' | 'phone' | 'icq_uin' | 'handle' | 'xmp_face' | 'other'
    raw_value TEXT NOT NULL,
    normalized_value TEXT NOT NULL,
    source_platform TEXT NOT NULL DEFAULT '',     -- '' = global across all platforms
    confidence TEXT NOT NULL DEFAULT 'manual',    -- 'manual' | 'auto_exact' | 'suggested'
    created_at TEXT NOT NULL,
    UNIQUE(identifier_type, normalized_value, source_platform)
);

CREATE INDEX IF NOT EXISTS idx_person_identities_person ON person_identities(person_id);
CREATE INDEX IF NOT EXISTS idx_person_identities_lookup ON person_identities(identifier_type, normalized_value);

CREATE TABLE IF NOT EXISTS item_people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    raw_label TEXT NOT NULL,
    normalized_label TEXT NOT NULL,
    identifier_type TEXT NOT NULL DEFAULT 'name',
    role TEXT NOT NULL DEFAULT 'mentioned',       -- 'in_photo' | 'sender' | 'recipient' | 'author' | 'participant' | 'mentioned'
    source TEXT NOT NULL DEFAULT 'manual',
    verified INTEGER NOT NULL DEFAULT 0,
    UNIQUE(item_id, normalized_label, identifier_type, role, source)
);

CREATE INDEX IF NOT EXISTS idx_item_people_item ON item_people(item_id);
CREATE INDEX IF NOT EXISTS idx_item_people_person ON item_people(person_id);
CREATE INDEX IF NOT EXISTS idx_item_people_norm ON item_people(normalized_label);

-- Normalize split country aliases in existing item_locations rows
UPDATE item_locations
SET country = 'United States of America'
WHERE country IS NOT NULL
  AND lower(trim(country)) IN ('united states', 'usa', 'u.s.a.', 'u.s.', 'us');

UPDATE item_locations
SET country = 'United Kingdom'
WHERE country IS NOT NULL
  AND lower(trim(country)) IN ('uk', 'u.k.', 'great britain');
