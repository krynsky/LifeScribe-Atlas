-- Composite covering indexes for fast person timeline queries, list_people aggregations, and chunk previews.

CREATE INDEX IF NOT EXISTS idx_item_people_person_item ON item_people(person_id, item_id);
CREATE INDEX IF NOT EXISTS idx_item_people_item_person ON item_people(item_id, person_id);
CREATE INDEX IF NOT EXISTS idx_chunks_item_index ON chunks(item_id, chunk_index);
