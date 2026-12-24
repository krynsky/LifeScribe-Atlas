"""Structured dataset seeders (Genealogy & 23andMe DNA, Finance 2016–2026, Personal Health 2021–2026) for Alicia Smith."""

from __future__ import annotations

import csv
import datetime
import json
import math
import random
import sqlite3
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from lifescribe.db.repositories.genealogy import compute_kinship_map


def _make_portrait_jpeg(out_path: Path, initials: str, bg_hex: str, accent_hex: str) -> None:
    """Create a crisp, warm stylized portrait avatar JPEG for genealogy cards."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    size = 240
    img = Image.new("RGB", (size, size), bg_hex)
    draw = ImageDraw.Draw(img)
    # Soft geometric portrait silhouette & halo
    draw.ellipse((18, 18, size - 18, size - 18), fill=accent_hex)
    draw.ellipse((78, 54, 162, 138), fill="#ffffff28" if False else bg_hex)
    # Draw subtle concentric circle and clean centered initials
    draw.ellipse((24, 24, size - 24, size - 24), outline="#ffffff", width=3)
    try:
        font = ImageFont.truetype("arial.ttf", 72)
    except OSError:
        font = ImageFont.load_default()
    bbox = draw.textbbox((0, 0), initials, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    draw.text(((size - tw) / 2, (size - th) / 2 - 8), initials, fill="#ffffff", font=font)
    img.save(out_path, format="JPEG", quality=86, optimize=True)


def seed_genealogy_and_dna(
    conn: sqlite3.Connection,
    *,
    now: str,
    demo_files_dir: Path,
    thumbnails_dir: Path,
    source_id: str,
    people_by_key: dict[str, str],
    add_item_fn,
) -> dict[str, str]:
    """Seed 4-generation Alicia Smith family tree (GEDCOM graph) + 23andMe ancestry/chromosome data."""
    ged_path = demo_files_dir / "smith_rossi_family_tree.ged"
    ged_path.write_text(
        "0 HEAD\n1 SOUR MYHERITAGE\n1 CHAR UTF-8\n"
        "0 @I1@ INDI\n1 NAME Alicia /Smith/\n1 SEX F\n1 BIRT\n2 DATE 14 MAY 1986\n2 PLAC Portland, Oregon, USA\n"
        "0 TRLR\n",
        encoding="utf-8",
    )
    ged_item_id = add_item_fn(
        item_id="demo_gedcom_tree",
        source_id=source_id,
        canonical_path=str(ged_path),
        title="Smith & Rossi Family Tree (MyHeritage GEDCOM)",
        extension=".ged",
        mime_type="text/plain",
        domain="Genealogy",
        content_type="genealogy",
        source_platform="myheritage",
        primary_date="2025-11-12",
        primary_date_type="document_date",
        word_count=840,
        chunks=[
            (
                "Family Tree Summary",
                "Smith & Rossi 4-generation family tree spanning Portland, Seattle, Boston, Chicago, "
                "Dublin (Ireland), L'Aquila (Abruzzo, Italy), Naples (Italy), and Munich (Germany). "
                "Includes 18 individuals across 7 family units with verified birth, marriage, and migration dates.",
            )
        ],
        tags=[("topic", "genealogy"), ("topic", "family-tree"), ("topic", "heritage")],
        people_keys=["alicia", "daniel", "maya", "robert", "elena", "marcus"],
    )

    # 18 individuals across 4 generations
    raw_inds: list[dict[str, Any]] = [
        # Generation 0 (Alicia, Spouse, Sibling, Sibling spouse, Child)
        dict(xref="@I1@", key="alicia", name="Alicia Smith", given="Alicia", sur="Smith", sex="F",
             bdate="1986-05-14", bplace="Portland, Oregon, USA", ddate=None, dplace="", dec=0,
             occ=["Landscape Architect", "Founder, Cascadia Spatial Studio"],
             res=["Portland, Oregon", "San Francisco, California", "Seattle, Washington"],
             famc=["@F2@"], fams=["@F1@"], color=("#0f766e", "#14b8a6")),
        dict(xref="@I2@", key="daniel", name="Daniel Park", given="Daniel", sur="Park", sex="M",
             bdate="1985-09-08", bplace="Seattle, Washington, USA", ddate=None, dplace="", dec=0,
             occ=["Acoustic Engineer"], res=["Seattle, Washington"],
             famc=[], fams=["@F1@"], color=("#0369a1", "#0ea5e9")),
        dict(xref="@I3@", key="maya", name="Maya Smith-Park", given="Maya", sur="Smith-Park", sex="F",
             bdate="2022-03-22", bplace="Seattle, Washington, USA", ddate=None, dplace="", dec=0,
             occ=[], res=["Seattle, Washington"],
             famc=["@F1@"], fams=[], color=("#d97706", "#f59e0b")),
        dict(xref="@I4@", key="marcus", name="Marcus Smith", given="Marcus", sur="Smith", sex="M",
             bdate="1989-11-03", bplace="Portland, Oregon, USA", ddate=None, dplace="", dec=0,
             occ=["Product Designer"], res=["Portland, Oregon", "Austin, Texas"],
             famc=["@F2@"], fams=["@F3@"], color=("#4338ca", "#6366f1")),
        dict(xref="@I5@", key="claire", name="Claire Bennett", given="Claire", sur="Bennett", sex="F",
             bdate="1990-06-19", bplace="Austin, Texas, USA", ddate=None, dplace="", dec=0,
             occ=["Botanical Illustrator"], res=["Austin, Texas"],
             famc=[], fams=["@F3@"], color=("#be185d", "#ec4899")),
        dict(xref="@I6@", key=None, name="Leo Smith", given="Leo", sur="Smith", sex="M",
             bdate="2021-08-14", bplace="Austin, Texas, USA", ddate=None, dplace="", dec=0,
             occ=[], res=["Austin, Texas"],
             famc=["@F3@"], fams=[], color=("#059669", "#10b981")),

        # Generation 1 (Parents & Aunt/Uncle)
        dict(xref="@I7@", key="robert", name="Robert Smith", given="Robert", sur="Smith", sex="M",
             bdate="1958-04-02", bplace="Chicago, Illinois, USA", ddate=None, dplace="", dec=0,
             occ=["Civil Engineer (Retired)"], res=["Chicago, Illinois", "Portland, Oregon"],
             famc=["@F4@"], fams=["@F2@"], color=("#1d4ed8", "#3b82f6")),
        dict(xref="@I8@", key="elena", name="Elena Rossi-Smith", given="Elena", sur="Rossi", sex="F",
             bdate="1960-07-24", bplace="Boston, Massachusetts, USA", ddate=None, dplace="", dec=0,
             occ=["High School Art Teacher"], res=["Boston, Massachusetts", "Portland, Oregon"],
             famc=["@F5@"], fams=["@F2@"], color=("#9333ea", "#a855f7")),
        dict(xref="@I9@", key=None, name="Thomas Smith", given="Thomas", sur="Smith", sex="M",
             bdate="1961-02-11", bplace="Chicago, Illinois, USA", ddate=None, dplace="", dec=0,
             occ=["Marine Biologist"], res=["Vancouver, British Columbia, Canada"],
             famc=["@F4@"], fams=[], color=("#0f766e", "#0d9488")),
        dict(xref="@I10@", key=None, name="Lucia Rossi", given="Lucia", sur="Rossi", sex="F",
             bdate="1963-10-15", bplace="Boston, Massachusetts, USA", ddate=None, dplace="", dec=0,
             occ=["Chef & Cookbook Author"], res=["Boston, Massachusetts"],
             famc=["@F5@"], fams=[], color=("#b45309", "#d97706")),

        # Generation 2 (Grandparents)
        dict(xref="@I11@", key="arthur", name="Arthur Smith", given="Arthur", sur="Smith", sex="M",
             bdate="1930-09-17", bplace="Chicago, Illinois, USA", ddate="2018-01-28", dplace="Portland, Oregon, USA", dec=1,
             occ=["Railroad Draftsman"], res=["Chicago, Illinois", "Portland, Oregon"],
             famc=["@F6@"], fams=["@F4@"], color=("#475569", "#64748b")),
        dict(xref="@I12@", key="margaret", name="Margaret O'Connor", given="Margaret", sur="O'Connor", sex="F",
             bdate="1933-03-19", bplace="Dublin, Ireland", ddate="2021-11-04", dplace="Portland, Oregon, USA", dec=1,
             occ=["Pediatric Nurse"], res=["Dublin, Ireland", "Chicago, Illinois", "Portland, Oregon"],
             famc=[], fams=["@F4@"], color=("#047857", "#10b981")),
        dict(xref="@I13@", key="marco", name="Marco Rossi", given="Marco", sur="Rossi", sex="M",
             bdate="1931-05-06", bplace="L'Aquila, Abruzzo, Italy", ddate="2015-08-19", dplace="Boston, Massachusetts, USA", dec=1,
             occ=["Master Stone Mason"], res=["L'Aquila, Abruzzo, Italy", "Boston, Massachusetts"],
             famc=["@F7@"], fams=["@F5@"], color=("#0e7490", "#06b6d4")),
        dict(xref="@I14@", key="sofia", name="Sofia Conti", given="Sofia", sur="Conti", sex="F",
             bdate="1935-12-11", bplace="Naples, Campania, Italy", ddate="2020-04-09", dplace="Boston, Massachusetts, USA", dec=1,
             occ=["Seamstress & Baker"], res=["Naples, Campania, Italy", "Boston, Massachusetts"],
             famc=[], fams=["@F5@"], color=("#a21caf", "#d946ef")),

        # Generation 3 (Great-Grandparents)
        dict(xref="@I15@", key=None, name="Heinrich Schmidt", given="Heinrich", sur="Schmidt", sex="M",
             bdate="1902-06-14", bplace="Munich, Bavaria, Germany", ddate="1979-02-22", dplace="Chicago, Illinois, USA", dec=1,
             occ=["Cabinetmaker"], res=["Munich, Germany", "Chicago, Illinois"],
             famc=[], fams=["@F6@"], color=("#334155", "#475569")),
        dict(xref="@I16@", key=None, name="Clara Weber", given="Clara", sur="Weber", sex="F",
             bdate="1906-10-08", bplace="Munich, Bavaria, Germany", ddate="1988-09-14", dplace="Chicago, Illinois, USA", dec=1,
             occ=["Music Teacher"], res=["Munich, Germany", "Chicago, Illinois"],
             famc=[], fams=["@F6@"], color=("#4338ca", "#6366f1")),
        dict(xref="@I17@", key=None, name="Giovanni Rossi", given="Giovanni", sur="Rossi", sex="M",
             bdate="1901-01-25", bplace="L'Aquila, Abruzzo, Italy", ddate="1976-11-02", dplace="L'Aquila, Abruzzo, Italy", dec=1,
             occ=["Olive Grower"], res=["L'Aquila, Abruzzo, Italy"],
             famc=[], fams=["@F7@"], color=("#115e59", "#0f766e")),
        dict(xref="@I18@", key=None, name="Maria De Luca", given="Maria", sur="De Luca", sex="F",
             bdate="1905-08-30", bplace="L'Aquila, Abruzzo, Italy", ddate="1984-06-12", dplace="L'Aquila, Abruzzo, Italy", dec=1,
             occ=["Homemaker"], res=["L'Aquila, Abruzzo, Italy"],
             famc=[], fams=["@F7@"], color=("#7c2d12", "#c2410c")),
    ]

    raw_fams = [
        dict(xref="@F1@", husb="@I2@", wife="@I1@", kids=["@I3@"], mdate="2019-10-12", mplace="Napa Valley, California, USA"),
        dict(xref="@F2@", husb="@I7@", wife="@I8@", kids=["@I1@", "@I4@"], mdate="1984-06-16", mplace="Portland, Oregon, USA"),
        dict(xref="@F3@", husb="@I4@", wife="@I5@", kids=["@I6@"], mdate="2018-05-19", mplace="Austin, Texas, USA"),
        dict(xref="@F4@", husb="@I11@", wife="@I12@", kids=["@I7@", "@I9@"], mdate="1956-08-25", mplace="Chicago, Illinois, USA"),
        dict(xref="@F5@", husb="@I13@", wife="@I14@", kids=["@I8@", "@I10@"], mdate="1958-09-20", mplace="Boston, Massachusetts, USA"),
        dict(xref="@F6@", husb="@I15@", wife="@I16@", kids=["@I11@"], mdate="1927-05-14", mplace="Chicago, Illinois, USA"),
        dict(xref="@F7@", husb="@I17@", wife="@I18@", kids=["@I13@"], mdate="1928-04-22", mplace="L'Aquila, Abruzzo, Italy"),
    ]

    ind_map = {
        r["xref"]: {"sex": r["sex"], "famc": r["famc"], "fams": r["fams"]}
        for r in raw_inds
    }
    fam_map = {
        f["xref"]: {"husband_xref": f["husb"], "wife_xref": f["wife"], "children_xrefs": f["kids"]}
        for f in raw_fams
    }
    kinship = compute_kinship_map("@I1@", ind_map, fam_map)

    ind_id_map: dict[str, str] = {}
    for idx, r in enumerate(raw_inds, start=1):
        ind_id = f"demo_ind_{idx:02d}"
        ind_id_map[r["xref"]] = ind_id
        k_label, k_cat = kinship.get(r["xref"], ("Relative", "family"))
        pid = people_by_key.get(r["key"]) if r["key"] else None
        initials = "".join(p[0] for p in r["name"].split()[:2]).upper()
        portrait_path = thumbnails_dir / f"genealogy_{ind_id}.jpg"
        _make_portrait_jpeg(portrait_path, initials, r["color"][0], r["color"][1])

        conn.execute(
            """
            INSERT INTO genealogy_individuals (
                id, item_id, xref, display_name, given_name, surname, married_surname, nickname, sex,
                birth_date, birth_date_raw, birth_place, death_date, death_date_raw, death_place,
                is_deceased, occupations_json, residences_json, emails_json, description_json, notes,
                famc_xrefs_json, fams_xrefs_json, primary_photo_url, local_photo_path, person_id,
                kinship_label, kinship_category, created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                ind_id, ged_item_id, r["xref"], r["name"], r["given"], r["sur"], "", "", r["sex"],
                r["bdate"], r["bdate"], r["bplace"], r["ddate"], r["ddate"] or "", r["dplace"],
                r["dec"], json.dumps(r["occ"]),
                json.dumps([{"place": p} for p in r["res"]]),
                "[]", "{}",
                f"{r['name']} — {k_label} in the Smith & Rossi family chronicle.",
                json.dumps(r["famc"]), json.dumps(r["fams"]), "", str(portrait_path), pid,
                k_label, k_cat, now, now,
            ),
        )

    for idx, f in enumerate(raw_fams, start=1):
        conn.execute(
            """
            INSERT INTO genealogy_families (
                id, item_id, xref, husband_xref, wife_xref, children_xrefs_json,
                marriage_date, marriage_date_raw, marriage_place, created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                f"demo_fam_{idx:02d}", ged_item_id, f["xref"], f["husb"], f["wife"],
                json.dumps(f["kids"]), f["mdate"], f["mdate"], f["mplace"], now, now,
            ),
        )

    # 23andMe DNA Heritage reports (Percentages PDF, Timeline PDF, and Chromosome Painting CSV)
    dna_dir = demo_files_dir / "23andMe"
    dna_dir.mkdir(parents=True, exist_ok=True)
    pct_pdf = dna_dir / "23andMe_Ancestry_Percentages_Alicia_Smith.pdf"
    pct_pdf.write_bytes(b"%PDF-1.4\n% Demo placeholder PDF for Alicia Smith 23andMe Ancestry Percentages\n")
    tl_pdf = dna_dir / "23andMe_Ancestry_Timeline_Alicia_Smith.pdf"
    tl_pdf.write_bytes(b"%PDF-1.4\n% Demo placeholder PDF for Alicia Smith 23andMe Ancestry Timeline\n")
    chr_csv = dna_dir / "23andMe_Chromosome_Composition_Alicia_Smith.csv"

    # Build realistic chromosome composition CSV across chr1..chr22 + X
    chr_lengths = {
        "1": 248956422, "2": 242193529, "3": 198295559, "4": 190214555,
        "5": 181538259, "6": 170805979, "7": 159345973, "8": 145138636,
        "9": 138394717, "10": 133797422, "11": 135086622, "12": 133275309,
        "13": 114364328, "14": 107043718, "15": 101991189, "16": 90338345,
        "17": 83257441, "18": 80373285, "19": 58617616, "20": 64444167,
        "21": 46709983, "22": 50818468, "X": 156040895,
    }
    rng = random.Random(4207)
    # Copy 1 = Maternal (mostly Italian + Greek & Balkan + Spanish & Portuguese), Copy 2 = Paternal (French & German + British & Irish)
    with chr_csv.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["Ancestry", "Copy", "Chromosome", "Start Point", "End Point"])
        for chrom, length in chr_lengths.items():
            # Copy 1 (Maternal — Italian / Southern European)
            cuts = sorted([0, int(length * rng.uniform(0.35, 0.72)), int(length * rng.uniform(0.76, 0.92)), length])
            pops1 = ["Italian", "Greek & Balkan", "Spanish & Portuguese"]
            if rng.random() < 0.35:
                pops1 = ["Italian", "Italian", "Broadly Southern European"]
            for i in range(len(cuts) - 1):
                writer.writerow([pops1[i % len(pops1)], "1", f"chr{chrom}", cuts[i], cuts[i + 1]])
            # Copy 2 (Paternal — French & German + Irish / Northwestern European)
            cuts2 = sorted([0, int(length * rng.uniform(0.42, 0.65)), length])
            pops2 = ["French & German", "Ashkenazi Jewish" if chrom in ("6", "14") else "Spanish & Portuguese"]
            if chrom not in ("6", "14"):
                pops2 = ["French & German", "Italian" if rng.random() < 0.2 else "French & German"]
            for i in range(len(cuts2) - 1):
                writer.writerow([pops2[i % len(pops2)], "2", f"chr{chrom}", cuts2[i], cuts2[i + 1]])

    add_item_fn(
        item_id="demo_23andme_percentages",
        source_id=source_id,
        canonical_path=str(pct_pdf),
        title="23andMe Ancestry Composition Percentages",
        extension=".pdf",
        mime_type="application/pdf",
        domain="Genealogy",
        content_type="document",
        source_platform="23andme",
        primary_date="2023-02-18",
        primary_date_type="document_date",
        word_count=240,
        chunks=[
            (
                "Page 1",
                "23andMe Ancestry Composition Report — Alicia Smith\n"
                "Southern European 51.4%\n"
                "Italian 43.2% (Recent Ancestor Locations: Abruzzo, Italy; Campania, Italy)\n"
                "Greek & Balkan 4.8%\n"
                "Spanish & Portuguese 2.1%\n"
                "Broadly Southern European 1.3%\n"
                "Northwestern European 46.8%\n"
                "French & German 45.2% (Recent Ancestor Locations: Bavaria, Germany)\n"
                "Ashkenazi Jewish 1.4%\n"
                "Trace Ancestry 0.4%\n",
            )
        ],
        tags=[("topic", "dna"), ("topic", "ancestry"), ("topic", "23andme")],
        people_keys=["alicia"],
    )

    add_item_fn(
        item_id="demo_23andme_timeline",
        source_id=source_id,
        canonical_path=str(tl_pdf),
        title="23andMe Ancestry Timeline Report",
        extension=".pdf",
        mime_type="application/pdf",
        domain="Genealogy",
        content_type="document",
        source_platform="23andme",
        primary_date="2023-02-18",
        primary_date_type="document_date",
        word_count=120,
        chunks=[
            (
                "Page 1",
                "Ancestry Timeline — Most Recent Ancestor Estimates\n"
                "Italian\n1 - 2\n"
                "French & German\n2 - 3\n"
                "Greek & Balkan\n3 - 5\n"
                "Spanish & Portuguese\n4 - 7\n"
                "Ashkenazi Jewish\n5 - 8+\n",
            )
        ],
        tags=[("topic", "dna"), ("topic", "ancestry"), ("topic", "23andme")],
        people_keys=["alicia"],
    )

    add_item_fn(
        item_id="demo_23andme_chromosomes",
        source_id=source_id,
        canonical_path=str(chr_csv),
        title="23andMe Chromosome Painting Composition CSV",
        extension=".csv",
        mime_type="text/csv",
        domain="Genealogy",
        content_type="spreadsheet",
        source_platform="23andme",
        primary_date="2023-02-18",
        primary_date_type="document_date",
        word_count=310,
        chunks=[
            (
                "Chromosome Painting Summary",
                "Chromosome painting table mapping 23andMe ancestry segments across Chromosomes 1–22 and X "
                "for Alicia Smith (maternal Italian/Abruzzo copy and paternal German/Irish copy).",
            )
        ],
        tags=[("topic", "dna"), ("topic", "chromosomes"), ("topic", "23andme")],
        people_keys=["alicia"],
    )

    return ind_id_map


def seed_finance(
    conn: sqlite3.Connection,
    *,
    demo_files_dir: Path,
    source_id: str,
    add_item_fn,
) -> None:
    """Seed 11 years (2016–2026) of realistic personal & studio financial transactions, investments, and tax docs."""
    fin_dir = demo_files_dir / "Finance"
    fin_dir.mkdir(parents=True, exist_ok=True)
    quicken_path = fin_dir / "Alicia_Smith_Quicken_2016_2026.qif"
    quicken_path.write_text("!Type:Bank\nD07/16/2016\nT-54.80\nPHarbour Public House\n^\n", encoding="utf-8")
    schwab_path = fin_dir / "Schwab_Brokerage_2017_2026.csv"
    schwab_path.write_text("Date,Action,Symbol,Description,Quantity,Price,Amount\n", encoding="utf-8")

    quicken_item_id = add_item_fn(
        item_id="demo_fin_quicken",
        source_id=source_id,
        canonical_path=str(quicken_path),
        title="Personal & Studio Financial Ledger (Quicken 2016–2026)",
        extension=".qif",
        mime_type="text/plain",
        domain="Finance",
        content_type="financial",
        source_platform="quicken",
        primary_date="2026-11-30",
        primary_date_type="document_date",
        word_count=1420,
        chunks=[
            (
                "Ledger Overview",
                "Consolidated 11-year checking, credit card, savings, and Cascadia Spatial Studio business "
                "transactions covering 2016 through 2026.",
            )
        ],
        tags=[("topic", "finance"), ("topic", "budgeting"), ("organization", "Cascadia Spatial Studio")],
        people_keys=["alicia", "daniel"],
    )

    schwab_item_id = add_item_fn(
        item_id="demo_fin_schwab",
        source_id=source_id,
        canonical_path=str(schwab_path),
        title="Schwab Brokerage & Roth IRA Transactions (2017–2026)",
        extension=".csv",
        mime_type="text/csv",
        domain="Finance",
        content_type="financial",
        source_platform="schwab",
        primary_date="2026-11-28",
        primary_date_type="document_date",
        word_count=620,
        chunks=[
            (
                "Portfolio Overview",
                "Long-term index ETF and equity portfolio in Charles Schwab Brokerage and Roth IRA "
                "(VTI, VXUS, BND, SCHD, AAPL, MSFT) including recurring contributions and quarterly dividends.",
            )
        ],
        tags=[("topic", "investing"), ("topic", "retirement"), ("organization", "Charles Schwab")],
        people_keys=["alicia"],
    )

    # Tax PDFs so Finance -> Tax Documents tab is populated
    for yr, title in [
        (2023, "2023 1099 Composite — Schwab Brokerage.pdf"),
        (2024, "2024 1099 Composite — Schwab Brokerage.pdf"),
        (2025, "2025 Year-End Gain & Loss Summary.pdf"),
        (2025, "2025 W-2 Statement — Cascadia Spatial Studio.pdf"),
    ]:
        p = fin_dir / title
        p.write_bytes(b"%PDF-1.4\n% Demo tax statement placeholder\n")
        add_item_fn(
            item_id=f"demo_tax_{yr}_{abs(hash(title)) % 10000}",
            source_id=source_id,
            canonical_path=str(p),
            title=title.replace(".pdf", ""),
            extension=".pdf",
            mime_type="application/pdf",
            domain="Finance",
            content_type="document",
            source_platform="schwab" if "Schwab" in title or "Gain" in title else "local_file",
            primary_date=f"{yr + 1 if yr < 2026 else 2026}-02-14",
            primary_date_type="document_date",
            word_count=180,
            chunks=[("Page 1", f"Annual tax reporting summary for tax year {yr}: {title}.")],
            tags=[("topic", "taxes"), ("topic", "finance")],
            people_keys=["alicia"],
        )

    rng = random.Random(20162026)
    rows: list[tuple[Any, ...]] = []

    def add_tx(
        item_id: str,
        tx_date: str,
        account_name: str,
        account_type: str,
        business_entity: str,
        payee: str,
        category: str,
        top_category: str,
        amount: float,
        *,
        is_transfer: int = 0,
        is_investment: int = 0,
        symbol: str = "",
        security_name: str = "",
        trade_action: str = "",
        quantity: float | None = None,
        unit_price: float | None = None,
        fees: float | None = None,
        memo: str = "",
        source_platform: str = "quicken",
    ) -> None:
        yr = int(tx_date[:4])
        mo = int(tx_date[5:7])
        rows.append((
            item_id, tx_date, yr, mo, account_name, account_type, business_entity,
            payee, category, top_category, round(amount, 2), is_transfer, is_investment,
            symbol, security_name, trade_action, quantity, unit_price, fees, memo, source_platform,
        ))

    # Signature story transactions (Bainbridge ferry, Kyoto, Napa wedding, Lisbon, Abruzzo)
    signature_txs = [
        ("2016-07-16", "Sapphire Visa", "Credit Card", "", "Washington State Ferries", "Travel:Local Transit", "Travel", -18.50, "Seattle to Bainbridge Island ferry with Sam"),
        ("2016-07-16", "Sapphire Visa", "Credit Card", "", "Harbour Public House", "Food & Dining:Restaurants", "Food & Dining", -54.80, "Bainbridge Island waterfront lunch with Sam Rivera"),
        ("2018-10-12", "Sapphire Visa", "Credit Card", "", "ANA All Nippon Airways", "Travel:Airfare", "Travel", -1180.00, "Seattle to Tokyo round-trip autumn design trip"),
        ("2018-10-16", "Sapphire Visa", "Credit Card", "", "Kyoto Ryokan Kuraya", "Travel:Lodging", "Travel", -740.00, "4 nights traditional machiya stay in Kyoto"),
        ("2018-10-18", "Sapphire Visa", "Credit Card", "", "Gion Ramen & Matcha", "Food & Dining:Restaurants", "Food & Dining", -46.20, "Dinner near Kiyomizu-dera"),
        ("2019-10-12", "BECU Checking", "Checking", "", "Meadowood Vineyard Barn", "Events:Wedding", "Events", -4850.00, "Napa Valley wedding dinner & string lights"),
        ("2022-05-11", "Sapphire Visa", "Credit Card", "", "TAP Air Portugal", "Travel:Airfare", "Travel", -960.00, "Seattle to Lisbon architecture trip"),
        ("2022-05-14", "Sapphire Visa", "Credit Card", "", "Alma Alfama Boutique Hotel", "Travel:Lodging", "Travel", -620.00, "Lisbon Alfama coastal stay"),
        ("2023-07-22", "Sapphire Visa", "Credit Card", "", "REI Seattle Flagship", "Shopping:Outdoor Gear", "Shopping", -214.00, "Hiking poles and hydration pack for Olympic Peninsula"),
        ("2024-04-16", "Sapphire Visa", "Credit Card", "", "ITA Airways", "Travel:Airfare", "Travel", -1290.00, "Rome & Abruzzo heritage trip"),
        ("2024-04-19", "Sapphire Visa", "Credit Card", "", "Trattoria Gran Sasso L'Aquila", "Food & Dining:Restaurants", "Food & Dining", -88.40, "Family heritage dinner in Grandfather Marco's hometown"),
    ]
    for d, acct, atype, biz, payee, cat, top, amt, memo in signature_txs:
        add_tx(quicken_item_id, d, acct, atype, biz, payee, cat, top, amt, memo=memo)

    # Monthly recurring personal + business transactions (2016–2026)
    for yr in range(2016, 2027):
        max_mo = 11 if yr == 2026 else 12
        salary_base = 6400 + (yr - 2016) * 320
        rent_base = 1950 + (yr - 2016) * 95 if yr < 2021 else 2850  # Bought Ballard home in 2021
        for mo in range(1, max_mo + 1):
            # Personal Income
            if yr < 2021:
                add_tx(quicken_item_id, f"{yr}-{mo:02d}-01", "BECU Checking", "Checking", "",
                       "Pacific Urban Design Payroll", "Income:Salary", "Income", salary_base)
            else:
                # Cascadia Spatial Studio owner draw + business client retainers
                add_tx(quicken_item_id, f"{yr}-{mo:02d}-01", "BECU Checking", "Checking", "",
                       "Cascadia Spatial Studio Draw", "Income:Salary", "Income", salary_base + 700)
                if mo % 2 == 1:
                    client = ["City of Seattle Parks", "Port of Tacoma", "Bellevue Urban Greenway", "Bainbridge Land Trust"][(yr + mo) % 4]
                    add_tx(quicken_item_id, f"{yr}-{mo:02d}-05", "Studio Business Checking", "Checking",
                           "Cascadia Spatial Studio", client, "Income:Consulting", "Income",
                           round(rng.uniform(7500, 12800), 2), memo="Landscape architecture milestone invoice")
                add_tx(quicken_item_id, f"{yr}-{mo:02d}-10", "Studio Business Card", "Credit Card",
                       "Cascadia Spatial Studio", "Autodesk & Rhino CAD", "Business:Software", "Business",
                       -285.00, memo="CAD & GIS studio licenses")
                if mo % 3 == 0:
                    add_tx(quicken_item_id, f"{yr}-{mo:02d}-18", "Studio Business Checking", "Checking",
                           "Cascadia Spatial Studio", "Ballard Coworking Loft", "Business:Office", "Business",
                           -920.00, memo="Quarterly studio drafting space")

            # Housing
            housing_payee = "Ballard Mortgage — BECU" if yr >= 2021 else "Capitol Hill Lofts"
            housing_cat = "Housing:Mortgage" if yr >= 2021 else "Housing:Rent"
            add_tx(quicken_item_id, f"{yr}-{mo:02d}-02", "BECU Checking", "Checking", "",
                   housing_payee, housing_cat, "Housing", -rent_base)

            # Groceries & Dining
            groc_payee = ["Town & Country Market", "Trader Joe's Ballard", "PCC Community Markets"][mo % 3]
            add_tx(quicken_item_id, f"{yr}-{mo:02d}-09", "Sapphire Visa", "Credit Card", "",
                   groc_payee, "Food & Dining:Groceries", "Food & Dining", -round(rng.uniform(360, 540), 2))
            din_payee = ["Victrola Coffee", "The Walrus and the Carpenter", "Un Bien Ballard", "Cafe Presse"][(yr + mo) % 4]
            add_tx(quicken_item_id, f"{yr}-{mo:02d}-19", "Sapphire Visa", "Credit Card", "",
                   din_payee, "Food & Dining:Restaurants", "Food & Dining", -round(rng.uniform(140, 290), 2))

            # Utilities, Health, Transit, Travel
            add_tx(quicken_item_id, f"{yr}-{mo:02d}-14", "BECU Checking", "Checking", "",
                   "Seattle City Light & Fiber", "Utilities:Electric & Internet", "Utilities", -round(rng.uniform(155, 225), 2))
            if mo % 2 == 0:
                add_tx(quicken_item_id, f"{yr}-{mo:02d}-22", "Sapphire Visa", "Credit Card", "",
                       "Pacific Medical / Pharmacy", "Healthcare:Medical", "Healthcare", -round(rng.uniform(45, 195), 2))
            if mo in (3, 7, 11):
                add_tx(quicken_item_id, f"{yr}-{mo:02d}-25", "Sapphire Visa", "Credit Card", "",
                       "Alaska Airlines" if mo != 7 else "Amtrak Cascades", "Travel:Airfare & Rail", "Travel",
                       -round(rng.uniform(240, 680), 2))
            if yr >= 2022:
                add_tx(quicken_item_id, f"{yr}-{mo:02d}-04", "BECU Checking", "Checking", "",
                       "Cedar Creek Preschool", "Family:Childcare", "Family", -1150.00)

            # Savings transfer (marked is_transfer=1 so cashflow excludes double counting)
            add_tx(quicken_item_id, f"{yr}-{mo:02d}-27", "BECU Checking", "Checking", "",
                   "Transfer to Schwab Brokerage", "Transfer", "Transfer", -1200.00, is_transfer=1)

    # Investment buys & dividends (2017–2026)
    holdings = [
        ("VTI", "Vanguard Total Stock Market ETF", 125.0, 285.0, "Schwab Brokerage"),
        ("VXUS", "Vanguard Total International Stock ETF", 52.0, 65.0, "Schwab Brokerage"),
        ("SCHD", "Schwab US Dividend Equity ETF", 45.0, 84.0, "Roth IRA"),
        ("BND", "Vanguard Total Bond Market ETF", 81.0, 74.0, "Roth IRA"),
        ("AAPL", "Apple Inc.", 42.0, 232.0, "Schwab Brokerage"),
        ("MSFT", "Microsoft Corp.", 74.0, 440.0, "Schwab Brokerage"),
    ]
    for yr in range(2017, 2027):
        t = (yr - 2017) / 9.0
        for sym, sname, p0, p1, acct in holdings:
            price = round(p0 + (p1 - p0) * t + rng.uniform(-3, 3), 2)
            # Semi-annual buy
            for mo in (2, 8):
                if yr == 2026 and mo > 10:
                    continue
                qty = round(rng.uniform(4, 16) if sym in ("VTI", "VXUS", "SCHD", "BND") else rng.uniform(2, 6), 2)
                total = -round(qty * price, 2)
                add_tx(
                    schwab_item_id, f"{yr}-{mo:02d}-15", acct, "Investment", "",
                    sname, "Investments:Buy", "Investments", total,
                    is_investment=1, symbol=sym, security_name=sname, trade_action="Buy",
                    quantity=qty, unit_price=price, fees=0.0, source_platform="schwab",
                )
            # Quarterly dividend
            for mo in (3, 6, 9, 12):
                if yr == 2026 and mo > 10:
                    continue
                div = round(rng.uniform(28, 165) * (0.6 + t), 2)
                add_tx(
                    schwab_item_id, f"{yr}-{mo:02d}-24", acct, "Investment", "",
                    f"{sname} Dividend", "Income:Dividends", "Income", div,
                    is_investment=1, symbol=sym, security_name=sname, trade_action="Cash Dividend",
                    source_platform="schwab",
                )

    conn.executemany(
        """
        INSERT INTO financial_transactions (
            item_id, tx_date, tx_year, tx_month, account_name, account_type, business_entity,
            payee, category, top_category, amount, is_transfer, is_investment,
            symbol, security_name, trade_action, quantity, unit_price, fees, memo, source_platform
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        rows,
    )


def seed_health(
    conn: sqlite3.Connection,
    *,
    demo_files_dir: Path,
    source_id: str,
    add_item_fn,
) -> None:
    """Seed 2021–2026 wearables (Oura + Google Health + Withings), workouts, and clinical/lab/genetic records."""
    hdir = demo_files_dir / "Health"
    hdir.mkdir(parents=True, exist_ok=True)
    oura_path = hdir / "Oura_Ring_Daily_2021_2026.json"
    oura_path.write_text('{"export":"oura_ring","subject":"Alicia Smith"}\n', encoding="utf-8")
    kaiser_path = hdir / "Pacific_Medical_CCDA_2019_2026.xml"
    kaiser_path.write_text("<ClinicalDocument><title>Alicia Smith Summary</title></ClinicalDocument>\n", encoding="utf-8")

    oura_item_id = add_item_fn(
        item_id="demo_health_oura",
        source_id=source_id,
        canonical_path=str(oura_path),
        title="Oura Ring & Google Health Biometrics (2021–2026)",
        extension=".json",
        mime_type="application/json",
        domain="Health",
        content_type="health",
        source_platform="oura",
        primary_date="2026-12-20",
        primary_date_type="document_date",
        word_count=580,
        chunks=[
            (
                "Wearables Summary",
                "Multi-year sleep architecture, HRV, resting heart rate, readiness scores, daily step counts, "
                "and smart-scale body composition from Oura Ring, Google Health, and Withings.",
            )
        ],
        tags=[("topic", "health"), ("topic", "sleep"), ("topic", "fitness")],
        people_keys=["alicia"],
    )

    kaiser_item_id = add_item_fn(
        item_id="demo_health_clinical",
        source_id=source_id,
        canonical_path=str(kaiser_path),
        title="Pacific Medical Clinical Summary & Lab History (C-CDA)",
        extension=".xml",
        mime_type="application/xml",
        domain="Health",
        content_type="health",
        source_platform="kaiser",
        primary_date="2026-09-14",
        primary_date_type="document_date",
        word_count=960,
        chunks=[
            (
                "Clinical Summary",
                "Longitudinal annual physical exams, lipid panels, metabolic panels, Vitamin D & Ferritin labs, "
                "immunizations, physical therapy visits with Dr. Rachel Nguyen at Pacific Medical Seattle.",
            )
        ],
        tags=[("topic", "health"), ("topic", "labs"), ("topic", "medical")],
        people_keys=["alicia", "dr_nguyen"],
    )

    rng = random.Random(860514)
    daily_rows: list[tuple[Any, ...]] = []

    # Seed dense daily metrics for 2021–2026 (every day in 2025-2026 + 3 days/week in 2021-2024 + signature dates)
    start_d = datetime.date(2021, 1, 1)
    end_d = datetime.date(2026, 12, 20)
    cur = start_d
    day_idx = 0
    while cur <= end_d:
        include = (cur.year >= 2025) or (day_idx % 3 == 0)
        if include:
            progress = (cur - start_d).days / max(1, (end_d - start_d).days)
            seasonal = math.sin((cur.timetuple().tm_yday / 365.0) * 2 * math.pi)
            steps = int(max(3200, 8600 + seasonal * 1800 + progress * 1100 + rng.gauss(0, 1750)))
            rhr = round(59.5 - progress * 4.5 + rng.gauss(0, 1.8), 1)
            hrv = round(48.0 + progress * 14.0 + rng.gauss(0, 6.5), 1)
            sleep_min = round(430 + progress * 22 + rng.gauss(0, 32), 1)
            sleep_deep = round(sleep_min * rng.uniform(0.16, 0.23), 1)
            sleep_rem = round(sleep_min * rng.uniform(0.20, 0.26), 1)
            sleep_light = round(max(120, sleep_min - sleep_deep - sleep_rem), 1)
            sleep_score = round(min(97, max(58, 76 + progress * 7 + rng.gauss(0, 6))), 1)
            readiness = round(min(98, max(60, 78 + progress * 6 + rng.gauss(0, 6))), 1)
            vo2 = round(39.5 + progress * 5.2 + rng.gauss(0, 0.4), 1)
            # Slight weight dip after 2022 pregnancy recovery, stabilizing healthy
            wt_kg = round(64.5 - progress * 2.4 + (2.5 if cur.year == 2022 and cur.month <= 6 else 0.0) + rng.gauss(0, 0.35), 2)
            bf_pct = round(25.2 - progress * 2.3 + rng.gauss(0, 0.3), 1)
            bmi = round(wt_kg / (1.68 ** 2), 1)
            dstr = cur.isoformat()
            daily_rows.append((
                oura_item_id, dstr, cur.year, cur.month, "oura",
                steps, round(steps * 0.74, 1), round(rng.uniform(4, 18), 1),
                round(rng.uniform(90, 180), 1), round(rng.uniform(20, 55), 1), round(rng.uniform(5, 28), 1),
                round(1920 + steps * 0.045, 1), round(320 + steps * 0.045, 1),
                rhr, round(rhr - 5, 1), round(rhr + 12, 1), round(128 + rng.uniform(0, 38), 1),
                hrv, round(rng.uniform(97.2, 99.1), 1), round(rng.uniform(13.2, 15.1), 1),
                round(rng.gauss(0.0, 0.18), 2), vo2, readiness,
                sleep_score, sleep_min, sleep_deep, sleep_rem, sleep_light, round(rng.uniform(18, 42), 1),
                round(rng.uniform(86, 95), 1), f"{dstr}T22:45:00", f"{dstr}T06:30:00",
                wt_kg if day_idx % 4 == 0 else None,
                bf_pct if day_idx % 4 == 0 else None,
                round(70.5 + progress * 1.8, 1) if day_idx % 4 == 0 else None,
                54.2 if day_idx % 4 == 0 else None,
                4.1 if day_idx % 4 == 0 else None,
                bmi if day_idx % 4 == 0 else None,
                round(rng.uniform(0.85, 1.25), 2), "{}",
            ))
        cur += datetime.timedelta(days=1)
        day_idx += 1

    # Also add signature 2016-07-16 Bainbridge Island ferry day biometrics!
    daily_rows.append((
        oura_item_id, "2016-07-16", 2016, 7, "google_health",
        12480, 9420.0, 14.0, 145.0, 48.0, 16.0, 2380.0, 620.0,
        58.0, 52.0, 74.0, 136.0, 56.0, 98.4, 14.0, 0.0, 41.2, 86.0,
        84.0, 465.0, 92.0, 108.0, 265.0, 22.0, 93.0, "2016-07-16T22:50:00", "2016-07-17T06:55:00",
        62.8, 24.1, 71.4, 54.8, 4.1, 22.3, 1.05, "{}",
    ))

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
        daily_rows,
    )

    # Workouts (~140 across 2021–2026)
    wk_rows: list[tuple[Any, ...]] = []
    activities = [
        ("Running", 2400, 6800, 440, 152, 174, 85),
        ("Hiking", 6200, 9600, 610, 128, 156, 420),
        ("Cycling", 3600, 18500, 520, 138, 164, 210),
        ("Yoga", 2700, 0, 180, 98, 118, 0),
        ("Strength Training", 2800, 0, 270, 114, 142, 0),
        ("Kayaking", 4200, 5800, 360, 118, 138, 0),
    ]
    # Signature Olympic National Park hike
    wk_rows.append((
        oura_item_id, "2023-07-22", "2023-07-22T08:15:00", "2023-07-22T11:40:00",
        "Hiking", 12300.0, 11240.0, 890.0, 15420, 136.0, 166.0, 640.0, 84.0, "google_health",
        json.dumps({"route": "Hurricane Ridge Trail, Olympic National Park"}),
    ))
    for yr in range(2021, 2027):
        for idx in range(24):
            mo = (idx % 12) + 1
            if yr == 2026 and mo > 11:
                continue
            day = min(28, 3 + (idx * 5) % 24)
            act, dur, dist, cal, hr, peak, elev = activities[(yr + idx) % len(activities)]
            dstr = f"{yr}-{mo:02d}-{day:02d}"
            wk_rows.append((
                oura_item_id, dstr, f"{dstr}T07:15:00", f"{dstr}T08:15:00",
                act, round(dur * rng.uniform(0.8, 1.3), 0),
                round(dist * rng.uniform(0.8, 1.25), 0) if dist else None,
                round(cal * rng.uniform(0.85, 1.2), 0),
                int(dist / 0.85) if dist and act in ("Running", "Hiking") else None,
                round(hr + rng.gauss(0, 5), 1), round(peak + rng.gauss(0, 5), 1),
                round(elev * rng.uniform(0.7, 1.3), 0) if elev else None,
                round(rng.uniform(35, 78), 1), "oura" if idx % 2 == 0 else "google_health", "{}",
            ))
    conn.executemany(
        """
        INSERT INTO health_workouts (
            item_id, date_day, started_at, ended_at, activity_type,
            duration_sec, distance_m, calories, steps, avg_hr, peak_hr,
            elevation_gain_m, cardio_load, source_platform, metadata_json
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        wk_rows,
    )

    # Longitudinal clinical records: annual labs (2021–2026), vitals, conditions, meds, immunizations, anatomy-mapped events, 23andMe genetic reports
    clin_rows: list[tuple[Any, ...]] = []

    def add_clin(
        rtype: str, date_day: str, name: str,
        val_num: float | None = None, val_text: str = "", unit: str = "",
        ref_low: float | None = None, ref_high: float | None = None,
        flag: str = "normal", status: str = "final",
        provider: str = "Dr. Rachel Nguyen, MD", institution: str = "Pacific Medical Seattle",
        platform: str = "kaiser",
    ) -> None:
        yr = int(date_day[:4]) if len(date_day) >= 4 and date_day[:4].isdigit() else 0
        dedupe = f"{rtype}|{date_day}|{name.lower()}"
        clin_rows.append((
            kaiser_item_id, rtype, f"{date_day}T09:30:00" if date_day else "", date_day, yr,
            "LOINC" if rtype == "lab" else "SNOMED", "", name,
            val_num, val_text or (str(val_num) if val_num is not None else ""),
            unit, ref_low, ref_high, flag, status, provider, institution, platform, dedupe, "{}",
        ))

    # Annual Lab Trends (showing steady positive improvements from 2021 -> 2026!)
    lab_series = [
        ("LDL Cholesterol", "mg/dL", 0, 100, [(2021, 118, "high"), (2022, 112, "high"), (2023, 104, "high"), (2024, 96, "normal"), (2025, 91, "normal"), (2026, 86, "normal")]),
        ("HDL Cholesterol", "mg/dL", 50, 100, [(2021, 56, "normal"), (2022, 58, "normal"), (2023, 62, "normal"), (2024, 65, "normal"), (2025, 68, "normal"), (2026, 71, "normal")]),
        ("Total Cholesterol", "mg/dL", 125, 200, [(2021, 194, "normal"), (2022, 189, "normal"), (2023, 184, "normal"), (2024, 178, "normal"), (2025, 174, "normal"), (2026, 171, "normal")]),
        ("Triglycerides", "mg/dL", 0, 150, [(2021, 102, "normal"), (2022, 95, "normal"), (2023, 88, "normal"), (2024, 82, "normal"), (2025, 76, "normal"), (2026, 72, "normal")]),
        ("Hemoglobin A1c", "%", 4.0, 5.6, [(2021, 5.4, "normal"), (2022, 5.3, "normal"), (2023, 5.3, "normal"), (2024, 5.2, "normal"), (2025, 5.1, "normal"), (2026, 5.1, "normal")]),
        ("Glucose, Fasting", "mg/dL", 70, 99, [(2021, 93, "normal"), (2022, 91, "normal"), (2023, 89, "normal"), (2024, 88, "normal"), (2025, 86, "normal"), (2026, 85, "normal")]),
        ("Vitamin D, 25-Hydroxy", "ng/mL", 30, 100, [(2021, 24, "low"), (2022, 28, "low"), (2023, 38, "normal"), (2024, 44, "normal"), (2025, 48, "normal"), (2026, 51, "normal")]),
        ("TSH", "mIU/L", 0.4, 4.5, [(2021, 2.1, "normal"), (2022, 1.9, "normal"), (2023, 2.0, "normal"), (2024, 1.8, "normal"), (2025, 1.9, "normal"), (2026, 1.7, "normal")]),
        ("Ferritin", "ng/mL", 15, 150, [(2021, 34, "normal"), (2022, 29, "normal"), (2023, 42, "normal"), (2024, 49, "normal"), (2025, 54, "normal"), (2026, 58, "normal")]),
    ]
    for lname, unit, rlo, rhi, pts in lab_series:
        for yr, val, flg in pts:
            add_clin("lab", f"{yr}-09-14", lname, val, str(val), unit, rlo, rhi, flg)

    # Vitals & Encounters
    for yr, sys_bp, dia_bp in [(2021, 118, 76), (2022, 116, 74), (2023, 114, 72), (2024, 112, 72), (2025, 110, 70), (2026, 110, 70)]:
        add_clin("vital", f"{yr}-09-14", "Blood Pressure Systolic", sys_bp, f"{sys_bp}/{dia_bp}", "mmHg", 90, 120)
        add_clin("encounter", f"{yr}-09-14", f"{yr} Annual Preventive Physical Exam", None, "Routine wellness exam — labs reviewed, active lifestyle.", "")

    # Anatomy-mapped orthopedic / sinus clinical events so the Interactive Body Map lights up cleanly!
    add_clin("condition", "2020-04-12", "Seasonal Allergic Sinus Congestion", None, "Mild spring pollen allergy", "", status="active")
    add_clin("condition", "2022-08-19", "Left Foot Metatarsalgia (Trail Running)", None, "Resolved with wider trail shoes & custom insoles", "", status="resolved", provider="Dr. Kevin Brooks, DPM")
    add_clin("condition", "2024-02-11", "Right Lateral Epicondylitis (Climbing Overuse)", None, "Resolved after 6 weeks eccentric PT", "", status="resolved", provider="Seattle Sports PT")
    add_clin("condition", "2025-05-08", "Left Shoulder Impingement — Physical Therapy", None, "Mobility program — pain-free range restored", "", status="resolved", provider="Seattle Sports PT")

    # Medications, Allergies, Immunizations
    add_clin("medication", "2023-09-15", "Vitamin D3 2000 IU Daily", None, "1 softgel daily with breakfast (PNW winter support)", "", status="active")
    add_clin("medication", "2024-04-01", "Cetirizine 10 mg (PRN)", None, "As needed during spring tree pollen season", "", status="active")
    add_clin("allergy", "2018-05-10", "Tree Pollen (Birch / Alder)", None, "Mild seasonal rhinitis", "", status="active")
    add_clin("immunization", "2024-10-18", "Influenza Vaccine (Quadrivalent)", None, "Completed", "")
    add_clin("immunization", "2025-10-14", "Influenza Vaccine (Quadrivalent)", None, "Completed", "")
    add_clin("immunization", "2023-10-09", "COVID-19 mRNA Booster", None, "Completed", "")
    add_clin("immunization", "2021-09-14", "Tdap Booster", None, "Completed", "")

    # 23andMe Genetic Health Reports
    add_clin("genetic_report", "2023-02-18", "BRCA1/BRCA2 (Selected Variants)", None, "Variant Not Detected", "", flag="not_detected", platform="23andme", provider="23andMe Health", institution="23andMe")
    add_clin("genetic_report", "2023-02-18", "Late-Onset Alzheimer's Disease (APOE)", None, "Variant Not Detected (e3/e3)", "", flag="not_detected", platform="23andme", provider="23andMe Health", institution="23andMe")
    add_clin("genetic_report", "2023-02-18", "Hereditary Hemochromatosis (HFE)", None, "Variant Not Detected", "", flag="not_detected", platform="23andme", provider="23andMe Health", institution="23andMe")
    add_clin("genetic_report", "2023-02-18", "Lactose Intolerance Trait", None, "Likely Tolerant", "", flag="normal", platform="23andme", provider="23andMe Health", institution="23andMe")

    conn.executemany(
        """
        INSERT INTO health_clinical_records (
            item_id, record_type, recorded_at, date_day, year,
            code_system, code, name, value_num, value_text, unit,
            ref_low, ref_high, abnormal_flag, status, provider,
            institution, source_platform, dedupe_key, metadata_json
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        clin_rows,
    )
