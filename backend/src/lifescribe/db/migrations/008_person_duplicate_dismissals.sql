-- Remembered "Not a Duplicate" person pairs so dismissed suggestions never reappear.
CREATE TABLE IF NOT EXISTS person_duplicate_dismissals (
    person_a_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    person_b_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (person_a_id, person_b_id)
);
