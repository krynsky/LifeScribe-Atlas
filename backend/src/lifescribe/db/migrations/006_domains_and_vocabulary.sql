-- Phase C: 2-level Life Domains, SKOS-lite Controlled Tag Vocabulary (concepts + remembered aliases + ignore list),
-- item-concept evidence links, and per-source tag import policy.

-- 1. Per-source tag import policy ('auto_clean' | 'stage_review' | 'known_only' | 'ignore_all')
ALTER TABLE sources ADD COLUMN tag_import_policy TEXT NOT NULL DEFAULT 'auto_clean';

-- 2. Hierarchical Life Domains (1–2 levels max: Top-Level Pillar -> optional Sub-Domain)
CREATE TABLE IF NOT EXISTS life_domains (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    parent_id TEXT REFERENCES life_domains(id) ON DELETE SET NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_system INTEGER NOT NULL DEFAULT 0,         -- 1 for built-in 'Unclassified' fallback
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_life_domains_parent ON life_domains(parent_id);

-- 3. SKOS-lite Controlled Vocabulary (topics, events, organizations, places, categories)
CREATE TABLE IF NOT EXISTS concepts (
    id TEXT PRIMARY KEY,
    pref_label TEXT NOT NULL,
    normalized_label TEXT NOT NULL,
    concept_kind TEXT NOT NULL DEFAULT 'topic',   -- 'topic' | 'event' | 'organization' | 'place' | 'category'
    parent_id TEXT REFERENCES concepts(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'canonical',     -- 'canonical' | 'unreviewed' | 'ignored' | 'merged'
    merged_into_id TEXT REFERENCES concepts(id) ON DELETE SET NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(normalized_label, concept_kind)
);

CREATE INDEX IF NOT EXISTS idx_concepts_status ON concepts(status);
CREATE INDEX IF NOT EXISTS idx_concepts_parent ON concepts(parent_id);
CREATE INDEX IF NOT EXISTS idx_concepts_norm ON concepts(normalized_label);

-- 4. Remembered Synonyms / Aliases / XMP Path Rules (survives re-scans!)
CREATE TABLE IF NOT EXISTS concept_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    raw_value TEXT NOT NULL,
    normalized_value TEXT NOT NULL,
    source_platform TEXT NOT NULL DEFAULT '',     -- '' = global across all platforms
    created_at TEXT NOT NULL,
    UNIQUE(normalized_value, source_platform)
);

CREATE INDEX IF NOT EXISTS idx_concept_aliases_concept ON concept_aliases(concept_id);
CREATE INDEX IF NOT EXISTS idx_concept_aliases_lookup ON concept_aliases(normalized_value);

-- 5. Item-to-Concept Evidence Links (preserves raw extracted term + provenance)
CREATE TABLE IF NOT EXISTS item_concepts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    concept_id TEXT REFERENCES concepts(id) ON DELETE SET NULL,
    raw_label TEXT NOT NULL,
    normalized_label TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'export',
    verified INTEGER NOT NULL DEFAULT 0,
    UNIQUE(item_id, normalized_label, source)
);

CREATE INDEX IF NOT EXISTS idx_item_concepts_item ON item_concepts(item_id);
CREATE INDEX IF NOT EXISTS idx_item_concepts_concept ON item_concepts(concept_id);
CREATE INDEX IF NOT EXISTS idx_item_concepts_norm ON item_concepts(normalized_label);
