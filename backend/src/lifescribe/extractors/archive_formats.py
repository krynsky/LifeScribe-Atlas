"""Tier 1 structured extractors: Trillian chat logs, QIF finances, vCard contacts, Visio VSDX, Balsamiq BMPR, and Outlook MSG."""

from __future__ import annotations

import csv
import io
import json
import re
import sqlite3
import zipfile
from datetime import datetime
from email.utils import getaddresses, parsedate_to_datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote

from defusedxml import ElementTree as SafeET

from lifescribe.extractors.text_office import (
    _chunk_lines,
    check_zip_bomb,
    decode_bytes,
    read_bounded_bytes,
    sanitize_html_to_text,
)
from lifescribe.extractors.types import (
    BaseExtractor,
    ExtractedChunk,
    ExtractedDate,
    ExtractedFinancialTransaction,
    ExtractedTag,
    ExtractionResult,
)

OLE2_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
SQLITE_MAGIC = b"SQLite format 3\x00"

_TRILLIAN_SESSION_RE = re.compile(
    r"^Session\s+Start\s+\(([^:)]+):([^)]+)\):\s*(.+)$",
    re.IGNORECASE,
)
_QIF_DATE_RE = re.compile(r"^(\d{1,2})/(\s*\d{1,2})[/'](\s*\d{2,4})$")


def _parse_trillian_date(raw: str) -> str | None:
    s = raw.strip()
    for fmt in ("%a %b %d %H:%M:%S %Y", "%a %b %d %Y %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            dt = datetime.strptime(s, fmt)
            if 1990 <= dt.year <= 2100:
                return dt.isoformat()
        except ValueError:
            continue
    return None


def _parse_qif_date(raw: str) -> str | None:
    s = raw.strip()
    m = _QIF_DATE_RE.match(s)
    if not m:
        return None
    mo = int(m.group(1))
    day = int(m.group(2).strip())
    yr = int(m.group(3).strip())
    if yr < 100:
        yr += 1900 if yr >= 70 else 2000
    if 1970 <= yr <= 2100 and 1 <= mo <= 12 and 1 <= day <= 31:
        return f"{yr:04d}-{mo:02d}-{day:02d}"
    return None


class TrillianLogExtractor(BaseExtractor):
    """Parses Trillian AIM/ICQ/MSN/Yahoo plain-text chat logs with session timestamps and participants."""

    name = "trillian_log"
    priority = 24

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".log":
            return False
        head = decode_bytes(sniff_bytes)
        if "Session Start (" in head:
            return True
        low_parts = {p.lower() for p in path.parts[:-1]}
        return "trillian" in low_parts and "logs" in low_parts

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path))
        lines = raw.splitlines()
        participants: list[str] = []
        session_dates: list[str] = []
        session_count = 0

        for ln in lines:
            m = _TRILLIAN_SESSION_RE.match(ln.strip())
            if m:
                session_count += 1
                u1, u2, dt_raw = m.group(1).strip(), m.group(2).strip(), m.group(3).strip()
                if u1 and u1 not in participants:
                    participants.append(u1)
                if u2 and u2 not in participants:
                    participants.append(u2)
                iso = _parse_trillian_date(dt_raw)
                if iso:
                    session_dates.append(iso)

        chunks, truncated = _chunk_lines(lines, prefix="Chat lines")
        unique_dates = sorted(set(session_dates))
        dates = [ExtractedDate(date_value=d, date_type="created", source="export") for d in unique_dates[:500]]
        tags = [
            ExtractedTag(tag_type="person", value=p, source="export", verified=False)
            for p in participants[:20]
            if len(p) <= 100
        ]
        # Infer network (AIM, ICQ, MSN, YAHOO) from parent folder name if available
        network = path.parent.name if path.parent.name.upper() in {"AIM", "ICQ", "MSN", "YAHOO", "IRC", "JABBER"} else ""
        if network:
            tags.append(ExtractedTag(tag_type="category", value=network, source="export", verified=False))

        buddy = path.stem
        title = f"Trillian Chat ({network}) — {buddy}" if network else f"Trillian Chat — {buddy}"
        warning = "Extracted text truncated at safety limit" if truncated else ""

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="partial" if warning else "ready",
            title=title,
            mime_type="text/plain",
            content_type="chat_log",
            source_platform="trillian",
            suggested_domain="Communication",
            primary_date=unique_dates[0] if unique_dates else None,
            primary_date_type="created" if unique_dates else None,
            warning=warning,
            metadata={
                "file_type": ".log",
                "network": network or None,
                "buddy": buddy,
                "participants": participants,
                "session_count": session_count,
                "date_range": [unique_dates[0], unique_dates[-1]] if unique_dates else [],
            },
            chunks=chunks,
            dates=dates,
            tags=tags,
        )


def _parse_money(raw: str | None) -> float | None:
    if not raw:
        return None
    s = raw.strip().replace("$", "").replace(",", "").replace(" ", "")
    if not s:
        return None
    if s.startswith("(") and s.endswith(")"):
        s = "-" + s[1:-1]
    try:
        return float(s)
    except ValueError:
        return None


def _infer_business_entity(path: Path) -> str:
    joined = " ".join(path.parts).lower()
    if "business_tcn" in joined or "_tcn" in path.stem.lower() or path.stem.lower().startswith("tcn") or "ricks_expense" in path.stem.lower() or "rick's expense" in joined:
        return "The Computer Network (TCN)"
    if "alternative_computing" in joined or "alternative computing" in joined:
        return "Alternative Computing"
    return ""


_MINT_DETAILS_RE = re.compile(r"\s*(?:\[details\]|details)\s*$", re.IGNORECASE)


def _clean_security_name(raw: str) -> str:
    s = _MINT_DETAILS_RE.sub("", (raw or "").strip())
    return re.sub(r"\s+", " ", s).strip()


