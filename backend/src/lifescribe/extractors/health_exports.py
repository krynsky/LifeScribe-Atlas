"""Dedicated extractors for personal health exports:
- Google Health / Fitbit Takeout (daily biometrics rollup, sleep, workouts, FHIR R4 MedicalRecords, Coach chats)
- Oura Ring CSV export
- Withings Scale & Body Composition export
- Wyze Scale XLSX export (direct XML reader bypassing malformed openpyxl styles)
- HL7 C-CDA Medical Records (FollowMyHealth & Kaiser Permanente IHE_XDM bundles)
- 23andMe Health Report Summary PDF & Raw Genome TXT (metadata-only)
- Clinical PDFs (Kaiser Permanente Health Summaries & Psychiatry Visit Notes/Summaries)
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

from lifescribe.extractors.text_office import _chunk_lines, decode_bytes, read_bounded_bytes
from lifescribe.extractors.types import (
    BaseExtractor,
    ExtractedChunk,
    ExtractedDate,
    ExtractedHealthClinicalRecord,
    ExtractedHealthDailyMetric,
    ExtractedHealthWorkout,
    ExtractedTag,
    ExtractionResult,
)

csv.field_size_limit(10_000_000)

_LB_TO_KG = 0.45359237
_ISO_DAY_RE = re.compile(r"(\d{4}-\d{2}-\d{2})")
_HL7_NS = {"hl7": "urn:hl7-org:v3"}


def _safe_float(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s or s in {"-", "--", "- -", "N/A", "null", "None"}:
        return None
    s = s.replace(",", "")
    m = re.match(r"^[+-]?\d+(?:\.\d+)?", s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except ValueError:
        return None


def _safe_int(val: Any) -> int | None:
    f = _safe_float(val)
    return int(round(f)) if f is not None else None


def _extract_day(raw: str | None) -> str:
    if not raw:
        return ""
    s = str(raw).strip()
    m = _ISO_DAY_RE.search(s)
    if m:
        return m.group(1)
    # Wyze format: 2026.12.21 07:52 AM
    m2 = re.match(r"^(\d{4})\.(\d{2})\.(\d{2})", s)
    if m2:
        return f"{m2.group(1)}-{m2.group(2)}-{m2.group(3)}"
    # HL7 format: 20260622160000-0700 or 20140703
    m3 = re.match(r"^((?:19|20)\d{2})(\d{2})(\d{2})", s)
    if m3:
        return f"{m3.group(1)}-{m3.group(2)}-{m3.group(3)}"
    return ""


def _make_dedupe_key(*parts: Any) -> str:
    norm = "|".join(re.sub(r"\s+", " ", str(p or "").strip().lower()) for p in parts)
    return hashlib.sha1(norm.encode("utf-8")).hexdigest()[:24]


def _parse_reference_range(
    text: str = "",
    low_val: Any = None,
    high_val: Any = None,
) -> tuple[float | None, float | None]:
    """Parse lab normal/reference ranges from structured low/high or text like '65-99', '<=199', '>=40', '< OR = 5.0'."""
    ref_low = _safe_float(low_val)
    ref_high = _safe_float(high_val)
    if ref_low is not None or ref_high is not None:
        return ref_low, ref_high
    s = (text or "").strip()
    if not s:
        return None, None
    # Two-sided range: e.g. "65-99", "70 - 99", "0.60-1.35", "4.0 - 11.0 x1000/mcL"
    m_range = re.search(r"(-?\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(-?\d+(?:\.\d+)?)", s, re.I)
    if m_range:
        return _safe_float(m_range.group(1)), _safe_float(m_range.group(2))
    # Upper-bound only: e.g. "<=199", "< 200", "< OR = 5.0", "<= 3.9"
    m_hi = re.search(r"(?:<=|≤|<\s*or\s*=|<)\s*(-?\d+(?:\.\d+)?)", s, re.I)
    if m_hi:
        return None, _safe_float(m_hi.group(1))
    # Lower-bound only: e.g. ">=40", "> OR = 40", ">60"
    m_lo = re.search(r"(?:>=|≥|>\s*or\s*=|>)\s*(-?\d+(?:\.\d+)?)", s, re.I)
    if m_lo:
        return _safe_float(m_lo.group(1)), None
    return None, None


def _compute_abnormal_flag(val_num: float | None, ref_low: float | None, ref_high: float | None, existing: str = "") -> str:
    if existing:
        return existing
    if val_num is None or (ref_low is None and ref_high is None):
        return ""
    if ref_high is not None and val_num > ref_high:
        return "high"
    if ref_low is not None and val_num < ref_low:
        return "low"
    return "normal"


def _find_google_health_root(path: Path, dir_cache: dict[Path, Path | None] | None = None) -> Path | None:
    """If path is inside a Google Health Takeout folder, return the Takeout root directory."""
    start_dir = path if path.is_dir() else path.parent
    if dir_cache is not None and start_dir in dir_cache:
        return dir_cache[start_dir]

    visited: list[Path] = []
    found: Path | None = None
    for anc in [start_dir, *start_dir.parents]:
        if dir_cache is not None and anc in dir_cache:
            found = dir_cache[anc]
            break
        visited.append(anc)
        if (anc / "Health Fitness Data_GoogleData").is_dir() or (anc / "Physical Activity_GoogleData").is_dir():
            if (anc / "User Profile_GoogleData" / "user_profile.csv").is_file():
                found = anc
                break

    if dir_cache is not None:
        for d in visited:
            dir_cache[d] = found
    return found


_CCDA_DOC_RE = re.compile(r"^doc.*\.xml$", re.IGNORECASE)


def _sniff_head(path: Path, size: int = 2048) -> str:
    try:
        with path.open("rb") as f:
            return decode_bytes(f.read(size))
    except OSError:
        return ""


def _is_ccda_clinical_document(path: Path) -> bool:
    head = _sniff_head(path, 2048)
    return "ClinicalDocument" in head and "urn:hl7-org:v3" in head


def _is_ihe_xdm_metadata(path: Path) -> bool:
    head = _sniff_head(path, 4096)
    return any(
        marker in head
        for marker in (
            "urn:oasis:names:tc:ebxml-regrep",
            "SubmitObjectsRequest",
            "ExtrinsicObject",
            "RegistryPackage",
            "IHE_XDM",
            "ClinicalDocument",
        )
    )


def _inspect_ccda_bundle(directory: Path) -> tuple[Path | None, list[Path]]:
    """Verify whether `directory` is a legitimate IHE_XDM C-CDA bundle.

    Returns (metadata_anchor_path, sorted_doc_xml_paths) if verified, else (None, []).
    Case-insensitive so behavior is identical on Windows, macOS, and Linux.
    """
    if not directory.is_dir():
        return None, []
    anchor: Path | None = None
    doc_candidates: list[Path] = []
    try:
        for entry in directory.iterdir():
            if not entry.is_file():
                continue
            name_up = entry.name.upper()
            if name_up == "METADATA.XML":
                anchor = entry
            elif _CCDA_DOC_RE.match(entry.name):
                doc_candidates.append(entry)
    except OSError:
        return None, []

    if anchor is None or not doc_candidates:
        return None, []

    doc_candidates.sort(key=lambda p: p.name.lower())
    # Require positive evidence: either a DOC*.XML is an HL7 ClinicalDocument
    # or METADATA.XML itself contains IHE_XDM / ebXML registry markers.
    verified_docs = [p for p in doc_candidates if _is_ccda_clinical_document(p)]
    if verified_docs:
        return anchor, verified_docs
    if _is_ihe_xdm_metadata(anchor):
        return anchor, doc_candidates
    return None, []


class HealthBundleScanCache:
    """Scan-local cache avoiding repeated ancestor walks and directory scans during file discovery."""

    def __init__(self) -> None:
        self.gh_roots: dict[Path, Path | None] = {}
        self.dir_entries: dict[Path, list[Path]] = {}
        self.ccda_bundles: dict[Path, tuple[Path | None, list[Path]]] = {}

    def get_dir_files(self, directory: Path) -> list[Path]:
        files = self.dir_entries.get(directory)
        if files is None:
            try:
                files = [p for p in directory.iterdir() if p.is_file()]
            except OSError:
                files = []
            self.dir_entries[directory] = files
        return files

    def get_ccda_bundle(self, directory: Path) -> tuple[Path | None, list[Path]]:
        info = self.ccda_bundles.get(directory)
        if info is None:
            info = _inspect_ccda_bundle(directory)
            self.ccda_bundles[directory] = info
        return info


def is_ignored_health_export_file(path: Path, *, cache: HealthBundleScanCache | None = None) -> bool:
    """Skip non-anchor telemetry/helper files inside multi-file health export bundles."""
    parts_lower = [p.lower() for p in path.parts]
    if any("_html viewers" in p or "do not import" in p for p in parts_lower):
        return True

    # 1. Google Health Takeout: keep ONLY 3 anchor files (user_profile.csv, MedicalRecords.csv, UserConversations.csv)
    gh_root = _find_google_health_root(path, dir_cache=cache.gh_roots if cache else None)
    if gh_root is not None:
        try:
            rel = path.relative_to(gh_root).as_posix().lower()
        except ValueError:
            rel = ""
        allowed = {
            "user profile_googledata/user_profile.csv",
            "health fitness data_googledata/medicalrecords.csv",
            "health fitness data_googledata/userconversations.csv",
        }
        return rel not in allowed

    parent = path.parent
    name_low = path.name.lower()
    siblings = cache.get_dir_files(parent) if cache is not None else None

    # 2. Oura export bundle: anchor on oura_daily-sleep_*.csv; ignore sibling oura_*.csv
    if name_low.startswith("oura_") and path.suffix.lower() == ".csv":
        if not name_low.startswith("oura_daily-sleep_"):
            if siblings is not None:
                has_sleep = any(
                    f.name.lower().startswith("oura_daily-sleep_") and f.suffix.lower() == ".csv"
                    for f in siblings
                )
            else:
                has_sleep = any(
                    f.is_file() and f.name.lower().startswith("oura_daily-sleep_") and f.suffix.lower() == ".csv"
                    for f in parent.iterdir()
                ) if parent.is_dir() else False
            if has_sleep:
                return True

    # 3. Withings export bundle: anchor on weight.csv; ignore sibling helper CSVs/README
    if name_low in {"other.csv", "height.csv", "user.csv", "account.csv", "readme.txt"}:
        if siblings is not None:
            names_low = {f.name.lower() for f in siblings}
            has_withings = "weight.csv" in names_low and "other.csv" in names_low
        else:
            has_withings = (parent / "weight.csv").is_file() and (parent / "other.csv").is_file()
        if has_withings:
            return True

    # 4. Verified IHE_XDM C-CDA bundle: anchor on METADATA.XML; ignore ONLY verified DOC*.XML & XSL bundle stylesheets
    if path.suffix.upper() in {".XML", ".XSL"} and path.name.upper() != "METADATA.XML":
        anchor, doc_files = cache.get_ccda_bundle(parent) if cache is not None else _inspect_ccda_bundle(parent)
        if anchor is not None:
            if path.suffix.upper() == ".XSL":
                return True
            doc_names_low = {d.name.lower() for d in doc_files}
            if name_low in doc_names_low:
                return True

    return False


_GOOGLE_HEALTH_PA_SUBFOLDERS = (
    "Steps",
    "Distance",
    "Floors",
    "Calories",
    "Active Minutes",
    "Daily Resting Heart Rate",
    "Daily Heart Rate Variability",
    "Daily Readiness",
    "Daily Oxygen Saturation",
    "Daily Respiratory Rate",
    "Demographic Vo2max",
    "Cardio Acute Chronic Workload Ratio",
    "Weight",
    "Body Fat",
    "Daily Sleep Temperature Derivations",
)


def find_health_bundle_companions(anchor_path: Path) -> list[Path]:
    """Return sorted companion files contributing to a multi-file health export anchor.

    Used by the scanner's sidecar/dependency fingerprinting so modifications, additions,
    moves, or deletions of companion files trigger a rescan of the owning anchor item.
    """
    parent = anchor_path.parent
    name_low = anchor_path.name.lower()

    # 1. Oura Ring export bundle (anchor: oura_daily-sleep_*.csv)
    if name_low.startswith("oura_daily-sleep_") and anchor_path.suffix.lower() == ".csv" and parent.is_dir():
        companions: list[Path] = []
        try:
            for f in parent.iterdir():
                if not f.is_file():
                    continue
                fl = f.name.lower()
                if fl.startswith("oura_") and f.suffix.lower() == ".csv" and not fl.startswith("oura_daily-sleep_"):
                    companions.append(f.resolve())
        except OSError:
            pass
        return sorted(companions, key=lambda p: str(p).lower())

    # 2. Withings export bundle (anchor: weight.csv alongside other.csv)
    if name_low == "weight.csv" and parent.is_dir():
        other_p = parent / "other.csv"
        if other_p.is_file():
            companions = [other_p.resolve()]
            height_p = parent / "height.csv"
            if height_p.is_file():
                companions.append(height_p.resolve())
            return sorted(companions, key=lambda p: str(p).lower())

    # 3. Google Health / Fitbit Takeout bundle (anchor: User Profile_GoogleData/user_profile.csv)
    if name_low == "user_profile.csv" and parent.name == "User Profile_GoogleData":
        gh_root = _find_google_health_root(anchor_path)
        if gh_root is not None:
            companions = []
            pa = gh_root / "Physical Activity_GoogleData"
            if pa.is_dir():
                for sub in _GOOGLE_HEALTH_PA_SUBFOLDERS:
                    sub_dir = pa / sub
                    if sub_dir.is_dir():
                        companions.extend(p.resolve() for p in sub_dir.glob("*.csv") if p.is_file())
            hfd = gh_root / "Health Fitness Data_GoogleData"
            if hfd.is_dir():
                for pat in ("UserSleepStages_*.csv", "UserSleepScores_*.csv", "UserSleeps_*.csv", "UserExercises_*.csv"):
                    companions.extend(p.resolve() for p in hfd.glob(pat) if p.is_file())
            return sorted(set(companions), key=lambda p: str(p).lower())

    # 4. Verified IHE_XDM C-CDA bundle (anchor: METADATA.XML)
    if anchor_path.name.upper() == "METADATA.XML" and parent.is_dir():
        anchor, doc_files = _inspect_ccda_bundle(parent)
        if anchor is not None and doc_files:
            return sorted((p.resolve() for p in doc_files), key=lambda p: str(p).lower())

    return []


def resolve_health_bundle_anchor(path: Path) -> Path | None:
    """If `path` is a companion file of a multi-file health export bundle (even if just deleted),
    return the owning anchor Path when that anchor exists on disk.
    """
    parent = path.parent
    name_low = path.name.lower()

    # 1. Google Health Takeout companion CSV -> User Profile_GoogleData/user_profile.csv
    gh_root = _find_google_health_root(path)
    if gh_root is not None:
        anchor = gh_root / "User Profile_GoogleData" / "user_profile.csv"
        try:
            rel = path.relative_to(gh_root).as_posix().lower()
        except ValueError:
            rel = ""
        anchors = {
            "user profile_googledata/user_profile.csv",
            "health fitness data_googledata/medicalrecords.csv",
            "health fitness data_googledata/userconversations.csv",
        }
        if rel and rel not in anchors and anchor.is_file():
            return anchor.resolve()

    if not parent.is_dir():
        return None

    # 2. Oura companion CSV -> sibling oura_daily-sleep_*.csv
    if name_low.startswith("oura_") and path.suffix.lower() == ".csv" and not name_low.startswith("oura_daily-sleep_"):
        try:
            sleep_anchors = sorted(
                (
                    f.resolve()
                    for f in parent.iterdir()
                    if f.is_file() and f.name.lower().startswith("oura_daily-sleep_") and f.suffix.lower() == ".csv"
                ),
                key=lambda p: p.name.lower(),
            )
            if sleep_anchors:
                return sleep_anchors[0]
        except OSError:
            pass

    # 3. Withings companion CSV -> sibling weight.csv
    if name_low in {"other.csv", "height.csv"}:
        weight_p = parent / "weight.csv"
        if weight_p.is_file():
            return weight_p.resolve()

    # 4. C-CDA companion DOC*.XML -> sibling METADATA.XML (if verified or if anchor exists with IHE_XDM)
    if _CCDA_DOC_RE.match(path.name):
        anchor, _ = _inspect_ccda_bundle(parent)
        if anchor is not None:
            return anchor.resolve()
        # Even if the last DOC*.XML was just deleted, still route to METADATA.XML if present
        try:
            for f in parent.iterdir():
                if f.is_file() and f.name.upper() == "METADATA.XML":
                    return f.resolve()
        except OSError:
            pass

    return None


# ---------------------------------------------------------------------------
# 1. Wyze Scale XLSX Extractor (direct zipfile XML parser)
# ---------------------------------------------------------------------------
class WyzeScaleExtractor(BaseExtractor):
    """Parses Wyze Scale .xlsx exports directly from XML (avoiding openpyxl's style index crash)."""

    name = "wyze_scale"
    priority = 19

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        return path.suffix.lower() == ".xlsx" and "wyze" in path.name.lower()

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        rows: list[list[str]] = []
        with zipfile.ZipFile(path) as zf:
            shared: list[str] = []
            if "xl/sharedStrings.xml" in zf.namelist():
                sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
                for si in sroot:
                    shared.append("".join(si.itertext()))
            sheet_names = [n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")]
            if sheet_names:
                wroot = ET.fromstring(zf.read(sheet_names[0]))
                ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
                for row_el in wroot.findall(".//m:sheetData/m:row", ns):
                    vals: list[str] = []
                    for c in row_el.findall("m:c", ns):
                        t = c.attrib.get("t", "")
                        v = c.find("m:v", ns)
                        is_el = c.find("m:is", ns)
                        if t == "s" and v is not None and v.text is not None:
                            idx = int(v.text)
                            vals.append(shared[idx] if 0 <= idx < len(shared) else "")
                        elif t == "inlineStr" and is_el is not None:
                            vals.append("".join(is_el.itertext()))
                        elif v is not None and v.text is not None:
                            vals.append(v.text)
                        else:
                            vals.append("")
                    if any(x.strip() for x in vals):
                        rows.append(vals)

        header_idx = next((i for i, r in enumerate(rows) if any("date" in c.lower() for c in r) and any("weight" in c.lower() for c in r)), -1)
        if header_idx < 0:
            return ExtractionResult(
                extractor_name=self.name,
                extraction_status="failed",
                content_type="health_record",
                source_platform="wyze",
                suggested_domain="Health",
                warning="Could not locate header row in Wyze Scale XLSX.",
            )

        headers = [c.strip().lower() for c in rows[header_idx]]
        col = {h: i for i, h in enumerate(headers)}

        def get_cell(r: list[str], key: str) -> str:
            idx = col.get(key)
            return r[idx].strip() if idx is not None and idx < len(r) else ""

        by_day: dict[str, ExtractedHealthDailyMetric] = {}
        for r in rows[header_idx + 1 :]:
            day = _extract_day(get_cell(r, "date and time"))
            if not day:
                continue
            w_kg = _safe_float(get_cell(r, "weight(kg)"))
            if w_kg is None:
                w_lb = _safe_float(get_cell(r, "weight(lb)"))
                if w_lb is not None:
                    w_kg = round(w_lb * _LB_TO_KG, 3)
            bmi = _safe_float(get_cell(r, "bmi"))
            fat = _safe_float(get_cell(r, "body fat"))
            muscle_pct = _safe_float(get_cell(r, "muscle mass %"))
            water = _safe_float(get_cell(r, "body water"))
            bone_raw = get_cell(r, "bone mass")
            bone_val = _safe_float(bone_raw)
            bone_pct = None
            if bone_val is not None and w_kg and w_kg > 0:
                bone_kg = bone_val * _LB_TO_KG if "lb" in bone_raw.lower() else bone_val
                bone_pct = round((bone_kg / w_kg) * 100.0, 2)

            if day not in by_day:
                by_day[day] = ExtractedHealthDailyMetric(
                    date_day=day,
                    source_platform="wyze",
                    weight_kg=w_kg,
                    body_fat_pct=fat,
                    muscle_pct=muscle_pct,
                    water_pct=water,
                    bone_pct=bone_pct,
                    bmi=bmi,
                )

        metrics = [by_day[d] for d in sorted(by_day.keys())]
        min_d = metrics[0].date_day if metrics else None
        max_d = metrics[-1].date_day if metrics else None
        summary_lines = [
            f"Wyze Scale Body Composition Export ({min_d} to {max_d})",
            f"Total unique weigh-in days: {len(metrics)}",
        ]
        if metrics:
            latest = metrics[-1]
            w_lb = round(latest.weight_kg / _LB_TO_KG, 1) if latest.weight_kg else None
            summary_lines.append(f"Latest ({latest.date_day}): {w_lb} lb ({latest.weight_kg} kg), BMI {latest.bmi}")

        dates = []
        if min_d:
            dates.append(ExtractedDate(date_value=min_d, date_type="created", source="export"))
        if max_d and max_d != min_d:
            dates.append(ExtractedDate(date_value=max_d, date_type="document_date", source="export"))

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Wyze Scale Data ({min_d} to {max_d})" if min_d else path.stem,
            mime_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            content_type="health_record",
            source_platform="wyze",
            suggested_domain="Health",
            primary_date=max_d,
            primary_date_type="document_date" if max_d else None,
            chunks=[ExtractedChunk(locator="Summary", text="\n".join(summary_lines))],
            dates=dates,
            tags=[
                ExtractedTag("topic", "Body Composition", "export"),
                ExtractedTag("topic", "Weight", "export"),
            ],
            health_daily_metrics=metrics,
            metadata={"weigh_in_days": len(metrics), "date_start": min_d, "date_end": max_d},
        )


# ---------------------------------------------------------------------------
# 2. Withings Scale & Body Composition Extractor
# ---------------------------------------------------------------------------
class WithingsExportExtractor(BaseExtractor):
    """Parses Withings export bundles anchored on weight.csv (+ other.csv, height.csv)."""

    name = "withings_export"
    priority = 19

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        return (
            path.name.lower() == "weight.csv"
            and (path.parent / "other.csv").is_file()
            and b"Weight (lb)" in sniff_bytes[:512]
        )

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        parent = path.parent
        # Optional height for BMI computation
        height_m: float | None = None
        h_path = parent / "height.csv"
        if h_path.is_file():
            with h_path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                for row in csv.DictReader(f):
                    raw_h = row.get("Height (in)") or ""
                    m_ft = re.match(r"(\d+)'\s*(\d+)", raw_h)
                    if m_ft:
                        inches = int(m_ft.group(1)) * 12 + int(m_ft.group(2))
                        height_m = inches * 0.0254
                        break
                    val = _safe_float(raw_h)
                    if val and val > 30:
                        height_m = val * 0.0254
                        break

        by_day: dict[str, dict[str, Any]] = {}

        with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
            for row in csv.DictReader(f):
                day = _extract_day(row.get("Date"))
                if not day:
                    continue
                w_lb = _safe_float(row.get("Weight (lb)"))
                if w_lb is None:
                    continue
                w_kg = round(w_lb * _LB_TO_KG, 3)
                rec = by_day.setdefault(day, {"weight_kg": w_kg})
                # Keep first (most recent in Withings descending order) weight per day
                if rec.get("weight_kg") is None:
                    rec["weight_kg"] = w_kg
                if height_m and height_m > 0:
                    rec["bmi"] = round(w_kg / (height_m * height_m), 2)

        other_path = parent / "other.csv"
        if other_path.is_file():
            with other_path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                for row in csv.DictReader(f):
                    t = (row.get("type") or "").strip()
                    day = _extract_day(row.get("date"))
                    val = _safe_float(row.get("value"))
                    if not day or val is None:
                        continue
                    rec = by_day.setdefault(day, {})
                    if t == "FAT_PERCENT":
                        rec.setdefault("body_fat_pct", round(val, 2))
                    elif t == "MUSCLE_PERCENT":
                        rec.setdefault("muscle_pct", round(val, 2))
                    elif t == "WATER_PERCENT":
                        rec.setdefault("water_pct", round(val, 2))
                    elif t == "BONE_PERCENT":
                        rec.setdefault("bone_pct", round(val, 2))

        metrics = [
            ExtractedHealthDailyMetric(
                date_day=day,
                source_platform="withings",
                weight_kg=vals.get("weight_kg"),
                body_fat_pct=vals.get("body_fat_pct"),
                muscle_pct=vals.get("muscle_pct"),
                water_pct=vals.get("water_pct"),
                bone_pct=vals.get("bone_pct"),
                bmi=vals.get("bmi"),
            )
            for day, vals in sorted(by_day.items())
        ]
        min_d = metrics[0].date_day if metrics else None
        max_d = metrics[-1].date_day if metrics else None
        summary = (
            f"Withings Scale & Body Composition Export ({min_d} to {max_d})\n"
            f"Total unique measurement days: {len(metrics)}\n"
            f"Metrics: Weight, BMI, Body Fat %, Muscle %, Water %, Bone %."
        )
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Withings Scale & Body Composition ({min_d} to {max_d})" if min_d else "Withings Export",
            mime_type="text/csv",
            content_type="health_record",
            source_platform="withings",
            suggested_domain="Health",
            primary_date=max_d,
            primary_date_type="document_date" if max_d else None,
            chunks=[ExtractedChunk(locator="Summary", text=summary)],
            dates=[ExtractedDate(d, "document_date", "export") for d in [min_d, max_d] if d],
            tags=[
                ExtractedTag("topic", "Body Composition", "export"),
                ExtractedTag("topic", "Weight", "export"),
            ],
            health_daily_metrics=metrics,
            metadata={"measurement_days": len(metrics), "date_start": min_d, "date_end": max_d},
        )


