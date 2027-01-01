"""Career Hub extractors: LinkedIn Data Export ZIP/CSV, SSA Earnings Record XLSX/CSV, and Resume DOCX."""

from __future__ import annotations

import csv
import io
import re
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup

from lifescribe.db.repositories.career import infer_employment_type, normalize_company_key
from lifescribe.extractors.types import (
    BaseExtractor,
    ExtractedCareerCredential,
    ExtractedCareerEarning,
    ExtractedCareerPosition,
    ExtractedChunk,
    ExtractedDate,
    ExtractedSubItem,
    ExtractedTag,
    ExtractionResult,
)

_YEAR_RE = re.compile(r"\b(19\d{2}|20\d{2})\b")
_MONEY_CLEAN_RE = re.compile(r"[^0-9.\-]")
_RESUME_DATE_LINE_RE = re.compile(
    r"^(?P<title>.+?)\s*\|\s*(?P<start>(?:[A-Za-z]+\s+)?\d{4})\s*[–—\-]\s*(?P<end>Present|(?:[A-Za-z]+\s+)?\d{4})\s*$",
    re.IGNORECASE,
)


def _parse_money(val: Any) -> float | None:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return round(float(val), 2)
    s = _MONEY_CLEAN_RE.sub("", str(val).strip())
    if not s:
        return None
    try:
        return round(float(s), 2)
    except ValueError:
        return None


def _parse_year(val: Any) -> int | None:
    if val is None:
        return None
    if isinstance(val, int) and 1950 <= val <= 2100:
        return val
    m = _YEAR_RE.search(str(val))
    return int(m.group(1)) if m else None


class SsaEarningsExtractor(BaseExtractor):
    """Parses Social Security Administration (SSA) annual earnings spreadsheets (.xlsx or .csv)."""

    name = "ssa_earnings"
    priority = 21

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        ext = path.suffix.lower()
        name_low = path.name.lower()
        if ext == ".xlsx":
            if "ss_earning" in name_low or "ssa" in name_low or "social_security" in name_low or "social security" in name_low:
                return True
            # Peek sheet headers lightly via openpyxl if filename mentions earning
            if "earning" in name_low:
                return True
            return False
        if ext == ".csv":
            head = sniff_bytes.decode("utf-8", errors="ignore").lower()
            return "work year" in head and ("social security" in head or "medicare earnings" in head)
        return False

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        rows_raw: list[list[Any]] = []
        if path.suffix.lower() == ".xlsx":
            import openpyxl

            wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
            try:
                ws = wb.active
                if ws is not None:
                    for row in ws.iter_rows(values_only=True):
                        rows_raw.append(list(row))
            finally:
                wb.close()
        else:
            text = path.read_text(encoding="utf-8-sig", errors="replace")
            for row in csv.reader(io.StringIO(text)):
                rows_raw.append(row)

        if not rows_raw:
            raise ValueError("SSA earnings file is empty.")

        # Locate header row
        header_idx = 0
        year_col, ss_col, med_col = 0, 1, 2
        for idx, r in enumerate(rows_raw[:10]):
            joined = " ".join(str(c or "").lower() for c in r)
            if "year" in joined and ("social security" in joined or "medicare" in joined):
                header_idx = idx
                for ci, cell in enumerate(r):
                    cl = str(cell or "").lower()
                    if "year" in cl:
                        year_col = ci
                    elif "social security" in cl:
                        ss_col = ci
                    elif "medicare" in cl:
                        med_col = ci
                break

        earnings: list[ExtractedCareerEarning] = []
        summary_lines = [f"# SSA Earnings Record ({path.name})", "", "| Work Year | Taxed Social Security | Taxed Medicare |", "|---:|---:|---:|"]
        for r in rows_raw[header_idx + 1 :]:
            if not r or year_col >= len(r):
                continue
            yr = _parse_year(r[year_col])
            if not yr:
                continue
            ss_val = _parse_money(r[ss_col]) if ss_col < len(r) else None
            med_val = _parse_money(r[med_col]) if med_col < len(r) else None
            if ss_val is None and med_val is None:
                continue
            earnings.append(
                ExtractedCareerEarning(
                    tax_year=yr,
                    ss_earnings=ss_val,
                    medicare_earnings=med_val,
                    source_kind="ssa",
                    source_platform="ssa",
                )
            )
            ss_str = f"${ss_val:,.0f}" if ss_val is not None else "—"
            med_str = f"${med_val:,.0f}" if med_val is not None else "—"
            summary_lines.append(f"| {yr} | {ss_str} | {med_str} |")

        earnings.sort(key=lambda e: e.tax_year)
        min_yr = earnings[0].tax_year if earnings else None
        max_yr = earnings[-1].tax_year if earnings else None
        primary_date = f"{max_yr}-12-31" if max_yr else None

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready" if earnings else "partial",
            title=f"SSA Earnings Record ({min_yr}–{max_yr})" if min_yr and max_yr else path.stem,
            mime_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" if path.suffix.lower() == ".xlsx" else "text/csv",
            content_type="financial_record",
            source_platform="ssa",
            suggested_domain="Career",
            primary_date=primary_date,
            primary_date_type="document_date" if primary_date else None,
            metadata={
                "years_count": len(earnings),
                "min_year": min_yr,
                "max_year": max_yr,
            },
            chunks=[ExtractedChunk(locator="ssa_earnings_table", text="\n".join(summary_lines))],
            dates=[ExtractedDate(date_value=primary_date, date_type="document_date", source="document")] if primary_date else [],
            tags=[
                ExtractedTag(tag_type="topic", value="SSA Earnings", source="export"),
                ExtractedTag(tag_type="topic", value="Career", source="export"),
            ],
            career_earnings=earnings,
        )