def _infer_account_type(account_name: str, qif_type: str = "", business_entity: str = "") -> str:
    if business_entity:
        return "Business"
    a = (account_name or "").lower()
    q = (qif_type or "").lower()
    if any(
        k in a
        for k in (
            "401k",
            "401(k)",
            "ira",
            "roth",
            "sep-",
            "sep ",
            "simplified employee plan",
            "annuity",
            "retire",
            "pension",
            "plan b",
            "tsa",
            "portfolio 15",
        )
    ):
        return "Retirement"
    if any(k in a for k in ("schwab", "smith barney", "brokerage", "vanguard", "cash intelligent")) or q == "invst":
        return "Brokerage"
    if (
        any(
            k in a
            for k in (
                "visa",
                "mastercard",
                "amex",
                "optima",
                "sapphire",
                "freedom",
                "venture",
                "bonvoy",
                "southwest",
                "platinum card",
                "credit card",
                "amazon",
                "store card",
                "household",
                "trueearnings",
                "skymiles",
                "rewards gold",
                "gold card",
            )
        )
        or q == "ccard"
    ):
        return "Credit"
    if any(k in a for k in ("savings", "marcus", "money market")):
        return "Savings"
    if (
        any(
            k in a
            for k in (
                "loan",
                "mortgage",
                "camry",
                "4runner",
                "volt",
                "payable",
                "dad's loan",
                "pro",
                "used auto",
                "lubao ave",
                "******0460",
            )
        )
        or q == "oth l"
    ):
        return "Liability"
    if any(k in a for k in ("home", "real estate", "receivable")) or q == "oth a":
        return "Asset"
    return "Checking"


def _is_transfer_row(category: str, payee: str = "", excluded: bool = False) -> bool:
    if excluded:
        return True
    c = (category or "").strip().lower()
    p = (payee or "").strip().lower()
    if c.startswith("[") and c.endswith("]"):
        return True
    if any(
        k in c
        for k in (
            "transfer",
            "credit card payment",
            "opening balance",
            "balance adjustment",
            "hide from budgets",
            "loan principal",
        )
    ):
        return True
    if any(k in p for k in ("opening balance", "loan principal balance set up", "loan paid in full")):
        return True
    if c == "loans" and not p:
        return True
    return False


_SIMPLIFI_TRANSFER_CAT_KEYWORDS = (
    "unsynced account",
    "southwest",
    "bonvoy",
    "platinum card",
    "cash - schwab",
    "401k",
    "marcus savings",
    "wells - checking",
    "sapphire reserve",
    "chase freedom",
    "chase - checking",
    "chase savings",
    "venture x",
    "costco anywhere",
)


def _is_simplifi_transfer(category: str, payee: str, excluded: bool, known_accounts: set[str]) -> bool:
    if _is_transfer_row(category, payee, excluded=False):
        return True
    if not excluded:
        return False
    c = (category or "").strip().lower()
    if not c:
        return False
    # Never treat real income/expense categories as transfers even when excluded from Simplifi's Spending Plan.
    if c.startswith(("personal income", "income", "taxes", "home", "fees", "work", "cash & atm")):
        return False
    if c in known_accounts:
        return True
    return any(k in c for k in _SIMPLIFI_TRANSFER_CAT_KEYWORDS)


class QifFinanceExtractor(BaseExtractor):
    """Parses Quicken Interchange Format (.qif) financial ledgers, categories, and memorized transactions."""

    name = "qif_finance"
    priority = 25

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        return path.suffix.lower() == ".qif"

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path))
        lines = raw.splitlines()
        current_type = "Unknown"
        current_account = ""
        section_types: list[str] = []
        accounts_found: list[str] = []
        record: dict[str, str] = {}
        formatted_rows: list[str] = []
        dates_found: list[str] = []
        fin_txs: list[ExtractedFinancialTransaction] = []
        business_entity = _infer_business_entity(path)
        record_count = 0

        def _flush_record() -> None:
            nonlocal record, record_count, current_account
            if not record:
                return
            if current_type == "Account":
                acct_name = record.get("N", "").strip()
                if acct_name:
                    current_account = acct_name
                    if acct_name not in accounts_found:
                        accounts_found.append(acct_name)
                record = {}
                return
            record_count += 1
            type_label = current_type.removeprefix("Type:")
            if current_account and type_label not in ("Cat", "Class", "Memorized"):
                parts = [f"[{current_account} · {type_label}]"]
            else:
                parts = [f"[{type_label}]"]
            iso = ""
            if "D" in record:
                iso = _parse_qif_date(record["D"]) or ""
                if iso:
                    dates_found.append(iso)
                    parts.append(iso)
                else:
                    parts.append(record["D"])
            if "N" in record:
                parts.append(record["N"])
            if "P" in record:
                parts.append(record["P"])
            if "T" in record:
                parts.append(f"Amount: {record['T']}")
            if "L" in record:
                parts.append(f"Category: {record['L']}")
            if "M" in record:
                parts.append(f"Memo: {record['M']}")
            formatted_rows.append(" | ".join(parts))

            if iso and type_label not in ("Cat", "Class", "Memorized"):
                amt_val = _parse_money(record.get("T"))
                if amt_val is not None:
                    cat_str = record.get("L", "").strip()
                    payee_str = record.get("P", "").strip()
                    acct_type = _infer_account_type(current_account, qif_type=type_label, business_entity=business_entity)
                    fin_txs.append(
                        ExtractedFinancialTransaction(
                            tx_date=iso,
                            amount=amt_val,
                            account_name=current_account or "Quicken",
                            account_type=acct_type,
                            business_entity=business_entity,
                            payee=payee_str,
                            category=cat_str,
                            is_transfer=_is_transfer_row(cat_str, payee_str),
                            is_investment=(type_label.lower() == "invst" or acct_type in ("Brokerage", "Retirement")),
                            memo=record.get("M", "").strip(),
                            source_platform="quicken",
                        )
                    )
            record = {}

        for ln in lines:
            stripped = ln.strip()
            if not stripped:
                continue
            if stripped.startswith("!Type:") or stripped.startswith("!Account"):
                _flush_record()
                current_type = stripped.lstrip("!").strip()
                if current_type not in section_types:
                    section_types.append(current_type)
                continue
            if stripped == "^":
                _flush_record()
                continue
            code, val = stripped[0], stripped[1:].strip()
            if val:
                record[code] = f"{record[code]}; {val}" if code in record else val
        _flush_record()

        chunks, truncated = _chunk_lines(formatted_rows or lines, prefix="QIF records")
        unique_dates = sorted(set(dates_found))
        dates = [ExtractedDate(date_value=d, date_type="document_date", source="export") for d in unique_dates]

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="partial" if truncated else "ready",
            title=f"Quicken QIF — {path.stem}",
            mime_type="application/qif",
            content_type="financial_record",
            source_platform="quicken",
            suggested_domain="Finance",
            primary_date=unique_dates[0] if unique_dates else None,
            primary_date_type="document_date" if unique_dates else None,
            warning="Extracted text truncated at safety limit" if truncated else "",
            metadata={
                "file_type": ".qif",
                "sections": section_types,
                "accounts": accounts_found,
                "record_count": record_count,
            },
            chunks=chunks,
            dates=dates,
            financial_transactions=fin_txs,
        )