# ---------------------------------------------------------------------------
# 3. Oura Ring Export Extractor
# ---------------------------------------------------------------------------
class OuraExportExtractor(BaseExtractor):
    """Parses Oura Ring CSV export bundles anchored on oura_daily-sleep_*.csv."""

    name = "oura_export"
    priority = 19

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        return path.name.lower().startswith("oura_daily-sleep_") and path.suffix.lower() == ".csv"

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        parent = path.parent
        by_day: dict[str, dict[str, Any]] = defaultdict(dict)

        def _first_glob(pattern: str) -> Path | None:
            matches = sorted(parent.glob(pattern))
            return matches[0] if matches else None

        # 1. Daily Sleep Score
        with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
            for row in csv.DictReader(f):
                day = _extract_day(row.get("day"))
                if day:
                    by_day[day]["sleep_score"] = _safe_float(row.get("score"))

        # 2. Daily Readiness
        if (p := _first_glob("oura_daily-readiness_*.csv")) is not None:
            with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                for row in csv.DictReader(f):
                    day = _extract_day(row.get("day"))
                    if day:
                        by_day[day]["readiness_score"] = _safe_float(row.get("score"))
                        by_day[day]["temp_dev_c"] = _safe_float(row.get("temperature_deviation"))

        # 3. Daily Activity
        if (p := _first_glob("oura_daily-activity_*.csv")) is not None:
            with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                for row in csv.DictReader(f):
                    day = _extract_day(row.get("day"))
                    if day:
                        by_day[day]["steps"] = _safe_int(row.get("steps"))
                        by_day[day]["distance_m"] = _safe_float(row.get("equivalent_walking_distance"))
                        by_day[day]["calories_active"] = _safe_float(row.get("active_calories"))
                        by_day[day]["calories_total"] = _safe_float(row.get("total_calories"))
                        low_s = _safe_float(row.get("low_activity_time"))
                        med_s = _safe_float(row.get("medium_activity_time"))
                        high_s = _safe_float(row.get("high_activity_time"))
                        if low_s is not None:
                            by_day[day]["active_min_light"] = round(low_s / 60.0, 1)
                        if med_s is not None:
                            by_day[day]["active_min_moderate"] = round(med_s / 60.0, 1)
                        if high_s is not None:
                            by_day[day]["active_min_vigorous"] = round(high_s / 60.0, 1)

        # 4. Daily SpO2
        if (p := _first_glob("oura_daily-spo2_*.csv")) is not None:
            with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                for row in csv.DictReader(f):
                    day = _extract_day(row.get("day"))
                    if day:
                        by_day[day]["spo2_avg"] = _safe_float(row.get("spo2_percentage"))

        # 5. Detailed Sleep Sessions (pick primary/longest sleep per day)
        if (p := _first_glob("oura_sleep_*.csv")) is not None:
            best_dur: dict[str, float] = {}
            with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                for row in csv.DictReader(f):
                    day = _extract_day(row.get("day"))
                    if not day:
                        continue
                    total_s = _safe_float(row.get("total_sleep_duration")) or 0.0
                    if total_s >= best_dur.get(day, -1.0):
                        best_dur[day] = total_s
                        rec = by_day[day]
                        if total_s > 0:
                            rec["sleep_total_min"] = round(total_s / 60.0, 1)
                        if (v := _safe_float(row.get("deep_sleep_duration"))) is not None:
                            rec["sleep_deep_min"] = round(v / 60.0, 1)
                        if (v := _safe_float(row.get("rem_sleep_duration"))) is not None:
                            rec["sleep_rem_min"] = round(v / 60.0, 1)
                        if (v := _safe_float(row.get("light_sleep_duration"))) is not None:
                            rec["sleep_light_min"] = round(v / 60.0, 1)
                        if (v := _safe_float(row.get("awake_time"))) is not None:
                            rec["sleep_awake_min"] = round(v / 60.0, 1)
                        rec["sleep_efficiency"] = _safe_float(row.get("efficiency"))
                        rec["hrv_rmssd"] = _safe_float(row.get("average_hrv"))
                        rec["rhr_bpm"] = _safe_float(row.get("lowest_heart_rate"))
                        rec["resp_rate"] = _safe_float(row.get("average_breath"))
                        rec["bedtime_start"] = (row.get("bedtime_start") or "").strip() or None
                        rec["bedtime_end"] = (row.get("bedtime_end") or "").strip() or None

        # 6. Heart Rate Rollup (daily min/avg/max)
        if (p := _first_glob("oura_heart-rate_*.csv")) is not None:
            hr_stats: dict[str, list[float]] = defaultdict(list)
            with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                for row in csv.DictReader(f):
                    day = _extract_day(row.get("timestamp"))
                    bpm = _safe_float(row.get("bpm"))
                    if day and bpm and 30 <= bpm <= 230:
                        hr_stats[day].append(bpm)
            for day, vals in hr_stats.items():
                by_day[day]["hr_min"] = round(min(vals), 1)
                by_day[day]["hr_avg"] = round(sum(vals) / len(vals), 1)
                by_day[day]["hr_max"] = round(max(vals), 1)

        metrics = [
            ExtractedHealthDailyMetric(
                date_day=day,
                source_platform="oura",
                **{k: v for k, v in vals.items() if k in ExtractedHealthDailyMetric.__dataclass_fields__},
            )
            for day, vals in sorted(by_day.items())
        ]
        min_d = metrics[0].date_day if metrics else None
        max_d = metrics[-1].date_day if metrics else None
        summary = (
            f"Oura Ring Biometrics Export ({min_d} to {max_d})\n"
            f"Total days: {len(metrics)}\n"
            f"Includes Daily Sleep, Sleep Stages, Readiness, HRV, Resting HR, SpO2, Temperature Deviation, and Activity."
        )
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Oura Ring Export ({min_d} to {max_d})" if min_d else "Oura Ring Export",
            mime_type="text/csv",
            content_type="health_record",
            source_platform="oura",
            suggested_domain="Health",
            primary_date=max_d,
            primary_date_type="document_date" if max_d else None,
            chunks=[ExtractedChunk(locator="Summary", text=summary)],
            dates=[ExtractedDate(d, "document_date", "export") for d in [min_d, max_d] if d],
            tags=[
                ExtractedTag("topic", "Sleep", "export"),
                ExtractedTag("topic", "Biometrics", "export"),
                ExtractedTag("topic", "Oura Ring", "export"),
            ],
            health_daily_metrics=metrics,
            metadata={"days": len(metrics), "date_start": min_d, "date_end": max_d},
        )


