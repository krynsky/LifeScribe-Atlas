"""Repository for Career Hub: job history, SSA & tax earnings, partner ventures, credentials, and work artifacts."""

from __future__ import annotations

import json
import re
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

from lifescribe.db.connection import Database

_NORM_RE = re.compile(r"[^a-z0-9]+")
_YEAR_RE = re.compile(r"\b(19\d{2}|20\d{2})\b")

_LEGAL_SUFFIX_RE = re.compile(
    r"\b(inc|incorporated|llc|llp|corp|corporation|ltd|limited|co|company|foundation|group|holdings)\b",
    re.IGNORECASE,
)

_PARTNER_TITLE_RE = re.compile(
    r"\b(founder|co-founder|cofounder|partner|managing partner|co-owner|proprietor|principal)\b",
    re.IGNORECASE,
)
_STANDALONE_OWNER_RE = re.compile(
    r"(?<!product\s)(?<!content\s)(?<!program\s)(?<!process\s)(?<!account\s)(?<!data\s)\bowner\b",
    re.IGNORECASE,
)


def normalize_company_key(raw: str) -> tuple[str, str]:
    """Return (normalized_company_key, cleaned_display_name) using generic suffix normalization."""
    cleaned = re.sub(r"\s+", " ", (raw or "").strip())
    norm = _NORM_RE.sub(" ", cleaned.lower()).strip()
    stripped = re.sub(r"\s+", " ", _LEGAL_SUFFIX_RE.sub(" ", norm)).strip()
    key = stripped or norm
    return key, cleaned


def infer_employment_type(title: str, explicit: str = "") -> str:
    if explicit and explicit in ("employee", "partner", "founder", "advisor", "freelance"):
        return explicit
    t = (title or "").strip()
    tl = t.lower()
    if "founder" in tl or "co-founder" in tl or "cofounder" in tl or "co-owner" in tl or _STANDALONE_OWNER_RE.search(tl):
        return "founder"
    if _PARTNER_TITLE_RE.search(tl):
        return "partner"
    if "advisor" in tl or "board" in tl:
        return "advisor"
    if "freelance" in tl or "consultant" in tl or "contractor" in tl:
        return "freelance"
    return "employee"


def _extract_year(val: str | int | None) -> int | None:
    if val is None:
        return None
    if isinstance(val, int):
        return val if 1950 <= val <= 2100 else None
    m = _YEAR_RE.search(str(val))
    return int(m.group(1)) if m else None


def _utc_now() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _classify_tax_or_comp_doc(title: str, rel_path: str) -> str:
    t = f"{title} {rel_path}".lower()
    if "ss_earning" in t or "social security" in t or "ssa" in t:
        return "SSA Earnings Record"
    if "k-1" in t or "k1" in t:
        return "Schedule K-1"
    if "w-2" in t or "w2" in t:
        return "W-2 Statement"
    if "1099" in t:
        return "1099 Statement"
    if "resume" in t or "curriculum vitae" in t:
        return "Resume / CV"
    if "offer" in t and "letter" in t:
        return "Offer Letter"
    if "client copy" in t or "1040" in t or "tax return" in t or "taxes" in t:
        return "Tax Return / Prep"
    return "Career Financial Doc"


class CareerRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def replace_item_positions(self, item_id: str, positions: list[dict[str, Any]]) -> int:
        with self.db.write() as conn:
            conn.execute("DELETE FROM career_positions WHERE item_id = ?", (item_id,))
            if not positions:
                return 0
            rows = []
            for p in positions:
                company = str(p.get("company") or "").strip()
                title = str(p.get("title") or "").strip()
                if not company and not title:
                    continue
                norm_key, display_co = normalize_company_key(company)
                start_date = str(p.get("start_date") or "").strip()
                end_date = str(p.get("end_date") or "").strip()
                start_yr = p.get("start_year") if p.get("start_year") is not None else _extract_year(start_date)
                end_yr = p.get("end_year") if p.get("end_year") is not None else _extract_year(end_date)
                is_cur = 1 if p.get("is_current") or (start_yr and not end_date and not end_yr) else 0
                emp_type = infer_employment_type(title, str(p.get("employment_type") or ""))
                dedupe = str(p.get("dedupe_key") or f"{norm_key}|{title.lower()}|{start_yr or ''}")
                rows.append(
                    (
                        item_id,
                        display_co or company,
                        norm_key,
                        title,
                        emp_type,
                        start_date,
                        end_date,
                        start_yr,
                        end_yr,
                        is_cur,
                        str(p.get("location") or "").strip(),
                        str(p.get("description") or "").strip(),
                        str(p.get("source_platform") or "").strip(),
                        dedupe,
                    )
                )
            if not rows:
                return 0
            conn.executemany(
                """
                INSERT INTO career_positions (
                    item_id, company, normalized_company, title, employment_type,
                    start_date, end_date, start_year, end_year, is_current,
                    location, description, source_platform, dedupe_key
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                rows,
            )
            return len(rows)

    def replace_item_earnings(self, item_id: str, earnings: list[dict[str, Any]]) -> int:
        with self.db.write() as conn:
            conn.execute("DELETE FROM career_earnings WHERE item_id = ?", (item_id,))
            if not earnings:
                return 0
            rows = []
            for e in earnings:
                yr = _extract_year(e.get("tax_year"))
                if not yr:
                    continue
                rows.append(
                    (
                        item_id,
                        yr,
                        e.get("ss_earnings"),
                        e.get("medicare_earnings"),
                        e.get("w2_wages"),
                        e.get("k1_income"),
                        e.get("agi"),
                        str(e.get("employer_name") or "").strip(),
                        str(e.get("source_kind") or "ssa").strip(),
                        str(e.get("source_platform") or "ssa").strip(),
                        str(e.get("notes") or "").strip(),
                    )
                )
            if not rows:
                return 0
            conn.executemany(
                """
                INSERT INTO career_earnings (
                    item_id, tax_year, ss_earnings, medicare_earnings,
                    w2_wages, k1_income, agi, employer_name,
                    source_kind, source_platform, notes
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
                """,
                rows,
            )
            return len(rows)

    def replace_item_credentials(self, item_id: str, credentials: list[dict[str, Any]]) -> int:
        with self.db.write() as conn:
            conn.execute("DELETE FROM career_credentials WHERE item_id = ?", (item_id,))
            if not credentials:
                return 0
            rows = []
            for c in credentials:
                kind = str(c.get("kind") or "").strip()
                title = str(c.get("title") or "").strip()
                if not kind or not title:
                    continue
                rows.append(
                    (
                        item_id,
                        kind,
                        title,
                        str(c.get("organization") or "").strip(),
                        str(c.get("person_name") or "").strip(),
                        str(c.get("issued_date") or "").strip(),
                        str(c.get("end_date") or "").strip(),
                        str(c.get("url") or "").strip(),
                        str(c.get("description") or "").strip(),
                        str(c.get("source_platform") or "").strip(),
                    )
                )
            if not rows:
                return 0
            conn.executemany(
                """
                INSERT INTO career_credentials (
                    item_id, kind, title, organization, person_name,
                    issued_date, end_date, url, description, source_platform
                ) VALUES (?,?,?,?,?,?,?,?,?,?)
                """,
                rows,
            )
            return len(rows)

    def upsert_company_link(
        self,
        normalized_company: str,
        *,
        display_company: str = "",
        employment_type: str = "",
        equity_pct: str = "",
        entity_type: str = "",
        finance_business_entity: str = "",
        notes: str = "",
    ) -> dict[str, Any]:
        norm_key, canon_display = normalize_company_key(normalized_company)
        if not norm_key:
            raise ValueError("Company identifier is required.")
        now = _utc_now()
        with self.db.write() as conn:
            conn.execute(
                """
                INSERT INTO career_company_links (
                    normalized_company, display_company, employment_type,
                    equity_pct, entity_type, finance_business_entity, notes, updated_at
                ) VALUES (?,?,?,?,?,?,?,?)
                ON CONFLICT(normalized_company) DO UPDATE SET
                    display_company = COALESCE(NULLIF(excluded.display_company, ''), career_company_links.display_company),
                    employment_type = excluded.employment_type,
                    equity_pct = excluded.equity_pct,
                    entity_type = excluded.entity_type,
                    finance_business_entity = excluded.finance_business_entity,
                    notes = excluded.notes,
                    updated_at = excluded.updated_at
                """,
                (
                    norm_key,
                    display_company.strip(),
                    employment_type.strip(),
                    equity_pct.strip(),
                    entity_type.strip(),
                    finance_business_entity.strip(),
                    notes.strip(),
                    now,
                ),
            )
            row = conn.execute(
                "SELECT * FROM career_company_links WHERE normalized_company = ?",
                (norm_key,),
            ).fetchone()
            return dict(row) if row else {}

    def get_overview(self, scope: str = "all") -> dict[str, Any]:
        """Full unified Career Hub payload: roles, SSA/tax earnings, ventures, business cards, work media, credentials."""
        current_year = datetime.now(UTC).year
        with self.db.read() as conn:
            # 1. Primary user birth year for age-at-role badges
            prof = conn.execute(
                "SELECT birth_date FROM people WHERE is_primary_user = 1 AND birth_date != '' LIMIT 1"
            ).fetchone()
            birth_year = _extract_year(prof["birth_date"]) if prof and prof["birth_date"] else None

            # 2. Manual cross-source company links
            link_rows = conn.execute("SELECT * FROM career_company_links").fetchall()
            links_by_key = {r["normalized_company"]: dict(r) for r in link_rows}

            # 3. Finance business entities (for Partner/Owner integration)
            fin_entities_rows = conn.execute(
                """
                SELECT
                    business_entity,
                    COUNT(*) AS tx_count,
                    MIN(tx_year) AS min_year,
                    MAX(tx_year) AS max_year,
                    ROUND(SUM(CASE WHEN is_transfer = 0 AND is_investment = 0 AND amount > 0 THEN amount ELSE 0 END), 2) AS total_inflow,
                    ROUND(SUM(CASE WHEN is_transfer = 0 AND is_investment = 0 AND amount < 0 THEN ABS(amount) ELSE 0 END), 2) AS total_outflow,
                    COUNT(DISTINCT account_name) AS account_count
                FROM financial_transactions
                WHERE business_entity != ''
                GROUP BY business_entity
                ORDER BY tx_count DESC
                """
            ).fetchall()
            finance_entities: list[dict[str, Any]] = [dict(r) for r in fin_entities_rows]
            finance_entity_by_norm: dict[str, dict[str, Any]] = {}
            for fe in finance_entities:
                nk, _ = normalize_company_key(fe["business_entity"])
                finance_entity_by_norm[nk] = fe

            # 4. Raw positions from LinkedIn + Resume (deduplicated per company/title)
            pos_rows = conn.execute(
                """
                SELECT p.*, i.title AS item_title, i.canonical_path AS item_rel_path
                FROM career_positions p
                JOIN items i ON i.id = p.item_id
                ORDER BY COALESCE(p.start_year, 9999) DESC,
                         CASE WHEN p.source_platform = 'linkedin' THEN 0 ELSE 1 END,
                         p.id ASC
                """
            ).fetchall()

            # Group positions into canonical company chapters
            company_map: dict[str, dict[str, Any]] = {}
            seen_role_keys: set[tuple[str, str, int | None]] = set()
            for r in pos_rows:
                norm_key, canon_display = normalize_company_key(r["company"])
                link = links_by_key.get(norm_key, {})
                title = r["title"]
                start_yr = r["start_year"]
                end_yr = r["end_year"]
                is_cur = bool(r["is_current"])
                # Dedupe across multiple LinkedIn ZIPs (Basic + Complete) or Resume overlap
                title_norm = _NORM_RE.sub(" ", title.lower()).strip()
                role_sig = (norm_key, title_norm, start_yr)
                if role_sig in seen_role_keys:
                    # Still merge description if existing is empty
                    existing_co = company_map.get(norm_key)
                    if existing_co:
                        for sub in existing_co["roles"]:
                            if _NORM_RE.sub(" ", sub["title"].lower()).strip() == title_norm and sub["start_year"] == start_yr:
                                if r["description"] and len(r["description"]) > len(sub["description"]):
                                    sub["description"] = r["description"]
                                if r["source_platform"] and r["source_platform"] not in existing_co["sources"]:
                                    existing_co["sources"].append(r["source_platform"])
                    continue
                seen_role_keys.add(role_sig)

                if norm_key not in company_map:
                    company_map[norm_key] = {
                        "normalized_company": norm_key,
                        "company": link.get("display_company") or canon_display or r["company"],
                        "employment_type": link.get("employment_type") or r["employment_type"] or "employee",
                        "equity_pct": link.get("equity_pct") or "",
                        "entity_type": link.get("entity_type") or "",
                        "finance_business_entity": link.get("finance_business_entity") or "",
                        "notes": link.get("notes") or "",
                        "start_year": start_yr,
                        "end_year": current_year if is_cur else end_yr,
                        "is_current": is_cur,
                        "location": r["location"] or "",
                        "sources": [r["source_platform"]] if r["source_platform"] else [],
                        "source_item_ids": [r["item_id"]],
                        "roles": [],
                        "business_cards": [],
                        "finance_summary": None,
                        "work_photo_count": 0,
                        "archive_item_count": 0,
                    }

                co = company_map[norm_key]
                co["roles"].append(
                    {
                        "id": r["id"],
                        "item_id": r["item_id"],
                        "title": title,
                        "employment_type": r["employment_type"],
                        "start_date": r["start_date"],
                        "end_date": r["end_date"],
                        "start_year": start_yr,
                        "end_year": end_yr,
                        "is_current": is_cur,
                        "location": r["location"],
                        "description": r["description"],
                        "source_platform": r["source_platform"],
                    }
                )
                if start_yr and (co["start_year"] is None or start_yr < co["start_year"]):
                    co["start_year"] = start_yr
                eff_end = current_year if is_cur else end_yr
                if is_cur:
                    co["is_current"] = True
                if eff_end and (co["end_year"] is None or eff_end > co["end_year"]):
                    co["end_year"] = eff_end
                if not co["location"] and r["location"]:
                    co["location"] = r["location"]
                if r["source_platform"] and r["source_platform"] not in co["sources"]:
                    co["sources"].append(r["source_platform"])
                if r["item_id"] not in co["source_item_ids"]:
                    co["source_item_ids"].append(r["item_id"])
                if not link.get("employment_type") and r["employment_type"] in ("partner", "founder"):
                    co["employment_type"] = r["employment_type"]

            # 5. Synthesize Partner/Owner companies from Finance business_entities
            for fe in finance_entities:
                be_name = fe["business_entity"]
                nk, canon_display = normalize_company_key(be_name)
                # Check if any manual link points to this finance entity
                matched_co = None
                for co in company_map.values():
                    if co["finance_business_entity"] == be_name or co["normalized_company"] == nk:
                        matched_co = co
                        break
                if matched_co:
                    matched_co["finance_business_entity"] = be_name
                    matched_co["finance_summary"] = fe
                    if not links_by_key.get(matched_co["normalized_company"], {}).get("employment_type"):
                        if matched_co["employment_type"] == "employee":
                            matched_co["employment_type"] = "partner"
                else:
                    link = links_by_key.get(nk, {})
                    company_map[nk] = {
                        "normalized_company": nk,
                        "company": link.get("display_company") or canon_display or be_name,
                        "employment_type": link.get("employment_type") or "partner",
                        "equity_pct": link.get("equity_pct") or "",
                        "entity_type": link.get("entity_type") or "Business Entity",
                        "finance_business_entity": be_name,
                        "notes": link.get("notes") or "",
                        "start_year": fe["min_year"],
                        "end_year": fe["max_year"],
                        "is_current": False,
                        "location": "",
                        "sources": ["finance"],
                        "source_item_ids": [],
                        "roles": [
                            {
                                "id": 0,
                                "item_id": "",
                                "title": "Partner / Owner",
                                "employment_type": "partner",
                                "start_date": str(fe["min_year"] or ""),
                                "end_date": str(fe["max_year"] or ""),
                                "start_year": fe["min_year"],
                                "end_year": fe["max_year"],
                                "is_current": False,
                                "location": "",
                                "description": f"Imported from Finance ledger business entity ({fe['tx_count']:,} transactions across {fe['account_count']} accounts).",
                                "source_platform": "finance",
                            }
                        ],
                        "business_cards": [],
                        "finance_summary": fe,
                        "work_photo_count": 0,
                        "archive_item_count": 0,
                    }

            # Also attach finance_summary for any manually linked company
            fe_by_exact = {fe["business_entity"]: fe for fe in finance_entities}
            for co in company_map.values():
                if co["finance_business_entity"] and not co["finance_summary"]:
                    co["finance_summary"] = fe_by_exact.get(co["finance_business_entity"])

            # 6. Business Cards (scoped strictly to Career domain / Business Cards folder or explicit 'business card' tag)
            card_rows = conn.execute(
                """
                SELECT i.id, i.title, i.canonical_path AS rel_path, i.primary_date, i.domain, i.metadata_json,
                       s.root_path AS source_root,
                       (SELECT GROUP_CONCAT(c.text, ' ') FROM chunks c WHERE c.item_id = i.id) AS ocr_text
                FROM items i
                JOIN sources s ON s.id = i.source_id
                WHERE i.content_type = 'photo'
                  AND (
                      i.id IN (
                          SELECT DISTINCT item_id FROM item_tags
                          WHERE normalized_value IN ('business card', 'business cards', 'business_card')
                      )
                      OR (
                          i.domain = 'Career'
                          AND i.source_platform NOT IN ('twitter', 'instagram', 'facebook', 'threads')
                          AND (
                              LOWER(i.canonical_path) LIKE '%business card%'
                              OR LOWER(s.root_path) LIKE '%business card%'
                              OR LOWER(COALESCE(i.metadata_json, '')) LIKE '%business_card%'
                          )
                      )
                  )
                ORDER BY i.title ASC
                """
            ).fetchall()

            business_cards: list[dict[str, Any]] = []
            for cr in card_rows:
                stem = re.sub(r"\.[^.]+$", "", cr["title"] or "")
                ocr_text = (cr["ocr_text"] or "").strip()
                meta = {}
                try:
                    meta = json.loads(cr["metadata_json"] or "{}")
                except Exception:
                    meta = {}

                # Match card to a company using filename stem first, then compact substring/OCR match
                matched_key = ""
                matched_name = ""
                stem_key, stem_display = normalize_company_key(stem)
                stem_compact = re.sub(r"[^a-z0-9]", "", stem_key)
                if stem_key in company_map:
                    matched_key = stem_key
                    matched_name = company_map[stem_key]["company"]
                else:
                    hay = f"{stem} {ocr_text}".lower()
                    for nk, co in company_map.items():
                        nk_compact = re.sub(r"[^a-z0-9]", "", nk)
                        if nk and len(nk) >= 4 and (nk in hay or (len(stem_compact) >= 4 and stem_compact in nk_compact)):
                            matched_key = nk
                            matched_name = co["company"]
                            break
                if not matched_key and stem_key:
                    matched_key = stem_key
                    matched_name = stem_display.title() if stem_display.islower() else stem_display

                card_obj = {
                    "item_id": cr["id"],
                    "title": cr["title"],
                    "rel_path": cr["rel_path"],
                    "primary_date": cr["primary_date"],
                    "matched_company_key": matched_key,
                    "matched_company": matched_name or stem_display or stem,
                    "ocr_excerpt": ocr_text[:280] if ocr_text else "",
                    "email": meta.get("card_email") or "",
                    "phone": meta.get("card_phone") or "",
                    "card_title": meta.get("card_title") or "",
                }
                business_cards.append(card_obj)

                if matched_key and matched_key in company_map:
                    company_map[matched_key]["business_cards"].append(card_obj)
                elif matched_key and matched_key not in company_map:
                    # Earlier career role discovered solely via a Business Card (never infer job dates from image scan/EXIF dates)
                    link = links_by_key.get(matched_key, {})
                    company_map[matched_key] = {
                        "normalized_company": matched_key,
                        "company": link.get("display_company") or matched_name,
                        "employment_type": link.get("employment_type") or "employee",
                        "equity_pct": link.get("equity_pct") or "",
                        "entity_type": link.get("entity_type") or "",
                        "finance_business_entity": link.get("finance_business_entity") or "",
                        "notes": link.get("notes") or "",
                        "start_year": None,
                        "end_year": None,
                        "is_current": False,
                        "location": "",
                        "sources": ["business_card"],
                        "source_item_ids": [cr["id"]],
                        "roles": [
                            {
                                "id": 0,
                                "item_id": cr["id"],
                                "title": meta.get("card_title") or "Role (from Business Card)",
                                "employment_type": "employee",
                                "start_date": "",
                                "end_date": "",
                                "start_year": None,
                                "end_year": None,
                                "is_current": False,
                                "location": "",
                                "description": ocr_text[:300] if ocr_text else "Discovered via scanned business card.",
                                "source_platform": "business_card",
                            }
                        ],
                        "business_cards": [card_obj],
                        "finance_summary": finance_entity_by_norm.get(matched_key),
                        "work_photo_count": 0,
                        "archive_item_count": 0,
                    }

            # 7. Annual Earnings (SSA + Tax Return / W-2 / K-1)
            earn_rows = conn.execute(
                """
                SELECT e.*, i.title AS item_title
                FROM career_earnings e
                JOIN items i ON i.id = e.item_id
                ORDER BY e.tax_year ASC
                """
            ).fetchall()

            earnings_by_year: dict[int, dict[str, Any]] = {}
            for er in earn_rows:
                yr = int(er["tax_year"])
                cur = earnings_by_year.setdefault(
                    yr,
                    {
                        "year": yr,
                        "ss_earnings": None,
                        "medicare_earnings": None,
                        "w2_wages": None,
                        "k1_income": None,
                        "agi": None,
                        "effective_earnings": 0.0,
                        "primary_source": "",
                        "employers": [],
                        "sources": [],
                        "item_ids": [],
                    },
                )
                if er["ss_earnings"] is not None:
                    cur["ss_earnings"] = float(er["ss_earnings"])
                if er["medicare_earnings"] is not None:
                    cur["medicare_earnings"] = float(er["medicare_earnings"])
                if er["w2_wages"] is not None:
                    cur["w2_wages"] = max(float(er["w2_wages"]), cur["w2_wages"] or 0.0)
                if er["k1_income"] is not None:
                    cur["k1_income"] = float(er["k1_income"])
                if er["agi"] is not None:
                    cur["agi"] = float(er["agi"])
                if er["source_kind"] and er["source_kind"] not in cur["sources"]:
                    cur["sources"].append(er["source_kind"])
                if er["item_id"] not in cur["item_ids"]:
                    cur["item_ids"].append(er["item_id"])

            # Cross-reference each earnings year with active companies & compute effective earnings
            all_companies = list(company_map.values())
            for yr, row in earnings_by_year.items():
                # Medicare earnings are uncapped since 1994, making them the most accurate SSA wage baseline
                ssa_best = max(row["medicare_earnings"] or 0.0, row["ss_earnings"] or 0.0)
                tax_best = (row["w2_wages"] or 0.0) + (row["k1_income"] or 0.0)
                if ssa_best > 0:
                    row["effective_earnings"] = round(ssa_best, 2)
                    row["primary_source"] = "SSA Medicare" if (row["medicare_earnings"] or 0) > (row["ss_earnings"] or 0) else "SSA"
                elif tax_best > 0:
                    row["effective_earnings"] = round(tax_best, 2)
                    row["primary_source"] = "Tax Return"
                elif row["agi"]:
                    row["effective_earnings"] = round(row["agi"], 2)
                    row["primary_source"] = "Form 1040 AGI"

                active_cos = []
                for co in all_companies:
                    sy = co["start_year"]
                    ey = co["end_year"] or current_year
                    if sy and sy <= yr <= ey:
                        active_cos.append(co["company"])
                row["employers"] = active_cos

            earnings_yearly = [earnings_by_year[y] for y in sorted(earnings_by_year.keys())]

            # Attach per-company earnings summary
            for co in all_companies:
                sy = co["start_year"]
                ey = co["end_year"] or (current_year if co["is_current"] else sy)
                co_years = [
                    e for e in earnings_yearly
                    if sy and ey and sy <= e["year"] <= ey and e["effective_earnings"] > 0
                ]
                co["peak_annual_earnings"] = max((e["effective_earnings"] for e in co_years), default=None)
                co["avg_annual_earnings"] = (
                    round(sum(e["effective_earnings"] for e in co_years) / len(co_years), 2)
                    if co_years
                    else None
                )
                co["earnings_years_count"] = len(co_years)
                co["age_at_start"] = (sy - birth_year) if (birth_year and sy and sy >= birth_year) else None

            # 8. Work Photos, Slide Decks, Conference Badges, Press Clippings
            card_ids = {c["item_id"] for c in business_cards}
            work_photo_rows = conn.execute(
                """
                SELECT i.id, i.title, i.primary_date, i.canonical_path AS rel_path, i.domain
                FROM items i
                WHERE i.content_type = 'photo'
                  AND (
                      i.domain = 'Career'
                      OR i.id IN (
                          SELECT DISTINCT item_id FROM item_tags
                          WHERE normalized_value IN ('work', 'career', 'office', 'conference')
                      )
                  )
                ORDER BY COALESCE(i.primary_date, '') DESC
                LIMIT 120
                """
            ).fetchall()
            work_photos = [
                {
                    "item_id": r["id"],
                    "title": r["title"],
                    "primary_date": r["primary_date"],
                    "year": _extract_year(r["primary_date"]),
                    "rel_path": r["rel_path"],
                }
                for r in work_photo_rows
                if r["id"] not in card_ids
            ]

            slide_deck_rows = conn.execute(
                """
                SELECT i.id, i.title, i.primary_date, i.content_type, i.canonical_path AS rel_path
                FROM items i
                WHERE (
                    i.content_type = 'presentation'
                    OR i.id IN (SELECT DISTINCT item_id FROM item_tags WHERE normalized_value IN ('slides', 'slide deck', 'presentation', 'talk'))
                )
                AND (i.domain = 'Career' OR i.id IN (SELECT DISTINCT item_id FROM item_tags WHERE normalized_value IN ('work', 'career', 'talk', 'slides')))
                ORDER BY COALESCE(i.primary_date, '') DESC
                LIMIT 60
                """
            ).fetchall()
            slide_decks = [dict(r) for r in slide_deck_rows]

            badge_rows = conn.execute(
                """
                SELECT i.id, i.title, i.primary_date, i.content_type, i.canonical_path AS rel_path
                FROM items i
                WHERE i.id IN (
                    SELECT DISTINCT item_id FROM item_tags
                    WHERE normalized_value IN ('conference badge', 'conference badges', 'badge', 'event badge')
                )
                OR (LOWER(i.canonical_path) LIKE '%badge%' AND i.domain = 'Career')
                ORDER BY COALESCE(i.primary_date, '') DESC
                LIMIT 60
                """
            ).fetchall()
            conference_badges = [dict(r) for r in badge_rows]

            press_rows = conn.execute(
                """
                SELECT i.id, i.title, i.primary_date, i.content_type, i.canonical_path AS rel_path
                FROM items i
                WHERE i.id IN (
                    SELECT DISTINCT item_id FROM item_tags
                    WHERE normalized_value IN ('press', 'press clipping', 'press clippings', 'interview', 'award', 'media mention')
                )
                OR (LOWER(i.canonical_path) LIKE '%press%' AND i.domain = 'Career')
                ORDER BY COALESCE(i.primary_date, '') DESC
                LIMIT 60
                """
            ).fetchall()
            press_clippings = [dict(r) for r in press_rows]

            # 9. Tax & Compensation Evidence Vault (SSA + Tax Returns + W-2 + K-1 + Resume)
            tax_doc_rows = conn.execute(
                """
                SELECT i.id, i.title, i.primary_date, i.content_type, i.source_platform, i.canonical_path AS rel_path, s.root_path
                FROM items i
                JOIN sources s ON s.id = i.source_id
                WHERE LOWER(i.canonical_path) LIKE '%tax%'
                   OR LOWER(s.root_path) LIKE '%tax%'
                   OR LOWER(i.title) LIKE '%w-2%'
                   OR LOWER(i.title) LIKE '%w2%'
                   OR LOWER(i.title) LIKE '%k-1%'
                   OR LOWER(i.title) LIKE '%1099%'
                   OR LOWER(i.title) LIKE '%ss_earning%'
                   OR LOWER(i.title) LIKE '%resume%'
                ORDER BY COALESCE(i.primary_date, '') DESC, i.title ASC
                LIMIT 150
                """
            ).fetchall()
            tax_documents = [
                {
                    "item_id": r["id"],
                    "title": r["title"],
                    "primary_date": r["primary_date"],
                    "tax_year": _extract_year(r["title"]) or _extract_year(r["rel_path"]) or _extract_year(r["primary_date"]),
                    "doc_type": _classify_tax_or_comp_doc(r["title"], r["rel_path"]),
                    "source_platform": r["source_platform"],
                    "rel_path": r["rel_path"],
                }
                for r in tax_doc_rows
            ]

            # 10. Credentials (Education, Certifications, Honors, Skills, Recommendations)
            cred_rows = conn.execute(
                """
                SELECT * FROM career_credentials
                ORDER BY kind ASC, issued_date DESC, title ASC
                """
            ).fetchall()
            credentials: dict[str, list[dict[str, Any]]] = {
                "education": [],
                "certification": [],
                "honor": [],
                "skill": [],
                "recommendation": [],
            }
            seen_creds: set[tuple[str, str, str]] = set()
            for cr in cred_rows:
                k = cr["kind"]
                if k not in credentials:
                    continue
                sig = (k, cr["title"].lower(), (cr["person_name"] or cr["organization"] or "").lower())
                if sig in seen_creds:
                    continue
                seen_creds.add(sig)
                credentials[k].append(dict(cr))

            # 11. Career archive counts & top colleagues from items in Career domain
            career_item_count = int(
                conn.execute("SELECT COUNT(*) FROM items WHERE domain = 'Career'").fetchone()[0]
            )
            colleague_rows = conn.execute(
                """
                SELECT p.id, p.display_name, COUNT(DISTINCT ip.item_id) AS mention_count
                FROM item_people ip
                JOIN people p ON p.id = ip.person_id
                JOIN items i ON i.id = ip.item_id
                WHERE i.domain = 'Career'
                  AND p.status = 'canonical'
                  AND p.is_primary_user = 0
                GROUP BY p.id
                ORDER BY mention_count DESC
                LIMIT 20
                """
            ).fetchall()
            colleagues = [dict(r) for r in colleague_rows]

            # Sort companies chronologically (newest first, undated at end)
            all_companies.sort(
                key=lambda c: (
                    1 if c["is_current"] else 0,
                    c["end_year"] or c["start_year"] or 0,
                    c["start_year"] or 0,
                ),
                reverse=True,
            )

            # Scope filtering
            def _matches_scope(co: dict[str, Any]) -> bool:
                if scope == "partner":
                    return co["employment_type"] in ("partner", "founder") or bool(co["finance_business_entity"])
                if scope == "employee":
                    return co["employment_type"] not in ("partner", "founder") and not co["finance_business_entity"]
                return True

            filtered_companies = [c for c in all_companies if _matches_scope(c)]
            partner_companies = [
                c for c in all_companies
                if c["employment_type"] in ("partner", "founder") or bool(c["finance_business_entity"])
            ]

            # Compute KPIs
            valid_starts = [c["start_year"] for c in all_companies if c["start_year"]]
            valid_ends = [c["end_year"] for c in all_companies if c["end_year"]]
            min_year = min(
                valid_starts + ([earnings_yearly[0]["year"]] if earnings_yearly else []),
                default=None,
            )
            max_year = max(
                valid_ends + ([earnings_yearly[-1]["year"]] if earnings_yearly else []),
                default=None,
            )
            positive_earnings = [e for e in earnings_yearly if e["effective_earnings"] > 0]
            peak_earning = max(positive_earnings, key=lambda e: e["effective_earnings"], default=None)
            latest_earning = positive_earnings[-1] if positive_earnings else None
            cumulative_earnings = round(sum(e["effective_earnings"] for e in positive_earnings), 2)

            return {
                "scope": scope,
                "kpis": {
                    "company_count": len(filtered_companies),
                    "total_companies": len(all_companies),
                    "employee_companies": len(all_companies) - len(partner_companies),
                    "partner_companies": len(partner_companies),
                    "min_year": min_year,
                    "max_year": max_year,
                    "career_span_years": (max_year - min_year + 1) if (min_year and max_year) else 0,
                    "peak_earnings": peak_earning["effective_earnings"] if peak_earning else None,
                    "peak_earnings_year": peak_earning["year"] if peak_earning else None,
                    "latest_earnings": latest_earning["effective_earnings"] if latest_earning else None,
                    "latest_earnings_year": latest_earning["year"] if latest_earning else None,
                    "cumulative_earnings": cumulative_earnings,
                    "earnings_years_count": len(positive_earnings),
                    "business_cards_count": len(business_cards),
                    "work_photos_count": len(work_photos),
                    "career_items_count": career_item_count,
                },
                "companies": filtered_companies,
                "all_companies_count": len(all_companies),
                "partner_ventures": partner_companies,
                "finance_entities": finance_entities,
                "earnings_yearly": earnings_yearly,
                "tax_documents": tax_documents,
                "business_cards": business_cards,
                "work_photos": work_photos,
                "slide_decks": slide_decks,
                "conference_badges": conference_badges,
                "press_clippings": press_clippings,
                "credentials": credentials,
                "colleagues": colleagues,
            }
