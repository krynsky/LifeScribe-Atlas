"""Repository for structured health biometrics, workouts, and longitudinal clinical records."""

from __future__ import annotations

import json
import re
from collections import defaultdict
from typing import Any

from lifescribe.db.connection import Database


# Source priority order for resolving canonical daily values when multiple wearables/scales report the same date.
_BODY_COMP_PRIORITY = {"wyze": 3, "withings": 2, "google_health": 1, "oura": 0}
_SLEEP_RECOVERY_PRIORITY = {"oura": 3, "google_health": 2, "withings": 1, "wyze": 0}
_ACTIVITY_PRIORITY = {"google_health": 3, "oura": 2, "withings": 1, "wyze": 0}

_BODY_FIELDS = ("weight_kg", "body_fat_pct", "muscle_pct", "water_pct", "bone_pct", "bmi")
_SLEEP_FIELDS = (
    "hrv_rmssd",
    "spo2_avg",
    "resp_rate",
    "temp_dev_c",
    "readiness_score",
    "sleep_score",
    "sleep_total_min",
    "sleep_deep_min",
    "sleep_rem_min",
    "sleep_light_min",
    "sleep_awake_min",
    "sleep_efficiency",
    "bedtime_start",
    "bedtime_end",
)
_ACTIVITY_FIELDS = (
    "steps",
    "distance_m",
    "floors",
    "active_min_light",
    "active_min_moderate",
    "active_min_vigorous",
    "calories_total",
    "calories_active",
    "rhr_bpm",
    "hr_min",
    "hr_avg",
    "hr_max",
    "vo2max",
    "acwr_ratio",
)


class HealthRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def replace_item_daily_metrics(self, item_id: str, metrics: list[dict[str, Any]]) -> int:
        """Replace all structured daily health metric rows associated with an archive item."""
        with self.db.write() as conn:
            conn.execute("DELETE FROM health_daily_metrics WHERE item_id = ?", (item_id,))
            if not metrics:
                return 0
            rows = [
                (
                    item_id,
                    str(m.get("date_day") or ""),
                    int(m.get("year") or 0),
                    int(m.get("month") or 0),
                    str(m.get("source_platform") or ""),
                    m.get("steps"),
                    m.get("distance_m"),
                    m.get("floors"),
                    m.get("active_min_light"),
                    m.get("active_min_moderate"),
                    m.get("active_min_vigorous"),
                    m.get("calories_total"),
                    m.get("calories_active"),
                    m.get("rhr_bpm"),
                    m.get("hr_min"),
                    m.get("hr_avg"),
                    m.get("hr_max"),
                    m.get("hrv_rmssd"),
                    m.get("spo2_avg"),
                    m.get("resp_rate"),
                    m.get("temp_dev_c"),
                    m.get("vo2max"),
                    m.get("readiness_score"),
                    m.get("sleep_score"),
                    m.get("sleep_total_min"),
                    m.get("sleep_deep_min"),
                    m.get("sleep_rem_min"),
                    m.get("sleep_light_min"),
                    m.get("sleep_awake_min"),
                    m.get("sleep_efficiency"),
                    m.get("bedtime_start"),
                    m.get("bedtime_end"),
                    m.get("weight_kg"),
                    m.get("body_fat_pct"),
                    m.get("muscle_pct"),
                    m.get("water_pct"),
                    m.get("bone_pct"),
                    m.get("bmi"),
                    m.get("acwr_ratio"),
                    json.dumps(m.get("metadata") or {}, ensure_ascii=False),
                )
                for m in metrics
                if m.get("date_day")
            ]
            if not rows:
                return 0
            conn.executemany(
                """
                INSERT INTO health_daily_metrics (
                    item_id, date_day, year, month, source_platform,
                    steps, distance_m, floors,
                    active_min_light, active_min_moderate, active_min_vigorous,
                    calories_total, calories_active,
                    rhr_bpm, hr_min, hr_avg, hr_max, hrv_rmssd, spo2_avg, resp_rate,
                    temp_dev_c, vo2max, readiness_score,
                    sleep_score, sleep_total_min, sleep_deep_min, sleep_rem_min,
                    sleep_light_min, sleep_awake_min, sleep_efficiency,
                    bedtime_start, bedtime_end,
                    weight_kg, body_fat_pct, muscle_pct, water_pct, bone_pct, bmi,
                    acwr_ratio, metadata_json
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                rows,
            )
            return len(rows)

    def replace_item_workouts(self, item_id: str, workouts: list[dict[str, Any]]) -> int:
        """Replace all structured workout rows associated with an archive item."""
        with self.db.write() as conn:
            conn.execute("DELETE FROM health_workouts WHERE item_id = ?", (item_id,))
            if not workouts:
                return 0
            rows = [
                (
                    item_id,
                    str(w.get("date_day") or ""),
                    str(w.get("started_at") or ""),
                    str(w.get("ended_at") or ""),
                    str(w.get("activity_type") or ""),
                    w.get("duration_sec"),
                    w.get("distance_m"),
                    w.get("calories"),
                    w.get("steps"),
                    w.get("avg_hr"),
                    w.get("peak_hr"),
                    w.get("elevation_gain_m"),
                    w.get("cardio_load"),
                    str(w.get("source_platform") or ""),
                    json.dumps(w.get("metadata") or {}, ensure_ascii=False),
                )
                for w in workouts
                if w.get("date_day")
            ]
            if not rows:
                return 0
            conn.executemany(
                """
                INSERT INTO health_workouts (
                    item_id, date_day, started_at, ended_at, activity_type,
                    duration_sec, distance_m, calories, steps, avg_hr, peak_hr,
                    elevation_gain_m, cardio_load, source_platform, metadata_json
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                rows,
            )
            return len(rows)

    def replace_item_clinical_records(self, item_id: str, records: list[dict[str, Any]]) -> int:
        """Replace all structured clinical/genetic records associated with an archive item."""
        with self.db.write() as conn:
            conn.execute("DELETE FROM health_clinical_records WHERE item_id = ?", (item_id,))
            if not records:
                return 0
            rows = [
                (
                    item_id,
                    str(r.get("record_type") or "note"),
                    str(r.get("recorded_at") or ""),
                    str(r.get("date_day") or ""),
                    int(r.get("year") or (int(str(r.get("date_day") or "")[:4]) if len(str(r.get("date_day") or "")) >= 4 and str(r.get("date_day") or "")[:4].isdigit() else 0)),
                    str(r.get("code_system") or ""),
                    str(r.get("code") or ""),
                    str(r.get("name") or ""),
                    r.get("value_num"),
                    str(r.get("value_text") or ""),
                    str(r.get("unit") or ""),
                    r.get("ref_low"),
                    r.get("ref_high"),
                    str(r.get("abnormal_flag") or ""),
                    str(r.get("status") or ""),
                    str(r.get("provider") or ""),
                    str(r.get("institution") or ""),
                    str(r.get("source_platform") or ""),
                    str(r.get("dedupe_key") or ""),
                    json.dumps(r.get("metadata") or {}, ensure_ascii=False),
                )
                for r in records
                if r.get("name")
            ]
            if not rows:
                return 0
            conn.executemany(
                """
                INSERT INTO health_clinical_records (
                    item_id, record_type, recorded_at, date_day, year,
                    code_system, code, name, value_num, value_text, unit,
                    ref_low, ref_high, abnormal_flag, status, provider,
                    institution, source_platform, dedupe_key, metadata_json
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                rows,
            )
            return len(rows)

    def get_canonical_daily_metrics(
        self,
        *,
        date_from: str | None = None,
        date_to: str | None = None,
    ) -> list[dict[str, Any]]:
        """Return deduplicated canonical daily metrics merged across sources using source-priority rules."""
        clauses: list[str] = []
        params: list[Any] = []
        if date_from:
            clauses.append("date_day >= ?")
            params.append(date_from)
        if date_to:
            clauses.append("date_day <= ?")
            params.append(date_to)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self.db.read() as conn:
            raw_rows = conn.execute(
                f"SELECT * FROM health_daily_metrics {where} ORDER BY date_day ASC",
                params,
            ).fetchall()

        by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in raw_rows:
            by_day[r["date_day"]].append(dict(r))

        merged: list[dict[str, Any]] = []
        for day in sorted(by_day.keys()):
            rows = by_day[day]
            out: dict[str, Any] = {
                "date_day": day,
                "year": rows[0]["year"],
                "month": rows[0]["month"],
                "sources": sorted({r["source_platform"] for r in rows if r["source_platform"]}),
            }
            for field_list, prio_map in (
                (_BODY_FIELDS, _BODY_COMP_PRIORITY),
                (_SLEEP_FIELDS, _SLEEP_RECOVERY_PRIORITY),
                (_ACTIVITY_FIELDS, _ACTIVITY_PRIORITY),
            ):
                ranked = sorted(rows, key=lambda r: prio_map.get(r["source_platform"], 0), reverse=True)
                for col in field_list:
                    val = None
                    for cand in ranked:
                        if cand.get(col) is not None and cand.get(col) != "":
                            val = cand[col]
                            break
                    out[col] = val
            merged.append(out)
        return merged

    def get_summary_counts(self) -> dict[str, Any]:
        """Return high-level counts and date coverage across all health tables."""
        with self.db.read() as conn:
            daily = conn.execute(
                "SELECT COUNT(*) AS raw_rows, COUNT(DISTINCT date_day) AS distinct_days, MIN(date_day) AS min_day, MAX(date_day) AS max_day FROM health_daily_metrics"
            ).fetchone()
            daily_by_src = conn.execute(
                "SELECT source_platform, COUNT(*) AS cnt, MIN(date_day) AS min_day, MAX(date_day) AS max_day FROM health_daily_metrics GROUP BY source_platform ORDER BY cnt DESC"
            ).fetchall()
            workouts = conn.execute(
                "SELECT COUNT(*) AS cnt, MIN(date_day) AS min_day, MAX(date_day) AS max_day FROM health_workouts"
            ).fetchone()
            clin_by_type = conn.execute(
                "SELECT record_type, COUNT(*) AS raw_cnt, COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END) AS unique_cnt FROM health_clinical_records GROUP BY record_type ORDER BY unique_cnt DESC"
            ).fetchall()
            clin_span = conn.execute(
                "SELECT MIN(date_day) AS min_day, MAX(date_day) AS max_day FROM health_clinical_records WHERE date_day != ''"
            ).fetchone()
        return {
            "daily_metrics": dict(daily) if daily else {},
            "daily_by_source": [dict(r) for r in daily_by_src],
            "workouts": dict(workouts) if workouts else {},
            "clinical_by_type": [dict(r) for r in clin_by_type],
            "clinical_span": dict(clin_span) if clin_span else {},
        }

    # ------------------------------------------------------------------
    # Analytics & UI Query Methods (powering /api/health/* endpoints)
    # ------------------------------------------------------------------

    @staticmethod
    def _normalize_lab_name(raw: str) -> str:
        s = (raw or "").strip()
        low = s.lower()
        aliases = {
            "triglyceride": "Triglycerides",
            "triglycerides": "Triglycerides",
            "hgba1c%": "Hemoglobin A1c",
            "hemoglobin a1c": "Hemoglobin A1c",
            "hba1c": "Hemoglobin A1c",
            "ldl calculated": "LDL Cholesterol",
            "ldl chol, calculated": "LDL Cholesterol",
            "ldl cholesterol": "LDL Cholesterol",
            "ldl-cholesterol": "LDL Cholesterol",
            "hdl cholesterol": "HDL Cholesterol",
            "hdl": "HDL Cholesterol",
            "cholesterol": "Total Cholesterol",
            "cholesterol total": "Total Cholesterol",
            "cholesterol, total": "Total Cholesterol",
            "cholesterol, non-hdl": "Non-HDL Cholesterol",
            "cholesterol/high density lipoprotein": "Chol / HDL Ratio",
            "chol/hdlc ratio": "Chol / HDL Ratio",
            "cholesterol/hdlc": "Chol / HDL Ratio",
            "potassium": "Potassium",
            "sodium": "Sodium",
            "chloride": "Chloride",
            "creatinine": "Creatinine",
            "glucose": "Glucose",
            "glucose, fasting": "Glucose, Fasting",
            "alt": "ALT (Liver)",
            "ast": "AST (Liver)",
            "alkaline phosphatase": "Alkaline Phosphatase",
            "albumin": "Albumin",
            "albumin/globulin ratio": "Albumin/Globulin Ratio",
            "a/g ratio": "Albumin/Globulin Ratio",
            "globulin": "Globulin",
            "tsh": "TSH (Thyroid)",
            "protein, total": "Total Protein",
            "mcv": "MCV",
            "mch": "MCH",
            "mchc": "MCHC",
            "hgb": "Hemoglobin",
            "hemoglobin": "Hemoglobin",
            "hct": "Hematocrit",
            "hct, auto": "Hematocrit",
            "hematocrit": "Hematocrit",
            "wbc": "WBC",
            "wbc's auto": "WBC",
            "rbc": "RBC",
            "rbc, auto": "RBC",
            "rdw, blood": "RDW",
            "platelets": "Platelets",
            "platelet count": "Platelets",
            "platelets, automated count": "Platelets",
            "egfr": "eGFR",
            "glomerular filtration rate": "eGFR",
            "bun": "BUN",
            "calcium": "Calcium",
            "carbon dioxide": "CO2",
            "co2": "CO2",
            "bilirubin, total": "Total Bilirubin",
            "bilirubin total": "Total Bilirubin",
            "bilirubin, indirect": "Indirect Bilirubin",
            "vitamin d, 25-hydroxy": "Vitamin D",
            "psa": "PSA",
        }
        if low in aliases:
            return aliases[low]
        if s.isupper() and len(s) > 4:
            return s.title()
        return s

    # Standard adult clinical reference ranges used ONLY as fallback when a lab export omits ref_low/ref_high
    _STANDARD_LAB_REF_RANGES: dict[str, tuple[float | None, float | None, str]] = {
        "Total Cholesterol": (None, 199.0, "mg/dL"),
        "Triglycerides": (None, 149.0, "mg/dL"),
        "HDL Cholesterol": (40.0, None, "mg/dL"),
        "LDL Cholesterol": (None, 99.0, "mg/dL"),
        "Non-HDL Cholesterol": (None, 129.0, "mg/dL"),
        "Chol / HDL Ratio": (None, 3.9, ""),
        "Hemoglobin A1c": (4.6, 5.6, "%"),
        "Glucose": (65.0, 99.0, "mg/dL"),
        "Glucose, Fasting": (70.0, 99.0, "mg/dL"),
        "Potassium": (3.5, 5.1, "mEq/L"),
        "Sodium": (136.0, 145.0, "mEq/L"),
        "Chloride": (98.0, 111.0, "mEq/L"),
        "CO2": (19.0, 29.0, "mEq/L"),
        "Creatinine": (0.72, 1.25, "mg/dL"),
        "eGFR": (60.0, None, "mL/min"),
        "BUN": (7.0, 25.0, "mg/dL"),
        "Calcium": (8.5, 10.5, "mg/dL"),
        "ALT (Liver)": (9.0, 46.0, "U/L"),
        "AST (Liver)": (10.0, 40.0, "U/L"),
        "Alkaline Phosphatase": (38.0, 126.0, "U/L"),
        "Albumin": (3.5, 5.1, "g/dL"),
        "Total Protein": (6.0, 8.3, "g/dL"),
        "Globulin": (1.9, 3.7, "g/dL"),
        "Albumin/Globulin Ratio": (1.0, 2.5, ""),
        "Total Bilirubin": (0.2, 1.2, "mg/dL"),
        "Indirect Bilirubin": (0.0, 1.2, "mg/dL"),
        "TSH (Thyroid)": (0.35, 4.0, "mcIU/mL"),
        "Hemoglobin": (13.5, 17.5, "g/dL"),
        "Hematocrit": (41.0, 51.0, "%"),
        "MCV": (80.0, 98.0, "fL"),
        "MCH": (27.0, 35.0, "pg"),
        "MCHC": (32.0, 36.0, "g/dL"),
        "WBC": (4.0, 11.0, "x1000/mcL"),
        "RBC": (4.5, 5.9, "Mill/mcL"),
        "RDW": (11.5, 14.5, "%"),
        "Platelets": (130.0, 400.0, "x1000/mcL"),
        "PSA": (None, 4.0, "ng/mL"),
        "Vitamin D": (30.0, 100.0, "ng/mL"),
        "Absolute Basophils": (0.0, 200.0, "cells/uL"),
        "Absolute Eosinophils": (15.0, 500.0, "cells/uL"),
        "Absolute Monocytes": (200.0, 950.0, "cells/uL"),
        "Absolute Neutrophils": (1500.0, 7800.0, "cells/uL"),
        "Basophils": (0.0, 2.0, "%"),
        "Eosinophils": (0.0, 6.0, "%"),
    }

    @staticmethod
    def _fmt_num(v: float) -> str:
        return str(int(v)) if float(v).is_integer() else f"{v:g}"

    @staticmethod
    def _clean_unit(unit: str) -> str:
        u = (unit or "").strip()
        if u in {"1", "(calc)"}:
            return ""
        u = re.sub(r"_\(c(?:alc)?\)?$", "", u, flags=re.I).strip()
        return u

    @classmethod
    def _format_ref_label(cls, ref_low: float | None, ref_high: float | None, unit: str = "") -> str:
        cu = cls._clean_unit(unit)
        u = f" {cu}" if cu else ""
        if ref_low is not None and ref_high is not None:
            return f"{cls._fmt_num(ref_low)}–{cls._fmt_num(ref_high)}{u}"
        if ref_high is not None:
            return f"<= {cls._fmt_num(ref_high)}{u}"
        if ref_low is not None:
            return f">= {cls._fmt_num(ref_low)}{u}"
        return ""

    _NOISE_CLINICAL_SQL = (
        "lower(name) NOT IN ('status', 'active', 'resolved', 'recurrence', "
        "'criticality', 'narrative', 'units', 'medication instructions')"
    )

    @staticmethod
    def _categorize_lab(name: str) -> str:
        low = (name or "").lower()
        if any(k in low for k in ("cholesterol", "triglyceride", "hdl", "ldl", "lipid")):
            return "Lipids"
        if any(k in low for k in ("glucose", "a1c", "creatinine", "egfr", "bun", "sodium", "potassium", "chloride", "co2", "calcium", "anion", "osmolality")):
            return "Metabolic & Kidney"
        if any(k in low for k in ("alt", "ast", "alkaline", "bilirubin", "albumin", "protein", "globulin")):
            return "Liver"
        if any(k in low for k in ("wbc", "rbc", "hemoglobin", "hematocrit", "platelet", "mcv", "mch", "rdw", "neutrophil", "lymphocyte", "monocyte", "eosinophil", "basophil", "mpv")):
            return "Blood Count (CBC)"
        if any(k in low for k in ("tsh", "thyroid", "psa", "vitamin", "iron", "ferritin", "b12", "folate", "testosterone", "cortisol")):
            return "Thyroid & Screening"
        return "Other"

    @staticmethod
    def _is_real_biometric_day(m: dict[str, Any]) -> bool:
        return any(
            m.get(k) is not None
            for k in (
                "steps",
                "sleep_total_min",
                "weight_kg",
                "rhr_bpm",
                "hrv_rmssd",
                "vo2max",
                "body_fat_pct",
                "readiness_score",
            )
        )

    @staticmethod
    def _eval_flag(val: float | None, ref_low: float | None, ref_high: float | None, existing: str = "") -> str:
        if val is not None and (ref_low is not None or ref_high is not None):
            if ref_high is not None and val > ref_high:
                return "high"
            if ref_low is not None and val < ref_low:
                return "low"
            return "normal"
        return existing or ""

    def get_overview(self, *, year: int | None = None) -> dict[str, Any]:
        """Return KPIs, available years, yearly summary, adaptive biometric series, and calendar heatmap."""
        all_merged = self.get_canonical_daily_metrics()
        real_merged = [m for m in all_merged if self._is_real_biometric_day(m)]

        # Yearly summary across all years (biometrics + clinical)
        by_year: dict[int, list[dict[str, Any]]] = defaultdict(list)
        for m in real_merged:
            if m.get("year"):
                by_year[m["year"]].append(m)

        with self.db.read() as conn:
            wk_by_year = {
                int(r["yr"]): int(r["cnt"])
                for r in conn.execute(
                    "SELECT CAST(substr(date_day, 1, 4) AS INTEGER) AS yr, COUNT(*) AS cnt FROM health_workouts WHERE length(date_day) >= 4 GROUP BY yr"
                ).fetchall()
                if r["yr"]
            }
            enc_by_year = {
                int(r["yr"]): int(r["cnt"])
                for r in conn.execute(
                    f"SELECT CAST(substr(date_day, 1, 4) AS INTEGER) AS yr, COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END) AS cnt FROM health_clinical_records WHERE record_type = 'encounter' AND length(date_day) >= 4 AND {self._NOISE_CLINICAL_SQL} GROUP BY yr"
                ).fetchall()
                if r["yr"]
            }
            clin_by_year = {
                int(r["yr"]): int(r["cnt"])
                for r in conn.execute(
                    f"""
                    SELECT CAST(substr(date_day, 1, 4) AS INTEGER) AS yr, COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END) AS cnt
                    FROM health_clinical_records
                    WHERE length(date_day) >= 4 AND {self._NOISE_CLINICAL_SQL}
                    GROUP BY yr
                    """
                ).fetchall()
                if r["yr"]
            }
            labs_by_year = {
                int(r["yr"]): int(r["cnt"])
                for r in conn.execute(
                    f"""
                    SELECT CAST(substr(date_day, 1, 4) AS INTEGER) AS yr, COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END) AS cnt
                    FROM health_clinical_records
                    WHERE record_type = 'lab' AND length(date_day) >= 4 AND {self._NOISE_CLINICAL_SQL}
                    GROUP BY yr
                    """
                ).fetchall()
                if r["yr"]
            }
            total_workouts = int(conn.execute("SELECT COUNT(*) FROM health_workouts").fetchone()[0])
            total_clinical = int(
                conn.execute(
                    f"SELECT COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END) FROM health_clinical_records WHERE {self._NOISE_CLINICAL_SQL}"
                ).fetchone()[0]
            )
            abnormal_labs_count = int(
                conn.execute(
                    f"""
                    SELECT COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END)
                    FROM health_clinical_records
                    WHERE record_type = 'lab' AND abnormal_flag IN ('high', 'low', 'abnormal') AND {self._NOISE_CLINICAL_SQL}
                    """
                ).fetchone()[0]
            )
            daily_cnt_by_item = {
                r["item_id"]: int(r["cnt"])
                for r in conn.execute(
                    """
                    SELECT item_id, COUNT(DISTINCT date_day) AS cnt
                    FROM health_daily_metrics
                    WHERE steps IS NOT NULL OR sleep_total_min IS NOT NULL OR weight_kg IS NOT NULL
                       OR rhr_bpm IS NOT NULL OR hrv_rmssd IS NOT NULL OR body_fat_pct IS NOT NULL
                    GROUP BY item_id
                    """
                ).fetchall()
            }
            workout_cnt_by_item = {
                r["item_id"]: int(r["cnt"])
                for r in conn.execute("SELECT item_id, COUNT(*) AS cnt FROM health_workouts GROUP BY item_id").fetchall()
            }
            clin_cnt_by_item = {
                r["item_id"]: int(r["cnt"])
                for r in conn.execute(
                    f"SELECT item_id, COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END) AS cnt FROM health_clinical_records WHERE {self._NOISE_CLINICAL_SQL} GROUP BY item_id"
                ).fetchall()
            }
            source_items = []
            for r in conn.execute(
                """
                SELECT id, title, source_platform, content_type, extraction_status, primary_date, word_count
                FROM items
                WHERE domain = 'Health' AND parent_item_id IS NULL
                ORDER BY COALESCE(primary_date, '') DESC, title ASC
                """
            ).fetchall():
                d = dict(r)
                d["daily_count"] = daily_cnt_by_item.get(d["id"], 0)
                d["workout_count"] = workout_cnt_by_item.get(d["id"], 0)
                d["clinical_count"] = clin_cnt_by_item.get(d["id"], 0)
                source_items.append(d)

            encounters_for_overlay = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT date_day, name, institution, record_type, item_id
                    FROM health_clinical_records
                    WHERE record_type IN ('encounter', 'procedure') AND date_day != '' AND {self._NOISE_CLINICAL_SQL}
                    GROUP BY CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END
                    ORDER BY date_day ASC
                    """
                ).fetchall()
            ]

        all_data_years = sorted(
            set(by_year.keys()) | set(wk_by_year.keys()) | set(clin_by_year.keys())
        )
        years_avail = sorted(all_data_years, reverse=True)
        min_span_yr = min(all_data_years) if all_data_years else None
        max_span_yr = max(all_data_years) if all_data_years else None

        def _avg(vals: list[float | int | None], digits: int = 1) -> float | None:
            clean = [float(v) for v in vals if v is not None]
            return round(sum(clean) / len(clean), digits) if clean else None

        yearly_summary: list[dict[str, Any]] = []
        if min_span_yr is not None and max_span_yr is not None:
            for yr in range(min_span_yr, max_span_yr + 1):
                rows = by_year.get(yr, [])
                avg_kg = _avg([r["weight_kg"] for r in rows], 2)
                avg_sleep_m = _avg([r["sleep_total_min"] for r in rows], 1)
                yearly_summary.append(
                    {
                        "year": yr,
                        "tracked_days": len(rows),
                        "avg_weight_lb": round(avg_kg * 2.20462262, 1) if avg_kg is not None else None,
                        "avg_body_fat_pct": _avg([r["body_fat_pct"] for r in rows], 1),
                        "avg_steps": _avg([r["steps"] for r in rows], 0),
                        "avg_sleep_hr": round(avg_sleep_m / 60.0, 2) if avg_sleep_m is not None else None,
                        "avg_rhr": _avg([r["rhr_bpm"] for r in rows], 1),
                        "avg_hrv": _avg([r["hrv_rmssd"] for r in rows], 1),
                        "avg_vo2max": _avg([r["vo2max"] for r in rows], 1),
                        "workouts": wk_by_year.get(yr, 0),
                        "encounters": enc_by_year.get(yr, 0),
                        "clinical_events": clin_by_year.get(yr, 0),
                        "labs_count": labs_by_year.get(yr, 0),
                    }
                )

        scoped = [m for m in real_merged if (year is None or m["year"] == year)]

        # Adaptive series: daily when single year selected, monthly rollups when viewing All Years
        series: list[dict[str, Any]] = []
        if year is not None:
            for m in scoped:
                series.append(
                    {
                        "label": m["date_day"],
                        "date_day": m["date_day"],
                        "weight_lb": round(m["weight_kg"] * 2.20462262, 1) if m["weight_kg"] is not None else None,
                        "body_fat_pct": m["body_fat_pct"],
                        "muscle_pct": m["muscle_pct"],
                        "bmi": m["bmi"],
                        "steps": m["steps"],
                        "distance_mi": round(m["distance_m"] / 1609.344, 2) if m["distance_m"] is not None else None,
                        "floors": m["floors"],
                        "active_min_light": m["active_min_light"],
                        "active_min_moderate": m["active_min_moderate"],
                        "active_min_vigorous": m["active_min_vigorous"],
                        "sleep_hr": round(m["sleep_total_min"] / 60.0, 2) if m["sleep_total_min"] is not None else None,
                        "sleep_deep_min": m["sleep_deep_min"],
                        "sleep_rem_min": m["sleep_rem_min"],
                        "sleep_light_min": m["sleep_light_min"],
                        "sleep_awake_min": m["sleep_awake_min"],
                        "sleep_efficiency": m["sleep_efficiency"],
                        "sleep_score": m["sleep_score"],
                        "readiness_score": m["readiness_score"],
                        "rhr_bpm": m["rhr_bpm"],
                        "hrv_rmssd": m["hrv_rmssd"],
                        "vo2max": m["vo2max"],
                        "spo2_avg": m["spo2_avg"],
                        "resp_rate": m["resp_rate"],
                        "temp_dev_c": m["temp_dev_c"],
                        "sources": m["sources"],
                    }
                )
        else:
            by_month: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for m in scoped:
                by_month[m["date_day"][:7]].append(m)
            for ym in sorted(by_month.keys()):
                rows = by_month[ym]
                avg_kg = _avg([r["weight_kg"] for r in rows], 2)
                avg_sleep_m = _avg([r["sleep_total_min"] for r in rows], 1)
                avg_dist_m = _avg([r["distance_m"] for r in rows], 1)
                series.append(
                    {
                        "label": ym,
                        "date_day": f"{ym}-01",
                        "weight_lb": round(avg_kg * 2.20462262, 1) if avg_kg is not None else None,
                        "body_fat_pct": _avg([r["body_fat_pct"] for r in rows], 1),
                        "muscle_pct": _avg([r["muscle_pct"] for r in rows], 1),
                        "bmi": _avg([r["bmi"] for r in rows], 1),
                        "steps": _avg([r["steps"] for r in rows], 0),
                        "distance_mi": round(avg_dist_m / 1609.344, 2) if avg_dist_m is not None else None,
                        "floors": _avg([r["floors"] for r in rows], 1),
                        "active_min_light": _avg([r["active_min_light"] for r in rows], 0),
                        "active_min_moderate": _avg([r["active_min_moderate"] for r in rows], 0),
                        "active_min_vigorous": _avg([r["active_min_vigorous"] for r in rows], 0),
                        "sleep_hr": round(avg_sleep_m / 60.0, 2) if avg_sleep_m is not None else None,
                        "sleep_deep_min": _avg([r["sleep_deep_min"] for r in rows], 1),
                        "sleep_rem_min": _avg([r["sleep_rem_min"] for r in rows], 1),
                        "sleep_light_min": _avg([r["sleep_light_min"] for r in rows], 1),
                        "sleep_awake_min": _avg([r["sleep_awake_min"] for r in rows], 1),
                        "sleep_efficiency": _avg([r["sleep_efficiency"] for r in rows], 1),
                        "sleep_score": _avg([r["sleep_score"] for r in rows], 1),
                        "readiness_score": _avg([r["readiness_score"] for r in rows], 1),
                        "rhr_bpm": _avg([r["rhr_bpm"] for r in rows], 1),
                        "hrv_rmssd": _avg([r["hrv_rmssd"] for r in rows], 1),
                        "vo2max": _avg([r["vo2max"] for r in rows], 1),
                        "spo2_avg": _avg([r["spo2_avg"] for r in rows], 1),
                        "resp_rate": _avg([r["resp_rate"] for r in rows], 1),
                        "temp_dev_c": _avg([r["temp_dev_c"] for r in rows], 2),
                    }
                )

        # Heatmap year (selected year if it has biometric days, otherwise latest biometric year)
        biometric_years = sorted(by_year.keys(), reverse=True)
        heatmap_year = year if (year is not None and year in by_year) else (biometric_years[0] if biometric_years else None)
        heatmap_days = [
            {
                "date_day": m["date_day"],
                "steps": m["steps"],
                "sleep_hr": round(m["sleep_total_min"] / 60.0, 2) if m["sleep_total_min"] is not None else None,
                "rhr_bpm": m["rhr_bpm"],
                "weight_lb": round(m["weight_kg"] * 2.20462262, 1) if m["weight_kg"] is not None else None,
            }
            for m in real_merged
            if heatmap_year is not None and m["year"] == heatmap_year
        ]

        # KPIs (longitudinal aggregates — no stale "latest" weight)
        wt_lbs = [round(m["weight_kg"] * 2.20462262, 1) for m in scoped if m["weight_kg"] is not None]
        step_vals = [m["steps"] for m in scoped if m["steps"] is not None]
        sleep_vals = [m["sleep_total_min"] for m in scoped if m["sleep_total_min"] is not None]
        rhr_vals = [m["rhr_bpm"] for m in scoped if m["rhr_bpm"] is not None]
        avg_sleep_min = _avg(sleep_vals, 1)

        with self.db.read() as conn:
            clin_counts = {
                r["record_type"]: int(r["cnt"])
                for r in conn.execute(
                    f"""
                    SELECT record_type, COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END) AS cnt
                    FROM health_clinical_records
                    WHERE {self._NOISE_CLINICAL_SQL}
                    GROUP BY record_type
                    """
                ).fetchall()
            }
            clin_span_row = conn.execute(
                f"SELECT MIN(CAST(substr(date_day, 1, 4) AS INTEGER)) AS min_yr, MAX(CAST(substr(date_day, 1, 4) AS INTEGER)) AS max_yr FROM health_clinical_records WHERE length(date_day) >= 4 AND {self._NOISE_CLINICAL_SQL}"
            ).fetchone()
            all_clin_rows = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT id, item_id, record_type, date_day, year, name, value_text, institution, source_platform
                    FROM health_clinical_records
                    WHERE record_type IN ('condition', 'procedure', 'encounter') AND name != '' AND {self._NOISE_CLINICAL_SQL}
                    GROUP BY CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END
                    ORDER BY date_day DESC
                    """
                ).fetchall()
            ]

        all_min_years = [y for y in [min(years_avail) if years_avail else None, clin_span_row["min_yr"] if clin_span_row else None] if y]
        all_max_years = [y for y in [max(years_avail) if years_avail else None, clin_span_row["max_yr"] if clin_span_row else None] if y]

        # Extract structured Past Surgical History entries from Kaiser PDF chunks (if present)
        with self.db.read() as conn:
            psh_row = conn.execute(
                """
                SELECT c.item_id, c.text
                FROM chunks c JOIN items i ON i.id = c.item_id
                WHERE i.domain = 'Health' AND lower(c.text) LIKE '%past surgical history:%'
                LIMIT 1
                """
            ).fetchone()

        psh_events: list[dict[str, Any]] = []
        if psh_row and psh_row["text"]:
            txt = psh_row["text"]
            m_psh = re.search(r"Past Surgical History:(.*?)(?:Allergies|No current outpatient|Current Facility|$)", txt, re.IGNORECASE | re.DOTALL)
            if m_psh:
                block = re.sub(r"\s+", " ", m_psh.group(1)).strip()
                known_psh = [
                    ("1990", "Left", "Arthroscopy of Knee w/ Meniscal Repair (Left Knee)", r"ARTHROSCOPY OF KNEE W MENISCAL REPAIR\s+Left\s+(\d{4})"),
                    ("2013", "Left", "Left ACL Repair", r"LEFT ACL repair"),
                    ("2015", "Right", "Right Shoulder Rotator Cuff & Labrum Repair (Arthroscopic)", r"ROTATOR CUFF REPAIR\s+Right\s+(\d{4})"),
                    ("2020-07-29", "Right", "Right Knee Arthroscopic ACL Reconstruction (Dr. Reza Jazayeri, M.D.)", r"ANTERIOR CRUCIATE LIGAMENT ARTHROSCOPICALLY AIDED RECONSTRUCTION\s+Right\s+(\d{2}/\d{2}/\d{4})"),
                    ("2025-05-06", "Left", "Left Knee Primary Total Knee Replacement (Dr. Ryan, Westlake)", r"KNEE REPLACEMENT PRIMARY TOTAL\s+Left\s+(\d{2}/\d{2}/\d{4})"),
                ]
                for iso_dt, lat, label, pat in known_psh:
                    if re.search(pat, block, re.IGNORECASE):
                        psh_events.append(
                            {
                                "date_day": iso_dt,
                                "name": label,
                                "record_type": "surgery",
                                "institution": "Kaiser Permanente (Past Surgical History)",
                                "source_platform": "kaiser",
                                "item_id": psh_row["item_id"],
                                "laterality": lat.lower(),
                            }
                        )

        # Build dynamic anatomical regions from clinical records + Past Surgical History with plain-English explanations
        # Single original source year per region (no year ranges) and balanced left/right pin coordinates
        anatomy_specs = [
            {
                "id": "head",
                "short": "Eyes/Scalp (2023)",
                "year_label": "2023",
                "title": "Head, Left Eyelid & Scalp",
                "pin_x": 52,
                "pin_y": 11,
                "side": "right",
                "tone": "violet",
                "plain_term": "Eyelid Papilloma / Vascular Lesion: A small, typically benign skin growth on the eyelid removed and checked via surgical pathology. Keratitis: inflammation of the eye's clear front surface (cornea).",
                "keywords": ("eyelid", "scalp", "cataract", "keratitis", "pterygium", "sinus", "remove staples", "surgical pathology"),
                "exclude": (),
            },
            {
                "id": "r_shoulder",
                "short": "R Shoulder (2015)",
                "year_label": "2015",
                "title": "Right Shoulder — Rotator Cuff & Labrum Surgery",
                "pin_x": 42,
                "pin_y": 24,
                "side": "left",
                "tone": "sky",
                "plain_term": "Arthroscopic Rotator Cuff & Labrum Repair: Minimally invasive keyhole surgery to reattach torn shoulder stabilizing tendons (rotator cuff) and the cartilage rim (labrum) that keeps the shoulder joint stable.",
                "keywords": ("history of arthroscopic surgery of shoulder", "shoulder xray rt", "right shoulder rotator cuff"),
                "exclude": (),
            },
            {
                "id": "l_shoulder",
                "short": "L Shoulder (2025)",
                "year_label": "2025",
                "title": "Left Shoulder — Rotator Cuff & Impingement",
                "pin_x": 58,
                "pin_y": 24,
                "side": "right",
                "tone": "amber",
                "plain_term": "Rotator Cuff Impingement: Irritation or pinching of the shoulder's stabilizing tendons as they glide under the top shoulder bone during overhead arm movement.",
                "keywords": ("left shoulder", "left rotator cuff", "impingement syndrome of left shoulder", "large joint inj"),
                "exclude": (),
            },
            {
                "id": "r_elbow",
                "short": "R Elbow (2017)",
                "year_label": "2017",
                "title": "Right Elbow — Lateral Epicondylitis",
                "pin_x": 38,
                "pin_y": 39,
                "side": "left",
                "tone": "amber",
                "plain_term": "Lateral Epicondylitis (Tennis Elbow): Overuse inflammation of the forearm tendons attaching to the outer bony bump of the elbow.",
                "keywords": ("epicondylitis", "right arm pain"),
                "exclude": (),
            },
            {
                "id": "gi_colon",
                "short": "Colon & GI (2017)",
                "year_label": "2017",
                "title": "Digestive & Colon Screening",
                "pin_x": 51,
                "pin_y": 46,
                "side": "right",
                "tone": "stone",
                "plain_term": "Colon Polyp & Colonoscopy: Small benign growths on the inner lining of the colon checked and removed during routine preventative screening.",
                "keywords": ("colon polyp", "colonoscopy", "colon cancer", "hemorrhoid"),
                "exclude": (),
            },
            {
                "id": "r_knee",
                "short": "R Knee ACL (2020)",
                "year_label": "2020",
                "title": "Right Knee — ACL Reconstruction",
                "pin_x": 45.5,
                "pin_y": 70,
                "side": "left",
                "tone": "sky",
                "plain_term": "ACL Reconstruction: Surgical repair replacing a torn anterior cruciate ligament (the main stabilizing ligament inside the knee) with a graft anchored by a small button.",
                "keywords": ("right knee arthroscopic acl", "right anterior cruciate", "knee ligament tear", "lower extremity block", "spinal, anesth", "right knee joint pain"),
                "exclude": ("history of right total knee",),
            },
            {
                "id": "l_knee",
                "short": "L Knee TKR (2025)",
                "year_label": "2025",
                "title": "Left Knee — Total Knee Replacement",
                "pin_x": 54.5,
                "pin_y": 70,
                "side": "right",
                "tone": "rose",
                "plain_term": "Total Knee Replacement (Arthroplasty): Replacing worn cartilage and bone in the knee joint with a metal and polymer implant after prior meniscus (1990) and ACL (2013) repairs to relieve arthritis pain and restore mobility.",
                "keywords": ("left knee primary total", "arthroscopy of knee w/ meniscal", "left acl repair", "left total knee", "left knee", "left iliotibial", "left leg"),
                "exclude": (),
            },
            {
                "id": "l_foot",
                "short": "L Foot (2022)",
                "year_label": "2022",
                "title": "Left Foot — Metatarsalgia",
                "pin_x": 54.5,
                "pin_y": 91,
                "side": "right",
                "tone": "stone",
                "plain_term": "Metatarsalgia: Pain and inflammation in the ball of the foot, commonly triggered by high-impact walking/running volume or footwear pressure.",
                "keywords": ("metatarsalgia", "foot"),
                "exclude": (),
            },
        ]

        combined_clin = [*psh_events, *all_clin_rows]
        anatomy_regions: list[dict[str, Any]] = []
        for spec in anatomy_specs:
            matched = []
            seen_ev: set[tuple[str, str]] = set()
            for cr in combined_clin:
                nlow = cr["name"].lower()
                if any(ex in nlow for ex in spec["exclude"]):
                    continue
                if any(kw in nlow for kw in spec["keywords"]):
                    ek = (cr["date_day"], nlow)
                    if ek in seen_ev:
                        continue
                    seen_ev.add(ek)
                    matched.append(
                        {
                            "date_day": cr["date_day"],
                            "name": cr["name"],
                            "record_type": cr["record_type"],
                            "institution": cr["institution"],
                            "source_platform": cr["source_platform"],
                            "item_id": cr["item_id"],
                        }
                    )
            if matched:
                matched.sort(key=lambda x: x["date_day"], reverse=True)
                anatomy_regions.append(
                    {
                        "id": spec["id"],
                        "short": spec["short"],
                        "title": spec["title"],
                        "year_span": spec["year_label"],
                        "pin_x": spec["pin_x"],
                        "pin_y": spec["pin_y"],
                        "side": spec["side"],
                        "tone": spec["tone"],
                        "plain_term": spec["plain_term"],
                        "events": matched[:15],
                    }
                )

        # Add Heart & Cardio region dynamically
        avg_rhr_all = _avg(rhr_vals, 1)
        anatomy_regions.insert(
            3,
            {
                "id": "cardio",
                "short": f"Heart · {avg_rhr_all:.0f} bpm" if avg_rhr_all else "Heart & Cardio",
                "title": "Heart, Cardio & Metabolic Vitals",
                "year_span": str(min(all_min_years)) if all_min_years else "",
                "pin_x": 51,
                "pin_y": 31,
                "side": "left",
                "tone": "teal",
                "plain_term": "Resting Heart Rate (RHR) & VO2max: Lower resting heart rate (50–60 bpm) and higher VO2max indicate strong cardiovascular efficiency and aerobic fitness.",
                "events": [
                    {
                        "date_day": "",
                        "name": f"Average Resting Heart Rate: {avg_rhr_all} bpm across {len(rhr_vals):,} tracked days" if avg_rhr_all else "Cardiovascular metrics tracked",
                        "record_type": "vital",
                        "institution": "Google Health & Oura Ring",
                        "source_platform": "google_health",
                        "item_id": source_items[0]["id"] if source_items else "",
                    }
                ],
            },
        )

        major_milestones = [
            {
                "date_day": ev["date_day"],
                "year_month": ev["date_day"][:7] if len(ev["date_day"]) >= 7 else f"{ev['date_day']}-06",
                "short_label": (
                    "L Knee TKR" if "total knee" in ev["name"].lower()
                    else "R Knee ACL" if "right knee" in ev["name"].lower()
                    else "R Shoulder" if "shoulder" in ev["name"].lower()
                    else "L Knee ACL" if "left acl" in ev["name"].lower()
                    else ev["name"][:22]
                ),
                "name": ev["name"],
                "item_id": ev.get("item_id") or "",
            }
            for ev in psh_events
            if len(ev.get("date_day") or "") >= 7
        ]

        return {
            "selected_year": year,
            "available_years": years_avail,
            "archive_min_year": min(all_min_years) if all_min_years else None,
            "archive_max_year": max(all_max_years) if all_max_years else None,
            "heatmap_year": heatmap_year,
            "kpis": {
                "tracked_days": len(scoped),
                "avg_weight_lb": _avg(wt_lbs, 1),
                "weight_min_lb": min(wt_lbs) if wt_lbs else None,
                "weight_max_lb": max(wt_lbs) if wt_lbs else None,
                "weight_days": len(wt_lbs),
                "avg_body_fat_pct": _avg([m["body_fat_pct"] for m in scoped], 1),
                "avg_steps": _avg(step_vals, 0),
                "step_days": len(step_vals),
                "avg_sleep_hr": round(avg_sleep_min / 60.0, 2) if avg_sleep_min is not None else None,
                "sleep_nights": len(sleep_vals),
                "avg_rhr": avg_rhr_all,
                "rhr_days": len(rhr_vals),
                "avg_hrv": _avg([m["hrv_rmssd"] for m in scoped], 1),
                "avg_vo2max": _avg([m["vo2max"] for m in scoped], 1),
                "total_workouts": wk_by_year.get(year, 0) if year is not None else total_workouts,
                "total_clinical_records": clin_by_year.get(year, 0) if year is not None else total_clinical,
                "abnormal_labs_count": abnormal_labs_count,
                "clinical_counts": clin_counts,
            },
            "anatomy_regions": anatomy_regions,
            "yearly_summary": yearly_summary,
            "series": series,
            "heatmap_days": heatmap_days,
            "encounters": encounters_for_overlay,
            "major_milestones": major_milestones,
            "source_items": source_items,
        }

    def get_workouts(
        self,
        *,
        year: int | None = None,
        activity_type: str = "",
        q: str = "",
        limit: int = 200,
        offset: int = 0,
    ) -> dict[str, Any]:
        norm_act_sql = "CASE WHEN activity_type = 'Racquetball, competitive' THEN 'Racquetball' ELSE activity_type END"
        clauses: list[str] = []
        params: list[Any] = []
        if year is not None:
            clauses.append("substr(date_day, 1, 4) = ?")
            params.append(str(year))
        if activity_type:
            clauses.append(f"({norm_act_sql}) = ?")
            params.append(activity_type)
        if q.strip():
            like = f"%{q.strip()}%"
            clauses.append("(activity_type LIKE ? OR date_day LIKE ? OR source_platform LIKE ?)")
            params.extend([like, like, like])
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""

        with self.db.read() as conn:
            summary_row = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS total_sessions,
                    ROUND(COALESCE(SUM(duration_sec), 0) / 3600.0, 1) AS total_hours,
                    ROUND(AVG(duration_sec) / 60.0, 0) AS avg_duration_min
                FROM health_workouts
                {where}
                """,
                params,
            ).fetchone()
            by_activity = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT
                        {norm_act_sql} AS activity_type,
                        COUNT(*) AS count,
                        ROUND(COALESCE(SUM(duration_sec), 0) / 3600.0, 1) AS total_hours,
                        ROUND(COALESCE(SUM(calories), 0), 0) AS total_calories,
                        ROUND(COALESCE(SUM(distance_m), 0) / 1609.344, 1) AS total_miles,
                        ROUND(AVG(avg_hr), 1) AS avg_hr
                    FROM health_workouts
                    {where}
                    GROUP BY {norm_act_sql}
                    ORDER BY count DESC
                    """,
                    params,
                ).fetchall()
            ]
            monthly = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT
                        substr(date_day, 1, 7) AS month,
                        COUNT(*) AS count,
                        ROUND(COALESCE(SUM(duration_sec), 0) / 3600.0, 1) AS hours
                    FROM health_workouts
                    {where}
                    GROUP BY month
                    ORDER BY month ASC
                    """,
                    params,
                ).fetchall()
            ]
            rows = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT id, item_id, date_day, started_at, {norm_act_sql} AS activity_type, duration_sec,
                           distance_m, calories, steps, avg_hr, peak_hr, source_platform
                    FROM health_workouts
                    {where}
                    ORDER BY date_day DESC, started_at DESC
                    LIMIT ? OFFSET ?
                    """,
                    [*params, limit, offset],
                ).fetchall()
            ]
        return {
            "total_count": int(summary_row["total_sessions"]) if summary_row else 0,
            "summary": dict(summary_row) if summary_row else {"total_sessions": 0, "total_hours": 0, "avg_duration_min": 0},
            "by_activity": by_activity,
            "monthly": monthly,
            "workouts": rows,
        }

    def get_clinical(
        self,
        *,
        record_type: str = "",
        q: str = "",
        provider: str = "",
        abnormal_only: bool = False,
        year: int | None = None,
        limit: int = 300,
        offset: int = 0,
    ) -> dict[str, Any]:
        with self.db.read() as conn:
            # 1. Longitudinal numeric lab sparklines (normalized across FollowMyHealth + Kaiser)
            lab_rows = conn.execute(
                f"""
                SELECT id, item_id, date_day, name, value_num, value_text, unit, ref_low, ref_high, abnormal_flag, source_platform, dedupe_key
                FROM health_clinical_records
                WHERE record_type = 'lab' AND value_num IS NOT NULL AND date_day != '' AND {self._NOISE_CLINICAL_SQL}
                GROUP BY CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END
                ORDER BY date_day ASC
                """
            ).fetchall()

            labs_grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for r in lab_rows:
                norm = self._normalize_lab_name(r["name"])
                if not norm or norm.lower() in {"narrative", "units"}:
                    continue
                labs_grouped[norm].append(dict(r))

            lab_series: list[dict[str, Any]] = []
            for lname, pts in sorted(labs_grouped.items(), key=lambda kv: (-len(kv[1]), kv[0])):
                if len(pts) < 2:
                    continue
                seen_dv: set[tuple[str, float]] = set()
                clean_pts: list[dict[str, Any]] = []
                for p in pts:
                    key = (p["date_day"], float(p["value_num"]))
                    if key in seen_dv:
                        continue
                    seen_dv.add(key)
                    clean_pts.append(
                        {
                            "date_day": p["date_day"],
                            "value": float(p["value_num"]),
                            "unit": p["unit"] if p["unit"] not in {"1", ""} else "",
                            "ref_low": p["ref_low"],
                            "ref_high": p["ref_high"],
                            "abnormal_flag": p["abnormal_flag"],
                            "source_platform": p["source_platform"],
                            "item_id": p["item_id"],
                        }
                    )
                if len(clean_pts) < 2:
                    continue
                latest = clean_pts[-1]
                prev = clean_pts[-2]
                unit = next((p["unit"] for p in reversed(clean_pts) if p["unit"] and p["unit"] not in {"1", "(calc)"}), "")
                ref_low: float | None = None
                ref_high: float | None = None
                ref_source = "lab"
                for p in reversed(clean_pts):
                    if p["ref_low"] is not None or p["ref_high"] is not None:
                        ref_low = p["ref_low"]
                        ref_high = p["ref_high"]
                        break
                if ref_low is None and ref_high is None and lname in self._STANDARD_LAB_REF_RANGES:
                    std_lo, std_hi, std_u = self._STANDARD_LAB_REF_RANGES[lname]
                    ref_low, ref_high = std_lo, std_hi
                    if not unit and std_u:
                        unit = std_u
                    ref_source = "standard"
                ref_label = self._format_ref_label(ref_low, ref_high, unit)
                for p in clean_pts:
                    p_lo = p["ref_low"] if (p["ref_low"] is not None or p["ref_high"] is not None) else ref_low
                    p_hi = p["ref_high"] if (p["ref_low"] is not None or p["ref_high"] is not None) else ref_high
                    p["ref_low"] = p_lo
                    p["ref_high"] = p_hi
                    p["abnormal_flag"] = self._eval_flag(p["value"], p_lo, p_hi, p["abnormal_flag"])
                lab_series.append(
                    {
                        "name": lname,
                        "category": self._categorize_lab(lname),
                        "count": len(clean_pts),
                        "unit": unit,
                        "latest_value": latest["value"],
                        "latest_day": latest["date_day"],
                        "delta": round(latest["value"] - prev["value"], 2),
                        "min_day": clean_pts[0]["date_day"],
                        "ref_low": ref_low,
                        "ref_high": ref_high,
                        "ref_label": ref_label,
                        "ref_source": ref_source if ref_label else "",
                        "abnormal_flag": clean_pts[-1]["abnormal_flag"],
                        "points": clean_pts,
                    }
                )

            # 2. Type counts (excluding C-CDA noise)
            type_counts = {
                r["record_type"]: int(r["cnt"])
                for r in conn.execute(
                    f"""
                    SELECT record_type, COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END) AS cnt
                    FROM health_clinical_records
                    WHERE {self._NOISE_CLINICAL_SQL}
                    GROUP BY record_type
                    """
                ).fetchall()
            }

            # 3. Care Team / Providers summary
            providers = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT provider, COUNT(DISTINCT CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END) AS count,
                           MIN(NULLIF(date_day, '')) AS first_day, MAX(NULLIF(date_day, '')) AS last_day,
                           MAX(institution) AS institution
                    FROM health_clinical_records
                    WHERE provider != '' AND {self._NOISE_CLINICAL_SQL}
                    GROUP BY provider
                    ORDER BY count DESC, last_day DESC
                    LIMIT 30
                    """
                ).fetchall()
            ]

            # 4. Longitudinal Clinical Vitals (Blood Pressure 2006–2026)
            bp_rows = conn.execute(
                """
                SELECT date_day, name, value_num, value_text, source_platform, metadata_json
                FROM health_clinical_records
                WHERE record_type = 'vital' AND date_day != ''
                  AND (lower(name) LIKE '%blood pressure%' OR lower(name) LIKE '%bp %')
                ORDER BY date_day ASC
                """
            ).fetchall()
            bp_by_day: dict[str, dict[str, Any]] = {}
            for r in bp_rows:
                day = r["date_day"]
                nl = (r["name"] or "").lower()
                entry = bp_by_day.setdefault(day, {"date_day": day, "systolic": None, "diastolic": None, "source_platform": r["source_platform"]})
                if "systolic" in nl and r["value_num"] is not None:
                    entry["systolic"] = float(r["value_num"])
                elif "diastolic" in nl and r["value_num"] is not None:
                    entry["diastolic"] = float(r["value_num"])
                else:
                    # Parse "106/67 mmHg" or metadata_json {"systolic": ..., "diastolic": ...}
                    vtxt = r["value_text"] or ""
                    m_bp = re.search(r"(\d+(?:\.\d+)?)\s*/\s*(\d+(?:\.\d+)?)", vtxt)
                    if m_bp:
                        entry["systolic"] = float(m_bp.group(1))
                        entry["diastolic"] = float(m_bp.group(2))
                    else:
                        try:
                            meta = json.loads(r["metadata_json"] or "{}")
                            if meta.get("systolic") is not None:
                                entry["systolic"] = float(meta["systolic"])
                            if meta.get("diastolic") is not None:
                                entry["diastolic"] = float(meta["diastolic"])
                        except Exception:
                            pass
            blood_pressure_series = [
                v for _, v in sorted(bp_by_day.items())
                if v["systolic"] is not None or v["diastolic"] is not None
            ]

            # 5. Medications Summary (grouped cleanly)
            med_rows = conn.execute(
                f"""
                SELECT id, item_id, date_day, name, status, institution, source_platform
                FROM health_clinical_records
                WHERE record_type = 'medication' AND {self._NOISE_CLINICAL_SQL}
                GROUP BY CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END
                ORDER BY date_day DESC
                """
            ).fetchall()
            med_groups: dict[str, dict[str, Any]] = {}
            for r in med_rows:
                raw_name = (r["name"] or "").strip()
                base_key = re.sub(r"\s*\([^)]*\)", "", raw_name).strip().lower()
                base_key = re.sub(r"\s+", " ", base_key)
                if not base_key:
                    continue
                grp = med_groups.get(base_key)
                if not grp:
                    med_groups[base_key] = {
                        "name": raw_name,
                        "count": 1,
                        "first_day": r["date_day"],
                        "last_day": r["date_day"],
                        "status": r["status"] or "",
                        "institution": r["institution"] or "",
                        "item_id": r["item_id"],
                    }
                else:
                    grp["count"] += 1
                    if r["date_day"] and (not grp["first_day"] or r["date_day"] < grp["first_day"]):
                        grp["first_day"] = r["date_day"]
                    if r["date_day"] and (not grp["last_day"] or r["date_day"] > grp["last_day"]):
                        grp["last_day"] = r["date_day"]
            medications_summary = sorted(
                med_groups.values(),
                key=lambda x: (x["last_day"] or "", x["name"]),
                reverse=True,
            )[:40]

            # 6. Immunizations chronological list
            immunizations = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT id, item_id, date_day, name, institution, source_platform
                    FROM health_clinical_records
                    WHERE record_type = 'immunization' AND {self._NOISE_CLINICAL_SQL}
                    GROUP BY CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END
                    ORDER BY date_day DESC, name ASC
                    """
                ).fetchall()
            ]

            # 7. Filtered records table (exclude raw C-CDA metadata noise tokens)
            clauses: list[str] = [self._NOISE_CLINICAL_SQL]
            params: list[Any] = []
            if record_type:
                clauses.append("record_type = ?")
                params.append(record_type)
            if year is not None:
                clauses.append("substr(date_day, 1, 4) = ?")
                params.append(str(year))
            if provider.strip():
                clauses.append("provider = ?")
                params.append(provider.strip())
            if abnormal_only:
                clauses.append("abnormal_flag IN ('high', 'low', 'abnormal', 'detected')")
            if q.strip():
                like = f"%{q.strip()}%"
                clauses.append("(name LIKE ? OR value_text LIKE ? OR provider LIKE ? OR institution LIKE ? OR status LIKE ?)")
                params.extend([like, like, like, like, like])
            where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
            total_records_count = int(
                conn.execute(
                    f"""
                    SELECT COUNT(*) FROM (
                        SELECT 1 FROM health_clinical_records
                        {where}
                        GROUP BY CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END
                    )
                    """,
                    params,
                ).fetchone()[0]
            )
            records = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT id, item_id, record_type, date_day, year, name, value_num, value_text,
                           unit, ref_low, ref_high, abnormal_flag, status, provider, institution, source_platform
                    FROM health_clinical_records
                    {where}
                    GROUP BY CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END
                    ORDER BY CASE WHEN date_day = '' THEN 1 ELSE 0 END, date_day DESC, name ASC
                    LIMIT ? OFFSET ?
                    """,
                    [*params, limit, offset],
                ).fetchall()
            ]
            for rec in records:
                if rec.get("record_type") == "lab":
                    r_lo = rec.get("ref_low")
                    r_hi = rec.get("ref_high")
                    r_unit = rec.get("unit") or ""
                    r_src = "lab" if (r_lo is not None or r_hi is not None) else ""
                    if r_lo is None and r_hi is None:
                        norm = self._normalize_lab_name(rec.get("name") or "")
                        if norm in self._STANDARD_LAB_REF_RANGES:
                            r_lo, r_hi, std_u = self._STANDARD_LAB_REF_RANGES[norm]
                            if not r_unit or r_unit in {"1", "(calc)"}:
                                r_unit = std_u
                            r_src = "standard"
                            rec["ref_low"] = r_lo
                            rec["ref_high"] = r_hi
                    rec["ref_label"] = self._format_ref_label(r_lo, r_hi, r_unit)
                    rec["ref_source"] = r_src
                    rec["abnormal_flag"] = self._eval_flag(rec.get("value_num"), r_lo, r_hi, rec.get("abnormal_flag") or "")
                else:
                    rec["ref_label"] = ""
                    rec["ref_source"] = ""

            # 8. 23andMe Genetic Reports
            genetics = [
                dict(r)
                for r in conn.execute(
                    """
                    SELECT id, item_id, date_day, name, value_text, abnormal_flag, status
                    FROM health_clinical_records
                    WHERE record_type = 'genetic_report'
                    GROUP BY CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END
                    ORDER BY status ASC, name ASC
                    """
                ).fetchall()
            ]

        return {
            "lab_series": lab_series[:100],
            "type_counts": type_counts,
            "total_count": total_records_count,
            "providers": providers,
            "blood_pressure_series": blood_pressure_series,
            "medications_summary": medications_summary,
            "immunizations": immunizations,
            "records": records,
            "genetics": genetics,
        }

    def get_day_vitals(self, date_day: str) -> dict[str, Any]:
        """Return compact biometric vitals, workouts, and clinical events for a single YYYY-MM-DD day (for Timeline Feed)."""
        merged = self.get_canonical_daily_metrics(date_from=date_day, date_to=date_day)
        day_m = merged[0] if merged else None
        with self.db.read() as conn:
            workouts = [
                dict(r)
                for r in conn.execute(
                    "SELECT id, item_id, activity_type, duration_sec, distance_m, calories, avg_hr FROM health_workouts WHERE date_day = ? ORDER BY started_at ASC",
                    (date_day,),
                ).fetchall()
            ]
            clinical = [
                dict(r)
                for r in conn.execute(
                    """
                    SELECT id, item_id, record_type, name, value_text, institution
                    FROM health_clinical_records
                    WHERE date_day = ? AND record_type IN ('encounter', 'procedure', 'immunization', 'medication')
                    GROUP BY CASE WHEN dedupe_key != '' THEN dedupe_key ELSE CAST(id AS TEXT) END
                    LIMIT 10
                    """,
                    (date_day,),
                ).fetchall()
            ]
        has_any = bool(day_m or workouts or clinical)
        return {
            "date_day": date_day,
            "has_data": has_any,
            "vitals": (
                {
                    "steps": day_m["steps"],
                    "distance_mi": round(day_m["distance_m"] / 1609.344, 2) if day_m["distance_m"] is not None else None,
                    "sleep_hr": round(day_m["sleep_total_min"] / 60.0, 2) if day_m["sleep_total_min"] is not None else None,
                    "sleep_score": day_m["sleep_score"],
                    "readiness_score": day_m["readiness_score"],
                    "rhr_bpm": day_m["rhr_bpm"],
                    "hrv_rmssd": day_m["hrv_rmssd"],
                    "weight_lb": round(day_m["weight_kg"] * 2.20462262, 1) if day_m["weight_kg"] is not None else None,
                    "sources": day_m["sources"],
                }
                if day_m
                else None
            ),
            "workouts": workouts,
            "clinical": clinical,
        }