# ---------------------------------------------------------------------------
# 4. Google Health / Fitbit Takeout Biometrics & Workouts Extractor
# ---------------------------------------------------------------------------
class GoogleHealthTakeoutExtractor(BaseExtractor):
    """Rolls up a Google Health / Fitbit Takeout folder (anchored on user_profile.csv)
    into compact daily metrics + structured workouts."""

    name = "google_health_takeout"
    priority = 18

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        return (
            path.name.lower() == "user_profile.csv"
            and path.parent.name == "User Profile_GoogleData"
            and _find_google_health_root(path) is not None
        )

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        root = _find_google_health_root(path)
        assert root is not None
        pa = root / "Physical Activity_GoogleData"
        hfd = root / "Health Fitness Data_GoogleData"

        by_day: dict[str, dict[str, Any]] = defaultdict(dict)

        def _sum_folder(sub: str, val_col: str, target_col: str, scale: float = 1.0, as_int: bool = False) -> None:
            folder = pa / sub
            if not folder.is_dir():
                return
            totals: dict[str, float] = defaultdict(float)
            for p in sorted(folder.glob("*.csv")):
                with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                    for row in csv.DictReader(f):
                        day = _extract_day(row.get("timestamp") or row.get("date"))
                        v = _safe_float(row.get(val_col))
                        if day and v is not None:
                            totals[day] += v * scale
            for day, tot in totals.items():
                by_day[day][target_col] = int(round(tot)) if as_int else round(tot, 2)

        def _avg_folder(sub: str, val_col: str, target_col: str, scale: float = 1.0) -> None:
            folder = pa / sub
            if not folder.is_dir():
                return
            sums: dict[str, float] = defaultdict(float)
            cnts: dict[str, int] = defaultdict(int)
            for p in sorted(folder.glob("*.csv")):
                with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                    for row in csv.DictReader(f):
                        day = _extract_day(row.get("timestamp") or row.get("date"))
                        v = _safe_float(row.get(val_col))
                        if day and v is not None:
                            sums[day] += v * scale
                            cnts[day] += 1
            for day, s in sums.items():
                by_day[day][target_col] = round(s / cnts[day], 2)

        # Daily activity rollups
        _sum_folder("Steps", "steps", "steps", scale=1.0, as_int=True)
        # Google Health Distance CSV values are already in meters
        _sum_folder("Distance", "distance", "distance_m", scale=1.0)
        _sum_folder("Floors", "floors", "floors", scale=1.0)
        _sum_folder("Calories", "calories", "calories_total", scale=1.0)

        # Active minutes (3 columns in one pass)
        am_dir = pa / "Active Minutes"
        if am_dir.is_dir():
            am_l: dict[str, float] = defaultdict(float)
            am_m: dict[str, float] = defaultdict(float)
            am_v: dict[str, float] = defaultdict(float)
            for p in sorted(am_dir.glob("*.csv")):
                with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                    for row in csv.DictReader(f):
                        day = _extract_day(row.get("timestamp"))
                        if not day:
                            continue
                        if (v := _safe_float(row.get("light"))) is not None:
                            am_l[day] += v
                        if (v := _safe_float(row.get("moderate"))) is not None:
                            am_m[day] += v
                        if (v := _safe_float(row.get("very"))) is not None:
                            am_v[day] += v
            for day in set(am_l) | set(am_m) | set(am_v):
                if day in am_l:
                    by_day[day]["active_min_light"] = round(am_l[day], 1)
                if day in am_m:
                    by_day[day]["active_min_moderate"] = round(am_m[day], 1)
                if day in am_v:
                    by_day[day]["active_min_vigorous"] = round(am_v[day], 1)

        # Daily biometrics
        _avg_folder("Daily Resting Heart Rate", "beats per minute", "rhr_bpm")
        _avg_folder("Daily Heart Rate Variability", "average heart rate variability milliseconds", "hrv_rmssd")
        _avg_folder("Daily Readiness", "score", "readiness_score")
        _avg_folder("Daily Oxygen Saturation", "average percentage", "spo2_avg")
        _avg_folder("Daily Respiratory Rate", "breaths per minute", "resp_rate")
        _avg_folder("Demographic Vo2max", "demographic vo2max", "vo2max")
        _avg_folder("Cardio Acute Chronic Workload Ratio", "ratio", "acwr_ratio")
        _avg_folder("Weight", "weight grams", "weight_kg", scale=0.001)
        _avg_folder("Body Fat", "body fat percentage", "body_fat_pct")

        # Sleep temperature deviation (nightly - baseline)
        temp_dir = pa / "Daily Sleep Temperature Derivations"
        if temp_dir.is_dir():
            for p in sorted(temp_dir.glob("*.csv")):
                with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                    for row in csv.DictReader(f):
                        day = _extract_day(row.get("timestamp"))
                        nt = _safe_float(row.get("nightly temperature celsius"))
                        bt = _safe_float(row.get("baseline temperature celsius"))
                        if day and nt is not None and bt is not None:
                            by_day[day]["temp_dev_c"] = round(nt - bt, 3)

        # Sleep stages aggregated by sleep_id -> (deep, rem, light, wake) minutes
        stages_by_sleep: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        if hfd.is_dir():
            for p in sorted(hfd.glob("UserSleepStages_*.csv")):
                with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                    for row in csv.DictReader(f):
                        sid = (row.get("sleep_id") or "").strip()
                        stype = (row.get("sleep_stage_type") or "").strip().upper()
                        s_start = (row.get("sleep_stage_start") or "").strip()
                        s_end = (row.get("sleep_stage_end") or "").strip()
                        if not sid or not s_start or not s_end:
                            continue
                        try:
                            dt0 = datetime.fromisoformat(s_start.replace("Z", "+00:00"))
                            dt1 = datetime.fromisoformat(s_end.replace("Z", "+00:00"))
                            mins = max(0.0, (dt1 - dt0).total_seconds() / 60.0)
                        except ValueError:
                            continue
                        if "DEEP" in stype:
                            stages_by_sleep[sid]["deep"] += mins
                        elif "REM" in stype:
                            stages_by_sleep[sid]["rem"] += mins
                        elif "LIGHT" in stype:
                            stages_by_sleep[sid]["light"] += mins
                        elif "AWAKE" in stype or "WAKE" in stype:
                            stages_by_sleep[sid]["wake"] += mins

            # Sleep scores by sleep_id & day
            score_by_sleep: dict[str, float] = {}
            for p in sorted(hfd.glob("UserSleepScores_*.csv")):
                with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                    for row in csv.DictReader(f):
                        sid = (row.get("sleep_id") or "").strip()
                        sc = _safe_float(row.get("overall_score"))
                        day = _extract_day(row.get("score_time"))
                        if sid and sc is not None:
                            score_by_sleep[sid] = sc
                        if day and sc is not None:
                            by_day[day]["sleep_score"] = sc

            # Sleep sessions (pick longest sleep per wake day)
            best_sleep_min: dict[str, float] = {}
            for p in sorted(hfd.glob("UserSleeps_*.csv")):
                with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                    for row in csv.DictReader(f):
                        sid = (row.get("sleep_id") or "").strip()
                        s_end = (row.get("sleep_end") or "").strip()
                        s_start = (row.get("sleep_start") or "").strip()
                        day = _extract_day(s_end) or _extract_day(s_start)
                        m_asleep = _safe_float(row.get("minutes_asleep")) or 0.0
                        if not day:
                            continue
                        if m_asleep >= best_sleep_min.get(day, -1.0):
                            best_sleep_min[day] = m_asleep
                            rec = by_day[day]
                            if m_asleep > 0:
                                rec["sleep_total_min"] = round(m_asleep, 1)
                            if (v := _safe_float(row.get("minutes_awake"))) is not None:
                                rec["sleep_awake_min"] = round(v, 1)
                            m_in_bed = _safe_float(row.get("minutes_in_sleep_period"))
                            if m_in_bed and m_in_bed > 0 and m_asleep > 0:
                                rec["sleep_efficiency"] = round((m_asleep / m_in_bed) * 100.0, 1)
                            if s_start:
                                rec["bedtime_start"] = s_start
                            if s_end:
                                rec["bedtime_end"] = s_end
                            if sid in score_by_sleep:
                                rec["sleep_score"] = score_by_sleep[sid]
                            if sid in stages_by_sleep:
                                st = stages_by_sleep[sid]
                                if st.get("deep"):
                                    rec["sleep_deep_min"] = round(st["deep"], 1)
                                if st.get("rem"):
                                    rec["sleep_rem_min"] = round(st["rem"], 1)
                                if st.get("light"):
                                    rec["sleep_light_min"] = round(st["light"], 1)

        # Workouts from UserExercises_*.csv
        workouts: list[ExtractedHealthWorkout] = []
        seen_ex_ids: set[str] = set()
        if hfd.is_dir():
            for p in sorted(hfd.glob("UserExercises_*.csv")):
                with p.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                    for row in csv.DictReader(f):
                        ex_id = (row.get("exercise_id") or "").strip()
                        if ex_id and ex_id in seen_ex_ids:
                            continue
                        if ex_id:
                            seen_ex_ids.add(ex_id)
                        start = (row.get("exercise_start") or "").strip()
                        end = (row.get("exercise_end") or "").strip()
                        day = _extract_day(start)
                        if not day:
                            continue
                        dur_sec: float | None = None
                        if start and end:
                            try:
                                dt0 = datetime.fromisoformat(start.replace("Z", "+00:00"))
                                dt1 = datetime.fromisoformat(end.replace("Z", "+00:00"))
                                dur_sec = max(0.0, (dt1 - dt0).total_seconds())
                            except ValueError:
                                pass
                        act = (row.get("activity_name") or row.get("activity_label") or "Workout").strip() or "Workout"
                        dist_mm = _safe_float(row.get("summary_distance_mm")) or _safe_float(row.get("tracker_total_distance_mm"))
                        elev_mm = _safe_float(row.get("summary_elevation_gain_mm")) or _safe_float(row.get("tracker_total_altitude_mm"))
                        workouts.append(
                            ExtractedHealthWorkout(
                                date_day=day,
                                started_at=start,
                                ended_at=end,
                                activity_type=act,
                                duration_sec=round(dur_sec, 1) if dur_sec is not None else None,
                                distance_m=round(dist_mm / 1000.0, 2) if dist_mm is not None else None,
                                calories=_safe_float(row.get("summary_calories_kcal")) or _safe_float(row.get("tracker_total_calories")),
                                steps=_safe_int(row.get("summary_steps")) or _safe_int(row.get("tracker_total_steps")),
                                avg_hr=_safe_float(row.get("summary_avg_heart_rate")) or _safe_float(row.get("tracker_avg_heart_rate")),
                                peak_hr=_safe_float(row.get("tracker_peak_heart_rate")),
                                elevation_gain_m=round(elev_mm / 1000.0, 2) if elev_mm is not None else None,
                                cardio_load=_safe_float(row.get("summary_cardio_load")) or _safe_float(row.get("tracker_cardio_load")),
                                source_platform="google_health",
                            )
                        )

        metrics = [
            ExtractedHealthDailyMetric(
                date_day=day,
                source_platform="google_health",
                **{k: v for k, v in vals.items() if k in ExtractedHealthDailyMetric.__dataclass_fields__},
            )
            for day, vals in sorted(by_day.items())
        ]
        min_d = metrics[0].date_day if metrics else None
        max_d = metrics[-1].date_day if metrics else None
        summary = (
            f"Google Health / Fitbit Longitudinal Biometrics Archive ({min_d} to {max_d})\n"
            f"Daily biometric records rolled up: {len(metrics):,} days\n"
            f"Workouts extracted: {len(workouts):,} sessions\n"
            f"Includes Steps, Distance, Floors, Active Minutes, Calories, Resting HR, HRV, Readiness, SpO2, VO2max, Sleep & Sleep Stages, Weight, and Body Fat."
        )
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Google Health Biometrics & Workouts ({min_d} to {max_d})" if min_d else "Google Health Biometrics",
            mime_type="text/csv",
            content_type="health_record",
            source_platform="google_health",
            suggested_domain="Health",
            primary_date=max_d,
            primary_date_type="document_date" if max_d else None,
            chunks=[ExtractedChunk(locator="Summary", text=summary)],
            dates=[ExtractedDate(d, "document_date", "export") for d in [min_d, max_d] if d],
            tags=[
                ExtractedTag("topic", "Biometrics", "export"),
                ExtractedTag("topic", "Fitness", "export"),
                ExtractedTag("topic", "Sleep", "export"),
            ],
            health_daily_metrics=metrics,
            health_workouts=workouts,
            metadata={"daily_days": len(metrics), "workout_count": len(workouts), "date_start": min_d, "date_end": max_d},
        )