_MINT_REQUIRED_HEADERS = {"date", "description", "amount", "transaction type", "category", "account name"}


class MintCsvFinanceExtractor(BaseExtractor):
    """Parses Mint.com transaction CSV exports into structured, date-indexed financial records."""

    name = "mint_finance"
    priority = 25

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".csv":
            return False
        head = decode_bytes(sniff_bytes[:1024]).lstrip("\ufeff")
        first_line = head.splitlines()[0] if head else ""
        if not first_line:
            return False
        try:
            cols = {c.strip().lower() for c in next(csv.reader([first_line]))}
        except Exception:
            return False
        return _MINT_REQUIRED_HEADERS.issubset(cols)

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=32 * 1024 * 1024)).lstrip("\ufeff")
        reader = csv.DictReader(io.StringIO(raw))
        formatted_rows: list[str] = []
        dates_found: list[str] = []
        accounts_found: list[str] = []
        accounts_seen: set[str] = set()
        fin_txs: list[ExtractedFinancialTransaction] = []
        record_count = 0

        for row in reader:
            if not row or not any((v or "").strip() for v in row.values()):
                continue
            record_count += 1
            raw_date = (row.get("Date") or "").strip()
            iso_date = ""
            for fmt in ("%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"):
                try:
                    iso_date = datetime.strptime(raw_date, fmt).strftime("%Y-%m-%d")
                    break
                except ValueError:
                    continue
            if iso_date:
                dates_found.append(iso_date)

            acct = (row.get("Account Name") or "").strip()
            if acct and acct not in accounts_seen:
                accounts_seen.add(acct)
                accounts_found.append(acct)

            desc = (row.get("Description") or "").strip()
            orig_desc = (row.get("Original Description") or "").strip()
            amt = (row.get("Amount") or "").strip()
            tx_type = (row.get("Transaction Type") or "").strip().lower()
            cat = (row.get("Category") or "").strip()
            labels = (row.get("Labels") or "").strip()
            notes = (row.get("Notes") or "").strip()

            signed_amt = f"-{amt}" if (amt and tx_type == "debit" and not amt.startswith("-")) else amt
            parts = [f"[{acct}]" if acct else "[Mint]"]
            if iso_date or raw_date:
                parts.append(iso_date or raw_date)
            if desc:
                parts.append(desc)
            elif orig_desc:
                parts.append(orig_desc)
            if signed_amt:
                parts.append(f"Amount: {signed_amt}")
            if cat:
                parts.append(f"Category: {cat}")
            if labels:
                parts.append(f"Labels: {labels}")
            if notes:
                parts.append(f"Notes: {notes}")
            formatted_rows.append(" | ".join(parts))

            amt_val = _parse_money(signed_amt)
            if iso_date and amt_val is not None:
                acct_type = _infer_account_type(acct)
                cat_low = cat.lower()
                desc_low = (desc or orig_desc).lower()
                is_mint_etf_in_cash = (
                    acct.lower() == "cash"
                    and cat_low == "financial"
                    and any(k in desc_low for k in ("etf", "index fund", "vanguard", "ishares", "schwab"))
                )
                is_inv = (
                    acct_type in ("Brokerage", "Retirement")
                    or is_mint_etf_in_cash
                    or (
                        acct_type not in ("Credit", "Savings", "Liability")
                        and any(k in cat_low for k in ("buy", "sell", "investments"))
                    )
                )
                sec_name = _clean_security_name(desc or orig_desc) if is_inv else ""
                fin_txs.append(
                    ExtractedFinancialTransaction(
                        tx_date=iso_date,
                        amount=amt_val,
                        account_name=acct or "Mint",
                        account_type=acct_type,
                        payee=desc or orig_desc,
                        category=cat,
                        is_transfer=_is_transfer_row(cat, desc),
                        is_investment=is_inv,
                        security_name=sec_name,
                        trade_action=cat if is_inv else "",
                        memo=" | ".join(filter(None, [labels, notes])),
                        source_platform="mint",
                    )
                )

        chunks, truncated = _chunk_lines(formatted_rows, prefix="Mint transactions")
        unique_dates = sorted(set(dates_found))
        dates = [ExtractedDate(date_value=d, date_type="document_date", source="export") for d in unique_dates[:500]]

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="partial" if truncated else "ready",
            title=f"Mint — {path.stem.replace('_', ' ')}",
            mime_type="text/csv",
            content_type="financial_record",
            source_platform="mint",
            suggested_domain="Finance",
            primary_date=unique_dates[0] if unique_dates else None,
            primary_date_type="document_date" if unique_dates else None,
            warning="Extracted text truncated at safety limit" if truncated else "",
            metadata={
                "file_type": ".csv",
                "accounts": accounts_found,
                "record_count": record_count,
                "date_range": [unique_dates[0], unique_dates[-1]] if unique_dates else [],
            },
            chunks=chunks,
            dates=dates,
            financial_transactions=fin_txs,
        )


_SIMPLIFI_TX_HEADERS = {"date", "account", "reviewed", "payee", "category", "exclusion", "amount"}
_SIMPLIFI_SUMMARY_HEADERS = {"category type", "category", "date", "account", "payee", "tags", "notes", "amount"}