class LinkedInExportExtractor(BaseExtractor):
    """Parses LinkedIn Data Export ZIP archives (including .zip.zip) or standalone Positions.csv."""

    name = "linkedin_export"
    priority = 22

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        name_low = path.name.lower()
        if path.suffix.lower() == ".zip":
            if "linkedin" in name_low:
                return True
            if sniff_bytes[:2] == b"PK":
                try:
                    with zipfile.ZipFile(path) as zf:
                        names = {Path(n).name.lower() for n in zf.namelist()}
                        return "positions.csv" in names and ("profile.csv" in names or "education.csv" in names or "connections.csv" in names)
                except Exception:
                    return False
        if name_low == "positions.csv":
            head = sniff_bytes.decode("utf-8", errors="ignore").lower()
            return "company name" in head and "started on" in head
        return False

    def _read_csv_from_zip(self, zf: zipfile.ZipFile, filename: str) -> list[dict[str, str]]:
        target = None
        for n in zf.namelist():
            if Path(n).name.lower() == filename.lower():
                target = n
                break
        if not target:
            return []
        text = zf.read(target).decode("utf-8-sig", errors="replace")
        # LinkedIn Connections.csv sometimes starts with a 2-line Notes preamble
        lines = text.splitlines()
        start_idx = 0
        for i, line in enumerate(lines[:6]):
            if "," in line and any(h in line.lower() for h in ("company name", "school name", "first name", "name,", "title,")):
                start_idx = i
                break
        cleaned = "\n".join(lines[start_idx:])
        return [dict(r) for r in csv.DictReader(io.StringIO(cleaned))]

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        positions: list[ExtractedCareerPosition] = []
        credentials: list[ExtractedCareerCredential] = []
        tags: list[ExtractedTag] = [ExtractedTag(tag_type="topic", value="LinkedIn", source="export")]
        summary_sections: list[str] = [f"# LinkedIn Career Export ({path.name})"]

        pos_rows: list[dict[str, str]] = []
        edu_rows: list[dict[str, str]] = []
        cert_rows: list[dict[str, str]] = []
        honor_rows: list[dict[str, str]] = []
        skill_rows: list[dict[str, str]] = []
        rec_rows: list[dict[str, str]] = []
        share_rows: list[dict[str, str]] = []
        msg_rows: list[dict[str, str]] = []
        article_entries: list[tuple[str, str]] = []
        conn_count = 0

        # Avoid duplicating sub-items when both Basic_ and Complete_ LinkedIn exports sit in the same folder
        is_basic_with_complete_sibling = False
        if path.name.lower().startswith("basic_linkedin") and path.parent.is_dir():
            is_basic_with_complete_sibling = any(
                p.name.lower().startswith("complete_linkedin") and p.suffix.lower() == ".zip"
                for p in path.parent.iterdir()
            )

        if path.suffix.lower() == ".zip":
            with zipfile.ZipFile(path) as zf:
                pos_rows = self._read_csv_from_zip(zf, "Positions.csv")
                edu_rows = self._read_csv_from_zip(zf, "Education.csv")
                cert_rows = self._read_csv_from_zip(zf, "Certifications.csv")
                honor_rows = self._read_csv_from_zip(zf, "Honors.csv")
                skill_rows = self._read_csv_from_zip(zf, "Skills.csv")
                rec_rows = self._read_csv_from_zip(zf, "Recommendations_Received.csv")
                conn_rows = self._read_csv_from_zip(zf, "Connections.csv")
                conn_count = len(conn_rows)
                if not is_basic_with_complete_sibling:
                    share_rows = self._read_csv_from_zip(zf, "Shares.csv")
                    msg_rows = self._read_csv_from_zip(zf, "messages.csv")
                    for n in sorted(zf.namelist()):
                        if n.lower().startswith("articles/") and n.lower().endswith(".html"):
                            try:
                                article_entries.append((n, zf.read(n).decode("utf-8", errors="replace")))
                            except Exception:
                                continue
        else:
            text = path.read_text(encoding="utf-8-sig", errors="replace")
            pos_rows = [dict(r) for r in csv.DictReader(io.StringIO(text))]

        if pos_rows:
            summary_sections.append("\n## Experience")
        for r in pos_rows:
            company = (r.get("Company Name") or "").strip()
            title = (r.get("Title") or "").strip()
            if not company and not title:
                continue
            start_str = (r.get("Started On") or "").strip()
            end_str = (r.get("Finished On") or "").strip()
            start_yr = _parse_year(start_str)
            end_yr = _parse_year(end_str)
            is_cur = bool(start_yr and not end_str)
            loc = (r.get("Location") or "").strip()
            desc = (r.get("Description") or "").strip()
            norm_co, _ = normalize_company_key(company)
            positions.append(
                ExtractedCareerPosition(
                    company=company,
                    title=title,
                    employment_type=infer_employment_type(title),
                    start_date=start_str,
                    end_date=end_str,
                    start_year=start_yr,
                    end_year=end_yr,
                    is_current=is_cur,
                    location=loc,
                    description=desc,
                    source_platform="linkedin",
                    dedupe_key=f"{norm_co}|{title.lower()}|{start_yr or ''}",
                )
            )
            tags.append(ExtractedTag(tag_type="keyword", value=company, source="export"))
            span = f"{start_str} – {end_str or 'Present'}"
            summary_sections.append(f"- **{title}** at **{company}** ({span}){f' · {loc}' if loc else ''}\n  {desc[:320]}")

        for r in edu_rows:
            school = (r.get("School Name") or "").strip()
            if not school:
                continue
            degree = (r.get("Degree Name") or "").strip()
            notes = " ".join(filter(None, [(r.get("Activities") or "").strip(), (r.get("Notes") or "").strip()]))
            credentials.append(
                ExtractedCareerCredential(
                    kind="education",
                    title=degree or school,
                    organization=school,
                    issued_date=(r.get("Start Date") or "").strip(),
                    end_date=(r.get("End Date") or "").strip(),
                    description=notes,
                    source_platform="linkedin",
                )
            )

        for r in cert_rows:
            name = (r.get("Name") or "").strip()
            if not name:
                continue
            credentials.append(
                ExtractedCareerCredential(
                    kind="certification",
                    title=name,
                    organization=(r.get("Authority") or "").strip(),
                    issued_date=(r.get("Started On") or "").strip(),
                    end_date=(r.get("Finished On") or "").strip(),
                    url=(r.get("Url") or "").strip(),
                    description=f"License: {r.get('License Number')}" if r.get("License Number") else "",
                    source_platform="linkedin",
                )
            )

        for r in honor_rows:
            title = (r.get("Title") or "").strip()
            if not title:
                continue
            credentials.append(
                ExtractedCareerCredential(
                    kind="honor",
                    title=title,
                    issued_date=(r.get("Issued On") or "").strip(),
                    description=(r.get("Description") or "").strip(),
                    source_platform="linkedin",
                )
            )

        for r in skill_rows:
            skill = (r.get("Name") or "").strip()
            if skill:
                credentials.append(
                    ExtractedCareerCredential(
                        kind="skill",
                        title=skill,
                        source_platform="linkedin",
                    )
                )

        if rec_rows:
            summary_sections.append("\n## Recommendations Received")
        for r in rec_rows:
            first = (r.get("First Name") or "").strip()
            last = (r.get("Last Name") or "").strip()
            full = f"{first} {last}".strip()
            rec_text = (r.get("Text") or "").strip()
            if not rec_text:
                continue
            co = (r.get("Company") or "").strip()
            job_t = (r.get("Job Title") or "").strip()
            credentials.append(
                ExtractedCareerCredential(
                    kind="recommendation",
                    title=job_t or "Colleague Recommendation",
                    organization=co,
                    person_name=full,
                    issued_date=(r.get("Creation Date") or "").strip(),
                    description=rec_text,
                    source_platform="linkedin",
                )
            )
            if full:
                tags.append(ExtractedTag(tag_type="person", value=full, source="export"))
            summary_sections.append(f"- **{full}** ({job_t}, {co}): {rec_text[:280]}")

        # Build readable sub-items for Reader (Posts, Articles, Direct Messages)
        sub_items: list[ExtractedSubItem] = []

        # 1. LinkedIn Posts (Shares.csv -> social_post)
        for idx, sr in enumerate(share_rows):
            commentary = (sr.get("ShareCommentary") or "").strip()
            shared_url = (sr.get("SharedUrl") or "").strip()
            share_link = (sr.get("ShareLink") or "").strip()
            media_url = (sr.get("MediaUrl") or "").strip()
            if not commentary and not shared_url:
                continue
            raw_date = (sr.get("Date") or "").strip()
            iso_date = raw_date.replace(" ", "T") + "Z" if re.match(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$", raw_date) else (raw_date[:10] if len(raw_date) >= 10 else None)
            first_line = commentary.splitlines()[0].strip() if commentary else shared_url
            post_title = (first_line[:110] + "…") if len(first_line) > 110 else (first_line or "LinkedIn Post")
            body_parts = [p for p in [commentary, f"Shared URL: {shared_url}" if shared_url else "", f"Media: {media_url}" if media_url else "", f"LinkedIn Permalink: {share_link}" if share_link else ""] if p]
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"share_{idx}_{iso_date or idx}",
                    title=post_title,
                    content_type="social_post",
                    source_platform="linkedin",
                    suggested_domain="Social Media",
                    primary_date=iso_date,
                    primary_date_type="published" if iso_date else None,
                    chunks=[ExtractedChunk(locator="linkedin_post", text="\n\n".join(body_parts))],
                    dates=[ExtractedDate(date_value=iso_date, date_type="published", source="export")] if iso_date else [],
                    tags=[ExtractedTag(tag_type="topic", value="LinkedIn", source="export")],
                    metadata={
                        "share_link": share_link,
                        "shared_url": shared_url,
                        "visibility": (sr.get("Visibility") or "").strip(),
                    },
                )
            )

        # 2. LinkedIn Articles (Articles/**/*.html -> blog_post)
        for idx, (art_name, html_text) in enumerate(article_entries):
            soup = BeautifulSoup(html_text, "html.parser")
            for tag in soup(["script", "style"]):
                tag.decompose()
            h1 = soup.find("h1")
            title_tag = soup.find("title")
            art_title = (h1.get_text(" ", strip=True) if h1 else "") or (title_tag.get_text(" ", strip=True) if title_tag else "") or Path(art_name).stem.replace("-", " ").title()
            body_text = soup.get_text("\n", strip=True)
            if not body_text or len(body_text) < 20:
                continue
            pub_date = None
            m_pub = re.search(r"Published on\s+(\d{4}-\d{2}-\d{2})", body_text)
            if m_pub:
                pub_date = m_pub.group(1)
            else:
                m_fn = re.search(r"(\d{4}-\d{2}-\d{2})", art_name)
                if m_fn:
                    pub_date = m_fn.group(1)
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"article_{idx}_{Path(art_name).stem[:40]}",
                    title=art_title[:160],
                    content_type="blog_post",
                    source_platform="linkedin",
                    suggested_domain="Creative & Publishing",
                    primary_date=pub_date,
                    primary_date_type="published" if pub_date else None,
                    chunks=[ExtractedChunk(locator="linkedin_article", text=body_text)],
                    dates=[ExtractedDate(date_value=pub_date, date_type="published", source="export")] if pub_date else [],
                    tags=[
                        ExtractedTag(tag_type="topic", value="LinkedIn Article", source="export"),
                        ExtractedTag(tag_type="topic", value="LinkedIn", source="export"),
                    ],
                    metadata={"article_path": art_name},
                )
            )

        # 3. LinkedIn Direct Messages (messages.csv grouped by CONVERSATION ID -> chat_log)
        conv_groups: dict[str, list[dict[str, str]]] = defaultdict(list)
        for mr in msg_rows:
            cid = (mr.get("CONVERSATION ID") or "").strip()
            content = (mr.get("CONTENT") or "").strip()
            if cid and content:
                conv_groups[cid].append(mr)

        for idx, (cid, msgs) in enumerate(conv_groups.items()):
            msgs.sort(key=lambda m: (m.get("DATE") or ""))
            participants: list[str] = []
            seen_p: set[str] = set()
            lines: list[str] = []
            last_date = None
            subject = ""
            for m in msgs:
                sender = (m.get("FROM") or "Unknown").strip()
                recip = (m.get("TO") or "").strip()
                for person in [sender] + [p.strip() for p in recip.split(",") if p.strip()]:
                    if person and person.lower() not in seen_p and person.lower() != "linkedin member":
                        seen_p.add(person.lower())
                        participants.append(person)
                raw_dt = (m.get("DATE") or "").replace(" UTC", "").strip()
                if len(raw_dt) >= 10:
                    last_date = raw_dt.replace(" ", "T") + "Z" if re.match(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$", raw_dt) else raw_dt[:10]
                if not subject and (m.get("SUBJECT") or "").strip():
                    subject = (m.get("SUBJECT") or "").strip()
                body = (m.get("CONTENT") or "").strip().replace("\r\n", "\n")
                lines.append(f"[{raw_dt}] {sender}: {body}")

            conv_title_raw = (msgs[0].get("CONVERSATION TITLE") or "").strip() or subject
            other_people = ", ".join(participants[:3])
            chat_title = f"LinkedIn Message: {conv_title_raw or other_people or 'Conversation'}"
            chat_tags = [ExtractedTag(tag_type="topic", value="LinkedIn", source="export")] + [
                ExtractedTag(tag_type="person", value=p, source="export") for p in participants[:10]
            ]
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"msg_{idx}_{cid[:24]}",
                    title=chat_title[:160],
                    content_type="chat_log",
                    source_platform="linkedin",
                    suggested_domain="Communication",
                    primary_date=last_date,
                    primary_date_type="created" if last_date else None,
                    chunks=[ExtractedChunk(locator="linkedin_messages", text="\n".join(lines))],
                    dates=[ExtractedDate(date_value=last_date, date_type="created", source="export")] if last_date else [],
                    tags=chat_tags,
                    metadata={
                        "conversation_id": cid,
                        "message_count": len(msgs),
                        "participants": participants,
                    },
                )
            )

        # Export date from filename (e.g. 11-26-2026)
        m_date = re.search(r"(\d{2})-(\d{2})-(\d{4})", path.name)
        primary_date = f"{m_date.group(3)}-{m_date.group(1)}-{m_date.group(2)}" if m_date else None

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready" if (positions or credentials or sub_items) else "partial",
            title=f"LinkedIn Export ({len(positions)} roles, {len(share_rows)} posts, {len(article_entries)} articles, {len(conv_groups)} chats)",
            mime_type="application/zip" if path.suffix.lower() == ".zip" else "text/csv",
            content_type="document",
            source_platform="linkedin",
            suggested_domain="Career",
            primary_date=primary_date,
            primary_date_type="document_date" if primary_date else None,
            metadata={
                "positions_count": len(positions),
                "credentials_count": len(credentials),
                "connections_count": conn_count,
                "posts_count": len(share_rows),
                "articles_count": len(article_entries),
                "conversations_count": len(conv_groups),
            },
            chunks=[ExtractedChunk(locator="linkedin_career_summary", text="\n".join(summary_sections))],
            dates=[ExtractedDate(date_value=primary_date, date_type="document_date", source="export")] if primary_date else [],
            tags=tags,
            sub_items=sub_items,
            career_positions=positions,
            career_credentials=credentials,
        )


