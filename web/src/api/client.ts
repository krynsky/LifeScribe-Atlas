import { IS_DEMO_MODE } from '../lib/mediaUrls';
export { IS_DEMO_MODE };

export interface StorageInfo {
  data_dir: string;
  db_path: string;
  db_exists: boolean;
  db_size_bytes: number;
  resolution_source: string;
  needs_setup: boolean;
  env_override: boolean;
  env_var_name: string;
  bootstrap_path: string;
  suggested_default: string;
  subdirs: Record<string, { file_count: number; total_bytes: number }>;
}

export interface CapabilitiesInfo {
  extractors: string[];
  supported_extensions: string[];
  exiftool_available: boolean;
  exiftool_status: string;
  tesseract_available: boolean;
  ocr_status: string;
  geocoding: string;
  privacy: string;
}

export interface SystemStatus {
  app: string;
  version: string;
  phase: number;
  storage: StorageInfo;
  totals: { items: number; chunks: number; sources: number };
  capabilities: CapabilitiesInfo;
  taxonomy: {
    domains: string[];
    managed_tags?: { tag_type: string; value: string }[];
    content_types: string[];
    source_platforms: string[];
    privacy_labels: string[];
  };
}

export interface SourceRecord {
  id: string;
  name: string;
  root_path: string;
  mode: 'reference' | 'managed_upload';
  default_domain: string | null;
  folder_domain_map: Record<string, string>;
  default_tags: string[];
  enabled: boolean;
  watch_enabled: boolean;
  delete_policy: 'auto_delete' | 'keep_missing';
  tag_import_policy?: 'auto_clean' | 'stage_review' | 'known_only' | 'ignore_all';
  last_scanned_at: string | null;
  created_at: string;
  item_count: number;
  child_count?: number;
  available_count?: number;
  missing_count?: number;
  offline_count?: number;
  total_bytes?: number;
  total_words?: number;
  date_min?: string | null;
  date_max?: string | null;
  extraction_statuses?: Record<string, number>;
  content_types?: { content_type: string; count: number }[];
  people_count?: number;
  location_count?: number;
  city_count?: number;
  country_count?: number;
}

export interface WatcherStatus {
  enabled: boolean;
  running: boolean;
  paused: boolean;
  debounce_seconds: number;
  watched_count: number;
  watched_sources: {
    source_id: string;
    name: string;
    root_path: string;
    active: boolean;
    error: string | null;
  }[];
  pending_batches: number;
  last_event_at: string | null;
  total_batches_dispatched: number;
}

export interface FolderPreview {
  root_path: string;
  is_file?: boolean;
  suggested_name: string;
  total_files: number;
  total_bytes: number;
  root_level_files: number;
  truncated: boolean;
  default_domain: string | null;
  proposed_folder_domain_map: Record<string, string>;
  subfolders: {
    folder: string;
    proposed_domain: string;
    file_count: number;
    total_bytes: number;
    top_extensions: { ext: string; count: number }[];
  }[];
  extensions: { ext: string; count: number }[];
  canonical_domains: string[];
  overlaps?: {
    source_id: string;
    source_name: string;
    root_path: string;
    relation: 'same' | 'child_of' | 'parent_of';
  }[];
  has_overlap?: boolean;
  wordpress_archive?: WordPressArchivePreview;
}

export interface WordPressArchivePreview {
  detected: boolean;
  valid: boolean;
  format: string;
  version?: number | null;
  site?: string;
  site_name?: string;
  total_items?: number;
  published_count?: number;
  draft_count?: number;
  private_count?: number;
  page_count?: number;
  comments_count?: number;
  youtube_count?: number;
  social_count?: number;
  available_media_count?: number;
  missing_media_count?: number;
  missing_notes_count?: number;
  min_year?: number | null;
  max_year?: number | null;
  error?: string | null;
  legacy_xml_sources?: { id: string; name: string; root_path: string; item_count: number }[];
}

export interface WordPressMigrationPreview {
  site: string;
  site_name: string;
  archive_root: string;
  legacy_source: { id: string; name: string; root_path: string; total_items: number };
  summary: {
    matched_count: number;
    new_in_archive_count: number;
    unmatched_existing_count: number;
    parent_summary_count: number;
    duplicate_wpid_conflicts: number;
    title_changes_count: number;
  };
  preserved_associations: {
    tags: number;
    concepts: number;
    people: number;
    manual_domains: number;
    user_notes: number;
  };
  safe_to_migrate: boolean;
}

export interface WordPressComment {
  id: string;
  parent: string;
  type: string;
  approved: string;
  author: string;
  author_url: string;
  date: string;
  date_gmt: string;
  content: string;
}

export interface ArticleBody {
  format: string;
  site_url: string;
  wordpress_id: number | null;
  markdown_body: string;
  comments: WordPressComment[];
  embeds: Record<string, unknown>[];
  links: number[];
  resolved_links: Record<string, { item_id: string; title: string; primary_date: string | null }>;
  media_map: Record<string, unknown>[];
  body_sha256: string;
  text_sha256: string;
  comments_sha256: string;
  source_html_sha256: string;
  file_sha256: string;
  local_checksum_mismatch: boolean;
  updated_at: string;
}