class SimplifiCsvFinanceExtractor(BaseExtractor):
    """Parses Quicken Simplifi transaction and spending-summary CSV exports."""

    name = "simplifi_finance"
    priority = 25

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".csv":
            return False
        head = decode_bytes(sniff_bytes[:1024]).lstrip("\ufeff")
        first_line = head.splitlines()[0] if head else ""
        if not first_line:
            return False
        try:
            cols = {c.strip().lower() for c in next(csv.reader([first_line]))}
        except Exception:
            return False
        return _SIMPLIFI_TX_HEADERS.issubset(cols) or _SIMPLIFI_SUMMARY_HEADERS.issubset(cols)

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=32 * 1024 * 1024)).lstrip("\ufeff")
        reader = csv.DictReader(io.StringIO(raw))
        field_set = {f.strip().lower() for f in (reader.fieldnames or []) if f}
        is_summary_report = _SIMPLIFI_SUMMARY_HEADERS.issubset(field_set)
        all_rows = [r for r in reader if r and any((v or "").strip() for v in r.values())]
        known_accounts = {
            (r.get("Account") or "").strip().lower()
            for r in all_rows
            if (r.get("Account") or "").strip()
        }
        formatted_rows: list[str] = []
        dates_found: list[str] = []
        accounts_found: list[str] = []
        accounts_seen: set[str] = set()
        fin_txs: list[ExtractedFinancialTransaction] = []
        record_count = 0

        for row in all_rows:
            cat_type = (row.get("Category Type") or "").strip()
            raw_date = (row.get("Date") or "").strip()
            amt = (row.get("Amount") or "").strip()
            if cat_type.lower() == "total" and not raw_date:
                formatted_rows.append(f"[Summary Total] | Amount: {amt}")
                continue

            record_count += 1
            iso_date = ""
            for fmt in ("%b %d, %Y", "%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y"):
                try:
                    iso_date = datetime.strptime(raw_date, fmt).strftime("%Y-%m-%d")
                    break
                except ValueError:
                    continue
            if iso_date:
                dates_found.append(iso_date)

            acct = (row.get("Account") or "").strip()
            if acct and acct not in accounts_seen:
                accounts_seen.add(acct)
                accounts_found.append(acct)

            payee = (row.get("Payee") or "").strip()
            cat = (row.get("Category") or "").strip()
            tags = (row.get("Tags") or "").strip()
            notes = (row.get("Notes") or "").strip()
            excluded = (row.get("Exclusion") or "").strip().lower() == "yes"

            parts = [f"[{acct}]" if acct else "[Simplifi]"]
            if iso_date or raw_date:
                parts.append(iso_date or raw_date)
            if payee:
                parts.append(payee)
            if amt:
                parts.append(f"Amount: {amt}")
            if cat:
                parts.append(f"Category: {cat}")
            if tags:
                parts.append(f"Tags: {tags}")
            if notes:
                parts.append(f"Notes: {notes}")
            formatted_rows.append(" | ".join(parts))

            # Only emit structured transactions from Transactions CSVs (not Spending Summary reports,
            # which summarize the same transactions and would double-count against the ledger).
            if not is_summary_report:
                amt_val = _parse_money(amt)
                if iso_date and amt_val is not None:
                    fin_txs.append(
                        ExtractedFinancialTransaction(
                            tx_date=iso_date,
                            amount=amt_val,
                            account_name=acct or "Simplifi",
                            account_type=_infer_account_type(acct),
                            payee=payee,
                            category=cat,
                            is_transfer=_is_simplifi_transfer(cat, payee, excluded, known_accounts),
                            is_investment=False,
                            memo=" | ".join(filter(None, [tags, notes])),
                            source_platform="simplifi",
                        )
                    )

        chunks, truncated = _chunk_lines(formatted_rows, prefix="Simplifi transactions")
        unique_dates = sorted(set(dates_found))
        dates = [ExtractedDate(date_value=d, date_type="document_date", source="export") for d in unique_dates[:500]]

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="partial" if truncated else "ready",
            title=f"Simplifi — {path.stem.replace('_', ' ')}",
            mime_type="text/csv",
            content_type="financial_record",
            source_platform="simplifi",
            suggested_domain="Finance",
            primary_date=unique_dates[0] if unique_dates else None,
            primary_date_type="document_date" if unique_dates else None,
            warning="Extracted text truncated at safety limit" if truncated else "",
            metadata={
                "file_type": ".csv",
                "accounts": accounts_found,
                "record_count": record_count,
                "date_range": [unique_dates[0], unique_dates[-1]] if unique_dates else [],
            },
            chunks=chunks,
            dates=dates,
            financial_transactions=fin_txs,
        )


_SCHWAB_TX_HEADERS = {"date", "action", "symbol", "description", "quantity", "price", "fees & comm", "amount"}
_SCHWAB_ACCT_STEM_RE = re.compile(r"^(.+?)_Transactions(?:_\d+)?$", re.IGNORECASE)


class SchwabCsvFinanceExtractor(BaseExtractor):
    """Parses Charles Schwab brokerage/IRA transaction CSV exports."""

    name = "schwab_finance"
    priority = 25

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".csv":
            return False
        head = decode_bytes(sniff_bytes[:1024]).lstrip("\ufeff")
        first_line = head.splitlines()[0] if head else ""
        if not first_line:
            return False
        try:
            cols = {c.strip().lower() for c in next(csv.reader([first_line]))}
        except Exception:
            return False
        return _SCHWAB_TX_HEADERS.issubset(cols)

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=32 * 1024 * 1024)).lstrip("\ufeff")
        reader = csv.DictReader(io.StringIO(raw))
        m_acct = _SCHWAB_ACCT_STEM_RE.match(path.stem)
        acct_label = m_acct.group(1).replace("_", " ").strip() if m_acct else path.stem.replace("_", " ")

        formatted_rows: list[str] = []
        dates_found: list[str] = []
        fin_txs: list[ExtractedFinancialTransaction] = []
        acct_type = _infer_account_type(f"Schwab {acct_label}")
        record_count = 0

        for row in reader:
            if not row or not any((v or "").strip() for v in row.values()):
                continue
            raw_date = (row.get("Date") or "").strip()
            # Schwab sometimes formats dates as "09/30/2026 as of 09/29/2026"
            date_token = raw_date.split(" as of ", 1)[0].strip()
            iso_date = ""
            for fmt in ("%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"):
                try:
                    iso_date = datetime.strptime(date_token, fmt).strftime("%Y-%m-%d")
                    break
                except ValueError:
                    continue
            if iso_date:
                dates_found.append(iso_date)

            record_count += 1
            action = (row.get("Action") or "").strip()
            symbol = (row.get("Symbol") or "").strip()
            desc = (row.get("Description") or "").strip()
            qty = (row.get("Quantity") or "").strip()
            price = (row.get("Price") or "").strip()
            fees = (row.get("Fees & Comm") or "").strip()
            amt = (row.get("Amount") or "").strip()

            parts = [f"[{acct_label}]"]
            if iso_date or raw_date:
                parts.append(iso_date or raw_date)
            if action:
                parts.append(action)
            if symbol:
                parts.append(symbol)
            if desc:
                parts.append(desc)
            if qty and price:
                parts.append(f"{qty} @ {price}")
            elif qty:
                parts.append(f"Qty: {qty}")
            if amt:
                parts.append(f"Amount: {amt}")
            if fees:
                parts.append(f"Fees: {fees}")
            formatted_rows.append(" | ".join(parts))

            if iso_date:
                amt_val = _parse_money(amt) or 0.0
                is_xfer = "transfer" in action.lower() or "moneylink" in action.lower()
                fin_txs.append(
                    ExtractedFinancialTransaction(
                        tx_date=iso_date,
                        amount=amt_val,
                        account_name=f"Schwab {acct_label}",
                        account_type=acct_type,
                        payee=f"{action} {symbol}".strip() if symbol else (desc or action),
                        category=action,
                        is_transfer=is_xfer,
                        is_investment=bool(symbol) or not is_xfer,
                        symbol=symbol.upper(),
                        security_name=desc,
                        trade_action=action,
                        quantity=_parse_money(qty),
                        unit_price=_parse_money(price),
                        fees=_parse_money(fees),
                        memo=desc,
                        source_platform="schwab",
                    )
                )

        chunks, truncated = _chunk_lines(formatted_rows, prefix="Schwab transactions")
        unique_dates = sorted(set(dates_found))
        dates = [ExtractedDate(date_value=d, date_type="document_date", source="export") for d in unique_dates[:500]]

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="partial" if truncated else "ready",
            title=f"Schwab — {acct_label} Transactions",
            mime_type="text/csv",
            content_type="financial_record",
            source_platform="schwab",
            suggested_domain="Finance",
            primary_date=unique_dates[0] if unique_dates else None,
            primary_date_type="document_date" if unique_dates else None,
            warning="Extracted text truncated at safety limit" if truncated else "",
            metadata={
                "file_type": ".csv",
                "accounts": [acct_label],
                "record_count": record_count,
                "date_range": [unique_dates[0], unique_dates[-1]] if unique_dates else [],
            },
            chunks=chunks,
            dates=dates,
            financial_transactions=fin_txs,
        )