class ResumeDocxExtractor(BaseExtractor):
    """Parses Resume / CV Word documents (.docx) into searchable text + structured career positions."""

    name = "resume_docx"
    priority = 23

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".docx":
            return False
        name_low = path.name.lower()
        return "resume" in name_low or "curriculum vitae" in name_low or name_low.startswith("cv_") or name_low.endswith("_cv.docx")

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        from docx import Document

        doc = Document(str(path))
        para_objs = [p for p in doc.paragraphs if p.text and p.text.strip()]
        paragraphs = [p.text.strip() for p in para_objs]
        full_text = "\n".join(paragraphs)

        def _is_bullet(p: Any, text: str) -> bool:
            style_name = (p.style.name or "").lower() if p.style else ""
            if "list" in style_name or "bullet" in style_name:
                return True
            if p._p is not None and p._p.pPr is not None and p._p.pPr.numPr is not None:
                return True
            return text.startswith(("•", "", "-", "*"))

        def _split_company_and_location(line: str) -> tuple[str, str]:
            # Tab-separated "Company\tCity, ST" or 2+ spaces or trailing "City, ST" (1-2 capitalized words)
            if "\t" in line:
                parts = [x.strip() for x in line.split("\t") if x.strip()]
                if len(parts) >= 2:
                    return parts[0], parts[-1]
            m_loc = re.search(r"(?:\s{2,}|\s+)((?:[A-Z][a-z]+\s+){0,2}[A-Z][a-z]+,\s*[A-Z]{2})\s*$", line)
            if m_loc:
                cand_co = line[: m_loc.start()].strip()
                cand_loc = m_loc.group(1).strip()
                if len(cand_co) >= 3:
                    return cand_co, cand_loc
            return line.strip(), ""

        # Parse EXPERIENCE section
        positions: list[ExtractedCareerPosition] = []
        in_exp = False
        current_company = ""
        current_location = ""
        current_pos: ExtractedCareerPosition | None = None

        for idx, (p_obj, line) in enumerate(zip(para_objs, paragraphs)):
            upper = line.upper()
            if upper in ("EXPERIENCE", "WORK EXPERIENCE", "PROFESSIONAL EXPERIENCE"):
                in_exp = True
                continue
            if in_exp and upper in ("EDUCATION", "SKILLS", "CERTIFICATIONS", "AWARDS", "HONORS"):
                in_exp = False
                continue
            if not in_exp:
                continue

            m = _RESUME_DATE_LINE_RE.match(line)
            if m:
                title = m.group("title").strip()
                start_s = m.group("start").strip()
                end_s = m.group("end").strip()
                is_cur = end_s.lower() == "present"
                start_yr = _parse_year(start_s)
                end_yr = None if is_cur else _parse_year(end_s)

                # Look back 1–4 lines for a non-bullet, non-sentence company header
                found_header = False
                for back in range(1, 5):
                    if idx - back >= 0:
                        prev_obj = para_objs[idx - back]
                        prev = paragraphs[idx - back]
                        if _is_bullet(prev_obj, prev):
                            break
                        if _RESUME_DATE_LINE_RE.match(prev):
                            break
                        if prev.upper() in ("EXPERIENCE", "WORK EXPERIENCE", "PROFESSIONAL EXPERIENCE"):
                            break
                        ends_sentence = prev.endswith(".") and not re.search(r"\b(corp|inc|llc|ltd|co)\.$", prev, re.IGNORECASE)
                        if len(prev) <= 75 and len(prev.split()) <= 8 and not ends_sentence:
                            co_name, co_loc = _split_company_and_location(prev)
                            if co_name:
                                current_company = co_name
                                if co_loc:
                                    current_location = co_loc
                                found_header = True
                                break
                if not found_header and re.search(r"\s+[–—\-]\s+", title):
                    parts = re.split(r"\s+[–—\-]\s+", title, maxsplit=1)
                    if len(parts) == 2 and len(parts[1].strip()) >= 3:
                        current_company = parts[1].strip()

                norm_co, _ = normalize_company_key(current_company)
                current_pos = ExtractedCareerPosition(
                    company=current_company or "Employer",
                    title=title,
                    employment_type=infer_employment_type(title),
                    start_date=start_s,
                    end_date="" if is_cur else end_s,
                    start_year=start_yr,
                    end_year=end_yr,
                    is_current=is_cur,
                    location=current_location,
                    description="",
                    source_platform="resume",
                    dedupe_key=f"{norm_co}|{title.lower()}|{start_yr or ''}",
                )
                positions.append(current_pos)
            elif current_pos is not None and len(current_pos.description) < 1200:
                next_is_date = (idx + 1 < len(paragraphs) and bool(_RESUME_DATE_LINE_RE.match(paragraphs[idx + 1]))) or (
                    idx + 2 < len(paragraphs) and bool(_RESUME_DATE_LINE_RE.match(paragraphs[idx + 2]))
                )
                if not next_is_date:
                    clean_line = line.lstrip("•-* \t").strip()
                    if clean_line:
                        current_pos.description = (
                            f"{current_pos.description}\n• {clean_line}".strip()
                            if current_pos.description
                            else clean_line
                        )

        m_date = re.search(r"(\d{2})-(\d{2})-(\d{2,4})", path.name)
        primary_date = None
        if m_date:
            yr_raw = m_date.group(3)
            yr = f"20{yr_raw}" if len(yr_raw) == 2 else yr_raw
            primary_date = f"{yr}-{m_date.group(1)}-{m_date.group(2)}"

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=path.stem.replace("_", " "),
            mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            content_type="document",
            source_platform="resume",
            suggested_domain="Career",
            primary_date=primary_date,
            primary_date_type="document_date" if primary_date else None,
            metadata={"positions_count": len(positions)},
            chunks=[ExtractedChunk(locator="resume_body", text=full_text)],
            dates=[ExtractedDate(date_value=primary_date, date_type="document_date", source="document")] if primary_date else [],
            tags=[ExtractedTag(tag_type="topic", value="Resume", source="document")],
            career_positions=positions,
        )