# ---------------------------------------------------------------------------
# 5. Google Health FHIR R4 MedicalRecords.csv Extractor
# ---------------------------------------------------------------------------
class GoogleHealthFhirExtractor(BaseExtractor):
    """Parses Google Health MedicalRecords.csv (FHIR R4 JSON) into structured clinical records + searchable text."""

    name = "google_health_fhir"
    priority = 18

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        return (
            path.name.lower() == "medicalrecords.csv"
            and b"medical_record_fhir_version" in sniff_bytes[:512]
        )

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        records: list[ExtractedHealthClinicalRecord] = []
        seen_keys: set[str] = set()
        summary_lines: list[str] = []
        inst_names: set[str] = set()

        def _coding_info(codeable: dict[str, Any] | None) -> tuple[str, str, str]:
            if not isinstance(codeable, dict):
                return "", "", ""
            text = str(codeable.get("text") or "").strip()
            codings = codeable.get("coding") or []
            sys_str, code_str, disp = "", "", ""
            if isinstance(codings, list) and codings:
                c0 = codings[0] if isinstance(codings[0], dict) else {}
                sys_str = str(c0.get("system") or "")
                code_str = str(c0.get("code") or "")
                disp = str(c0.get("display") or "").strip()
            return sys_str, code_str, text or disp or code_str

        with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
            for row in csv.DictReader(f):
                inst = (row.get("health_institution_name") or "").strip()
                if inst:
                    inst_names.add(inst)
                src_plat = "kaiser" if "kaiser" in inst.lower() else "google_health"
                raw = row.get("medical_record") or ""
                try:
                    obj = json.loads(raw)
                except Exception:
                    continue
                rt = obj.get("resourceType") or ""
                rec: ExtractedHealthClinicalRecord | None = None

                if rt == "Observation":
                    sys_s, code_s, name = _coding_info(obj.get("code"))
                    dt = str(obj.get("effectiveDateTime") or obj.get("issued") or "")
                    day = _extract_day(dt)
                    vq = obj.get("valueQuantity") if isinstance(obj.get("valueQuantity"), dict) else None
                    val_num = _safe_float(vq.get("value")) if vq else None
                    unit = str(vq.get("unit") or vq.get("code") or "") if vq else ""
                    val_txt = str(obj.get("valueString") or "").strip()
                    if not val_txt and isinstance(obj.get("valueCodeableConcept"), dict):
                        _, _, val_txt = _coding_info(obj.get("valueCodeableConcept"))
                    if not val_txt and val_num is not None:
                        val_txt = f"{val_num} {unit}".strip()
                    rec_meta: dict[str, Any] = {}
                    # Handle FHIR Observation.component (e.g., Blood Pressure systolic/diastolic)
                    comps = obj.get("component")
                    if not val_txt and isinstance(comps, list) and comps:
                        sys_bp: float | None = None
                        dia_bp: float | None = None
                        comp_parts: list[str] = []
                        for comp in comps:
                            if not isinstance(comp, dict):
                                continue
                            _, cc, cname = _coding_info(comp.get("code"))
                            cvq = comp.get("valueQuantity") if isinstance(comp.get("valueQuantity"), dict) else None
                            cval = _safe_float(cvq.get("value")) if cvq else None
                            cunit = str(cvq.get("unit") or cvq.get("code") or "") if cvq else ""
                            clow = f"{cc} {cname}".lower()
                            if cval is not None:
                                if "8480-6" in clow or "systolic" in clow:
                                    sys_bp = cval
                                elif "8462-4" in clow or "diastolic" in clow:
                                    dia_bp = cval
                                comp_parts.append(f"{cname}: {cval:g} {cunit}".strip())
                            else:
                                cstr = str(comp.get("valueString") or "").strip()
                                if cstr:
                                    comp_parts.append(f"{cname}: {cstr}".strip())
                        if sys_bp is not None and dia_bp is not None:
                            val_num = sys_bp
                            unit = "mmHg"
                            val_txt = f"{sys_bp:g}/{dia_bp:g} mmHg"
                            rec_meta["systolic"] = sys_bp
                            rec_meta["diastolic"] = dia_bp
                        elif comp_parts:
                            val_txt = "; ".join(comp_parts)
                    # Category: vital-signs vs laboratory
                    cats = obj.get("category") or []
                    cat_str = json.dumps(cats).lower()
                    rtype = "vital" if "vital-signs" in cat_str else "lab"
                    ref_low, ref_high = None, None
                    refs = obj.get("referenceRange") or []
                    if isinstance(refs, list) and refs and isinstance(refs[0], dict):
                        ref_low, ref_high = _parse_reference_range(
                            text=str(refs[0].get("text") or ""),
                            low_val=(refs[0].get("low") or {}).get("value"),
                            high_val=(refs[0].get("high") or {}).get("value"),
                        )
                    interp = obj.get("interpretation") or []
                    abn = ""
                    if isinstance(interp, list) and interp:
                        _, ic, itxt = _coding_info(interp[0])
                        ilow = f"{ic} {itxt}".lower()
                        if "high" in ilow or ic in {"H", "HH"}:
                            abn = "high"
                        elif "low" in ilow or ic in {"L", "LL"}:
                            abn = "low"
                        elif "abnormal" in ilow or ic == "A":
                            abn = "abnormal"
                        elif "normal" in ilow or ic == "N":
                            abn = "normal"
                    abn = _compute_abnormal_flag(val_num, ref_low, ref_high, abn)
                    dkey = _make_dedupe_key(rtype, day, name, val_txt)
                    rec = ExtractedHealthClinicalRecord(
                        record_type=rtype,
                        name=name,
                        recorded_at=dt,
                        date_day=day,
                        code_system=sys_s,
                        code=code_s,
                        value_num=val_num,
                        value_text=val_txt,
                        unit=unit,
                        ref_low=ref_low,
                        ref_high=ref_high,
                        abnormal_flag=abn,
                        status=str(obj.get("status") or ""),
                        institution=inst,
                        source_platform=src_plat,
                        dedupe_key=dkey,
                        metadata=rec_meta,
                    )

                elif rt == "Condition":
                    sys_s, code_s, name = _coding_info(obj.get("code"))
                    dt = str(obj.get("onsetDateTime") or obj.get("recordedDate") or "")
                    day = _extract_day(dt)
                    _, _, status = _coding_info(obj.get("clinicalStatus"))
                    dkey = _make_dedupe_key("condition", name, status)
                    rec = ExtractedHealthClinicalRecord(
                        record_type="condition",
                        name=name,
                        recorded_at=dt,
                        date_day=day,
                        code_system=sys_s,
                        code=code_s,
                        status=status,
                        institution=inst,
                        source_platform=src_plat,
                        dedupe_key=dkey,
                    )

                elif rt in {"MedicationRequest", "MedicationDispense"}:
                    sys_s, code_s, name = _coding_info(obj.get("medicationCodeableConcept"))
                    if not name and isinstance(obj.get("medicationReference"), dict):
                        name = str(obj["medicationReference"].get("display") or "").strip()
                    dt = str(obj.get("authoredOn") or obj.get("whenHandedOver") or "")
                    day = _extract_day(dt)
                    status = str(obj.get("status") or "")
                    dosage = ""
                    di = obj.get("dosageInstruction") or []
                    if isinstance(di, list) and di and isinstance(di[0], dict):
                        dosage = str(di[0].get("text") or "").strip()
                    dkey = _make_dedupe_key("medication", day, name)
                    rec = ExtractedHealthClinicalRecord(
                        record_type="medication",
                        name=name,
                        recorded_at=dt,
                        date_day=day,
                        code_system=sys_s,
                        code=code_s,
                        value_text=dosage,
                        status=status,
                        institution=inst,
                        source_platform=src_plat,
                        dedupe_key=dkey,
                    )

                elif rt == "Immunization":
                    sys_s, code_s, name = _coding_info(obj.get("vaccineCode"))
                    dt = str(obj.get("occurrenceDateTime") or "")
                    day = _extract_day(dt)
                    dkey = _make_dedupe_key("immunization", day, name)
                    rec = ExtractedHealthClinicalRecord(
                        record_type="immunization",
                        name=name,
                        recorded_at=dt,
                        date_day=day,
                        code_system=sys_s,
                        code=code_s,
                        status=str(obj.get("status") or ""),
                        institution=inst,
                        source_platform=src_plat,
                        dedupe_key=dkey,
                    )

                elif rt == "Encounter":
                    types = obj.get("type") or []
                    sys_s, code_s, name = _coding_info(types[0]) if isinstance(types, list) and types else ("", "", "Clinical Encounter")
                    per = obj.get("period") if isinstance(obj.get("period"), dict) else {}
                    dt = str(per.get("start") or "")
                    day = _extract_day(dt)
                    prov = ""
                    parts = obj.get("participant") or []
                    if isinstance(parts, list) and parts and isinstance(parts[0], dict):
                        prov = str((parts[0].get("individual") or {}).get("display") or "").strip()
                    dkey = _make_dedupe_key("encounter", day, name, prov)
                    rec = ExtractedHealthClinicalRecord(
                        record_type="encounter",
                        name=name or "Clinical Encounter",
                        recorded_at=dt,
                        date_day=day,
                        code_system=sys_s,
                        code=code_s,
                        status=str(obj.get("status") or ""),
                        provider=prov,
                        institution=inst,
                        source_platform=src_plat,
                        dedupe_key=dkey,
                    )

                elif rt == "Procedure":
                    sys_s, code_s, name = _coding_info(obj.get("code"))
                    dt = str(obj.get("performedDateTime") or (obj.get("performedPeriod") or {}).get("start") or "")
                    day = _extract_day(dt)
                    dkey = _make_dedupe_key("procedure", day, name)
                    rec = ExtractedHealthClinicalRecord(
                        record_type="procedure",
                        name=name,
                        recorded_at=dt,
                        date_day=day,
                        code_system=sys_s,
                        code=code_s,
                        status=str(obj.get("status") or ""),
                        institution=inst,
                        source_platform=src_plat,
                        dedupe_key=dkey,
                    )

                elif rt == "AllergyIntolerance":
                    sys_s, code_s, name = _coding_info(obj.get("code"))
                    dt = str(obj.get("recordedDate") or "")
                    day = _extract_day(dt)
                    dkey = _make_dedupe_key("allergy", name)
                    rec = ExtractedHealthClinicalRecord(
                        record_type="allergy",
                        name=name,
                        recorded_at=dt,
                        date_day=day,
                        code_system=sys_s,
                        code=code_s,
                        status=str(obj.get("criticality") or ""),
                        institution=inst,
                        source_platform=src_plat,
                        dedupe_key=dkey,
                    )

                if rec and rec.name and rec.dedupe_key not in seen_keys:
                    seen_keys.add(rec.dedupe_key)
                    records.append(rec)
                    summary_lines.append(
                        f"[{rec.date_day or 'Undated'}] {rec.record_type.upper()}: {rec.name}"
                        + (f" = {rec.value_text}" if rec.value_text else "")
                        + (f" ({rec.status})" if rec.status else "")
                    )

        dated = sorted(r.date_day for r in records if r.date_day)
        min_d = dated[0] if dated else None
        max_d = dated[-1] if dated else None
        inst_label = ", ".join(sorted(inst_names)) or "Google Health"
        chunks, _ = _chunk_lines(summary_lines, prefix="FHIR Clinical Records")
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Clinical Records (FHIR R4 — {inst_label})",
            mime_type="text/csv",
            content_type="health_record",
            source_platform="kaiser" if "kaiser" in inst_label.lower() else "google_health",
            suggested_domain="Health",
            primary_date=max_d,
            primary_date_type="document_date" if max_d else None,
            chunks=chunks,
            dates=[ExtractedDate(d, "document_date", "export") for d in [min_d, max_d] if d],
            tags=[
                ExtractedTag("topic", "Medical Records", "export"),
                ExtractedTag("topic", "FHIR", "export"),
            ],
            health_clinical_records=records,
            metadata={"record_count": len(records), "institutions": sorted(inst_names), "date_start": min_d, "date_end": max_d},
        )