_VANGUARD_HOLDINGS_HEADERS = {"plan number", "plan name", "fund name", "shares", "price", "total value"}
_VANGUARD_TX_HEADERS = {"account number", "trade date", "transaction description", "investment name", "dollar amount"}


class VanguardCsvFinanceExtractor(BaseExtractor):
    """Parses Vanguard retirement/brokerage CSV exports (two-section holdings + transactions)."""

    name = "vanguard_finance"
    priority = 25

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".csv":
            return False
        head = decode_bytes(sniff_bytes[:2048]).lstrip("\ufeff")
        for ln in head.splitlines()[:15]:
            if not ln.strip():
                continue
            try:
                cols = {c.strip().lower() for c in next(csv.reader([ln])) if c.strip()}
            except Exception:
                continue
            if _VANGUARD_HOLDINGS_HEADERS.issubset(cols) or _VANGUARD_TX_HEADERS.issubset(cols):
                return True
        return False

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=32 * 1024 * 1024)).lstrip("\ufeff")
        lines = raw.splitlines()

        plan_names: dict[str, str] = {}
        formatted_rows: list[str] = []
        dates_found: list[str] = []
        fin_txs: list[ExtractedFinancialTransaction] = []
        holdings_count = 0
        tx_count = 0

        mode: str | None = None
        col_map: dict[str, int] = {}

        for ln in lines:
            if not ln.strip():
                mode = None
                continue
            try:
                row = [c.strip() for c in next(csv.reader([ln]))]
            except Exception:
                continue
            lower_set = {c.lower() for c in row if c}
            if _VANGUARD_HOLDINGS_HEADERS.issubset(lower_set):
                mode = "holdings"
                col_map = {c.lower(): idx for idx, c in enumerate(row) if c}
                continue
            if _VANGUARD_TX_HEADERS.issubset(lower_set):
                mode = "tx"
                col_map = {c.lower(): idx for idx, c in enumerate(row) if c}
                continue

            def _get(key: str) -> str:
                idx = col_map.get(key)
                return row[idx] if idx is not None and idx < len(row) else ""

            if mode == "holdings":
                pnum = _get("plan number")
                pname = _get("plan name")
                fund = _get("fund name")
                shares = _get("shares")
                price = _get("price")
                val = _get("total value")
                if pnum and pname:
                    plan_names[pnum] = pname
                if fund or val:
                    holdings_count += 1
                    label = pname or pnum or "Vanguard"
                    parts = [f"[Holding · {label}]", fund]
                    if shares and price:
                        parts.append(f"{shares} @ {price}")
                    if val:
                        parts.append(f"Value: ${val}")
                    formatted_rows.append(" | ".join(p for p in parts if p))
            elif mode == "tx":
                acct_num = _get("account number")
                raw_date = _get("trade date")
                iso_date = ""
                for fmt in ("%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"):
                    try:
                        iso_date = datetime.strptime(raw_date, fmt).strftime("%Y-%m-%d")
                        break
                    except ValueError:
                        continue
                if iso_date:
                    dates_found.append(iso_date)
                desc = _get("transaction description")
                inv = _get("investment name")
                price = _get("share price")
                shares = _get("transaction shares")
                amt = _get("dollar amount")
                if not (iso_date or desc or inv or amt):
                    continue
                tx_count += 1
                acct_label = plan_names.get(acct_num, acct_num or "Vanguard")
                parts = [f"[{acct_label}]"]
                if iso_date or raw_date:
                    parts.append(iso_date or raw_date)
                if desc:
                    parts.append(desc)
                if inv:
                    parts.append(inv)
                if shares and price:
                    parts.append(f"{shares} @ {price}")
                if amt:
                    parts.append(f"Amount: ${amt}")
                formatted_rows.append(" | ".join(parts))
                if iso_date:
                    amt_val = _parse_money(amt) or 0.0
                    fin_txs.append(
                        ExtractedFinancialTransaction(
                            tx_date=iso_date,
                            amount=amt_val,
                            account_name=acct_label,
                            account_type="Retirement",
                            payee=f"{desc} · {inv}".strip(" ·"),
                            category=desc or "Investment",
                            is_transfer=False,
                            is_investment=True,
                            security_name=inv,
                            trade_action=desc,
                            quantity=_parse_money(shares),
                            unit_price=_parse_money(price),
                            source_platform="vanguard",
                        )
                    )

        chunks, truncated = _chunk_lines(formatted_rows, prefix="Vanguard records")
        unique_dates = sorted(set(dates_found))
        dates = [ExtractedDate(date_value=d, date_type="document_date", source="export") for d in unique_dates[:500]]

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="partial" if truncated else "ready",
            title=f"Vanguard — {path.stem.replace('_', ' ')}",
            mime_type="text/csv",
            content_type="financial_record",
            source_platform="vanguard",
            suggested_domain="Finance",
            primary_date=unique_dates[0] if unique_dates else None,
            primary_date_type="document_date" if unique_dates else None,
            warning="Extracted text truncated at safety limit" if truncated else "",
            metadata={
                "file_type": ".csv",
                "accounts": list(plan_names.values()),
                "holdings_count": holdings_count,
                "record_count": tx_count,
                "date_range": [unique_dates[0], unique_dates[-1]] if unique_dates else [],
            },
            chunks=chunks,
            dates=dates,
            financial_transactions=fin_txs,
        )


