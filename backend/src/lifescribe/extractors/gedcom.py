"""Structured GEDCOM 5.5 / 5.5.1 genealogy extractor (MyHeritage, Geni, Ancestry, FamilySearch)."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from lifescribe.extractors.text_office import _chunk_lines, decode_bytes, read_bounded_bytes
from lifescribe.extractors.types import BaseExtractor, ExtractedDate, ExtractionResult

_MONTH_MAP: dict[str, int] = {
    "JAN": 1, "FEB": 2, "MAR": 3, "APR": 4, "MAY": 5, "JUN": 6,
    "JUL": 7, "AUG": 8, "SEP": 9, "OCT": 10, "NOV": 11, "DEC": 12,
}
_FULL_DATE_RE = re.compile(r"(\d{1,2})\s+([A-Z]{3})\s+(\d{4})", re.IGNORECASE)
_MONTH_YEAR_RE = re.compile(r"\b([A-Z]{3})\s+(\d{4})\b", re.IGNORECASE)
_YEAR_RE = re.compile(r"\b(1[5-9]\d{2}|20\d{2})\b")
_DSCR_TAG_RE = re.compile(r"<([A-Z]+)>([^<]+)</\1>", re.IGNORECASE)


def normalize_gedcom_date(raw: str) -> str:
    """Convert GEDCOM dates like '29 MAY 1966', 'MAY 1966', or 'ABT 1873' into ISO-like strings."""
    s = (raw or "").strip()
    if not s:
        return ""
    m = _FULL_DATE_RE.search(s)
    if m:
        day = int(m.group(1))
        mon = _MONTH_MAP.get(m.group(2).upper())
        yr = int(m.group(3))
        if mon and 1 <= day <= 31:
            return f"{yr:04d}-{mon:02d}-{day:02d}"
    m = _MONTH_YEAR_RE.search(s)
    if m:
        mon = _MONTH_MAP.get(m.group(1).upper())
        yr = int(m.group(2))
        if mon:
            return f"{yr:04d}-{mon:02d}"
    m = _YEAR_RE.search(s)
    if m:
        return m.group(1)
    return ""


def _unescape_gedcom(val: str) -> str:
    return val.replace("@@", "@").strip()


def _parse_dscr_xml(raw: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for m in _DSCR_TAG_RE.finditer(raw or ""):
        k = m.group(1).strip().lower()
        v = m.group(2).strip()
        if k and v:
            out[k] = v
    return out


class GedcomExtractor(BaseExtractor):
    """Parses GEDCOM (.ged) family tree files into searchable profiles and structured family graph metadata."""

    name = "gedcom"
    priority = 24

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() == ".ged":
            return True
        head = decode_bytes(sniff_bytes[:1024]).lstrip("\ufeff")
        return "0 HEAD" in head and ("1 GEDC" in head or "INDI" in head)

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=32 * 1024 * 1024))
        lines_raw = raw.lstrip("\ufeff").splitlines()

        individuals: dict[str, dict[str, Any]] = {}
        families: dict[str, dict[str, Any]] = {}
        cur_type: str | None = None
        cur_id: str | None = None
        cur_lvl1: str | None = None
        cur_occu: dict[str, Any] | None = None
        cur_resi: dict[str, Any] | None = None
        cur_obje: dict[str, Any] | None = None
        source_system = ""

        for raw_line in lines_raw:
            line = raw_line.strip()
            if not line:
                continue
            parts = line.split(" ", 2)
            if len(parts) < 2:
                continue
            try:
                lvl = int(parts[0])
            except ValueError:
                continue
            tag = parts[1]
            val = parts[2].strip() if len(parts) > 2 else ""

            if lvl == 0:
                cur_lvl1 = None
                cur_occu = None
                cur_resi = None
                cur_obje = None
                if tag == "HEAD":
                    cur_type, cur_id = "HEAD", "HEAD"
                elif val == "INDI":
                    cur_type, cur_id = "INDI", tag
                    individuals[cur_id] = {
                        "xref": cur_id,
                        "raw_name": "",
                        "given_name": "",
                        "surname": "",
                        "married_surname": "",
                        "nickname": "",
                        "sex": "",
                        "birth_date": "",
                        "birth_date_raw": "",
                        "birth_place": "",
                        "death_date": "",
                        "death_date_raw": "",
                        "death_place": "",
                        "is_deceased": False,
                        "occupations": [],
                        "residences": [],
                        "emails": [],
                        "description": {},
                        "notes": [],
                        "famc": [],
                        "fams": [],
                        "media": [],
                    }
                elif val == "FAM":
                    cur_type, cur_id = "FAM", tag
                    families[cur_id] = {
                        "xref": cur_id,
                        "husband_xref": None,
                        "wife_xref": None,
                        "children_xrefs": [],
                        "marriage_date": "",
                        "marriage_date_raw": "",
                        "marriage_place": "",
                    }
                else:
                    cur_type, cur_id = None, None
                continue

            if cur_type == "HEAD":
                if lvl == 1 and tag == "SOUR":
                    source_system = val
                continue

            if cur_type == "INDI" and cur_id:
                rec = individuals[cur_id]
                if lvl == 1:
                    cur_lvl1 = tag
                    cur_occu = None
                    cur_resi = None
                    cur_obje = None
                    if tag == "NAME" and not rec["raw_name"]:
                        rec["raw_name"] = _unescape_gedcom(val)
                        # Extract surname from /Surname/ if SURN subtag is absent
                        m_surn = re.search(r"/([^/]+)/", val)
                        if m_surn and not rec["surname"]:
                            rec["surname"] = m_surn.group(1).strip()
                    elif tag == "SEX":
                        rec["sex"] = val.upper()[:1]
                    elif tag == "DEAT":
                        rec["is_deceased"] = True
                    elif tag == "OCCU":
                        cur_occu = {"title": _unescape_gedcom(val), "date": "", "place": "", "age": ""}
                        rec["occupations"].append(cur_occu)
                    elif tag == "RESI":
                        cur_resi = {"address": "", "city": "", "state": "", "country": "", "date": ""}
                        rec["residences"].append(cur_resi)
                    elif tag == "EMAIL":
                        e = _unescape_gedcom(val)
                        if "@" in e and e.lower() not in {x.lower() for x in rec["emails"]}:
                            rec["emails"].append(e)
                    elif tag == "DSCR":
                        parsed_dscr = _parse_dscr_xml(val)
                        if parsed_dscr:
                            rec["description"].update(parsed_dscr)
                        elif val:
                            rec["description"]["summary"] = _unescape_gedcom(val)
                    elif tag == "NOTE" and val:
                        rec["notes"].append(_unescape_gedcom(val))
                    elif tag == "FAMC" and val:
                        if val not in rec["famc"]:
                            rec["famc"].append(val)
                    elif tag == "FAMS" and val:
                        if val not in rec["fams"]:
                            rec["fams"].append(val)
                    elif tag == "OBJE":
                        cur_obje = {"url": "", "title": "", "is_primary": False, "is_cutout": False}
                        rec["media"].append(cur_obje)
                elif lvl == 2:
                    if cur_lvl1 == "NAME":
                        if tag == "GIVN":
                            rec["given_name"] = _unescape_gedcom(val)
                        elif tag == "SURN":
                            rec["surname"] = _unescape_gedcom(val)
                        elif tag == "_MARNM":
                            rec["married_surname"] = _unescape_gedcom(val)
                        elif tag == "NICK":
                            rec["nickname"] = _unescape_gedcom(val)
                    elif cur_lvl1 == "BIRT":
                        if tag == "DATE":
                            rec["birth_date_raw"] = val
                            rec["birth_date"] = normalize_gedcom_date(val)
                        elif tag == "PLAC":
                            rec["birth_place"] = _unescape_gedcom(val)
                    elif cur_lvl1 == "DEAT":
                        rec["is_deceased"] = True
                        if tag == "DATE":
                            rec["death_date_raw"] = val
                            rec["death_date"] = normalize_gedcom_date(val)
                        elif tag == "PLAC":
                            rec["death_place"] = _unescape_gedcom(val)
                    elif cur_lvl1 == "OCCU" and cur_occu is not None:
                        if tag == "DATE":
                            cur_occu["date"] = val
                        elif tag == "PLAC":
                            cur_occu["place"] = _unescape_gedcom(val)
                        elif tag == "AGE":
                            cur_occu["age"] = val
                    elif cur_lvl1 == "RESI" and cur_resi is not None:
                        if tag == "DATE":
                            cur_resi["date"] = val
                        elif tag == "PLAC":
                            cur_resi["address"] = _unescape_gedcom(val)
                        elif tag == "EMAIL":
                            e = _unescape_gedcom(val)
                            if "@" in e and e.lower() not in {x.lower() for x in rec["emails"]}:
                                rec["emails"].append(e)
                    elif cur_lvl1 == "NOTE" and tag in ("CONT", "CONC") and rec["notes"]:
                        sep = "\n" if tag == "CONT" else ""
                        rec["notes"][-1] += sep + _unescape_gedcom(val)
                    elif cur_lvl1 == "OBJE" and cur_obje is not None:
                        if tag == "FILE":
                            cur_obje["url"] = val
                        elif tag == "TITL":
                            cur_obje["title"] = _unescape_gedcom(val)
                        elif tag == "_PRIM" and val.upper() == "Y":
                            cur_obje["is_primary"] = True
                        elif tag == "_CUTOUT" and val.upper() == "Y":
                            cur_obje["is_cutout"] = True
                elif lvl == 3 and cur_lvl1 == "RESI" and cur_resi is not None:
                    if tag == "CITY":
                        cur_resi["city"] = _unescape_gedcom(val)
                    elif tag == "STAE":
                        cur_resi["state"] = _unescape_gedcom(val)
                    elif tag == "CTRY":
                        cur_resi["country"] = _unescape_gedcom(val)

            elif cur_type == "FAM" and cur_id:
                fam = families[cur_id]
                if lvl == 1:
                    cur_lvl1 = tag
                    if tag == "HUSB" and val:
                        fam["husband_xref"] = val
                    elif tag == "WIFE" and val:
                        fam["wife_xref"] = val
                    elif tag == "CHIL" and val and val not in fam["children_xrefs"]:
                        fam["children_xrefs"].append(val)
                elif lvl == 2 and cur_lvl1 == "MARR":
                    if tag == "DATE":
                        fam["marriage_date_raw"] = val
                        fam["marriage_date"] = normalize_gedcom_date(val)
                    elif tag == "PLAC":
                        fam["marriage_place"] = _unescape_gedcom(val)

        # Finalize individuals: clean display_name, residences, primary_photo_url
        final_indis: list[dict[str, Any]] = []
        years: list[int] = []
        places: set[str] = set()
        extracted_dates: list[ExtractedDate] = []
        chunk_lines: list[str] = []

        for rec in individuals.values():
            clean_name = re.sub(r"\s+", " ", rec["raw_name"].replace("/", "")).strip()
            if not clean_name:
                clean_name = " ".join(p for p in (rec["given_name"], rec["surname"]) if p).strip() or rec["xref"]
            rec["display_name"] = clean_name

            # Assemble readable residence strings & drop empty placeholders (e.g. RESI blocks that only held EMAIL)
            clean_resis: list[dict[str, Any]] = []
            for r in rec["residences"]:
                loc = r.get("address") or ", ".join(p for p in (r.get("city"), r.get("state"), r.get("country")) if p)
                if loc:
                    clean_resis.append({"place": loc, "date": r.get("date", "")})
                    places.add(loc)
            rec["residences"] = clean_resis

            # Clean occupations (drop empty entries)
            rec["occupations"] = [
                o for o in rec["occupations"] if o.get("title") or o.get("place") or o.get("date")
            ]

            # Choose best primary portrait photo URL (_PRIM + _CUTOUT preferred, else _PRIM, else first URL)
            primary_photo = ""
            for m in rec["media"]:
                if m.get("url") and m.get("is_primary") and m.get("is_cutout"):
                    primary_photo = m["url"]
                    break
            if not primary_photo:
                for m in rec["media"]:
                    if m.get("url") and m.get("is_primary"):
                        primary_photo = m["url"]
                        break
            if not primary_photo:
                for m in rec["media"]:
                    if m.get("url"):
                        primary_photo = m["url"]
                        break
            rec["primary_photo_url"] = primary_photo
            rec["notes_text"] = "\n".join(n for n in rec["notes"] if n)

            for d_raw in (rec["birth_date"], rec["death_date"]):
                if d_raw and len(d_raw) >= 4 and d_raw[:4].isdigit():
                    years.append(int(d_raw[:4]))
            if rec["birth_place"]:
                places.add(rec["birth_place"])
            if rec["death_place"]:
                places.add(rec["death_place"])

            # Format readable line for search chunks
            bits = [clean_name]
            if rec["married_surname"] and rec["married_surname"].lower() != rec["surname"].lower():
                bits.append(f"(married: {rec['given_name']} {rec['married_surname']})".strip())
            if rec["birth_date"] or rec["birth_place"]:
                b_str = " ".join(p for p in (rec["birth_date"] or rec["birth_date_raw"], f"in {rec['birth_place']}" if rec["birth_place"] else "") if p)
                bits.append(f"Born: {b_str}")
            if rec["is_deceased"] or rec["death_date"] or rec["death_place"]:
                d_str = " ".join(p for p in (rec["death_date"] or rec["death_date_raw"] or "Deceased", f"in {rec['death_place']}" if rec["death_place"] else "") if p)
                bits.append(f"Died: {d_str}")
            if rec["occupations"]:
                occ_strs = [
                    " — ".join(p for p in (o.get("title"), o.get("place"), o.get("date")) if p)
                    for o in rec["occupations"]
                ]
                bits.append(f"Occupation: {'; '.join(occ_strs)}")
            if rec["residences"]:
                bits.append(f"Residence: {'; '.join(r['place'] for r in rec['residences'])}")
            if rec["notes_text"]:
                bits.append(f"Notes: {rec['notes_text']}")
            chunk_lines.append(" | ".join(bits))

            final_indis.append({
                "xref": rec["xref"],
                "display_name": rec["display_name"],
                "given_name": rec["given_name"],
                "surname": rec["surname"],
                "married_surname": rec["married_surname"],
                "nickname": rec["nickname"],
                "sex": rec["sex"],
                "birth_date": rec["birth_date"],
                "birth_date_raw": rec["birth_date_raw"],
                "birth_place": rec["birth_place"],
                "death_date": rec["death_date"],
                "death_date_raw": rec["death_date_raw"],
                "death_place": rec["death_place"],
                "is_deceased": rec["is_deceased"],
                "occupations": rec["occupations"],
                "residences": rec["residences"],
                "emails": rec["emails"],
                "description": rec["description"],
                "notes": rec["notes_text"],
                "famc": rec["famc"],
                "fams": rec["fams"],
                "primary_photo_url": rec["primary_photo_url"],
            })

        final_fams = list(families.values())
        for fam in final_fams:
            if fam["marriage_place"]:
                places.add(fam["marriage_place"])
            if fam["marriage_date"] and len(fam["marriage_date"]) >= 4 and fam["marriage_date"][:4].isdigit():
                years.append(int(fam["marriage_date"][:4]))

        year_span = f"{min(years)}–{max(years)}" if years else ""
        if years:
            extracted_dates.append(ExtractedDate(date_value=f"{min(years):04d}-01-01", date_type="earliest_event"))
            extracted_dates.append(ExtractedDate(date_value=f"{max(years):04d}-01-01", date_type="latest_event"))

        platform = "myheritage" if "myheritage" in (source_system + path.name).lower() else "gedcom"
        chunks, _ = _chunk_lines(chunk_lines or lines_raw, prefix="Family Tree")
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Family Tree — {path.stem}",
            mime_type="text/x-gedcom",
            content_type="genealogy",
            source_platform=platform,
            suggested_domain="Genealogy",
            primary_date=f"{max(years):04d}-01-01" if years else None,
            primary_date_type="latest_event" if years else None,
            metadata={
                "file_type": ".ged",
                "source_system": source_system,
                "individual_count": len(final_indis),
                "family_count": len(final_fams),
                "year_span": year_span,
                "place_count": len(places),
                "individuals": final_indis,
                "families": final_fams,
            },
            chunks=chunks,
            dates=extracted_dates,
            tags=[],
        )