# ---------------------------------------------------------------------------
# 6. Google Health Coach Conversations Extractor
# ---------------------------------------------------------------------------
class GoogleHealthCoachChatExtractor(BaseExtractor):
    """Parses Google Health UserConversations.csv into a readable chat log."""

    name = "google_health_coach_chat"
    priority = 19

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        return path.name.lower() == "userconversations.csv" and b"conversation_id" in sniff_bytes[:512]

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        lines: list[str] = []
        dates: list[str] = []
        with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
            for row in csv.DictReader(f):
                ts = (row.get("value_time") or "").strip()
                msg = (row.get("message_content") or "").strip()
                if not msg:
                    continue
                day = _extract_day(ts)
                if day:
                    dates.append(day)
                lines.append(f"[{ts[:19]}] {msg}")

        dates.sort()
        min_d = dates[0] if dates else None
        max_d = dates[-1] if dates else None
        chunks, _ = _chunk_lines(lines, prefix="Health Coach Chat")
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Google Health Coach Conversations ({min_d} to {max_d})" if min_d else "Google Health Coach Conversations",
            mime_type="text/csv",
            content_type="chat_log",
            source_platform="google_health",
            suggested_domain="Health",
            primary_date=max_d,
            primary_date_type="document_date" if max_d else None,
            chunks=chunks,
            dates=[ExtractedDate(d, "document_date", "export") for d in [min_d, max_d] if d],
            tags=[ExtractedTag("topic", "Health Coach", "export")],
            metadata={"message_count": len(lines)},
        )


