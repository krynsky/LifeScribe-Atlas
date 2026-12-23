-- Phase 6 (Stage 1): Universal spatial-temporal granularity across all data types
-- Adds day/timestamp indexing for all items, rich location segment fields on item_locations,
-- and a generic location_track_points table for high-density GPS polylines (Google Timeline, KML, GPX, etc.).

-- 1. Day-level indexing on item_dates and items
ALTER TABLE item_dates ADD COLUMN date_day TEXT;
UPDATE item_dates
SET date_day = substr(date_value, 1, 10)
WHERE date_day IS NULL
  AND length(date_value) >= 10
  AND substr(date_value, 5, 1) = '-'
  AND substr(date_value, 8, 1) = '-';

CREATE INDEX IF NOT EXISTS idx_item_dates_day ON item_dates(date_day);
CREATE INDEX IF NOT EXISTS idx_items_primary_date_day ON items(substr(primary_date, 1, 10));

-- 2. Enrich item_locations for points (EXIF/QuickTime GPS), visits, activities, memories, and manual places
ALTER TABLE item_locations ADD COLUMN location_kind TEXT NOT NULL DEFAULT 'point';
ALTER TABLE item_locations ADD COLUMN visited_end_at TEXT;
ALTER TABLE item_locations ADD COLUMN date_day TEXT;
ALTER TABLE item_locations ADD COLUMN start_ts INTEGER;
ALTER TABLE item_locations ADD COLUMN end_ts INTEGER;
ALTER TABLE item_locations ADD COLUMN end_latitude REAL;
ALTER TABLE item_locations ADD COLUMN end_longitude REAL;
ALTER TABLE item_locations ADD COLUMN activity_type TEXT;
ALTER TABLE item_locations ADD COLUMN distance_meters REAL;
ALTER TABLE item_locations ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';

-- Backfill date_day for existing item_locations from visited_at or parent item primary_date
UPDATE item_locations
SET date_day = substr(visited_at, 1, 10)
WHERE date_day IS NULL
  AND visited_at IS NOT NULL
  AND length(visited_at) >= 10
  AND substr(visited_at, 5, 1) = '-'
  AND substr(visited_at, 8, 1) = '-';

UPDATE item_locations
SET date_day = (
    SELECT substr(i.primary_date, 1, 10)
    FROM items i
    WHERE i.id = item_locations.item_id
      AND i.primary_date IS NOT NULL
      AND length(i.primary_date) >= 10
      AND substr(i.primary_date, 5, 1) = '-'
      AND substr(i.primary_date, 8, 1) = '-'
)
WHERE date_day IS NULL;

-- Backfill location_kind for previously imported Google Timeline visits
UPDATE item_locations
SET location_kind = 'visit'
WHERE source = 'google_timeline' AND location_kind = 'point';

CREATE INDEX IF NOT EXISTS idx_item_locations_day ON item_locations(date_day, start_ts);
CREATE INDEX IF NOT EXISTS idx_item_locations_start_ts ON item_locations(start_ts);
CREATE INDEX IF NOT EXISTS idx_item_locations_kind ON item_locations(location_kind);
CREATE INDEX IF NOT EXISTS idx_item_locations_lat_lon ON item_locations(latitude, longitude);

-- 3. Generic GPS track polyline points (Google Timeline timelinePath, KML gx:Track, GPX, etc.)
CREATE TABLE IF NOT EXISTS location_track_points (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    track_index INTEGER NOT NULL DEFAULT 0,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    altitude REAL,
    recorded_at TEXT,
    date_day TEXT,
    recorded_ts INTEGER,
    source TEXT NOT NULL DEFAULT 'google_timeline'
);

CREATE INDEX IF NOT EXISTS idx_track_points_item ON location_track_points(item_id);
CREATE INDEX IF NOT EXISTS idx_track_points_day ON location_track_points(date_day, recorded_ts);
CREATE INDEX IF NOT EXISTS idx_track_points_ts ON location_track_points(recorded_ts);
CREATE INDEX IF NOT EXISTS idx_track_points_lat_lon ON location_track_points(latitude, longitude);
