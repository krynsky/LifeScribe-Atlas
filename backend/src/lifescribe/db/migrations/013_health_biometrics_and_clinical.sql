-- Structured personal health biometrics, workouts, and longitudinal clinical records.
-- Populated automatically on import/re-scan by Google Health, Oura, Withings, Wyze,
-- FollowMyHealth C-CDA, Kaiser C-CDA/FHIR, Psychiatry, and 23andMe Health extractors.

CREATE TABLE IF NOT EXISTS health_daily_metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    date_day TEXT NOT NULL,                    -- YYYY-MM-DD
    year INTEGER NOT NULL,
    month INTEGER NOT NULL,
    source_platform TEXT NOT NULL DEFAULT '',  -- 'google_health' | 'oura' | 'withings' | 'wyze'
    steps INTEGER,
    distance_m REAL,
    floors REAL,
    active_min_light REAL,
    active_min_moderate REAL,
    active_min_vigorous REAL,
    calories_total REAL,
    calories_active REAL,
    rhr_bpm REAL,
    hr_min REAL,
    hr_avg REAL,
    hr_max REAL,
    hrv_rmssd REAL,
    spo2_avg REAL,
    resp_rate REAL,
    temp_dev_c REAL,
    vo2max REAL,
    readiness_score REAL,
    sleep_score REAL,
    sleep_total_min REAL,
    sleep_deep_min REAL,
    sleep_rem_min REAL,
    sleep_light_min REAL,
    sleep_awake_min REAL,
    sleep_efficiency REAL,
    bedtime_start TEXT,
    bedtime_end TEXT,
    weight_kg REAL,
    body_fat_pct REAL,
    muscle_pct REAL,
    water_pct REAL,
    bone_pct REAL,
    bmi REAL,
    acwr_ratio REAL,
    metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_health_daily_item ON health_daily_metrics(item_id);
CREATE INDEX IF NOT EXISTS idx_health_daily_day_src ON health_daily_metrics(date_day, source_platform);
CREATE INDEX IF NOT EXISTS idx_health_daily_year_month ON health_daily_metrics(year, month);

CREATE TABLE IF NOT EXISTS health_workouts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    date_day TEXT NOT NULL,                    -- YYYY-MM-DD
    started_at TEXT NOT NULL DEFAULT '',
    ended_at TEXT NOT NULL DEFAULT '',
    activity_type TEXT NOT NULL DEFAULT '',
    duration_sec REAL,
    distance_m REAL,
    calories REAL,
    steps INTEGER,
    avg_hr REAL,
    peak_hr REAL,
    elevation_gain_m REAL,
    cardio_load REAL,
    source_platform TEXT NOT NULL DEFAULT '',
    metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_health_workouts_item ON health_workouts(item_id);
CREATE INDEX IF NOT EXISTS idx_health_workouts_day ON health_workouts(date_day DESC);
CREATE INDEX IF NOT EXISTS idx_health_workouts_type ON health_workouts(activity_type, date_day DESC);

CREATE TABLE IF NOT EXISTS health_clinical_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    record_type TEXT NOT NULL,                 -- 'encounter' | 'lab' | 'vital' | 'condition' | 'medication' | 'immunization' | 'procedure' | 'allergy' | 'genetic_report' | 'family_history' | 'note'
    recorded_at TEXT NOT NULL DEFAULT '',
    date_day TEXT NOT NULL DEFAULT '',         -- YYYY-MM-DD (or '' if undated)
    year INTEGER NOT NULL DEFAULT 0,
    code_system TEXT NOT NULL DEFAULT '',
    code TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    value_num REAL,
    value_text TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT '',
    ref_low REAL,
    ref_high REAL,
    abnormal_flag TEXT NOT NULL DEFAULT '',    -- '' | 'high' | 'low' | 'abnormal' | 'normal' | 'detected' | 'not_detected'
    status TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT '',
    institution TEXT NOT NULL DEFAULT '',
    source_platform TEXT NOT NULL DEFAULT '',  -- 'kaiser' | 'followmyhealth' | 'google_health' | '23andme'
    dedupe_key TEXT NOT NULL DEFAULT '',
    metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_health_clin_item ON health_clinical_records(item_id);
CREATE INDEX IF NOT EXISTS idx_health_clin_type_day ON health_clinical_records(record_type, date_day DESC);
CREATE INDEX IF NOT EXISTS idx_health_clin_name_day ON health_clinical_records(name, date_day DESC);
CREATE INDEX IF NOT EXISTS idx_health_clin_dedupe ON health_clinical_records(dedupe_key);