# ---------------------------------------------------------------------------
# 7. HL7 C-CDA Medical Record Extractor (FollowMyHealth + Kaiser IHE_XDM)
# ---------------------------------------------------------------------------
class CcdaMedicalRecordExtractor(BaseExtractor):
    """Parses standalone C-CDA XMLs (FollowMyHealth) and Kaiser IHE_XDM bundles (anchored on METADATA.XML)."""

    name = "ccda_medical_record"
    priority = 20

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.upper() != ".XML":
            return False
        if path.name.upper() == "METADATA.XML":
            anchor, docs = _inspect_ccda_bundle(path.parent)
            return anchor is not None and bool(docs)
        head = decode_bytes(sniff_bytes[:1024])
        return "ClinicalDocument" in head and "urn:hl7-org:v3" in head

    def _parse_single_ccda(
        self,
        xml_path: Path,
        source_platform: str,
        institution: str,
        seen_keys: set[str],
        records: list[ExtractedHealthClinicalRecord],
    ) -> None:
        try:
            root = ET.parse(xml_path).getroot()
        except Exception:
            return

        # Encounter metadata if present
        enc_el = root.find(".//hl7:encompassingEncounter", _HL7_NS)
        if enc_el is not None:
            enc_low = enc_el.find("hl7:effectiveTime/hl7:low", _HL7_NS)
            if enc_low is None:
                enc_low = enc_el.find("hl7:effectiveTime", _HL7_NS)
            enc_dt = enc_low.attrib.get("value", "") if enc_low is not None else ""
            enc_day = _extract_day(enc_dt)
            enc_code = enc_el.find("hl7:code", _HL7_NS)
            enc_name = (enc_code.attrib.get("displayName") if enc_code is not None else None) or "Clinical Visit"
            if enc_day:
                dk = _make_dedupe_key("encounter", enc_day, enc_name)
                if dk not in seen_keys:
                    seen_keys.add(dk)
                    records.append(
                        ExtractedHealthClinicalRecord(
                            record_type="encounter",
                            name=enc_name,
                            recorded_at=enc_dt,
                            date_day=enc_day,
                            institution=institution,
                            source_platform=source_platform,
                            dedupe_key=dk,
                        )
                    )

        for sec in root.findall(".//hl7:section", _HL7_NS):
            stitle = (sec.findtext("hl7:title", "", _HL7_NS) or "").strip().lower()
            if "result" in stitle:
                rtype = "lab"
            elif "vital" in stitle:
                rtype = "vital"
            elif "problem" in stitle or "past medical" in stitle:
                rtype = "condition"
            elif "medication" in stitle or "prescription" in stitle:
                rtype = "medication"
            elif "immunization" in stitle:
                rtype = "immunization"
            elif "procedure" in stitle:
                rtype = "procedure"
            elif "allerg" in stitle:
                rtype = "allergy"
            elif "family history" in stitle:
                rtype = "family_history"
            else:
                continue

            parent_map = {child: parent for parent in sec.iter() for child in parent}

            for obs in sec.findall(".//hl7:observation", _HL7_NS) + sec.findall(".//hl7:substanceAdministration", _HL7_NS) + sec.findall(".//hl7:procedure", _HL7_NS):
                cur: ET.Element | None = obs
                is_negated = False
                while cur is not None:
                    if (cur.attrib.get("negationInd") or "").strip().lower() == "true":
                        is_negated = True
                        break
                    cur = parent_map.get(cur)
                if is_negated:
                    continue
                code_el = obs.find("hl7:code", _HL7_NS)
                name = ""
                code_s = ""
                if code_el is not None:
                    name = (code_el.attrib.get("displayName") or "").strip()
                    code_s = (code_el.attrib.get("code") or "").strip()
                # For medications/immunizations, check consumable manufacturedMaterial
                if not name:
                    mat = obs.find(".//hl7:manufacturedMaterial/hl7:code", _HL7_NS)
                    if mat is not None:
                        name = (mat.attrib.get("displayName") or "").strip()
                        code_s = (mat.attrib.get("code") or "").strip()
                # For problems/allergies, check value[@displayName]
                val_el = obs.find("hl7:value", _HL7_NS)
                val_num = None
                val_txt = ""
                unit = ""
                if val_el is not None:
                    if val_el.attrib.get("value"):
                        val_num = _safe_float(val_el.attrib.get("value"))
                        unit = (val_el.attrib.get("unit") or "").strip()
                        val_txt = f"{val_el.attrib.get('value')} {unit}".strip()
                    elif val_el.attrib.get("displayName"):
                        if rtype in {"condition", "allergy"}:
                            name = val_el.attrib.get("displayName", "").strip()
                        else:
                            val_txt = val_el.attrib.get("displayName", "").strip()
                    elif val_el.text and val_el.text.strip():
                        val_txt = val_el.text.strip()

                if not name or name.lower() in {"problem", "finding", "assertion", "diagnosis"}:
                    continue

                eff = obs.find("hl7:effectiveTime/hl7:low", _HL7_NS)
                if eff is None:
                    eff = obs.find("hl7:effectiveTime", _HL7_NS)
                raw_dt = eff.attrib.get("value", "") if eff is not None else ""
                day = _extract_day(raw_dt)
                status_el = obs.find("hl7:statusCode", _HL7_NS)
                status = (status_el.attrib.get("code") or "") if status_el is not None else ""
                if "resolved" in stitle:
                    status = "resolved"
                elif "active" in stitle and not status:
                    status = "active"

                # Parse referenceRange (<low>/<high> or <text>) and interpretationCode
                ref_low: float | None = None
                ref_high: float | None = None
                rr = obs.find("hl7:referenceRange/hl7:observationRange", _HL7_NS)
                if rr is not None:
                    rr_txt = (rr.findtext("hl7:text", "", _HL7_NS) or "").strip()
                    low_el = rr.find("hl7:value/hl7:low", _HL7_NS)
                    high_el = rr.find("hl7:value/hl7:high", _HL7_NS)
                    low_v = low_el.attrib.get("value") if low_el is not None else None
                    if not low_v and low_el is not None:
                        tr = low_el.find("hl7:translation", _HL7_NS)
                        if tr is not None:
                            low_v = tr.attrib.get("value")
                    high_v = high_el.attrib.get("value") if high_el is not None else None
                    if not high_v and high_el is not None:
                        tr = high_el.find("hl7:translation", _HL7_NS)
                        if tr is not None:
                            high_v = tr.attrib.get("value")
                    ref_low, ref_high = _parse_reference_range(rr_txt, low_v, high_v)

                abn = ""
                interp_el = obs.find("hl7:interpretationCode", _HL7_NS)
                if interp_el is not None:
                    ic = (interp_el.attrib.get("code") or "").strip().upper()
                    if ic in {"H", "HH", "HU"}:
                        abn = "high"
                    elif ic in {"L", "LL", "LU"}:
                        abn = "low"
                    elif ic in {"A", "AA"}:
                        abn = "abnormal"
                    elif ic == "N":
                        abn = "normal"
                abn = _compute_abnormal_flag(val_num, ref_low, ref_high, abn)

                dk = _make_dedupe_key(rtype, day, name, val_txt)
                if dk in seen_keys:
                    continue
                seen_keys.add(dk)
                records.append(
                    ExtractedHealthClinicalRecord(
                        record_type=rtype,
                        name=name,
                        recorded_at=raw_dt,
                        date_day=day,
                        code=code_s,
                        value_num=val_num,
                        value_text=val_txt,
                        unit=unit,
                        ref_low=ref_low,
                        ref_high=ref_high,
                        abnormal_flag=abn,
                        status=status,
                        institution=institution,
                        source_platform=source_platform,
                        dedupe_key=dk,
                    )
                )

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        is_bundle = path.name.upper() == "METADATA.XML"
        full_lower = str(path).lower()
        if "kaiser" in full_lower or is_bundle:
            source_platform = "kaiser"
            institution = "Kaiser Permanente Southern California"
        elif "followmyhealth" in full_lower:
            source_platform = "followmyhealth"
            institution = "FollowMyHealth"
        else:
            source_platform = "local_file"
            institution = "Medical Record"

        if is_bundle:
            _, xml_files = _inspect_ccda_bundle(path.parent)
        else:
            xml_files = [path]
        records: list[ExtractedHealthClinicalRecord] = []
        seen_keys: set[str] = set()
        for xp in xml_files:
            self._parse_single_ccda(xp, source_platform, institution, seen_keys, records)

        dated = sorted(r.date_day for r in records if r.date_day)
        min_d = dated[0] if dated else None
        max_d = dated[-1] if dated else None

        summary_lines = [
            f"[{r.date_day or 'Undated'}] {r.record_type.upper()}: {r.name}"
            + (f" = {r.value_text}" if r.value_text else "")
            + (f" ({r.status})" if r.status else "")
            for r in records
        ]
        chunks, _ = _chunk_lines(summary_lines, prefix="C-CDA Clinical Summary")
        title = (
            f"Kaiser Permanente C-CDA Clinical Bundle ({min_d} to {max_d})"
            if is_bundle and min_d
            else f"{institution} Medical Record ({min_d} to {max_d})"
            if min_d
            else path.stem
        )
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=title,
            mime_type="application/xml",
            content_type="health_record",
            source_platform=source_platform,
            suggested_domain="Health",
            primary_date=max_d,
            primary_date_type="document_date" if max_d else None,
            chunks=chunks,
            dates=[ExtractedDate(d, "document_date", "export") for d in [min_d, max_d] if d],
            tags=[
                ExtractedTag("topic", "Medical Records", "export"),
                ExtractedTag("topic", "C-CDA", "export"),
            ],
            health_clinical_records=records,
            metadata={"xml_files_parsed": len(xml_files), "deduped_records": len(records), "date_start": min_d, "date_end": max_d},
        )