_GOOGLE_CONTACTS_REL_MAP: dict[str, str] = {
    "family": "family",
    "close friends": "friend",
    "friends": "friend",
    "business": "colleague",
    "work": "colleague",
    "coworkers": "colleague",
    "colleagues": "colleague",
}
_BIRTHDAY_ISO_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}|--\d{2}-\d{2})$")
_BIRTHDAY_US_RE = re.compile(r"^(\d{1,2})/(\d{1,2})/(\d{4})$")


def _normalize_contact_birthday(raw: str) -> str:
    s = (raw or "").strip()
    if not s:
        return ""
    if _BIRTHDAY_ISO_RE.match(s):
        return s
    m = _BIRTHDAY_US_RE.match(s)
    if m:
        return f"{int(m.group(3)):04d}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"
    return ""


class GoogleContactsCsvExtractor(BaseExtractor):
    """Parses Google Contacts CSV exports into searchable contact cards and structured People enrichment metadata."""

    name = "google_contacts"
    priority = 25

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() != ".csv":
            return False
        head = decode_bytes(sniff_bytes[:2048])
        first_line = head.splitlines()[0] if head else ""
        low = first_line.lstrip("\ufeff").lower()
        return (
            "first name" in low
            and "last name" in low
            and ("phone 1 - value" in low or "e-mail 1 - value" in low or "group membership" in low or "labels" in low)
        )

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path, limit=20 * 1024 * 1024))
        reader = csv.DictReader(io.StringIO(raw.lstrip("\ufeff")))
        contacts: list[dict[str, Any]] = []
        lines: list[str] = []

        for idx, row in enumerate(reader, 1):
            if not isinstance(row, dict):
                continue
            first = (row.get("First Name") or "").strip()
            middle = (row.get("Middle Name") or "").strip()
            last = (row.get("Last Name") or "").strip()
            nickname = (row.get("Nickname") or "").strip()
            org = (row.get("Organization Name") or "").strip()
            title = (row.get("Organization Title") or "").strip()
            display_name = " ".join(p for p in (first, middle, last) if p).strip() or org or nickname
            if not display_name:
                continue

            emails: list[str] = []
            seen_emails: set[str] = set()
            phones: list[str] = []
            seen_phones: set[str] = set()
            websites: list[str] = []
            addresses: list[str] = []

            for k, v in row.items():
                if not k or not v or not v.strip():
                    continue
                kl = k.lower()
                if "e-mail" in kl and "value" in kl:
                    for part in re.split(r"\s*:::\s*", v):
                        e = part.strip()
                        if "@" in e and e.lower() not in seen_emails:
                            seen_emails.add(e.lower())
                            emails.append(e)
                elif "phone" in kl and "value" in kl:
                    for part in re.split(r"\s*:::\s*", v):
                        p = part.strip()
                        digits = re.sub(r"\D", "", p)
                        if len(digits) >= 7 and digits not in seen_phones:
                            seen_phones.add(digits)
                            phones.append(p)
                elif "website" in kl and "value" in kl:
                    for part in re.split(r"\s*:::\s*", v):
                        w = part.strip()
                        if w and w not in websites:
                            websites.append(w)
                elif "address" in kl and "formatted" in kl:
                    addr = re.sub(r"\s+", " ", v.strip())
                    if addr and addr not in addresses:
                        addresses.append(addr)

            birthday = _normalize_contact_birthday(row.get("Birthday") or "")
            notes = (row.get("Notes") or "").strip()
            raw_labels = (row.get("Labels") or row.get("Group Membership") or "").strip()
            labels = [
                lbl.strip()
                for lbl in re.split(r"\s*:::\s*", raw_labels)
                if lbl.strip() and lbl.strip().lower() != "* mycontacts"
            ]
            relationship_hint = ""
            for lbl in labels:
                mapped = _GOOGLE_CONTACTS_REL_MAP.get(lbl.lower())
                if mapped:
                    relationship_hint = mapped
                    break

            contact_rec: dict[str, Any] = {
                "display_name": display_name[:120],
                "given_name": first[:60],
                "family_name": last[:60],
                "nickname": nickname[:80],
                "emails": emails[:10],
                "phones": phones[:10],
                "birthday": birthday,
                "organization": org[:120],
                "title": title[:120],
                "addresses": addresses[:4],
                "websites": websites[:4],
                "notes": notes[:1000],
                "labels": labels[:10],
                "relationship_hint": relationship_hint,
            }
            contacts.append(contact_rec)

            parts = [display_name]
            if org:
                parts.append(f"Org: {org}" + (f" ({title})" if title else ""))
            if phones:
                parts.append(f"Phone: {', '.join(phones)}")
            if emails:
                parts.append(f"Email: {', '.join(emails)}")
            if birthday:
                parts.append(f"Birthday: {birthday}")
            if addresses:
                parts.append(f"Address: {' ; '.join(addresses)}")
            if labels:
                parts.append(f"Labels: {', '.join(labels)}")
            if notes:
                parts.append(f"Note: {notes}")
            lines.append(" | ".join(parts))

        chunks, _ = _chunk_lines(lines or raw.splitlines(), prefix="Google Contacts")
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Google Contacts — {path.stem}",
            mime_type="text/csv",
            content_type="note",
            source_platform="google_contacts",
            suggested_domain="Personal & Family",
            metadata={
                "file_type": ".csv",
                "contact_count": len(contacts),
                "contacts": contacts,
            },
            chunks=chunks,
            tags=[],
        )


