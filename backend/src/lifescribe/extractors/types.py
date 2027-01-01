"""Shared extractor dataclasses and base interface."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


@dataclass
class ExtractedChunk:
    locator: str
    text: str
    start_time_sec: float | None = None
    end_time_sec: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "locator": self.locator,
            "text": self.text,
            "start_time_sec": self.start_time_sec,
            "end_time_sec": self.end_time_sec,
        }


@dataclass
class ExtractedDate:
    date_value: str
    date_type: str = "document_date"  # 'captured' | 'published' | 'created' | 'document_date' | 'trip_start' | 'trip_end'
    source: str = "document"  # 'exif' | 'xmp' | 'document' | 'export' | 'manual'

    def to_dict(self) -> dict[str, Any]:
        return {
            "date_value": self.date_value,
            "date_type": self.date_type,
            "source": self.source,
        }


@dataclass
class ExtractedLocation:
    latitude: float | None = None
    longitude: float | None = None
    country: str | None = None
    region: str | None = None
    city: str | None = None
    place_label: str | None = None
    visited_at: str | None = None
    visited_end_at: str | None = None
    location_kind: str = "point"  # 'point' | 'visit' | 'activity' | 'memory' | 'manual'
    end_latitude: float | None = None
    end_longitude: float | None = None
    activity_type: str | None = None
    distance_meters: float | None = None
    metadata: dict[str, Any] = field(default_factory=dict)
    source: str = "exif_gps"  # 'exif_gps' | 'xmp_gps' | 'quicktime_gps' | 'google_timeline' | 'kml' | 'manual'
    verified: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "latitude": self.latitude,
            "longitude": self.longitude,
            "country": self.country,
            "region": self.region,
            "city": self.city,
            "place_label": self.place_label,
            "visited_at": self.visited_at,
            "visited_end_at": self.visited_end_at,
            "location_kind": self.location_kind,
            "end_latitude": self.end_latitude,
            "end_longitude": self.end_longitude,
            "activity_type": self.activity_type,
            "distance_meters": self.distance_meters,
            "metadata": self.metadata,
            "source": self.source,
            "verified": self.verified,
        }


@dataclass
class ExtractedTrackPoint:
    """A timestamped GPS breadcrumb along a travel track (Google Timeline, KML, GPX, etc.)."""

    latitude: float
    longitude: float
    recorded_at: str | None = None
    altitude: float | None = None
    track_index: int = 0
    source: str = "google_timeline"

    def to_dict(self) -> dict[str, Any]:
        return {
            "latitude": self.latitude,
            "longitude": self.longitude,
            "recorded_at": self.recorded_at,
            "altitude": self.altitude,
            "track_index": self.track_index,
            "source": self.source,
        }


@dataclass
class ExtractedTag:
    tag_type: str  # 'person' | 'place' | 'keyword' | 'topic' | 'category'
    value: str
    source: str  # 'xmp_mwg_face' | 'xmp_iptc' | 'exif' | 'export' | 'folder_rule' | 'custom_rule' | 'manual'
    verified: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "tag_type": self.tag_type,
            "value": self.value,
            "source": self.source,
            "verified": self.verified,
        }


@dataclass
class ExtractedFinancialTransaction:
    """A structured financial transaction emitted by Quicken/Mint/Simplifi/Schwab/Vanguard extractors."""

    tx_date: str  # YYYY-MM-DD
    amount: float
    account_name: str = ""
    account_type: str = "Checking"
    business_entity: str = ""
    payee: str = ""
    category: str = ""
    top_category: str = ""
    is_transfer: bool = False
    is_investment: bool = False
    symbol: str = ""
    security_name: str = ""
    trade_action: str = ""
    quantity: float | None = None
    unit_price: float | None = None
    fees: float | None = None
    memo: str = ""
    source_platform: str = ""

    def to_dict(self) -> dict[str, Any]:
        parts = self.tx_date.split("-")
        yr = int(parts[0]) if len(parts) >= 1 and parts[0].isdigit() else 0
        mo = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else 0
        return {
            "tx_date": self.tx_date,
            "tx_year": yr,
            "tx_month": mo,
            "account_name": self.account_name,
            "account_type": self.account_type,
            "business_entity": self.business_entity,
            "payee": self.payee,
            "category": self.category,
            "top_category": self.top_category or (self.category.split(":", 1)[0].strip() if self.category else ""),
            "amount": self.amount,
            "is_transfer": self.is_transfer,
            "is_investment": self.is_investment,
            "symbol": self.symbol,
            "security_name": self.security_name,
            "trade_action": self.trade_action,
            "quantity": self.quantity,
            "unit_price": self.unit_price,
            "fees": self.fees,
            "memo": self.memo,
            "source_platform": self.source_platform,
        }


@dataclass
class ExtractedHealthDailyMetric:
    """A daily rolled-up biometric/activity/sleep/body-comp record from health wearables or scales."""

    date_day: str  # YYYY-MM-DD
    source_platform: str = ""
    steps: int | None = None
    distance_m: float | None = None
    floors: float | None = None
    active_min_light: float | None = None
    active_min_moderate: float | None = None
    active_min_vigorous: float | None = None
    calories_total: float | None = None
    calories_active: float | None = None
    rhr_bpm: float | None = None
    hr_min: float | None = None
    hr_avg: float | None = None
    hr_max: float | None = None
    hrv_rmssd: float | None = None
    spo2_avg: float | None = None
    resp_rate: float | None = None
    temp_dev_c: float | None = None
    vo2max: float | None = None
    readiness_score: float | None = None
    sleep_score: float | None = None
    sleep_total_min: float | None = None
    sleep_deep_min: float | None = None
    sleep_rem_min: float | None = None
    sleep_light_min: float | None = None
    sleep_awake_min: float | None = None
    sleep_efficiency: float | None = None
    bedtime_start: str | None = None
    bedtime_end: str | None = None
    weight_kg: float | None = None
    body_fat_pct: float | None = None
    muscle_pct: float | None = None
    water_pct: float | None = None
    bone_pct: float | None = None
    bmi: float | None = None
    acwr_ratio: float | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        parts = self.date_day.split("-")
        yr = int(parts[0]) if len(parts) >= 1 and parts[0].isdigit() else 0
        mo = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else 0
        return {
            "date_day": self.date_day,
            "year": yr,
            "month": mo,
            "source_platform": self.source_platform,
            "steps": self.steps,
            "distance_m": self.distance_m,
            "floors": self.floors,
            "active_min_light": self.active_min_light,
            "active_min_moderate": self.active_min_moderate,
            "active_min_vigorous": self.active_min_vigorous,
            "calories_total": self.calories_total,
            "calories_active": self.calories_active,
            "rhr_bpm": self.rhr_bpm,
            "hr_min": self.hr_min,
            "hr_avg": self.hr_avg,
            "hr_max": self.hr_max,
            "hrv_rmssd": self.hrv_rmssd,
            "spo2_avg": self.spo2_avg,
            "resp_rate": self.resp_rate,
            "temp_dev_c": self.temp_dev_c,
            "vo2max": self.vo2max,
            "readiness_score": self.readiness_score,
            "sleep_score": self.sleep_score,
            "sleep_total_min": self.sleep_total_min,
            "sleep_deep_min": self.sleep_deep_min,
            "sleep_rem_min": self.sleep_rem_min,
            "sleep_light_min": self.sleep_light_min,
            "sleep_awake_min": self.sleep_awake_min,
            "sleep_efficiency": self.sleep_efficiency,
            "bedtime_start": self.bedtime_start,
            "bedtime_end": self.bedtime_end,
            "weight_kg": self.weight_kg,
            "body_fat_pct": self.body_fat_pct,
            "muscle_pct": self.muscle_pct,
            "water_pct": self.water_pct,
            "bone_pct": self.bone_pct,
            "bmi": self.bmi,
            "acwr_ratio": self.acwr_ratio,
            "metadata": self.metadata,
        }


@dataclass
class ExtractedHealthWorkout:
    """A structured workout / exercise session."""

    date_day: str  # YYYY-MM-DD
    started_at: str = ""
    ended_at: str = ""
    activity_type: str = ""
    duration_sec: float | None = None
    distance_m: float | None = None
    calories: float | None = None
    steps: int | None = None
    avg_hr: float | None = None
    peak_hr: float | None = None
    elevation_gain_m: float | None = None
    cardio_load: float | None = None
    source_platform: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "date_day": self.date_day,
            "started_at": self.started_at,
            "ended_at": self.ended_at,
            "activity_type": self.activity_type,
            "duration_sec": self.duration_sec,
            "distance_m": self.distance_m,
            "calories": self.calories,
            "steps": self.steps,
            "avg_hr": self.avg_hr,
            "peak_hr": self.peak_hr,
            "elevation_gain_m": self.elevation_gain_m,
            "cardio_load": self.cardio_load,
            "source_platform": self.source_platform,
            "metadata": self.metadata,
        }


@dataclass
class ExtractedHealthClinicalRecord:
    """A normalized clinical/genetic record from FHIR, C-CDA, or 23andMe Health reports."""

    record_type: str  # 'encounter' | 'lab' | 'vital' | 'condition' | 'medication' | 'immunization' | 'procedure' | 'allergy' | 'genetic_report' | 'family_history' | 'note'
    name: str
    recorded_at: str = ""
    date_day: str = ""
    code_system: str = ""
    code: str = ""
    value_num: float | None = None
    value_text: str = ""
    unit: str = ""
    ref_low: float | None = None
    ref_high: float | None = None
    abnormal_flag: str = ""
    status: str = ""
    provider: str = ""
    institution: str = ""
    source_platform: str = ""
    dedupe_key: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        dd = self.date_day or (self.recorded_at[:10] if len(self.recorded_at) >= 10 else "")
        yr = int(dd[:4]) if len(dd) >= 4 and dd[:4].isdigit() else 0
        return {
            "record_type": self.record_type,
            "recorded_at": self.recorded_at,
            "date_day": dd,
            "year": yr,
            "code_system": self.code_system,
            "code": self.code,
            "name": self.name,
            "value_num": self.value_num,
            "value_text": self.value_text,
            "unit": self.unit,
            "ref_low": self.ref_low,
            "ref_high": self.ref_high,
            "abnormal_flag": self.abnormal_flag,
            "status": self.status,
            "provider": self.provider,
            "institution": self.institution,
            "source_platform": self.source_platform,
            "dedupe_key": self.dedupe_key,
            "metadata": self.metadata,
        }


@dataclass
class ExtractedCareerPosition:
    company: str
    title: str
    employment_type: str = "employee"
    start_date: str = ""
    end_date: str = ""
    start_year: int | None = None
    end_year: int | None = None
    is_current: bool = False
    location: str = ""
    description: str = ""
    source_platform: str = ""
    dedupe_key: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "company": self.company,
            "title": self.title,
            "employment_type": self.employment_type,
            "start_date": self.start_date,
            "end_date": self.end_date,
            "start_year": self.start_year,
            "end_year": self.end_year,
            "is_current": self.is_current,
            "location": self.location,
            "description": self.description,
            "source_platform": self.source_platform,
            "dedupe_key": self.dedupe_key,
        }


@dataclass
class ExtractedCareerEarning:
    tax_year: int
    ss_earnings: float | None = None
    medicare_earnings: float | None = None
    w2_wages: float | None = None
    k1_income: float | None = None
    agi: float | None = None
    employer_name: str = ""
    source_kind: str = "ssa"
    source_platform: str = "ssa"
    notes: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "tax_year": self.tax_year,
            "ss_earnings": self.ss_earnings,
            "medicare_earnings": self.medicare_earnings,
            "w2_wages": self.w2_wages,
            "k1_income": self.k1_income,
            "agi": self.agi,
            "employer_name": self.employer_name,
            "source_kind": self.source_kind,
            "source_platform": self.source_platform,
            "notes": self.notes,
        }


@dataclass
class ExtractedCareerCredential:
    kind: str  # 'education' | 'certification' | 'honor' | 'skill' | 'recommendation'
    title: str
    organization: str = ""
    person_name: str = ""
    issued_date: str = ""
    end_date: str = ""
    url: str = ""
    description: str = ""
    source_platform: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "title": self.title,
            "organization": self.organization,
            "person_name": self.person_name,
            "issued_date": self.issued_date,
            "end_date": self.end_date,
            "url": self.url,
            "description": self.description,
            "source_platform": self.source_platform,
        }


@dataclass
class ExtractedSubItem:
    """A child record extracted from an export bundle (e.g., a WordPress post in a WXR XML file)."""

    sub_id: str
    title: str
    content_type: str
    source_platform: str
    suggested_domain: str | None = None
    primary_date: str | None = None
    primary_date_type: str | None = None
    chunks: list[ExtractedChunk] = field(default_factory=list)
    dates: list[ExtractedDate] = field(default_factory=list)
    locations: list[ExtractedLocation] = field(default_factory=list)
    tags: list[ExtractedTag] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)
    extraction_status: str = "ready"
    warning: str = ""


@dataclass
class ExtractionResult:
    extractor_name: str
    extraction_status: str = "ready"  # 'ready' | 'partial' | 'metadata_only' | 'unsupported' | 'failed'
    title: str | None = None
    mime_type: str = ""
    content_type: str | None = None
    source_platform: str | None = None
    suggested_domain: str | None = None
    primary_date: str | None = None
    primary_date_type: str | None = None
    duration_seconds: float | None = None
    warning: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)
    chunks: list[ExtractedChunk] = field(default_factory=list)
    dates: list[ExtractedDate] = field(default_factory=list)
    locations: list[ExtractedLocation] = field(default_factory=list)
    track_points: list[ExtractedTrackPoint] = field(default_factory=list)
    tags: list[ExtractedTag] = field(default_factory=list)
    sub_items: list[ExtractedSubItem] = field(default_factory=list)
    financial_transactions: list[ExtractedFinancialTransaction] = field(default_factory=list)
    health_daily_metrics: list[ExtractedHealthDailyMetric] = field(default_factory=list)
    health_workouts: list[ExtractedHealthWorkout] = field(default_factory=list)
    health_clinical_records: list[ExtractedHealthClinicalRecord] = field(default_factory=list)
    career_positions: list[ExtractedCareerPosition] = field(default_factory=list)
    career_earnings: list[ExtractedCareerEarning] = field(default_factory=list)
    career_credentials: list[ExtractedCareerCredential] = field(default_factory=list)

    @property
    def word_count(self) -> int:
        return sum(len(c.text.split()) for c in self.chunks)


class BaseExtractor(ABC):
    name: str = "base"
    priority: int = 100  # Lower runs first

    @abstractmethod
    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        """Return True if this extractor handles the given file."""

    @abstractmethod
    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        """Extract structured metadata, dates, locations, tags, and searchable chunks."""