# ---------------------------------------------------------------------------
# 8. 23andMe Health Report Summary PDF & Raw Genome TXT Extractor
# ---------------------------------------------------------------------------
class TwentyThreeAndMeHealthExtractor(BaseExtractor):
    """Extracts 23andMe Health Report Summary PDFs into genetic_report records,
    and indexes 23andMe Raw Genome .txt files as metadata_only (no 963k-row FTS bloat)."""

    name = "23andme_health"
    priority = 20

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        nlow = path.name.lower()
        if "23andme" not in nlow and "23andme" not in str(path.parent).lower():
            return False
        if path.suffix.lower() == ".txt" and (b"# This data file generated by 23andMe" in sniff_bytes[:512] or "genome" in nlow):
            return True
        if path.suffix.lower() == ".pdf" and ("health report" in nlow or "report summary" in nlow):
            return True
        return False

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        if path.suffix.lower() == ".txt":
            snp_count = 0
            gen_date = _extract_day(path.name)
            with path.open("r", encoding="utf-8", errors="replace") as f:
                for line in f:
                    if not line.startswith("#") and line.strip():
                        snp_count += 1
            return ExtractionResult(
                extractor_name=self.name,
                extraction_status="metadata_only",
                title=path.stem,
                mime_type="text/plain",
                content_type="genealogy",
                source_platform="23andme",
                suggested_domain="Health",
                primary_date=gen_date or None,
                primary_date_type="created" if gen_date else None,
                chunks=[
                    ExtractedChunk(
                        locator="Genome Metadata",
                        text=f"23andMe Raw Genotype File ({path.name}): {snp_count:,} SNPs archived for reference (raw genotypes excluded from full-text search).",
                    )
                ],
                dates=[ExtractedDate(gen_date, "created", "export")] if gen_date else [],
                tags=[ExtractedTag("topic", "Genetics", "export"), ExtractedTag("topic", "23andMe", "export")],
                metadata={"snp_count": snp_count, "raw_genome": True},
            )

        # 23andMe Health Report Summary PDF
        import pypdf

        reader = pypdf.PdfReader(str(path))
        pages_text = [(pg.extract_text() or "") for pg in reader.pages]
        full_text = "\n".join(pages_text)
        report_date = _extract_day(path.name) or "2026-12-18"

        records: list[ExtractedHealthClinicalRecord] = []
        seen: set[str] = set()
        result_patterns = [
            ("Variant detected, not likely at risk", "detected"),
            ("Variants detected", "detected"),
            ("Variant detected", "detected"),
            ("Variants not detected", "not_detected"),
            ("Variant not detected", "not_detected"),
            ("Typical likelihood", "normal"),
            ("Slightly increased likelihood", "abnormal"),
            ("Increased likelihood", "abnormal"),
            ("Decreased likelihood", "normal"),
            ("Likely to", "normal"),
            ("Less likely to", "normal"),
            ("More likely to", "normal"),
        ]
        current_section = "Health Report"
        for raw_line in full_text.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            for sec_hdr in ("Health Predispositions", "Carrier Status", "Wellness", "Traits", "Pharmacogenetics"):
                if line.startswith(sec_hdr):
                    current_section = sec_hdr
                    break
            for phrase, flag in result_patterns:
                idx = line.find(phrase)
                if idx > 2:
                    cond_name = line[:idx].strip(" -–—:")
                    val_txt = line[idx:].strip()
                    if len(cond_name) >= 3 and len(cond_name) <= 100:
                        dk = _make_dedupe_key("genetic_report", cond_name)
                        if dk not in seen:
                            seen.add(dk)
                            records.append(
                                ExtractedHealthClinicalRecord(
                                    record_type="genetic_report",
                                    name=cond_name,
                                    recorded_at=report_date,
                                    date_day=report_date,
                                    value_text=val_txt,
                                    abnormal_flag=flag,
                                    status=current_section,
                                    institution="23andMe",
                                    source_platform="23andme",
                                    dedupe_key=dk,
                                )
                            )
                    break

        chunks = [
            ExtractedChunk(locator=f"Page {i + 1}", text=txt.strip())
            for i, txt in enumerate(pages_text)
            if txt.strip()
        ]
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=path.stem,
            mime_type="application/pdf",
            content_type="health_record",
            source_platform="23andme",
            suggested_domain="Health",
            primary_date=report_date,
            primary_date_type="document_date",
            chunks=chunks,
            dates=[ExtractedDate(report_date, "document_date", "document")],
            tags=[
                ExtractedTag("topic", "Genetics", "export"),
                ExtractedTag("topic", "23andMe", "export"),
            ],
            health_clinical_records=records,
            metadata={"pages": len(reader.pages), "parsed_reports": len(records)},
        )