class VcardExtractor(BaseExtractor):
    """Parses vCard (.vcf) contact files into searchable contact cards and person tags."""

    name = "vcard_contacts"
    priority = 26

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() == ".vcf":
            return True
        return b"BEGIN:VCARD" in sniff_bytes.upper()

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = decode_bytes(read_bounded_bytes(path))
        # Unfold RFC-6350 folded lines
        unfolded = re.sub(r"\r?\n[ \t]", "", raw)
        cards: list[dict[str, Any]] = []
        current: dict[str, Any] | None = None

        for ln in unfolded.splitlines():
            s = ln.strip()
            if not s:
                continue
            up = s.upper()
            if up == "BEGIN:VCARD":
                current = {"name": "", "org": "", "phones": [], "emails": [], "notes": [], "labels": []}
                continue
            if up == "END:VCARD":
                if current is not None:
                    cards.append(current)
                    current = None
                continue
            if current is None or ":" not in s:
                continue
            key_part, val = s.split(":", 1)
            val = val.strip()
            if not val:
                continue
            # Strip item1. prefix and ;TYPE=... params
            base_key = key_part.split(";", 1)[0].split(".")[-1].upper()
            if base_key == "FN":
                current["name"] = val
            elif base_key == "N" and not current["name"]:
                parts = [p.strip() for p in val.split(";") if p.strip()]
                if parts:
                    current["name"] = " ".join(reversed(parts[:2])) if len(parts) >= 2 else parts[0]
            elif base_key == "ORG":
                current["org"] = val.replace(";", " — ").strip(" —")
            elif base_key == "TEL":
                current["phones"].append(val)
            elif base_key == "EMAIL":
                current["emails"].append(val)
            elif base_key == "NOTE":
                current["notes"].append(val)
            elif base_key == "X-ABLABEL":
                current["labels"].append(val)

        lines: list[str] = []
        tags: list[ExtractedTag] = []
        for idx, c in enumerate(cards, 1):
            label = c["name"] or c["org"] or (c["labels"][0] if c["labels"] else f"Contact {idx}")
            parts = [label]
            if c["org"] and c["org"] != label:
                parts.append(f"Org: {c['org']}")
            if c["phones"]:
                parts.append(f"Phone: {', '.join(c['phones'])}")
            if c["emails"]:
                parts.append(f"Email: {', '.join(c['emails'])}")
            if c["notes"]:
                parts.append(f"Note: {' '.join(c['notes'])}")
            lines.append(" | ".join(parts))
            if c["name"]:
                tags.append(ExtractedTag(tag_type="person", value=c["name"], source="export", verified=False))

        chunks, _ = _chunk_lines(lines or raw.splitlines(), prefix="Contacts")
        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=f"Contacts — {path.stem}",
            mime_type="text/vcard",
            content_type="note",
            source_platform="local_file",
            suggested_domain="Communication",
            metadata={"file_type": ".vcf", "contact_count": len(cards)},
            chunks=chunks,
            tags=tags[:100],
        )


class VisioVsdxExtractor(BaseExtractor):
    """Extracts page names and all shape text from Microsoft Visio (.vsdx) ZIP/XML diagrams."""

    name = "visio_vsdx"
    priority = 27

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        return path.suffix.lower() == ".vsdx"

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        check_zip_bomb(path)
        chunks: list[ExtractedChunk] = []
        page_names: dict[str, str] = {}

        with zipfile.ZipFile(path) as zf:
            names = zf.namelist()
            # Map page*.xml -> human page name via pages.xml + _rels/pages.xml.rels when present
            rels_map: dict[str, str] = {}
            if "visio/pages/_rels/pages.xml.rels" in names:
                try:
                    rel_root = SafeET.fromstring(zf.read("visio/pages/_rels/pages.xml.rels"))
                    for el in rel_root.iter():
                        if el.tag.rsplit("}", 1)[-1].lower() == "relationship":
                            rid = el.attrib.get("Id")
                            target = el.attrib.get("Target")
                            if rid and target:
                                rels_map[rid] = f"visio/pages/{target.lstrip('/')}"
                except Exception:
                    pass
            if "visio/pages/pages.xml" in names:
                try:
                    p_root = SafeET.fromstring(zf.read("visio/pages/pages.xml"))
                    for el in p_root.iter():
                        if el.tag.rsplit("}", 1)[-1].lower() == "page":
                            pname = el.attrib.get("NameU") or el.attrib.get("Name") or ""
                            for child in el:
                                if child.tag.rsplit("}", 1)[-1].lower() == "rel":
                                    for ak, av in child.attrib.items():
                                        if ak.rsplit("}", 1)[-1].lower() == "id" and av in rels_map:
                                            page_names[rels_map[av]] = pname
                except Exception:
                    pass

            page_files = sorted(
                n for n in names if re.match(r"^visio/pages/page\d+\.xml$", n, re.IGNORECASE)
            )
            for idx, pf in enumerate(page_files, 1):
                try:
                    root = SafeET.fromstring(zf.read(pf))
                except Exception:
                    continue
                texts: list[str] = []
                for el in root.iter():
                    if el.tag.rsplit("}", 1)[-1].lower() == "text":
                        txt = "".join(el.itertext()).strip()
                        if txt:
                            texts.append(re.sub(r"\s+", " ", txt))
                dedup = list(dict.fromkeys(texts))
                if dedup:
                    label = page_names.get(pf) or f"Page {idx}"
                    chunks.append(ExtractedChunk(locator=f"Visio · {label}", text="\n".join(dedup)))

        if not chunks:
            chunks.append(ExtractedChunk(locator="Visio Diagram", text=f"Visio diagram: {path.stem} (no text labels)"))

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=path.stem,
            mime_type="application/vnd.ms-visio.drawing.main+xml",
            content_type="document",
            source_platform="local_file",
            metadata={"file_type": ".vsdx", "page_count": len(page_names) or len(chunks)},
            chunks=chunks,
        )


def _collect_balsamiq_texts(obj: Any, out: list[str]) -> None:
    if isinstance(obj, dict):
        props = obj.get("properties")
        if isinstance(props, dict):
            for key in ("text", "customData"):
                val = props.get(key)
                if isinstance(val, str) and val.strip():
                    cleaned = unquote(val).replace("\\n", "\n").strip()
                    if cleaned and not cleaned.startswith("{color"):
                        out.append(cleaned)
        for v in obj.values():
            if isinstance(v, (dict, list)):
                _collect_balsamiq_texts(v, out)
    elif isinstance(obj, list):
        for item in obj:
            _collect_balsamiq_texts(item, out)