export interface JobRecord {
  id: string;
  job_type: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  payload: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ItemTag {
  id?: number;
  tag_type: string;
  value: string;
  normalized_value?: string;
  source: string;
  verified: number | boolean;
}

export interface ItemSummary {
  id: string;
  source_id: string;
  parent_item_id: string | null;
  content_hash: string;
  canonical_path: string;
  title: string;
  extension: string;
  mime_type: string;
  file_size: number;
  availability: 'available' | 'missing' | 'offline';
  extraction_status: 'ready' | 'partial' | 'metadata_only' | 'unsupported' | 'failed';
  extractor_name: string;
  warning: string;
  domain: string;
  domain_source: string;
  content_type: string;
  source_platform: string;
  privacy_label: string;
  primary_date: string | null;
  primary_date_type: string | null;
  word_count: number;
  duration_seconds: number | null;
  user_notes: string;
  imported_at: string;
  updated_at: string;
  match_snippet?: string | null;
  match_rank?: number | null;
  match_chunk_id?: number | null;
  match_sources?: string[];
  preview_text?: string;
  tags?: ItemTag[];
  places?: string[];
}

export interface PersonRecord {
  person_id: string;
  name: string;
  normalized_name?: string;
  normalized_value?: string;
  is_primary_user?: boolean;
  relationship?: string;
  item_count: number;
  date_min: string | null;
  date_max: string | null;
  content_types: { content_type: string; count: number }[];
  platforms: string[];
}

export interface ListPeopleResponse {
  total: number;
  offset: number;
  limit: number;
  people: PersonRecord[];
}

export interface ItemDetail extends ItemSummary {
  source_name: string;
  source_root_path: string;
  source_mode: string;
  metadata: Record<string, unknown>;
  paths: { path: string; source_id: string; is_current: number; first_seen_at: string; last_seen_at: string }[];
  dates: { id: number; date_value: string; date_year: number | null; date_month: number | null; date_type: string; source: string }[];
  locations_total?: number;
  track_points_total?: number;
  locations: {
    id: number;
    latitude: number | null;
    longitude: number | null;
    country: string | null;
    region: string | null;
    city: string | null;
    place_label: string | null;
    visited_at: string | null;
    visited_end_at?: string | null;
    location_kind?: string;
    date_day?: string | null;
    activity_type?: string | null;
    distance_meters?: number | null;
    metadata?: Record<string, unknown>;
    source: string;
    verified: number;
  }[];
  tags: ItemTag[];
  people?: {
    person_id: string;
    display_name: string;
    is_primary_user?: boolean;
  }[];
  chunks: {
    id: number;
    chunk_index: number;
    locator: string;
    text: string;
    start_time_sec: number | null;
    end_time_sec: number | null;
  }[];
  chunks_total?: number;
  chunks_offset?: number;
  chunks_has_prev?: boolean;
  chunks_has_more?: boolean;
  matched_chunk_id?: number | null;
  matched_chunk_index?: number | null;
  children: {
    id: string;
    title: string;
    content_type: string;
    primary_date: string | null;
    word_count: number;
  }[];
  children_total?: number;
  children_offset?: number;
  children_has_more?: boolean;
  article_body?: ArticleBody | null;
}

export interface SearchItemsResponse {
  total: number;
  offset: number;
  limit: number;
  semantic_used?: boolean;
  items: ItemSummary[];
}

export interface FacetCount {
  value: string | number;
  label?: string;
  count: number;
}

export interface FacetsResponse {
  filtered?: boolean;
  totals: { items: number; chunks: number; sources: number };
  domains: FacetCount[];
  sources?: FacetCount[];
  content_types: FacetCount[];
  source_platforms: FacetCount[];
  extraction_statuses: FacetCount[];
  availability: FacetCount[];
  privacy_labels?: FacetCount[];
  countries: FacetCount[];
  years: FacetCount[];
  top_people: { person_id: string; value: string; count: number; is_primary_user?: boolean }[];
  top_concepts?: { concept_id: string; label: string; kind: string; count: number }[];
  top_tags: { tag_type: string; value: string; count: number }[];
  canonical_domains: string[];
  canonical_content_types: string[];
  canonical_platforms: string[];
}

export interface ItemsHistogramResponse {
  years: { year: number; count: number }[];
}

export interface RuleResolvedConcept {
  id: string;
  pref_label: string;
  concept_kind: string;
}

export interface RuleResolvedPerson {
  id: string;
  display_name: string;
  relationship: string;
}

export interface ClassificationRule {
  id: string;
  name: string;
  priority: number;
  enabled: boolean;
  conditions: Record<string, unknown>;
  actions: Record<string, unknown>;
  created_at: string;
  resolved?: {
    concepts: RuleResolvedConcept[];
    add_concepts: RuleResolvedConcept[];
    people: RuleResolvedPerson[];
  };
}

export interface RulePreviewResponse {
  match_count: number;
  manual_locked_count: number;
  would_change_count: number;
  samples: {
    id: string;
    title: string;
    canonical_path: string;
    domain: string;
    domain_source: string;
    content_type: string;
    source_platform?: string;
    extension: string;
  }[];
}

export interface TagsOverview {
  managed_tags: { tag_type: string; value: string }[];
  used_tags: {
    tag_type: string;
    value: string;
    normalized_value: string;
    item_count: number;
    sources: string[];
  }[];
  used_total: number;
  type_counts: Record<string, number>;
  offset: number;
  limit: number;
}

export interface AnalyticsFilterParams {
  domain?: string;
  content_type?: string;
  source_platform?: string;
  year_from?: number | null;
  year_to?: number | null;
  date_from?: string | null;
  date_to?: string | null;
  time_from?: string | null;
  time_to?: string | null;
  country?: string;
  tag?: string;
  person_id?: string;
  concept_id?: string;
  bbox?: string | null;
}

export interface OverviewTravelPin {
  lat: number;
  lon: number;
  count: number;
  country: string;
  city: string;
}

export interface OverviewPhotoHighlight {
  id: string;
  title: string;
  primary_date: string | null;
  year: number | null;
  source_platform: string;
  place: string;
}

export interface OverviewOnThisDayFamilyEvent {
  id: string;
  event_type: 'birth' | 'death';
  display_name: string;
  kinship_label: string;
  date: string;
  year: number | null;
  place: string;
  is_deceased: boolean;
  individual_id: string | null;
  person_id: string | null;
}

export interface OverviewOnThisDayItem {
  id: string;
  title: string;
  content_type: string;
  source_platform: string;
  domain: string;
  primary_date: string;
  year: number;
  snippet: string | null;
  has_thumbnail: boolean;
}

export interface AnalyticsOverviewResponse {
  kpis: {
    total_items: number;
    total_words: number;
    total_bytes: number;
    dated_items: number;
    min_year: number | null;
    max_year: number | null;
    sources_count: number;
    countries_count: number;
    cities_count: number;
    geotagged_items: number;
    duplicate_groups: number;
    duplicate_files: number;
    missing_offline_count: number;
    unsupported_count: number;
    unclassified_count: number;
  };
  pillars: {
    finance: {
      transactions: number;
      accounts: number;
      platforms: number;
      min_year: number | null;
      max_year: number | null;
    };
    health: {
      daily_days: number;
      workouts: number;
      clinical_records: number;
      min_year: number | null;
      max_year: number | null;
    };
    genealogy: {
      individuals: number;
      families: number;
      places_count: number;
      has_dna: boolean;
    };
    travel: {
      countries_count: number;
      cities_count: number;
      geotagged_items: number;
      location_points: number;
      track_points: number;
    };
  };
  top_domains: { domain: string; count: number; words: number }[];
  top_countries: { country: string; count: number }[];
  top_people: { person_id?: string; value: string; count: number; is_primary_user?: boolean }[];
  top_tags: { concept_id: string; label: string; kind: string; count: number }[];
  content_types: { content_type: string; count: number; words: number }[];
  top_platforms: { source_platform: string; count: number; words: number }[];
  timeline_sparkline: { year: number; count: number }[];
  timeline_stacked: {
    year: number;
    count: number;
    words: number;
    communications: number;
    social_web: number;
    documents_notes: number;
    media: number;
    life_records: number;
    other: number;
  }[];
  curation_pulse: {
    unreviewed_people_count: number;
    unclassified_count: number;
    duplicate_files: number;
    missing_offline_count: number;
    unsupported_count: number;
    watched_sources_count: number;
    total_sources_count: number;
    last_scan_at: string | null;
  };
  on_this_day: {
    month_day: string;
    total_count: number;
    distinct_years: number;
    items: OverviewOnThisDayItem[];
    family_events?: OverviewOnThisDayFamilyEvent[];
  };
  travel_pins: OverviewTravelPin[];
  photo_highlights: {
    total_photos: number;
    mode: 'recent' | 'random';
    items: OverviewPhotoHighlight[];
  };
}

export interface AnalyticsTimelineResponse {
  granularity: 'decade' | 'year' | 'month';
  dated_items: number;
  undated_items: number;
  series: {
    period: string;
    year_from: number;
    year_to: number;
    total: number;
    communications: number;
    social_web: number;
    documents_notes: number;
    media: number;
    life_records: number;
    other: number;
    words?: number;
    workouts_count?: number;
    transactions_count?: number;
  }[];
  milestones?: {
    year: number;
    date: string;
    event_type: 'birth' | 'death' | 'marriage';
    label: string;
    individual_id: string | null;
    person_id: string | null;
  }[];
}

export interface AnalyticsTimelineYearReviewResponse {
  year: number;
  total_items: number;
  total_words: number;
  active_days_count: number;
  monthly_series: {
    month: number;
    period: string;
    total: number;
    words: number;
    communications: number;
    social_web: number;
    documents_notes: number;
    media: number;
    life_records: number;
    other: number;
  }[];
  top_people: { person_id: string; display_name: string; count: number }[];
  top_places: { city: string; country: string; label: string; count: number }[];
  top_tags: { concept_id: string; label: string; count: number }[];
  photo_highlights: { id: string; title: string; primary_date: string | null; place: string }[];
  health: {
    active_days: number;
    avg_steps: number | null;
    avg_sleep_min: number | null;
    avg_rhr: number | null;
    workouts_count: number;
    clinical_count: number;
  } | null;
  finance: {
    transactions_count: number;
    total_spend: number;
    total_income: number;
  } | null;
  family_events: {
    id: string;
    event_type: 'birth' | 'death' | 'marriage';
    display_name: string;
    kinship_label: string;
    date: string;
    place: string;
    individual_id: string | null;
    person_id: string | null;
  }[];
}

export interface TimelineOnThisDayItem {
  id: string;
  title: string;
  content_type: string;
  source_platform: string;
  domain: string;
  primary_date: string;
  year: number;
  has_thumbnail: boolean;
  word_count: number;
  place: string;
  snippet: string | null;
  people: { person_id: string; display_name: string }[];
}

export interface AnalyticsTimelineOnThisDayResponse {
  month_day: string;
  total_items: number;
  distinct_years: number;
  family_events: TimelineDayFamilyEvent[];
  years: {
    year: number;
    date: string;
    total_count: number;
    places: string[];
    items: TimelineOnThisDayItem[];
  }[];
}

export interface MapPinVisit {
  item_id: string;
  visited_at: string | null;
  visited_end_at: string | null;
  date_day: string | null;
  location_kind: string;
  activity_type: string | null;
  place_label: string | null;
  title: string;
  source: string;
  content_type: string;
  source_platform?: string | null;
  has_thumbnail?: boolean;
  snippet?: string | null;
}

export interface MapPin {
  id: string;
  latitude: number;
  longitude: number;
  point_count: number;
  item_count: number;
  country: string | null;
  region: string | null;
  city: string | null;
  label: string;
  sources: string[];
  type_counts?: Record<string, number>;
  min_year: number | null;
  max_year: number | null;
  first_visited_at?: string | null;
  last_visited_at?: string | null;
  visits?: MapPinVisit[];
  sample_titles: string[];
}

export interface MapFlightArc {
  id: number;
  date_day: string | null;
  visited_at: string | null;
  from_lat: number;
  from_lon: number;
  to_lat: number;
  to_lon: number;
  from_city: string | null;
  from_country: string | null;
  distance_km: number;
  duration_seconds: number | null;
}

export interface MapMobilityMode {
  mode: string;
  trips: number;
  distance_km: number;
  duration_hours: number;
}

export interface MapYearlyStat {
  year: number;
  days: number;
  countries: number;
  cities: number;
  points: number;
  flights: number;
  distance_km: number;
  media_items: number;
}

export interface MapTopPlace {
  place_label: string;
  city: string | null;
  region: string | null;
  country: string | null;
  visits: number;
  days: number;
  hours: number;
  latitude: number | null;
  longitude: number | null;
  semantic_type: string | null;
  is_home_or_work: boolean;
}

export interface MapMediaItem {
  item_id: string;
  title: string;
  content_type: string;
  source_platform: string | null;
  date_day: string | null;
  visited_at: string | null;
  latitude: number;
  longitude: number;
  city: string | null;
  country: string | null;
  place_label: string | null;
  has_thumbnail: boolean;
}

export interface MapTrip {
  id: string;
  title: string;
  date_from: string;
  date_to: string;
  days_count: number;
  year: number;
  category: 'international' | 'domestic' | 'day_trip';
  countries: string[];
  regions: string[];
  cities: string[];
  center_lat: number;
  center_lon: number;
  bbox: [number, number, number, number];
  max_distance_from_home_km: number;
  flights_count: number;
  distance_km: number;
  visits_count: number;
  media_count: number;
  social_count: number;
  cover_photo_id: string | null;
  sample_photos: string[];
}

export interface MapTripDossierBooking {
  id: string;
  title: string;
  primary_date: string | null;
  content_type: string;
  source_platform: string;
  domain: string;
  match_reason: string;
  is_pre_trip: boolean;
}

export interface MapTripDossierTransaction {
  id: number;
  item_id: string;
  tx_date: string;
  account_name: string;
  payee: string;
  category: string;
  amount: number;
  is_pre_trip: boolean;
}

export interface MapTripDossierVisit {
  item_id: string;
  visited_at: string | null;
  visited_end_at: string | null;
  place_label: string;
  city: string;
  region: string;
  country: string;
  location_kind: string;
  activity_type: string;
  distance_meters: number | null;
  source: string;
}

export interface MapTripDossierMedia {
  id: string;
  title: string;
  primary_date: string | null;
  content_type: string;
  source_platform: string;
}

export interface MapTripDossierRelatedItem {
  id: string;
  title: string;
  primary_date: string | null;
  content_type: string;
  source_platform: string;
  domain: string;
  word_count: number;
}

export interface MapTripDossierCompanion {
  person_id: string;
  display_name: string;
  relationship: string;
  item_count: number;
}

export interface MapTripDossierResponse {
  trip: {
    title: string;
    date_from: string;
    date_to: string;
    days_count: number;
    places: string[];
  };
  summary: {
    planned_bookings_count: number;
    planned_transactions_count: number;
    planned_total_spent: number;
    recorded_visits_count: number;
    recorded_tracks_count: number;
    recorded_media_count: number;
    related_items_count: number;
    companions_count: number;
  };
  planned: {
    bookings: MapTripDossierBooking[];
    transactions: MapTripDossierTransaction[];
    total_spent: number;
  };
  recorded: {
    visits: MapTripDossierVisit[];
    tracks: MapTripDossierMedia[];
    media: MapTripDossierMedia[];
    total_media: number;
  };
  related: {
    items: MapTripDossierRelatedItem[];
    companions: MapTripDossierCompanion[];
  };
}

export interface AnalyticsMapTripsResponse {
  home_base: {
    city: string | null;
    region: string | null;
    country: string | null;
    latitude: number;
    longitude: number;
  } | null;
  trips: MapTrip[];
  available_years: number[];
}

export interface AnalyticsMapFacetsResponse {
  domains: FacetCount[];
  content_types: FacetCount[];
  source_platforms: FacetCount[];
  countries: FacetCount[];
  people: { id: string; label: string; count: number }[];
  concepts: { id: string; label: string; count: number }[];
}

export interface AnalyticsMapResponse {
  total_points: number;
  geotagged_items: number;
  countries_count: number;
  cities_count: number;
  regions_count?: number;
  us_states_count?: number;
  year_bounds: { min_year: number | null; max_year: number | null };
  date_bounds?: { min_date: string | null; max_date: string | null };
  kpi_summary?: {
    tracked_days: number;
    total_distance_km: number;
    flights_count: number;
    flights_km: number;
    photos_videos_count: number;
    social_posts_count: number;
    us_states_count: number;
    regions_count: number;
    track_points_count: number;
  };
  pins: MapPin[];
  flights?: MapFlightArc[];
  countries: {
    country: string;
    item_count: number;
    point_count: number;
    days_count?: number;
    min_year: number | null;
    max_year: number | null;
    latitude?: number | null;
    longitude?: number | null;
  }[];
  regions?: {
    region: string;
    country: string;
    item_count: number;
    point_count: number;
    days_count: number;
    min_year: number | null;
    max_year: number | null;
    latitude: number | null;
    longitude: number | null;
  }[];
  cities: {
    city: string;
    region: string | null;
    country: string | null;
    item_count: number;
    point_count?: number;
    days_count?: number;
    latitude: number | null;
    longitude: number | null;
  }[];
  mobility_modes?: MapMobilityMode[];
  yearly_stats?: MapYearlyStat[];
  top_places?: MapTopPlace[];
  source_breakdown?: {
    source_platform: string;
    source: string;
    points: number;
    items: number;
  }[];
  media_items?: MapMediaItem[];
}

export interface MapDetailEvent {
  id: number;
  item_id: string;
  title: string;
  content_type: string;
  domain: string;
  source_platform: string;
  location_kind: 'point' | 'visit' | 'activity' | 'memory' | 'manual' | string;
  latitude: number;
  longitude: number;
  end_latitude: number | null;
  end_longitude: number | null;
  country: string | null;
  region: string | null;
  city: string | null;
  place_label: string | null;
  visited_at: string | null;
  visited_end_at: string | null;
  date_day: string | null;
  start_ts: number | null;
  end_ts: number | null;
  duration_seconds: number | null;
  activity_type: string | null;
  distance_meters: number | null;
  metadata: Record<string, unknown>;
  source: string;
  verified: boolean;
  has_thumbnail: boolean;
}

export interface MapTrackPoint {
  lat: number;
  lon: number;
  recorded_at: string | null;
  recorded_ts: number | null;
  altitude: number | null;
}

export interface MapTrack {
  item_id: string;
  track_index: number;
  source: string;
  points: MapTrackPoint[];
}

export interface AnalyticsMapDetailResponse {
  date_from: string | null;
  date_to: string | null;
  events: MapDetailEvent[];
  tracks: MapTrack[];
  summary: {
    total_events: number;
    visits: number;
    activities: number;
    media_points: number;
    social_posts?: number;
    total_distance_km?: number;
    track_points: number;
    earliest_at: string | null;
    latest_at: string | null;
  };
  day_context?: {
    health: {
      days: number;
      total_steps: number;
      avg_steps: number | null;
      avg_sleep_min: number | null;
      workouts_count: number;
      workout_types: string[];
    };
    finance: {
      tx_count: number;
      total_spend: number;
    };
  };
}

export interface TimelineFeedAttachment {
  item_id: string;
  content_type: string;
  title: string;
  has_thumbnail: boolean;
  duration_seconds: number | null;
  word_count?: number;
}

export interface TimelineFeedPerson {
  person_id: string;
  display_name: string;
  is_primary_user?: boolean;
  count?: number;
}

export interface TimelineFeedTag {
  concept_id: string;
  label: string;
}

export interface TimelineDayHealthSummary {
  steps: number | null;
  sleep_total_min: number | null;
  sleep_score: number | null;
  rhr_bpm: number | null;
  hrv_rmssd: number | null;
  readiness_score: number | null;
  weight_kg: number | null;
  workouts_count: number;
  workout_minutes: number;
  workout_types: string[];
}

export interface TimelineDayFinanceSummary {
  transactions_count: number;
  total_spend: number;
  total_income: number;
}

export interface TimelineDayFamilyEvent {
  id: string;
  event_type: 'birth' | 'death' | 'marriage';
  display_name: string;
  kinship_label: string;
  year: number | null;
  place: string;
  is_deceased: boolean;
  is_exact_year?: boolean;
  individual_id: string | null;
  person_id: string | null;
}

export interface TimelineDaySummary {
  places: string[];
  total_distance_meters: number | null;
  photos_count: number;
  visits_count: number;
  comms_count: number;
  people: TimelineFeedPerson[];
  health: TimelineDayHealthSummary | null;
  finance: TimelineDayFinanceSummary | null;
  family_events: TimelineDayFamilyEvent[];
}

export interface TimelineFeedEntry {
  entry_type:
    | 'item'
    | 'location_event'
    | 'health_workout'
    | 'health_clinical'
    | 'finance_transaction'
    | 'family_event';
  location_id?: number;
  record_id?: number;
  item_id: string;
  title: string;
  domain: string;
  content_type: string;
  source_platform: string;
  location_kind?: string;
  timestamp: string;
  end_timestamp: string | null;
  local_time: string | null;
  duration_seconds: number | null;
  latitude: number | null;
  longitude: number | null;
  end_latitude?: number | null;
  end_longitude?: number | null;
  place_label: string | null;
  city: string | null;
  region?: string | null;
  country: string | null;
  activity_type?: string | null;
  distance_meters?: number | null;
  metadata?: Record<string, unknown>;
  source?: string;
  has_thumbnail: boolean;
  word_count?: number;
  snippet?: string | null;
  people?: TimelineFeedPerson[];
  tags?: TimelineFeedTag[];
  attachments?: TimelineFeedAttachment[];
  // Health workout & clinical fields
  calories?: number | null;
  avg_hr?: number | null;
  peak_hr?: number | null;
  record_type?: string;
  value_display?: string | null;
  abnormal_flag?: string;
  provider?: string;
  institution?: string;
  // Finance transaction fields
  amount?: number;
  account_name?: string;
  category?: string;
  memo?: string;
  symbol?: string;
  trade_action?: string;
  // Family milestone fields
  event_type?: 'birth' | 'death' | 'marriage';
  kinship_label?: string;
  individual_id?: string | null;
  person_id?: string | null;
}

export interface TimelineFeedDay {
  date: string;
  count: number;
  timed: TimelineFeedEntry[];
  all_day: TimelineFeedEntry[];
  summary?: TimelineDaySummary;
}

export interface AnalyticsTimelineFeedResponse {
  date_from: string | null;
  date_to: string | null;
  prev_active_day?: string | null;
  next_active_day?: string | null;
  total_entries: number;
  days: TimelineFeedDay[];
}

export interface AnalyticsTimelineActivityResponse {
  year: number | null;
  total_entries: number;
  active_days_count: number;
  max_day_count: number;
  available_years: { year: number; count: number }[];
  days: { date: string; count: number }[];
  busiest_days: { date: string; count: number }[];
}

export type DomainMetric = 'items' | 'records' | 'words' | 'bytes';

export interface DomainBreakdownRow {
  domain: string;
  item_count: number;
  record_count: number;
  word_count: number;
  total_bytes: number;
  dated_count: number;
  photo_count: number;
  min_year: number | null;
  max_year: number | null;
  duration_seconds: number;
  top_platforms: { source_platform: string; item_count: number }[];
  structured_records: { count: number; label: string } | null;
}

export interface PlatformBreakdownRow {
  source_platform: string;
  item_count: number;
  word_count: number;
  total_bytes: number;
  dated_count: number;
  min_year: number | null;
  max_year: number | null;
  duration_seconds: number;
  domains: string[];
  content_types: { content_type: string; item_count: number }[];
}

export interface PlatformLifelineRow {
  source_platform: string;
  item_count: number;
  min_year: number;
  max_year: number;
  domains: string[];
  yearly: { year: number; count: number }[];
}

export interface DomainSpotlightPhoto {
  id: string;
  title: string;
  primary_date: string | null;
  year: number | null;
  place: string | null;
}

export interface AnalyticsDomainsResponse {
  metric: DomainMetric;
  summary: {
    active_domains: number;
    total_canonical_domains: number;
    platforms_count: number;
    sources_count: number;
    total_items: number;
    total_structured_records: number;
    total_records: number;
    total_words: number;
    total_bytes: number;
    dated_count: number;
    dated_pct: number;
    classified_count: number;
    unclassified_count: number;
    classified_pct: number;
    total_duration_seconds: number;
    min_year: number | null;
    max_year: number | null;
  };
  pillars: {
    finance: {
      transactions: number;
      accounts: number;
      platforms: number;
      min_year: number | null;
      max_year: number | null;
    };
    health: {
      daily_days: number;
      workouts: number;
      clinical_records: number;
      total_records: number;
      min_year: number | null;
      max_year: number | null;
    };
    genealogy: {
      individuals: number;
      families: number;
      places_count: number;
      has_dna: boolean;
    };
    travel: {
      location_points: number;
      track_points: number;
      countries_count: number;
      cities_count: number;
    };
  };
  domains: DomainBreakdownRow[];
  platforms: PlatformBreakdownRow[];
  platform_lifelines: PlatformLifelineRow[];
  content_types: {
    content_type: string;
    item_count: number;
    word_count: number;
    total_bytes: number;
    duration_seconds: number;
  }[];
  extensions: {
    extension: string;
    item_count: number;
    total_bytes: number;
  }[];
  classification_provenance: {
    by_source: { domain_source: string; count: number }[];
    unclassified_by_platform: {
      source_platform: string;
      item_count: number;
      word_count: number;
      total_bytes: number;
      suggested_domain: string;
    }[];
    empty_canonical_domains: string[];
  };
  spotlight_photos: DomainSpotlightPhoto[];
  domain_series_keys: string[];
  domains_over_time: Record<string, number>[];
  platform_series_keys: string[];
  platforms_over_time: Record<string, number>[];
  content_type_series_keys: string[];
  content_types_over_time: Record<string, number>[];
}

export interface AnalyticsHealthResponse {
  kpis: {
    total_items: number;
    duplicate_groups: number;
    duplicate_extra_files: number;
    reclaimable_bytes: number;
    missing_count: number;
    offline_count: number;
    unsupported_count: number;
    failed_count: number;
    pdfs_needing_ocr_count: number;
    unclassified_count: number;
    missing_date_count: number;
    dated_coverage_pct: number;
    media_missing_gps_count: number;
  };
  duplicate_groups: {
    content_hash: string;
    copy_count: number;
    file_size: number;
    reclaimable_bytes: number;
    items: {
      id: string;
      title: string;
      canonical_path: string;
      domain: string;
      file_size: number;
      availability: string;
      source_name: string;
    }[];
  }[];
  missing_offline_items: {
    id: string;
    title: string;
    canonical_path: string;
    domain: string;
    availability: string;
    file_size: number;
    updated_at: string;
    source_name: string;
    source_id: string;
  }[];
  unsupported_by_ext: {
    extension: string;
    count: number;
    total_bytes: number;
    sample_warning: string;
  }[];
  pdfs_needing_ocr: {
    id: string;
    title: string;
    canonical_path: string;
    domain: string;
    file_size: number;
    warning: string;
  }[];
  unclassified_items: {
    id: string;
    title: string;
    canonical_path: string;
    domain: string;
    content_type: string;
    extension: string;
    file_size: number;
  }[];
}

export interface MentionItem {
  person_id?: string;
  concept_id?: string;
  value: string;
  item_count: number;
  yearly_trend: { year: number; count: number }[];
  tag_type?: string;
  verified?: boolean;
  sources?: string[];
  is_primary_user?: boolean;
  country?: string | null;
  city?: string | null;
}

export interface AnalyticsMentionsResponse {
  people: MentionItem[];
  places: MentionItem[];
  keywords: MentionItem[];
  organizations: MentionItem[];
  recurring_terms: MentionItem[];
}

export interface SavedLLMProvider {
  id: string;
  display_name: string;
  provider: 'unsloth' | 'ollama' | 'lmstudio' | 'openai' | 'github_models' | 'custom';
  base_url: string;
  model: string;
  allow_lan: boolean;
  allow_cloud: boolean;
  enable_tool_calling: boolean;
  temperature: number;
  locality: string;
  has_api_key: boolean;
  is_active: boolean;
}

export interface LLMProvidersResponse {
  active_provider_id: string | null;
  active_provider: string;
  active_model: string;
  key_storage: string;
  providers: SavedLLMProvider[];
}

export interface ProviderModelsProbe {
  provider_id: string;
  ok: boolean;
  online: boolean;
  locality: string;
  models: string[];
  loaded_models?: string[] | null;
  error: string | null;
}

export interface AuthStatus {
  lan_auth_enabled: boolean;
  authenticated: boolean;
}

export interface EnrichmentConfig {
  whisper_provider: 'none' | 'faster_whisper' | 'openai_compatible';
  whisper_model: string;
  whisper_device: 'auto' | 'cpu' | 'cuda';
  whisper_base_url: string;
  whisper_language: string;
  allow_lan: boolean;
  allow_cloud: boolean;
  ocr_enabled: boolean;
  ocr_language: string;
  ocr_max_pages: number;
}

export interface EnrichmentStatus {
  config: EnrichmentConfig;
  capabilities: {
    faster_whisper_available: boolean;
    ffmpeg_available: boolean;
    transcription_status: string;
    tesseract_available: boolean;
    image_ocr_ready: boolean;
    ocr_ready: boolean;
    ocr_status: string;
  };
  counts: {
    untranscribed_media: number;
    transcribed_media: number;
    pdfs_needing_ocr: number;
    images_without_ocr: number;
  };
  active_job_id: string | null;
  recent_jobs: JobRecord[];
}

export interface ObsidianExportResult {
  target_dir: string;
  index_file: string;
  files_written: number;
  domains_count: number;
  include_restricted: boolean;
  exported_at: string;
}

export interface SettingsResponse {
  settings: {
    generate_thumbnails: boolean;
    use_exiftool: boolean;
    default_privacy_label: string;
    scan_hidden_files: boolean;
    auto_watch_enabled: boolean;
    watch_debounce_seconds: number;
    auto_scan_on_startup: boolean;
    default_delete_policy: 'auto_delete' | 'keep_missing';
    mass_delete_guard_threshold: number;
  };
  domains: string[];
  tags?: TagsOverview;
  storage: StorageInfo;
  capabilities: CapabilitiesInfo;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (IS_DEMO_MODE) {
    const { demoApiFetch } = await import('./demoClient');
    return demoApiFetch<T>(path, init);
  }
  const method = (init?.method || 'GET').toUpperCase();
  const headers = new Headers(init?.headers);
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('X-LifeScribe-Request', '1');
  }
  if (init?.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(path, { ...init, headers });
  if (!resp.ok) {
    let detail = `Request failed (${resp.status})`;
    try {
      const errJson = await resp.json();
      if (errJson?.detail) {
        detail = typeof errJson.detail === 'string' ? errJson.detail : JSON.stringify(errJson.detail);
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(detail);
  }
  return resp.json() as Promise<T>;
}

export interface HealthAnatomyEvent {
  date_day: string;
  name: string;
  record_type: string;
  institution: string;
  source_platform: string;
  item_id: string;
}

export interface HealthAnatomyRegion {
  id: string;
  short: string;
  title: string;
  year_span: string;
  pin_x: number;
  pin_y: number;
  side: 'left' | 'right';
  tone: 'rose' | 'sky' | 'amber' | 'violet' | 'teal' | 'stone';
  plain_term: string;
  events: HealthAnatomyEvent[];
}

export interface HealthYearlyRow {
  year: number;
  tracked_days: number;
  avg_weight_lb: number | null;
  avg_body_fat_pct: number | null;
  avg_steps: number | null;
  avg_sleep_hr: number | null;
  avg_rhr: number | null;
  avg_hrv: number | null;
  avg_vo2max: number | null;
  workouts: number;
  encounters: number;
  clinical_events: number;
  labs_count: number;
}

export interface HealthSeriesPoint {
  label: string;
  date_day: string;
  weight_lb: number | null;
  body_fat_pct: number | null;
  muscle_pct: number | null;
  bmi: number | null;
  steps: number | null;
  distance_mi: number | null;
  floors: number | null;
  active_min_light: number | null;
  active_min_moderate: number | null;
  active_min_vigorous: number | null;
  sleep_hr: number | null;
  sleep_deep_min: number | null;
  sleep_rem_min: number | null;
  sleep_light_min: number | null;
  sleep_awake_min: number | null;
  sleep_efficiency: number | null;
  sleep_score: number | null;
  readiness_score: number | null;
  rhr_bpm: number | null;
  hrv_rmssd: number | null;
  vo2max: number | null;
  spo2_avg: number | null;
  resp_rate: number | null;
  temp_dev_c: number | null;
  sources?: string[];
}

export interface HealthHeatmapDay {
  date_day: string;
  steps: number | null;
  sleep_hr: number | null;
  rhr_bpm: number | null;
  weight_lb: number | null;
}

export interface HealthMajorMilestone {
  date_day: string;
  year_month: string;
  short_label: string;
  name: string;
  item_id: string;
}

export interface HealthSourceItem {
  id: string;
  title: string;
  source_platform: string;
  content_type: string;
  extraction_status: string;
  primary_date: string | null;
  word_count: number;
  daily_count?: number;
  workout_count?: number;
  clinical_count?: number;
}

export interface HealthOverviewResponse {
  selected_year: number | null;
  available_years: number[];
  archive_min_year: number | null;
  archive_max_year: number | null;
  heatmap_year: number | null;
  kpis: {
    tracked_days: number;
    avg_weight_lb: number | null;
    weight_min_lb: number | null;
    weight_max_lb: number | null;
    weight_days: number;
    avg_body_fat_pct: number | null;
    avg_steps: number | null;
    step_days: number;
    avg_sleep_hr: number | null;
    sleep_nights: number;
    avg_rhr: number | null;
    rhr_days: number;
    avg_hrv: number | null;
    avg_vo2max: number | null;
    total_workouts: number;
    total_clinical_records: number;
    abnormal_labs_count: number;
    clinical_counts: Record<string, number>;
  };
  anatomy_regions: HealthAnatomyRegion[];
  yearly_summary: HealthYearlyRow[];
  series: HealthSeriesPoint[];
  heatmap_days: HealthHeatmapDay[];
  major_milestones: HealthMajorMilestone[];
  source_items: HealthSourceItem[];
}

export interface HealthWorkoutsResponse {
  total_count: number;
  summary: {
    total_sessions: number;
    total_hours: number;
    avg_duration_min: number | null;
  };
  by_activity: {
    activity_type: string;
    count: number;
    total_hours: number;
    total_calories: number;
    total_miles: number;
    avg_hr: number | null;
  }[];
  monthly: { month: string; count: number; hours: number }[];
  workouts: {
    id: number;
    item_id: string;
    date_day: string;
    started_at: string;
    activity_type: string;
    duration_sec: number | null;
    distance_m: number | null;
    calories: number | null;
    steps: number | null;
    avg_hr: number | null;
    peak_hr: number | null;
    source_platform: string;
  }[];
}

export interface HealthLabSeries {
  name: string;
  category: string;
  count: number;
  unit: string;
  latest_value: number;
  latest_day: string;
  delta: number;
  min_day: string;
  ref_low: number | null;
  ref_high: number | null;
  ref_label: string;
  ref_source: string;
  abnormal_flag: string;
  points: {
    date_day: string;
    value: number;
    unit: string;
    ref_low: number | null;
    ref_high: number | null;
    abnormal_flag: string;
    source_platform: string;
    item_id: string;
  }[];
}

export interface HealthClinicalRecord {
  id: number;
  item_id: string;
  record_type: string;
  date_day: string;
  year: number;
  name: string;
  value_num: number | null;
  value_text: string;
  unit: string;
  ref_low: number | null;
  ref_high: number | null;
  ref_label: string;
  ref_source: string;
  abnormal_flag: string;
  status: string;
  provider: string;
  institution: string;
  source_platform: string;
}

export interface HealthClinicalResponse {
  lab_series: HealthLabSeries[];
  type_counts: Record<string, number>;
  total_count: number;
  providers: {
    provider: string;
    count: number;
    first_day: string | null;
    last_day: string | null;
    institution: string;
  }[];
  blood_pressure_series: {
    date_day: string;
    systolic: number | null;
    diastolic: number | null;
    source_platform: string;
  }[];
  medications_summary: {
    name: string;
    count: number;
    first_day: string;
    last_day: string;
    status: string;
    institution: string;
    item_id: string;
  }[];
  immunizations: {
    id: number;
    item_id: string;
    date_day: string;
    name: string;
    institution: string;
    source_platform: string;
  }[];
  records: HealthClinicalRecord[];
  genetics: {
    id: number;
    item_id: string;
    date_day: string;
    name: string;
    value_text: string;
    abnormal_flag: string;
    status: string;
  }[];
}

export interface HealthDayVitalsResponse {
  date_day: string;
  has_data: boolean;
  vitals: {
    steps: number | null;
    distance_mi: number | null;
    sleep_hr: number | null;
    sleep_score: number | null;
    readiness_score: number | null;
    rhr_bpm: number | null;
    hrv_rmssd: number | null;
    weight_lb: number | null;
    sources: string[];
  } | null;
  workouts: {
    id: number;
    item_id: string;
    activity_type: string;
    duration_sec: number | null;
    distance_m: number | null;
    calories: number | null;
    avg_hr: number | null;
  }[];
  clinical: {
    id: number;
    item_id: string;
    record_type: string;
    name: string;
    value_text: string;
    institution: string;
  }[];
}

export interface FsEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size?: number;
  extension?: string;
}

export interface FsListing {
  current_path: string;
  parent_path: string | null;
  breadcrumbs: { name: string; path: string }[];
  drives: { name: string; path: string }[];
  shortcuts: { name: string; path: string }[];
  folders: FsEntry[];
  files: FsEntry[];
  warning: string | null;
}

export interface EmbeddingStatus {
  config: {
    provider: 'none' | 'fastembed' | 'openai_compatible';
    model: string;
    base_url: string;
    allow_lan: boolean;
    allow_cloud: boolean;
  };
  meta: { provider?: string; model?: string; dimension?: number };
  vec_available: boolean;
  fastembed_available: boolean;
  vector_count: number;
  items_ready: number;
  items_pending: number;
  items_failed: number;
  items_skipped: number;
}

export interface LLMConfig {
  provider: 'none' | 'unsloth' | 'ollama' | 'lmstudio' | 'openai' | 'github_models' | 'custom';
  base_url: string;
  model: string;
  allow_lan: boolean;
  allow_cloud: boolean;
  enable_tool_calling: boolean;
  temperature: number;
  has_api_key: boolean;
  key_storage: string;
}

export interface MCPInfo {
  server_name: string;
  transport: string;
  read_only: boolean;
  tools: string[];
  command: string;
  args: string[];
  cli_command: string;
  claude_desktop_json: Record<string, unknown>;
  gemini_cli_json: Record<string, unknown>;
  codex_toml: string;
}

export interface ChatCitation {
  marker: string;
  item_id: string;
  chunk_id: number;
  title: string;
  locator: string;
  domain: string;
  content_type?: string;
  source_platform?: string;
  primary_date: string | null;
  snippet: string;
  resolved: boolean;
}

export interface ChatToolSummary {
  kind: 'finance' | 'health' | 'family' | 'travel' | 'timeline' | string;
  title: string;
  link: string;
  metrics: { label: string; value: string }[];
}

export interface ChatToolCallRecord {
  step?: number;
  tool: string;
  arguments: Record<string, unknown>;
  sources_added?: number;
  summary?: ChatToolSummary | null;
}

export interface ChatMessageRecord {
  id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning_content: string;
  citations: ChatCitation[];
  tool_calls: ChatToolCallRecord[];
  created_at: string;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  provider_id: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface ChatSessionDetail extends ChatSessionSummary {
  messages: ChatMessageRecord[];
}

export interface AISuggestionRecord {
  id: string;
  item_id: string;
  status: 'pending' | 'approved' | 'rejected';
  suggested_domain: string | null;
  suggested_content_type: string | null;
  suggested_tags: string[];
  suggested_date: string | null;
  rationale: string;
  model: string;
  created_at: string;
  title: string;
  canonical_path: string;
  current_domain: string;
  current_domain_source: string;
  current_content_type: string;
  current_primary_date: string | null;
}

export interface ProfileIdentity {
  id?: number;
  identifier_type: 'name' | 'alias' | 'email' | 'phone' | 'icq_uin' | 'handle' | 'xmp_face' | 'other' | string;
  value: string;
  normalized_value?: string;
  source_platform?: string;
  confidence?: string;
}

export interface ProfileHomeLocation {
  city: string;
  region: string;
  country: string;
  start_year: number | null;
  end_year: number | null;
  is_current: boolean;
}

export interface ProfileLifeChapter {
  id: string;
  title: string;
  start_year: number | null;
  end_year: number | null;
  notes: string;
}

export interface ProfileResponse {
  id: string | null;
  is_configured: boolean;
  onboarding_dismissed: boolean;
  display_name: string;
  legal_name: string;
  preferred_name: string;
  birth_date: string | null;
  birth_place: string;
  pronouns: string;
  bio: string;
  home_locations: ProfileHomeLocation[];
  life_chapters: ProfileLifeChapter[];
  share_profile_with_cloud_ai: boolean;
  identities: ProfileIdentity[];
  updated_at: string | null;
}

export interface ProfileUpdatePayload {
  display_name: string;
  legal_name?: string;
  preferred_name?: string;
  birth_date?: string | null;
  birth_place?: string;
  pronouns?: string;
  bio?: string;
  home_locations?: ProfileHomeLocation[];
  life_chapters?: ProfileLifeChapter[];
  share_profile_with_cloud_ai?: boolean;
  identities?: Array<{ identifier_type: string; value: string; source_platform?: string }>;
}

export interface CanonicalPersonIdentity {
  id: number;
  identifier_type: string;
  value: string;
  normalized_value: string;
  source_platform: string;
  confidence: string;
  item_count?: number;
}

export interface CanonicalPersonSummary {
  id: string;
  display_name: string;
  legal_name: string;
  preferred_name: string;
  is_primary_user: boolean;
  relationship: string;
  kinship_label?: string;
  birth_date: string | null;
  notes: string;
  status: 'active' | 'ignored' | 'merged' | string;
  item_count: number;
  first_seen_date: string | null;
  last_seen_date: string | null;
  identities: CanonicalPersonIdentity[];
  updated_at: string;
}

export interface PeopleDirectoryResponse {
  people: CanonicalPersonSummary[];
  total: number;
  offset: number;
  limit: number;
  active_count: number;
  unreviewed_count: number;
  ignored_count: number;
}

export interface PersonFormatArcExchange {
  item_id: string;
  title: string;
  date: string;
  source_platform: string;
  content_type: string;
}

export interface PersonFormatArcLane {
  lane_key: string;
  kind: 'platform' | 'content_type';
  source_platform: string;
  content_type: string;
  item_count: number;
  first_date: string | null;
  last_date: string | null;
  first_year: number | null;
  last_year: number | null;
}

export interface PersonFormatArc {
  earliest_exchange: PersonFormatArcExchange | null;
  latest_exchange: PersonFormatArcExchange | null;
  min_year: number | null;
  max_year: number | null;
  total_lanes: number;
  lanes: PersonFormatArcLane[];
}

export interface CanonicalPersonDetail extends CanonicalPersonSummary {
  content_types: Array<{ content_type: string; count: number }>;
  recent_items: Array<{
    id: string;
    title: string;
    domain: string;
    content_type: string;
    source_platform: string;
    primary_date: string | null;
    raw_label: string;
    role: string;
    source: string;
  }>;
  format_arc?: PersonFormatArc;
}

export interface TimelineGapExplainReason {
  code: string;
  severity: 'info' | 'lead' | 'warning';
  title: string;
  detail: string;
  action_kind: 'clear_filters' | 'open_sources' | 'search_year_text' | null;
}

export interface TimelineGapExplainResponse {
  year: number;
  filtered_count: number;
  unfiltered_count: number;
  active_filter_hiding_count: number;
  archive_median_per_year: number;
  archive_min_year: number | null;
  archive_max_year: number | null;
  prev_year: { year: number; count: number };
  next_year: { year: number; count: number };
  sources_summary: Array<{
    source_id: string;
    name: string;
    root_path: string;
    enabled: boolean;
    last_scanned_at: string | null;
    total_items: number;
    min_year: number | null;
    max_year: number | null;
    year_items: number;
    status: 'disabled' | 'unscanned' | 'empty' | 'starts_after' | 'ended_before' | 'mid_span_gap' | 'active';
  }>;
  platforms_summary: Array<{
    source_platform: string;
    total_items: number;
    min_year: number | null;
    max_year: number | null;
    year_items: number;
    status: 'starts_after' | 'ended_before' | 'mid_span_gap' | 'active';
  }>;
  offline_or_missing: {
    total_items: number;
    year_items: number;
    disabled_sources: number;
    unscanned_sources: number;
  };
  extraction_issues: {
    failed_in_year: number;
    partial_or_unsupported_in_year: number;
    total_failed_archive: number;
    total_undated_archive: number;
    undated_or_failed_mentioning_year: number;
  };
  reasons: TimelineGapExplainReason[];
}

export interface PersonDuplicateSuggestion {
  source_person: { id: string; display_name: string; item_count: number };
  target_person: { id: string; display_name: string; is_primary_user: boolean; item_count: number };
  reason: string;
  score: number;
}

export interface GenealogyIndividual {
  id: string;
  item_id: string;
  xref: string;
  display_name: string;
  given_name: string;
  surname: string;
  married_surname: string;
  nickname: string;
  sex: string;
  birth_date: string | null;
  birth_date_raw: string;
  birth_place: string;
  death_date: string | null;
  death_date_raw: string;
  death_place: string;
  is_deceased: boolean;
  occupations: Array<{ title?: string; date?: string; place?: string; age?: string }>;
  residences: Array<{ place: string; date?: string }>;
  emails: string[];
  description: Record<string, string>;
  notes: string;
  famc: string[];
  fams: string[];
  primary_photo_url: string;
  has_local_photo: boolean;
  person_id: string | null;
  archive_item_count: number;
  content_types?: Array<{ content_type: string; count: number }>;
  sample_photos?: Array<{ id: string; title: string; primary_date: string | null }>;
  kinship_label: string;
  kinship_category: string;
}

export interface GenealogyFamily {
  id: string;
  item_id: string;
  xref: string;
  husband_xref: string | null;
  wife_xref: string | null;
  children_xrefs: string[];
  marriage_date: string | null;
  marriage_date_raw: string;
  marriage_place: string;
}

export interface GenealogySourceItem {
  id: string;
  title: string;
  source_platform: string;
  content_type: string;
  primary_date: string | null;
  extension: string;
  extraction_status: string;
  individual_count: number;
}

export interface GenealogyTreeResponse {
  root_xref: string | null;
  individual_count: number;
  family_count: number;
  linked_count: number;
  individuals: GenealogyIndividual[];
  families: GenealogyFamily[];
  source_items?: GenealogySourceItem[];
}

export interface GenealogyPlace {
  label: string;
  lat: number;
  lon: number;
  event_count: number;
  events: Array<{
    event_type: string;
    year: string;
    year_num?: number | null;
    person_name: string;
    individual_id: string;
    kinship_label: string;
  }>;
}

export interface GenealogyLivedPlace {
  label: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  item_count: number;
  min_year: number | null;
  max_year: number | null;
}

export interface GenealogyPlacesResponse {
  place_count: number;
  places: GenealogyPlace[];
  migration_arcs: Array<{
    from_label: string;
    from_lat: number;
    from_lon: number;
    to_label: string;
    to_lat: number;
    to_lon: number;
    count: number;
    people?: string[];
    min_year?: number | null;
    max_year?: number | null;
  }>;
  lived_places?: GenealogyLivedPlace[];
  unmapped_places?: Array<{ raw_place: string; count: number }>;
}

export interface GenealogyMilestone {
  id: string;
  event_type: 'birth' | 'marriage' | 'death';
  year: number;
  date: string;
  title: string;
  subtitle: string;
  individual_id: string;
  person_id: string | null;
  kinship_label: string;
  scope: 'immediate' | 'ancestors';
}

export interface GenealogyMilestonesResponse {
  total: number;
  milestones: GenealogyMilestone[];
}

export interface GenealogyHeritageResponse {
  available: boolean;
  percentages: Array<{
    label: string;
    group: string;
    percent: number;
    color: string;
    region_note: string;
  }>;
  timeline: Array<{
    population: string;
    generations: string;
    gen_min: number;
    gen_max: number;
    approx_years: string;
  }>;
  chromosomes: Array<{
    chromosome: string;
    max_bp: number;
    copies: Record<string, Array<{ ancestry: string; start: number; end: number; color: string }>>;
  }>;
  source_items: Array<{ id: string; title: string; extension: string }>;
  anchor_birth_year?: number;
  health_genetics_count?: number;
  tree_generations?: Array<{
    generation: number;
    label: string;
    count: number;
    min_year: number | null;
    max_year: number | null;
  }>;
}

export interface GenealogyOverviewResponse {
  kpis: {
    individual_count: number;
    family_count: number;
    linked_count: number;
    max_generations: number;
    min_birth_year: number | null;
    max_birth_year: number | null;
    archive_item_count: number;
    archive_min_year: number | null;
    archive_max_year: number | null;
    photo_count: number;
    geotagged_count: number;
    places_count: number;
    migration_arcs_count: number;
    milestones_count: number;
    has_dna: boolean;
    health_genetics_count: number;
  };
  yearly_activity: Array<{
    year: number;
    photos_videos: number;
    calls_voicemails: number;
    sms_chats: number;
    emails: number;
    social_docs: number;
    other: number;
    total: number;
  }>;
  photo_highlights: {
    total_photos: number;
    items: Array<{
      id: string;
      title: string;
      primary_date: string | null;
      year: number | null;
      place: string;
      people_names: string[];
    }>;
  };
  upcoming_events: Array<{
    id: string;
    event_type: 'birth' | 'marriage' | 'death';
    display_name: string;
    kinship_label: string;
    month_day: string;
    year: number | null;
    days_until: number;
    years_since: number | null;
    is_deceased: boolean;
    individual_id: string;
    person_id: string | null;
  }>;
  top_connections: Array<{
    individual_id: string;
    person_id: string;
    display_name: string;
    kinship_label: string;
    has_local_photo: boolean;
    archive_item_count: number;
    content_types: Array<{ content_type: string; count: number }>;
  }>;
  curation: {
    missing_portraits_count: number;
    unlinked_count: number;
    unmapped_places_count: number;
    unmapped_places: Array<{ raw_place: string; count: number }>;
  };
}

export interface LifeDomainNode {
  id: string;
  name: string;
  parent_id: string | null;
  parent_name: string | null;
  sort_order: number;
  is_system: boolean;
  item_count: number;
  total_item_count: number;
  children: LifeDomainNode[];
}

export interface LifeDomainsTreeResponse {
  tree: LifeDomainNode[];
  flat: LifeDomainNode[];
  names: string[];
  life_pillars_preset: string[];
  items_updated?: number;
  items_moved?: number;
  reassigned_to?: string;
}

export interface VocabularyAlias {
  id: number;
  value: string;
  normalized_value: string;
  source_platform: string;
}

export interface VocabularyConcept {
  id: string;
  pref_label: string;
  normalized_label: string;
  concept_kind: string;
  parent_id: string | null;
  parent_label: string | null;
  status: 'canonical' | 'unreviewed' | 'ignored' | string;
  description: string;
  is_person_match?: boolean;
  item_count: number;
  aliases: VocabularyAlias[];
  updated_at: string;
}

export interface VocabularyTreeNode {
  id: string;
  pref_label: string;
  concept_kind: string;
  parent_id: string | null;
  status: string;
  is_person_match?: boolean;
  item_count: number;
  total_item_count: number;
  children: VocabularyTreeNode[];
}

export interface VocabularyConceptDetail extends VocabularyConcept {
  children: Array<{ id: string; pref_label: string; status: string; item_count: number }>;
  recent_items: Array<{
    id: string;
    title: string;
    domain: string;
    content_type: string;
    source_platform: string;
    primary_date: string | null;
    raw_label: string;
    source: string;
  }>;
}

export interface VocabularyListResponse {
  concepts: VocabularyConcept[];
  total: number;
  offset: number;
  limit: number;
  canonical_count: number;
  unreviewed_count: number;
  ignored_count: number;
  people_match_count: number;
  parent_choices: Array<{ id: string; pref_label: string; parent_id: string | null }>;
}

export interface FinanceSourceItem {
  id: string;
  title: string;
  source_platform: string;
  content_type: string;
  primary_date: string | null;
  extension: string;
  extraction_status: string;
  tx_count: number;
}

export interface FinanceTaxDocument {
  id: string;
  title: string;
  source_platform: string;
  primary_date: string | null;
  tax_year: number | null;
  doc_kind: string;
}

export interface FinancePlatformLifeline {
  platform: string;
  tx_count: number;
  min_date: string;
  max_date: string;
  min_year: number;
  max_year: number;
}

export interface FinanceOverviewResponse {
  scope: string;
  totals: {
    all: number;
    personal: number;
    business_entities: { name: string; count: number }[];
  };
  kpis: {
    tx_count: number;
    min_date: string | null;
    max_date: string | null;
    account_count: number;
    symbol_count: number;
    total_inflow?: number;
    total_outflow?: number;
    tax_doc_count?: number;
    blank_category_count?: number;
  };
  yearly: {
    year: number;
    tx_count: number;
    biz_count: number;
    personal_count?: number;
    inv_count: number;
    quicken_count?: number;
    mint_count?: number;
    simplifi_count?: number;
    schwab_count?: number;
    inflow: number;
    outflow: number;
    net?: number;
  }[];
  available_years: number[];
  platform_lifelines?: FinancePlatformLifeline[];
  account_groups: {
    account_type: string;
    tx_count: number;
    accounts: { name: string; tx_count: number; min_year: number; max_year: number }[];
  }[];
  tax_documents?: FinanceTaxDocument[];
  source_items: FinanceSourceItem[];
}

export interface FinanceMerchantRow {
  name: string;
  visits: number;
  spend: number;
  first_date: string;
  last_date: string;
  category: string;
}

export interface FinanceRecurringRow {
  name: string;
  category: string;
  months_count: number;
  tx_count: number;
  avg_amount: number;
  total_spend: number;
  first_date: string;
  last_date: string;
}

export interface FinanceLargestExpenseRow {
  id: number;
  item_id: string;
  tx_date: string;
  account_name: string;
  payee: string;
  category: string;
  amount: number;
  source_platform: string;
}

export interface FinanceSpendingResponse {
  total_expenses: number;
  total_income: number;
  net_income: number;
  savings_rate?: number | null;
  avg_monthly_spend?: number;
  avg_monthly_income?: number;
  categories: {
    name: string;
    amount: number;
    tx_count: number;
    subcategories: { name: string; amount: number; tx_count: number }[];
  }[];
  income_categories?: {
    name: string;
    amount: number;
    tx_count: number;
  }[];
  all_categories: string[];
  cashflow: {
    label: string;
    income: number;
    expenses: number;
    net: number;
    savings_rate?: number | null;
  }[];
  merchants: FinanceMerchantRow[];
  merchants_by_spend?: FinanceMerchantRow[];
  trend_categories?: string[];
  category_trends?: Record<string, number>[];
  recurring?: FinanceRecurringRow[];
  largest_expenses?: FinanceLargestExpenseRow[];
}

export interface FinanceSecurityRecord {
  key: string;
  symbol: string;
  name: string;
  kind: 'company' | 'etf';
  first_date: string;
  last_date: string;
  buy_count: number;
  buy_total: number;
  sell_count: number;
  sell_total: number;
  div_count: number;
  div_total: number;
  trade_count?: number;
  accounts: string[];
  total_activity: number;
  trades: {
    id: number;
    item_id: string;
    date: string;
    action: string;
    account: string;
    quantity: number | null;
    price: number | null;
    amount: number;
    platform: string;
  }[];
}

export interface FinanceInvestingResponse {
  total_securities: number;
  company_count: number;
  etf_count: number;
  total_dividends?: number;
  accounts_list?: string[];
  available_years?: number[];
  dividends_yearly?: { year: number; count: number; total: number }[];
  activity_yearly?: {
    year: number;
    buy_count: number;
    buy_total: number;
    sell_count: number;
    sell_total: number;
    div_count: number;
    div_total: number;
  }[];
  top_dividend_payers?: {
    symbol: string;
    name: string;
    div_count: number;
    div_total: number;
  }[];
  securities: FinanceSecurityRecord[];
}

export interface FinanceLedgerItem {
  id: number;
  item_id: string;
  tx_date: string;
  tx_year: number;
  tx_month: number;
  account_name: string;
  account_type: string;
  business_entity: string;
  payee: string;
  category: string;
  top_category: string;
  amount: number;
  is_transfer: number;
  is_investment: number;
  symbol: string;
  security_name: string;
  trade_action: string;
  quantity: number | null;
  unit_price: number | null;
  memo: string;
  source_platform: string;
  item_title: string | null;
}

export interface FinanceLedgerResponse {
  total: number;
  limit: number;
  offset: number;
  summary?: {
    total_inflow: number;
    total_outflow: number;
    net: number;
  };
  available_categories?: string[];
  items: FinanceLedgerItem[];
}

export interface UserGuideResponse {
  title: string;
  path: string;
  absolute_path: string;
  updated_at: string;
  size_bytes: number;
  content: string;
}

export interface CareerRoleEntry {
  id: number;
  item_id: string;
  title: string;
  employment_type: string;
  start_date: string;
  end_date: string;
  start_year: number | null;
  end_year: number | null;
  is_current: boolean;
  location: string;
  description: string;
  source_platform: string;
}

export interface CareerBusinessCard {
  item_id: string;
  title: string;
  rel_path: string;
  primary_date: string | null;
  matched_company_key: string;
  matched_company: string;
  ocr_excerpt: string;
  email: string;
  phone: string;
  card_title: string;
}

export interface CareerFinanceEntitySummary {
  business_entity: string;
  tx_count: number;
  min_year: number | null;
  max_year: number | null;
  total_inflow: number;
  total_outflow: number;
  account_count: number;
}

export interface CareerCompanyChapter {
  normalized_company: string;
  company: string;
  employment_type: string;
  equity_pct: string;
  entity_type: string;
  finance_business_entity: string;
  notes: string;
  start_year: number | null;
  end_year: number | null;
  is_current: boolean;
  location: string;
  sources: string[];
  source_item_ids: string[];
  roles: CareerRoleEntry[];
  business_cards: CareerBusinessCard[];
  finance_summary: CareerFinanceEntitySummary | null;
  peak_annual_earnings: number | null;
  avg_annual_earnings: number | null;
  earnings_years_count: number;
  age_at_start: number | null;
}

export interface CareerEarningYear {
  year: number;
  ss_earnings: number | null;
  medicare_earnings: number | null;
  w2_wages: number | null;
  k1_income: number | null;
  agi: number | null;
  effective_earnings: number;
  primary_source: string;
  employers: string[];
  sources: string[];
  item_ids: string[];
}

export interface CareerTaxDoc {
  item_id: string;
  title: string;
  primary_date: string | null;
  tax_year: number | null;
  doc_type: string;
  source_platform: string;
  rel_path: string;
}

export interface CareerCredential {
  id: number;
  item_id: string;
  kind: string;
  title: string;
  organization: string;
  person_name: string;
  issued_date: string;
  end_date: string;
  url: string;
  description: string;
  source_platform: string;
}

export interface CareerOverviewResponse {
  scope: string;
  kpis: {
    company_count: number;
    total_companies: number;
    employee_companies: number;
    partner_companies: number;
    min_year: number | null;
    max_year: number | null;
    career_span_years: number;
    peak_earnings: number | null;
    peak_earnings_year: number | null;
    latest_earnings: number | null;
    latest_earnings_year: number | null;
    cumulative_earnings: number;
    earnings_years_count: number;
    business_cards_count: number;
    work_photos_count: number;
    career_items_count: number;
  };
  companies: CareerCompanyChapter[];
  all_companies_count: number;
  partner_ventures: CareerCompanyChapter[];
  finance_entities: CareerFinanceEntitySummary[];
  earnings_yearly: CareerEarningYear[];
  tax_documents: CareerTaxDoc[];
  business_cards: CareerBusinessCard[];
  work_photos: {
    item_id: string;
    title: string;
    primary_date: string | null;
    year: number | null;
    rel_path: string;
  }[];
  slide_decks: { item_id?: string; id?: string; title: string; primary_date: string | null; content_type: string; rel_path: string }[];
  conference_badges: { item_id?: string; id?: string; title: string; primary_date: string | null; content_type: string; rel_path: string }[];
  press_clippings: { item_id?: string; id?: string; title: string; primary_date: string | null; content_type: string; rel_path: string }[];
  credentials: {
    education: CareerCredential[];
    certification: CareerCredential[];
    honor: CareerCredential[];
    skill: CareerCredential[];
    recommendation: CareerCredential[];
  };
  colleagues: { id: string; display_name: string; mention_count: number }[];
}

export const api = {
  getSystemStatus: () => apiFetch<SystemStatus>('/api/system/status'),
  getUserGuide: () => apiFetch<UserGuideResponse>('/api/docs/user-guide'),
  listFs: (path = '', folders_only = false) =>
    apiFetch<FsListing>(`/api/system/fs${buildQueryString({ path, folders_only })}`),
  browsePath: (mode: 'folder' | 'file', initial_dir?: string, title?: string) =>
    apiFetch<{ path: string | null; cancelled: boolean }>('/api/system/browse', {
      method: 'POST',
      body: JSON.stringify({ mode, initial_dir: initial_dir || null, title: title || null }),
    }),

  // Sources & Jobs
  listSources: () => apiFetch<SourceRecord[]>('/api/sources'),
  getWatcherStatus: () => apiFetch<WatcherStatus>('/api/sources/watcher-status'),
  previewFolder: (root_path: string) =>
    apiFetch<FolderPreview>('/api/sources/preview', {
      method: 'POST',
      body: JSON.stringify({ root_path }),
    }),
  createSource: (payload: {
    name: string;
    root_path: string;
    default_domain: string | null;
    folder_domain_map: Record<string, string>;
    default_tags: string[];
    auto_scan?: boolean;
    watch_enabled?: boolean;
    delete_policy?: 'auto_delete' | 'keep_missing';
    tag_import_policy?: 'auto_clean' | 'stage_review' | 'known_only' | 'ignore_all';
    include_drafts?: boolean;
  }) =>
    apiFetch<{ source: SourceRecord; job: JobRecord | null }>('/api/sources', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  previewWordPressMigration: (payload: {
    archive_root_path: string;
    legacy_source_id: string;
  }) =>
    apiFetch<WordPressMigrationPreview>('/api/sources/wordpress-archive/migration-preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  executeWordPressMigration: (payload: {
    archive_root_path: string;
    legacy_source_id: string;
    new_source_name?: string;
    retire_legacy_source?: boolean;
    include_drafts?: boolean;
  }) =>
    apiFetch<{
      new_source: SourceRecord;
      migrated_count: number;
      added_count: number;
      removed_parent_summaries: number;
      retired_legacy_source: boolean;
    }>('/api/sources/wordpress-archive/migrate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSource: (sourceId: string, payload: Partial<SourceRecord>) =>
    apiFetch<SourceRecord>(`/api/sources/${sourceId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteSource: (sourceId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/sources/${sourceId}`, { method: 'DELETE' }),
  scanSource: (sourceId: string) =>
    apiFetch<JobRecord>(`/api/sources/${sourceId}/scan`, { method: 'POST' }),
  uploadFiles: (files: FileList | File[]) => {
    const form = new FormData();
    Array.from(files).forEach((f) => form.append('files', f));
    return apiFetch<{ source: SourceRecord; job: JobRecord; uploaded_files: number }>('/api/uploads', {
      method: 'POST',
      body: form,
    });
  },
  listJobs: (limit = 30) => apiFetch<JobRecord[]>(`/api/jobs?limit=${limit}`),
  cancelJob: (jobId: string) => apiFetch<JobRecord>(`/api/jobs/${jobId}/cancel`, { method: 'POST' }),

  // Items & Search
  searchItems: (params: Record<string, string | number | boolean | undefined | null>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        qs.set(k, String(v));
      }
    });
    return apiFetch<SearchItemsResponse>(`/api/items?${qs.toString()}`);
  },
  getFacets: () => apiFetch<FacetsResponse>('/api/items/facets'),
  getFilteredFacets: (params: Record<string, string | number | boolean | undefined | null> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        qs.set(k, String(v));
      }
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<FacetsResponse>(`/api/items/facets${suffix}`);
  },
  getItemsHistogram: (params: Record<string, string | number | boolean | undefined | null> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        qs.set(k, String(v));
      }
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<ItemsHistogramResponse>(`/api/items/histogram${suffix}`);
  },
  listPeople: (params: Record<string, string | number | boolean | undefined | null> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        qs.set(k, String(v));
      }
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<ListPeopleResponse>(`/api/items/people${suffix}`);
  },
  getItem: (
    itemId: string,
    opts?: {
      chunk_offset?: number;
      chunk_limit?: number;
      around_chunk_id?: number | null;
      q?: string | null;
      child_offset?: number;
      child_limit?: number;
    },
  ) => {
    const qs = new URLSearchParams();
    if (opts) {
      Object.entries(opts).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          qs.set(k, String(v));
        }
      });
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<ItemDetail>(`/api/items/${itemId}${suffix}`);
  },
  getItemChunks: (
    itemId: string,
    opts: { offset?: number; limit?: number; around_chunk_id?: number | null; q?: string | null } = {},
  ) => {
    const qs = new URLSearchParams();
    Object.entries(opts).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{
      item_id: string;
      total: number;
      offset: number;
      limit: number;
      has_prev: boolean;
      has_more: boolean;
      matched_chunk_id: number | null;
      matched_chunk_index: number | null;
      chunks: ItemDetail['chunks'];
    }>(`/api/items/${itemId}/chunks${suffix}`);
  },
  getItemChildren: (itemId: string, opts: { offset?: number; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(opts).forEach(([k, v]) => {
      if (v !== undefined && v !== null) qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{
      item_id: string;
      total: number;
      offset: number;
      limit: number;
      has_more: boolean;
      children: ItemDetail['children'];
    }>(`/api/items/${itemId}/children${suffix}`);
  },
  patchItem: (
    itemId: string,
    payload: {
      domain?: string;
      privacy_label?: string;
      user_notes?: string;
      manual_tags?: { tag_type: string; value: string }[];
      manual_dates?: { date_value: string; date_type: string }[];
      manual_locations?: Record<string, unknown>[];
    },
  ) =>
    apiFetch<ItemDetail>(`/api/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  bulkTriage: (payload: {
    item_ids: string[];
    domain?: string | null;
    privacy_label?: string | null;
    add_tags?: { tag_type: string; value: string }[];
    remove_tags?: string[];
  }) =>
    apiFetch<{ updated: number }>('/api/items/bulk-triage', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  rescanItem: (itemId: string) =>
    apiFetch<{ status: 'updated' | 'deleted' | 'missing' | 'offline'; item?: ItemDetail | null; item_id?: string }>(
      `/api/items/${itemId}/rescan`,
      { method: 'POST' },
    ),
  deleteItem: (itemId: string) =>
    apiFetch<{ deleted: boolean; item_id: string; children_deleted: number; thumbnails_removed: number }>(
      `/api/items/${itemId}`,
      { method: 'DELETE' },
    ),
  purgeMissingItems: (payload: { item_ids?: string[] | null; source_id?: string | null } = {}) =>
    apiFetch<{ deleted: number; children_deleted: number; thumbnails_removed: number }>('/api/items/purge-missing', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Rules
  listRules: () => apiFetch<ClassificationRule[]>('/api/rules'),
  createRule: (payload: {
    name: string;
    priority: number;
    enabled: boolean;
    conditions: Record<string, unknown>;
    actions: Record<string, unknown>;
  }) =>
    apiFetch<ClassificationRule>('/api/rules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateRule: (ruleId: string, payload: Partial<ClassificationRule>) =>
    apiFetch<ClassificationRule>(`/api/rules/${ruleId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteRule: (ruleId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/rules/${ruleId}`, { method: 'DELETE' }),
  previewAdhocRule: (
    conditions: Record<string, unknown>,
    actions?: Record<string, unknown>,
    respect_manual = true,
  ) =>
    apiFetch<RulePreviewResponse>('/api/rules/preview', {
      method: 'POST',
      body: JSON.stringify({ conditions, actions, respect_manual }),
    }),
  previewRule: (ruleId: string, respect_manual = true) =>
    apiFetch<RulePreviewResponse>(`/api/rules/${ruleId}/preview`, {
      method: 'POST',
      body: JSON.stringify({ respect_manual }),
    }),
  applyRule: (ruleId: string, respect_manual = true) =>
    apiFetch<{ matched: number; updated: number; skipped_manual_domain: number }>(`/api/rules/${ruleId}/apply`, {
      method: 'POST',
      body: JSON.stringify({ respect_manual }),
    }),
  applyAllRules: (respect_manual = true) =>
    apiFetch<{ rules_evaluated: number; total_updated: number }>('/api/rules/apply-all', {
      method: 'POST',
      body: JSON.stringify({ respect_manual }),
    }),

  // Profile
  getProfile: () => apiFetch<ProfileResponse>('/api/profile'),
  updateProfile: (payload: ProfileUpdatePayload) =>
    apiFetch<ProfileResponse>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  dismissProfileOnboarding: () =>
    apiFetch<ProfileResponse>('/api/profile/dismiss-onboarding', {
      method: 'POST',
    }),

  // Canonical People Directory
  getPeopleDirectory: (params: Record<string, string | number | undefined | null> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<PeopleDirectoryResponse>(`/api/people${suffix}`);
  },
  getPersonDetail: (personId: string) =>
    apiFetch<CanonicalPersonDetail>(`/api/people/${encodeURIComponent(personId)}`),
  createPerson: (payload: {
    display_name: string;
    preferred_name?: string;
    relationship?: string;
    birth_date?: string | null;
    notes?: string;
    identities?: Array<{ identifier_type: string; value: string; source_platform?: string }>;
  }) =>
    apiFetch<CanonicalPersonDetail>('/api/people', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePerson: (
    personId: string,
    payload: {
      display_name?: string;
      preferred_name?: string;
      relationship?: string;
      birth_date?: string | null;
      notes?: string;
      status?: string;
    },
  ) =>
    apiFetch<CanonicalPersonDetail>(`/api/people/${encodeURIComponent(personId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  addPersonIdentity: (
    personId: string,
    payload: { identifier_type: string; value: string; source_platform?: string },
  ) =>
    apiFetch<CanonicalPersonDetail>(`/api/people/${encodeURIComponent(personId)}/identities`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removePersonIdentity: (personId: string, identityId: number) =>
    apiFetch<CanonicalPersonDetail>(
      `/api/people/${encodeURIComponent(personId)}/identities/${identityId}`,
      { method: 'DELETE' },
    ),
  splitPersonIdentity: (personId: string, identityId: number, newDisplayName?: string) =>
    apiFetch<{
      source_person: CanonicalPersonDetail;
      new_person: CanonicalPersonDetail;
      links_moved: number;
    }>(`/api/people/${encodeURIComponent(personId)}/identities/${identityId}/split`, {
      method: 'POST',
      body: JSON.stringify({ new_display_name: newDisplayName || null }),
    }),
  mergePeople: (
    source_person_ids: string[],
    target_person_id?: string | null,
    new_display_name?: string | null,
  ) =>
    apiFetch<{
      target_person: CanonicalPersonDetail;
      merged_count: number;
      identities_moved: number;
      links_moved: number;
    }>('/api/people/merge', {
      method: 'POST',
      body: JSON.stringify({
        source_person_ids,
        target_person_id: target_person_id || null,
        new_display_name: new_display_name || null,
      }),
    }),
  dismissDuplicatePair: (person_a_id: string, person_b_id: string) =>
    apiFetch<{ dismissed: boolean }>('/api/people/duplicates/dismiss', {
      method: 'POST',
      body: JSON.stringify({ person_a_id, person_b_id }),
    }),
  bulkPersonStatus: (person_ids: string[], status: 'active' | 'unreviewed' | 'ignored') =>
    apiFetch<{ updated: number }>('/api/people/bulk-status', {
      method: 'POST',
      body: JSON.stringify({ person_ids, status }),
    }),
  convertPeopleToConcepts: (
    person_ids: string[],
    concept_kind: 'organization' | 'topic' | 'event' | 'place' | 'category' = 'organization',
    pref_label?: string,
  ) =>
    apiFetch<{
      converted_count: number;
      concepts_created: number;
      links_transferred: number;
      concepts: Array<{ id: string; pref_label: string; concept_kind: string }>;
    }>('/api/people/convert-to-concepts', {
      method: 'POST',
      body: JSON.stringify({
        person_ids,
        concept_kind,
        pref_label: pref_label || null,
      }),
    }),
  getPeopleDuplicates: (limit = 25) =>
    apiFetch<{ suggestions: PersonDuplicateSuggestion[]; total: number }>(
      `/api/people/duplicates?limit=${limit}`,
    ),
  syncPeople: () =>
    apiFetch<{ processed_tags: number; people_created: number; links_created: number }>(
      '/api/people/sync',
      { method: 'POST' },
    ),

  // Genealogy & DNA Heritage
  getGenealogyOverview: (params?: { photo_mode?: 'recent' | 'random'; photo_seed?: number; today?: string }) => {
    const qs = new URLSearchParams();
    if (params?.photo_mode) qs.set('photo_mode', params.photo_mode);
    if (params?.photo_seed !== undefined) qs.set('photo_seed', String(params.photo_seed));
    if (params?.today) qs.set('today', params.today);
    const suffix = qs.toString();
    return apiFetch<GenealogyOverviewResponse>(`/api/genealogy/overview${suffix ? `?${suffix}` : ''}`);
  },
  getGenealogyTree: (itemId?: string) =>
    apiFetch<GenealogyTreeResponse>(
      itemId ? `/api/genealogy/tree?item_id=${encodeURIComponent(itemId)}` : '/api/genealogy/tree',
    ),
  getGenealogyPlaces: () => apiFetch<GenealogyPlacesResponse>('/api/genealogy/places'),
  getGenealogyMilestones: () => apiFetch<GenealogyMilestonesResponse>('/api/genealogy/milestones'),
  getGenealogyHeritage: () => apiFetch<GenealogyHeritageResponse>('/api/genealogy/heritage'),
  getFinanceOverview: (scope = 'all') =>
    apiFetch<FinanceOverviewResponse>(`/api/finance/overview${buildQueryString({ scope })}`),
  getCareerOverview: (scope = 'all') =>
    apiFetch<CareerOverviewResponse>(`/api/career/overview${buildQueryString({ scope })}`),
  updateCareerCompanyLink: (payload: {
    normalized_company: string;
    display_company?: string;
    employment_type?: string;
    equity_pct?: string;
    entity_type?: string;
    finance_business_entity?: string;
    notes?: string;
  }) =>
    apiFetch<Record<string, unknown>>('/api/career/company-link', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getFinanceSpending: (params?: {
    scope?: string;
    year?: number | null;
    exclude_transfers?: boolean;
    excluded_categories?: string;
    account_type?: string;
  }) => apiFetch<FinanceSpendingResponse>(`/api/finance/spending${buildQueryString(params)}`),
  getFinanceInvesting: (params?: { q?: string; kind?: string; account?: string; year?: number | null }) =>
    apiFetch<FinanceInvestingResponse>(`/api/finance/investing${buildQueryString(params)}`),
  getFinanceLedger: (params?: {
    scope?: string;
    flow?: string;
    account_type?: string;
    account_name?: string;
    category?: string;
    year?: number | null;
    date_from?: string;
    date_to?: string;
    q?: string;
    hide_transfers?: boolean;
    sort?: string;
    limit?: number;
    offset?: number;
  }) => apiFetch<FinanceLedgerResponse>(`/api/finance/ledger${buildQueryString(params)}`),
  getHealthOverview: (year?: number | null) =>
    apiFetch<HealthOverviewResponse>(`/api/health/overview${buildQueryString({ year })}`),
  getHealthWorkouts: (params?: { year?: number | null; activity_type?: string; q?: string; limit?: number; offset?: number }) =>
    apiFetch<HealthWorkoutsResponse>(`/api/health/workouts${buildQueryString(params)}`),
  getHealthClinical: (params?: { record_type?: string; q?: string; provider?: string; abnormal_only?: boolean; year?: number | null; limit?: number; offset?: number }) =>
    apiFetch<HealthClinicalResponse>(`/api/health/clinical${buildQueryString(params)}`),
  getHealthDayVitals: (date_day: string) =>
    apiFetch<HealthDayVitalsResponse>(`/api/health/day${buildQueryString({ date_day })}`),
  linkGenealogyIndividual: (individualId: string, personId: string | null) =>
    apiFetch<GenealogyIndividual>(`/api/genealogy/individuals/${encodeURIComponent(individualId)}/link`, {
      method: 'PATCH',
      body: JSON.stringify({ person_id: personId }),
    }),

  // Taxonomy: 2-Level Life Domains & SKOS-Lite Controlled Vocabulary
  getDomainsTree: () => apiFetch<LifeDomainsTreeResponse>('/api/taxonomy/domains'),
  createDomainNode: (payload: { name: string; parent_id?: string | null }) =>
    apiFetch<LifeDomainsTreeResponse>('/api/taxonomy/domains', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDomainNode: (domainId: string, payload: { name?: string; parent_id?: string | null }) =>
    apiFetch<LifeDomainsTreeResponse>(`/api/taxonomy/domains/${encodeURIComponent(domainId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteDomainNode: (domainId: string, reassignTo = 'Unclassified') =>
    apiFetch<LifeDomainsTreeResponse>(
      `/api/taxonomy/domains/${encodeURIComponent(domainId)}?reassign_to=${encodeURIComponent(reassignTo)}`,
      { method: 'DELETE' },
    ),
  adoptLifePillars: () =>
    apiFetch<LifeDomainsTreeResponse>('/api/taxonomy/domains/life-pillars', {
      method: 'POST',
    }),
  getConcepts: (params: Record<string, string | number | undefined | null> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<VocabularyListResponse>(`/api/taxonomy/concepts${suffix}`);
  },
  getConceptsTree: (params: Record<string, string | undefined | null> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ tree: VocabularyTreeNode[]; total_nodes: number }>(
      `/api/taxonomy/concepts/tree${suffix}`,
    );
  },
  getConceptDetail: (conceptId: string) =>
    apiFetch<VocabularyConceptDetail>(`/api/taxonomy/concepts/${encodeURIComponent(conceptId)}`),
  getPeopleMatchingConcepts: () =>
    apiFetch<{
      matches: Array<{
        id: string;
        pref_label: string;
        status: string;
        item_count: number;
        matched_person: string;
      }>;
      total: number;
    }>('/api/taxonomy/concepts/people-matches'),
  ignorePeopleMatchingConcepts: () =>
    apiFetch<{ ignored_count: number; sample_labels: string[] }>(
      '/api/taxonomy/concepts/ignore-people-matches',
      { method: 'POST' },
    ),
  convertConceptsToPeople: (concept_ids: string[]) =>
    apiFetch<{
      converted_count: number;
      people_created: number;
      links_transferred: number;
      people: Array<{ id: string; display_name: string }>;
    }>('/api/taxonomy/concepts/convert-to-people', {
      method: 'POST',
      body: JSON.stringify({ concept_ids }),
    }),
  createConcept: (payload: {
    pref_label: string;
    concept_kind?: string;
    parent_id?: string | null;
    status?: string;
    aliases?: string[];
  }) =>
    apiFetch<{ id: string; pref_label: string; status: string }>('/api/taxonomy/concepts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateConcept: (
    conceptId: string,
    payload: {
      pref_label?: string;
      concept_kind?: string;
      parent_id?: string | null;
      status?: string;
    },
  ) =>
    apiFetch<{ id: string; pref_label: string; status: string; parent_id: string | null }>(
      `/api/taxonomy/concepts/${encodeURIComponent(conceptId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  bulkConceptStatus: (concept_ids: string[], status: 'canonical' | 'unreviewed' | 'ignored') =>
    apiFetch<{ updated: number }>('/api/taxonomy/concepts/bulk-status', {
      method: 'POST',
      body: JSON.stringify({ concept_ids, status }),
    }),
  bulkConceptParent: (payload: {
    concept_ids: string[];
    parent_id?: string | null;
    new_parent_label?: string | null;
    also_approve?: boolean;
  }) =>
    apiFetch<{ updated: number; parent_id: string | null; parent_label: string | null }>(
      '/api/taxonomy/concepts/bulk-parent',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  mergeConcepts: (source_ids: string[], target_id: string) =>
    apiFetch<{
      target_id: string;
      target_label: string;
      merged_count: number;
      aliases_moved: number;
      links_moved: number;
    }>('/api/taxonomy/concepts/merge', {
      method: 'POST',
      body: JSON.stringify({ source_ids, target_id }),
    }),
  addConceptAlias: (conceptId: string, value: string) =>
    apiFetch<{ concept_id: string; value: string }>(
      `/api/taxonomy/concepts/${encodeURIComponent(conceptId)}/aliases`,
      { method: 'POST', body: JSON.stringify({ value }) },
    ),
  removeConceptAlias: (conceptId: string, aliasId: number) =>
    apiFetch<{ removed: boolean }>(
      `/api/taxonomy/concepts/${encodeURIComponent(conceptId)}/aliases/${aliasId}`,
      { method: 'DELETE' },
    ),
  syncConcepts: () =>
    apiFetch<{ processed_tags: number; concepts_created: number; links_created: number }>(
      '/api/taxonomy/concepts/sync',
      { method: 'POST' },
    ),

  // Settings & Storage
  getSettings: () => apiFetch<SettingsResponse>('/api/settings'),
  updateSettings: (payload: Partial<SettingsResponse['settings']>) =>
    apiFetch<SettingsResponse>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  replaceDomains: (domains: string[]) =>
    apiFetch<{ domains: string[] }>('/api/settings/domains', {
      method: 'PUT',
      body: JSON.stringify({ domains }),
    }),
  renameDomain: (old_name: string, new_name: string) =>
    apiFetch<{
      domains: string[];
      items_updated: number;
      sources_updated: number;
      rules_updated: number;
    }>('/api/settings/domains/rename', {
      method: 'POST',
      body: JSON.stringify({ old_name, new_name }),
    }),
  resetDomains: () =>
    apiFetch<{ domains: string[] }>('/api/settings/domains/reset', {
      method: 'POST',
    }),
  getTags: (params?: { q?: string; tag_type?: string; sort?: 'count_desc' | 'alpha_asc'; offset?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.tag_type) qs.set('tag_type', params.tag_type);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<TagsOverview>(`/api/settings/tags${suffix}`);
  },
  replaceManagedTags: (tags: { tag_type: string; value: string }[]) =>
    apiFetch<TagsOverview>('/api/settings/tags', {
      method: 'PUT',
      body: JSON.stringify({ tags }),
    }),
  renameTag: (payload: { old_value: string; new_value: string; tag_type?: string | null; new_tag_type?: string | null }) =>
    apiFetch<TagsOverview & { items_updated: number; sources_updated: number; rules_updated: number }>(
      '/api/settings/tags/rename',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  deleteTag: (payload: { value: string; tag_type?: string | null; remove_from_items?: boolean }) =>
    apiFetch<TagsOverview & { items_updated: number }>('/api/settings/tags/delete', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  bulkMergeTags: (payload: {
    source_tags: { tag_type: string; value: string }[];
    target_value: string;
    target_tag_type: string;
  }) =>
    apiFetch<{ target_value: string; merged_count: number; items_updated: number }>('/api/settings/tags/bulk-merge', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  bulkDeleteTags: (payload: { tags: { tag_type: string; value: string }[]; remove_from_items: boolean }) =>
    apiFetch<{ deleted_count: number; items_updated: number }>('/api/settings/tags/bulk-delete', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getStorage: () => apiFetch<{ storage: StorageInfo; migrations: string[] }>('/api/storage'),
  getDemoArchiveStatus: () =>
    apiFetch<{
      is_demo_active: boolean;
      demo_dir: string;
      saved_user_dir: string | null;
      demo_ready: boolean;
      persona_name: string;
    }>('/api/storage/demo-status'),
  activateDemoArchive: () =>
    apiFetch<{ is_demo_active: boolean; storage: StorageInfo; saved_user_dir: string | null }>(
      '/api/storage/demo/enter',
      { method: 'POST' },
    ),
  exitDemoArchive: () =>
    apiFetch<{ is_demo_active: boolean; storage: StorageInfo }>('/api/storage/demo/exit', {
      method: 'POST',
    }),

  // Phase 2 Analytics
  getAnalyticsOverview: (
    filters?: AnalyticsFilterParams & {
      include_self?: boolean;
      on_this_day?: string;
      otd_seed?: number;
      photo_mode?: 'recent' | 'random';
      photo_seed?: number;
    },
  ) =>
    apiFetch<AnalyticsOverviewResponse>(`/api/analytics/overview${buildQueryString(filters)}`),
  getAnalyticsTimeline: (params?: AnalyticsFilterParams & { granularity?: 'decade' | 'year' | 'month' }) =>
    apiFetch<AnalyticsTimelineResponse>(`/api/analytics/timeline${buildQueryString(params)}`),
  getAnalyticsTimelineFeed: (
    params?: AnalyticsFilterParams & {
      include_items?: boolean;
      include_locations?: boolean;
      include_health?: boolean;
      include_finance?: boolean;
      include_family?: boolean;
      sort?: 'asc' | 'desc';
      limit?: number;
    },
  ) =>
    apiFetch<AnalyticsTimelineFeedResponse>(`/api/analytics/timeline/feed${buildQueryString(params)}`),
  getAnalyticsTimelineActivity: (params?: AnalyticsFilterParams & { year?: number }) =>
    apiFetch<AnalyticsTimelineActivityResponse>(`/api/analytics/timeline/activity${buildQueryString(params)}`),
  getAnalyticsTimelineYearReview: (params: AnalyticsFilterParams & { year: number }) =>
    apiFetch<AnalyticsTimelineYearReviewResponse>(`/api/analytics/timeline/year-review${buildQueryString(params)}`),
  getAnalyticsTimelineGapExplain: (params: AnalyticsFilterParams & { year: number }) =>
    apiFetch<TimelineGapExplainResponse>(`/api/analytics/timeline/gap-explain${buildQueryString(params)}`),
  getAnalyticsTimelineOnThisDay: (
    params?: AnalyticsFilterParams & { month_day?: string; limit_per_year?: number },
  ) =>
    apiFetch<AnalyticsTimelineOnThisDayResponse>(
      `/api/analytics/timeline/on-this-day${buildQueryString(params)}`,
    ),
  getAnalyticsMapFacets: () =>
    apiFetch<AnalyticsMapFacetsResponse>('/api/analytics/map/facets'),
  getAnalyticsMap: (filters?: AnalyticsFilterParams) =>
    apiFetch<AnalyticsMapResponse>(`/api/analytics/map${buildQueryString(filters)}`),
  getAnalyticsMapDetail: (
    params?: AnalyticsFilterParams & { include_tracks?: boolean; max_events?: number; max_track_points?: number },
  ) => apiFetch<AnalyticsMapDetailResponse>(`/api/analytics/map/detail${buildQueryString(params)}`),
  getAnalyticsMapTrips: (params?: { year?: number; category?: string; min_distance_km?: number }) =>
    apiFetch<AnalyticsMapTripsResponse>(`/api/analytics/map/trips${buildQueryString(params)}`),
  getAnalyticsMapTripDossier: (params: {
    date_from: string;
    date_to: string;
    title?: string;
    places?: string;
  }) =>
    apiFetch<MapTripDossierResponse>(`/api/analytics/map/trip-dossier${buildQueryString(params)}`),
  getWorldGeoJson: () => apiFetch<GeoJSON.FeatureCollection>('/api/analytics/world-geojson'),
  getAnalyticsDomains: (filters?: AnalyticsFilterParams & { metric?: DomainMetric }) =>
    apiFetch<AnalyticsDomainsResponse>(`/api/analytics/domains${buildQueryString(filters)}`),
  getAnalyticsHealth: (filters?: AnalyticsFilterParams) =>
    apiFetch<AnalyticsHealthResponse>(`/api/analytics/health${buildQueryString(filters)}`),
  getAnalyticsMentions: (
    params?: AnalyticsFilterParams & { include_self?: boolean; canonical_only?: boolean; limit?: number },
  ) => apiFetch<AnalyticsMentionsResponse>(`/api/analytics/mentions${buildQueryString(params)}`),
  setupStorage: (target_dir: string) =>
    apiFetch<{ storage: StorageInfo }>('/api/storage/setup', {
      method: 'POST',
      body: JSON.stringify({ target_dir }),
    }),
  switchStorage: (target_dir: string) =>
    apiFetch<{ storage: StorageInfo; migrations: string[] }>('/api/storage/switch', {
      method: 'POST',
      body: JSON.stringify({ target_dir }),
    }),
  migrateStorage: (target_dir: string) =>
    apiFetch<{
      storage: StorageInfo;
      migration: {
        source_dir: string;
        target_dir: string;
        files_verified: number;
        total_bytes: number;
        db_sha256: string | null;
        old_copy_retained: boolean;
      };
    }>('/api/storage/migrate', {
      method: 'POST',
      body: JSON.stringify({ target_dir }),
    }),

  // Phase 3: Embeddings, LLM, Chat, AI Triage, MCP
  getEmbeddingsStatus: () => apiFetch<EmbeddingStatus>('/api/embeddings/status'),
  saveEmbeddingsConfig: (payload: Partial<EmbeddingStatus['config']>) =>
    apiFetch<EmbeddingStatus>('/api/embeddings/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  runEmbeddings: (force_rebuild = false) =>
    apiFetch<JobRecord>('/api/embeddings/run', {
      method: 'POST',
      body: JSON.stringify({ force_rebuild }),
    }),
  getLLMConfig: () => apiFetch<LLMConfig>('/api/llm/config'),
  saveLLMConfig: (payload: Partial<LLMConfig> & { api_key?: string | null }) =>
    apiFetch<LLMConfig>('/api/llm/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testLLMConnection: () =>
    apiFetch<{ ok: boolean; locality: string; base_url: string; models: string[]; message: string }>('/api/llm/test', {
      method: 'POST',
    }),
  getMCPInfo: () => apiFetch<MCPInfo>('/api/mcp/info'),
  listChatSessions: () => apiFetch<ChatSessionSummary[]>('/api/chat/sessions'),
  getChatSession: (sessionId: string) => apiFetch<ChatSessionDetail>(`/api/chat/sessions/${sessionId}`),
  renameChatSession: (sessionId: string, title: string) =>
    apiFetch<ChatSessionDetail>(`/api/chat/sessions/${sessionId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),
  deleteChatSession: (sessionId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/chat/sessions/${sessionId}`, { method: 'DELETE' }),
  listAISuggestions: (status: 'pending' | 'approved' | 'rejected' | 'all' = 'pending') =>
    apiFetch<AISuggestionRecord[]>(`/api/ai-triage/suggestions?status=${status}`),
  generateAISuggestions: (limit = 10) =>
    apiFetch<{ candidates_evaluated: number; suggestions_created: number; failed: number }>('/api/ai-triage/generate', {
      method: 'POST',
      body: JSON.stringify({ limit }),
    }),
  approveAISuggestions: (suggestion_ids: string[]) =>
    apiFetch<{ approved: number; skipped_manual: number }>('/api/ai-triage/approve', {
      method: 'POST',
      body: JSON.stringify({ suggestion_ids }),
    }),
  rejectAISuggestions: (suggestion_ids: string[]) =>
    apiFetch<{ rejected: number }>('/api/ai-triage/reject', {
      method: 'POST',
      body: JSON.stringify({ suggestion_ids }),
    }),
  // Phase 4: LAN Auth, Enrichment (Whisper / OCR) & Exports
  getAuthStatus: () => apiFetch<AuthStatus>('/api/auth/status'),
  lanLogin: (token: string) =>
    apiFetch<AuthStatus>('/api/auth/login', { method: 'POST', body: JSON.stringify({ token }) }),
  lanLogout: () => apiFetch<{ authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),
  getEnrichmentStatus: () => apiFetch<EnrichmentStatus>('/api/enrichment/status'),
  saveEnrichmentConfig: (patch: Partial<EnrichmentConfig>) =>
    apiFetch<EnrichmentStatus>('/api/enrichment/config', { method: 'PUT', body: JSON.stringify(patch) }),
  runTranscription: (opts?: { item_ids?: string[]; limit?: number }) =>
    apiFetch<JobRecord>('/api/enrichment/transcribe', { method: 'POST', body: JSON.stringify(opts || {}) }),
  runOcr: (opts?: { item_ids?: string[]; limit?: number; target?: 'pdfs' | 'images' | 'all' }) =>
    apiFetch<JobRecord>('/api/enrichment/ocr', { method: 'POST', body: JSON.stringify(opts || {}) }),
  listLLMProviders: () => apiFetch<LLMProvidersResponse>('/api/llm/providers'),
  createLLMProvider: (payload: {
    display_name: string;
    provider: SavedLLMProvider['provider'];
    base_url: string;
    model?: string;
    api_key?: string;
    allow_lan?: boolean;
    allow_cloud?: boolean;
    enable_tool_calling?: boolean;
    temperature?: number;
    set_active?: boolean;
  }) => apiFetch<SavedLLMProvider>('/api/llm/providers', { method: 'POST', body: JSON.stringify(payload) }),
  updateLLMProvider: (
    providerId: string,
    patch: Partial<{
      display_name: string;
      provider: SavedLLMProvider['provider'];
      base_url: string;
      model: string;
      api_key: string;
      allow_lan: boolean;
      allow_cloud: boolean;
      enable_tool_calling: boolean;
      temperature: number;
    }>,
  ) => apiFetch<SavedLLMProvider>(`/api/llm/providers/${providerId}`, { method: 'PUT', body: JSON.stringify(patch) }),
  deleteLLMProvider: (providerId: string) =>
    apiFetch<{ deleted: boolean; provider_id: string }>(`/api/llm/providers/${providerId}`, { method: 'DELETE' }),
  activateLLMProvider: (providerId: string, model?: string) =>
    apiFetch<LLMConfig>(`/api/llm/providers/${providerId}/activate`, {
      method: 'POST',
      body: JSON.stringify(model !== undefined ? { model } : {}),
    }),
  probeLLMProviderModels: (providerId: string) =>
    apiFetch<ProviderModelsProbe>(`/api/llm/providers/${providerId}/models`),
  cancelEnrichmentJob: (jobId: string) =>
    apiFetch<JobRecord>(`/api/enrichment/cancel/${jobId}`, { method: 'POST' }),
  exportObsidian: (payload: {
    target_dir: string;
    domain?: string | null;
    year_from?: number | null;
    year_to?: number | null;
    include_restricted?: boolean;
    include_chunks?: boolean;
    limit?: number;
  }) => apiFetch<ObsidianExportResult>('/api/export/obsidian', { method: 'POST', body: JSON.stringify(payload) }),
  portableJsonExportUrl: (params?: {
    domain?: string;
    year_from?: number;
    year_to?: number;
    include_restricted?: boolean;
    include_chunks?: boolean;
  }) => `/api/export/json${buildQueryString(params)}`,
};

export async function streamChatMessage(
  payload: {
    message: string;
    session_id?: string | null;
    filters?: Record<string, unknown>;
    provider_id?: string | null;
    model?: string | null;
  },
  handlers: {
    onSession?: (data: { session_id: string; title: string }) => void;
    onToolCall?: (data: ChatToolCallRecord) => void;
    onRetrieval?: (data: { mode: string; sources: ChatCitation[] }) => void;
    onReasoning?: (delta: string) => void;
    onChunk?: (delta: string) => void;
    onCitations?: (data: { citations: ChatCitation[]; warning: string }) => void;
    onDone?: (data: { finish_reason: string; message_id: string }) => void;
    onError?: (detail: string) => void;
  },
  signal?: AbortSignal,
): Promise<void> {
  if (IS_DEMO_MODE) {
    const { demoStreamChatMessage } = await import('./demoClient');
    return demoStreamChatMessage(payload, handlers, signal);
  }
  const resp = await fetch('/api/chat/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-LifeScribe-Request': '1',
    },
    body: JSON.stringify(payload),
    signal,
  });
  if (!resp.ok || !resp.body) {
    let detail = `Chat request failed (${resp.status})`;
    try {
      const err = await resp.json();
      if (err?.detail) detail = String(err.detail);
    } catch {
      // ignore
    }
    handlers.onError?.(detail);
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchBlock = (block: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(dataLines.join('\n'));
    } catch {
      return;
    }
    if (eventName === 'session') handlers.onSession?.(parsed as { session_id: string; title: string });
    else if (eventName === 'tool_call')
      handlers.onToolCall?.(
        parsed as { step: number; tool: string; arguments: Record<string, unknown>; sources_added: number },
      );
    else if (eventName === 'retrieval') handlers.onRetrieval?.(parsed as { mode: string; sources: ChatCitation[] });
    else if (eventName === 'reasoning') handlers.onReasoning?.(String(parsed.delta || ''));
    else if (eventName === 'chunk') handlers.onChunk?.(String(parsed.delta || ''));
    else if (eventName === 'citations')
      handlers.onCitations?.(parsed as { citations: ChatCitation[]; warning: string });
    else if (eventName === 'done') handlers.onDone?.(parsed as { finish_reason: string; message_id: string });
    else if (eventName === 'error') handlers.onError?.(String(parsed.detail || 'Stream error'));
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() || '';
    for (const part of parts) {
      if (part.trim()) dispatchBlock(part);
    }
  }
  if (buffer.trim()) dispatchBlock(buffer);
}

function buildQueryString(params?: object): string {
  if (!params) return '';
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  });
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export function buildExplorerUrl(params: Record<string, string | number | boolean | undefined | null>): string {
  return `/reader${buildQueryString(params)}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val < 10 && idx > 0 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '';
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}