# ---------------------------------------------------------------------------
# 9. Clinical PDF Extractor (Kaiser Health Summaries & Psychiatry Notes)
# ---------------------------------------------------------------------------
class ClinicalPdfExtractor(BaseExtractor):
    """Classifies and extracts Kaiser Permanente Health Summary & Psychiatry PDFs cleanly."""

    name = "clinical_pdf"
    priority = 22

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".pdf":
            return False
        low = path.name.lower()
        return low.startswith("kaiser permanente") or low.startswith("kaiser psychiatry")

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        import pypdf

        reader = pypdf.PdfReader(str(path))
        doc_date = _extract_day(path.name)
        chunks: list[ExtractedChunk] = []
        # Bound extraction cleanly on huge 794-page PDFs (chunk in groups of 5 pages)
        buf: list[str] = []
        buf_start = 1
        for idx, pg in enumerate(reader.pages, start=1):
            txt = (pg.extract_text() or "").strip()
            if txt:
                buf.append(txt)
            if len(buf) >= 5 or idx == len(reader.pages):
                joined = "\n\n".join(buf).strip()
                if joined:
                    loc = f"Pages {buf_start}–{idx}" if idx > buf_start else f"Page {idx}"
                    chunks.append(ExtractedChunk(locator=loc, text=joined[:12000]))
                buf = []
                buf_start = idx + 1

        is_psych = "psychiatry" in path.name.lower()
        tags = [ExtractedTag("topic", "Medical Records", "export")]
        if is_psych:
            tags.append(ExtractedTag("topic", "Mental Health", "export"))
            tags.append(ExtractedTag("topic", "Psychiatry", "export"))

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=path.stem,
            mime_type="application/pdf",
            content_type="health_record",
            source_platform="kaiser",
            suggested_domain="Health",
            primary_date=doc_date or None,
            primary_date_type="document_date" if doc_date else None,
            chunks=chunks,
            dates=[ExtractedDate(doc_date, "document_date", "document")] if doc_date else [],
            tags=tags,
            metadata={"pages": len(reader.pages), "is_psychiatry": is_psych},
        )