class BalsamiqBmprExtractor(BaseExtractor):
    """Extracts wireframe mockup names, notes, and UI text from Balsamiq (.bmpr) SQLite project files."""

    name = "balsamiq_bmpr"
    priority = 28

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        return path.suffix.lower() == ".bmpr" and sniff_bytes.startswith(SQLITE_MAGIC)

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        # Open strictly read-only using SQLite URI mode
        uri_path = quote(str(path.resolve()).replace("\\", "/"), safe="/:")
        conn = sqlite3.connect(f"file:{uri_path}?mode=ro", uri=True)
        chunks: list[ExtractedChunk] = []
        mockup_names: list[str] = []
        try:
            tables = {
                r[0].upper()
                for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            }
            if "RESOURCES" in tables:
                rows = conn.execute("SELECT ATTRIBUTES, DATA FROM RESOURCES").fetchall()
                for attrs_raw, data_raw in rows:
                    try:
                        attrs = json.loads(attrs_raw) if attrs_raw else {}
                    except (ValueError, TypeError):
                        attrs = {}
                    mime = str(attrs.get("mimeType") or "")
                    if mime and "balsamiq" not in mime and "bmml" not in mime:
                        continue
                    name = str(attrs.get("name") or "").strip() or f"Wireframe {len(mockup_names) + 1}"
                    notes = str(attrs.get("notes") or "").strip()
                    texts: list[str] = []
                    if notes:
                        texts.append(f"Notes: {notes}")
                    if data_raw:
                        try:
                            payload = json.loads(data_raw) if isinstance(data_raw, str) else json.loads(decode_bytes(data_raw))
                            _collect_balsamiq_texts(payload, texts)
                        except (ValueError, TypeError):
                            pass
                    dedup = list(dict.fromkeys(t for t in texts if t))
                    mockup_names.append(name)
                    if dedup:
                        chunks.append(ExtractedChunk(locator=f"Wireframe · {name}", text="\n".join(dedup)))
        finally:
            conn.close()

        if not chunks:
            chunks.append(ExtractedChunk(locator="Balsamiq Project", text=f"Balsamiq wireframes: {path.stem}"))

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=path.stem,
            mime_type="application/x-balsamiq-bmpr",
            content_type="document",
            source_platform="local_file",
            metadata={"file_type": ".bmpr", "mockup_count": len(mockup_names), "mockups": mockup_names[:50]},
            chunks=chunks,
        )


class OutlookMsgExtractor(BaseExtractor):
    """Parses standalone Microsoft Outlook .msg (OLE2) email files using extract-msg."""

    name = "outlook_msg"
    priority = 23

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        # Strictly verify OLE2 header so legacy ICQ .msg binary files are not misidentified as Outlook .msg
        return path.suffix.lower() == ".msg" and sniff_bytes.startswith(OLE2_MAGIC)

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        try:
            import extract_msg  # type: ignore[import-not-found]
        except ImportError:
            return ExtractionResult(
                extractor_name=self.name,
                extraction_status="unsupported",
                mime_type="application/vnd.ms-outlook",
                content_type="email",
                source_platform="outlook",
                suggested_domain="Communication",
                warning="Install `extract-msg` (`uv sync`) to index Outlook .msg email files.",
                metadata={"file_type": ".msg", "inventory_only": True},
            )

        msg = extract_msg.Message(str(path))
        try:
            subject = str(msg.subject or "").strip()
            sender = str(msg.sender or "").strip()
            to_val = str(msg.to or "").strip()
            cc_val = str(msg.cc or "").strip()
            raw_date = msg.date
            body = str(msg.body or "").strip()
            if not body:
                html_raw = getattr(msg, "htmlBody", None)
                if html_raw:
                    html_str = decode_bytes(html_raw) if isinstance(html_raw, bytes) else str(html_raw)
                    body = sanitize_html_to_text(html_str)[0]

            attachments: list[str] = []
            for att in getattr(msg, "attachments", None) or []:
                aname = getattr(att, "longFilename", None) or getattr(att, "shortFilename", None) or getattr(att, "name", None)
                if aname:
                    attachments.append(str(aname).strip())
        finally:
            try:
                msg.close()
            except Exception:
                pass

        primary_date: str | None = None
        if isinstance(raw_date, datetime):
            primary_date = raw_date.replace(tzinfo=None, microsecond=0).isoformat()
        elif raw_date:
            try:
                dt = parsedate_to_datetime(str(raw_date))
                primary_date = dt.replace(tzinfo=None, microsecond=0).isoformat()
            except (TypeError, ValueError):
                pass

        header_lines: list[str] = []
        if sender:
            header_lines.append(f"From: {sender}")
        if to_val:
            header_lines.append(f"To: {to_val}")
        if cc_val:
            header_lines.append(f"Cc: {cc_val}")
        if primary_date:
            header_lines.append(f"Date: {primary_date}")
        if subject:
            header_lines.append(f"Subject: {subject}")
        if attachments:
            header_lines.append(f"Attachments ({len(attachments)}): {', '.join(attachments[:20])}")

        combined = "\n".join(header_lines)
        if body:
            combined = f"{combined}\n\n{body}" if combined else body

        chunks, truncated = _chunk_lines(combined.splitlines(), prefix="Email lines")
        tags: list[ExtractedTag] = []
        seen_people: set[str] = set()
        for name, addr in getaddresses([sender, to_val, cc_val]):
            label = name.strip().strip('"') or addr.strip()
            if label and label.lower() not in seen_people and len(label) <= 120:
                seen_people.add(label.lower())
                tags.append(ExtractedTag(tag_type="person", value=label, source="export", verified=False))

        dates = [ExtractedDate(date_value=primary_date, date_type="created", source="document")] if primary_date else []

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="partial" if truncated else "ready",
            title=subject or path.stem,
            mime_type="application/vnd.ms-outlook",
            content_type="email",
            source_platform="outlook",
            suggested_domain="Communication",
            primary_date=primary_date,
            primary_date_type="created" if primary_date else None,
            warning="Extracted text truncated at safety limit" if truncated else "",
            metadata={
                "file_type": ".msg",
                "from": sender or None,
                "to": to_val or None,
                "cc": cc_val or None,
                "attachments": attachments,
            },
            chunks=chunks,
            dates=dates,
            tags=tags[:20],
        )
