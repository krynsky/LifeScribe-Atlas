# LifeScribe Atlas — User Guide

Welcome to **LifeScribe Atlas** — your local-first, private personal digital life archive and analytics platform. This guide covers everything you need to prepare and import your data safely, keep living exports up to date without duplication, and navigate every page and feature across **Insights** and **Workspace**.

> **Tip:** This guide is loaded directly from `docs/USER_GUIDE.md`. Any edits you save to that file appear immediately when you refresh the in-app **User Guide** page.

---

## 1. Getting Started & First-Run Setup

### What LifeScribe Atlas Does
LifeScribe Atlas indexes your personal files, service exports, chats, emails, calls, photos, location history, genealogy trees, financial ledgers, and health records into a single local SQLite database (`archive.sqlite3`) **without copying your original files or sending your data to the cloud**.

- **Zero-AI Core:** Full-text search (FTS5), people/tag graphs, timelines, maps, financial/health dashboards, and classification rules work 100% locally with no LLM configured.
- **Optional AI & Local MCP:** Connect local models (Ollama, LM Studio, llama.cpp), opt-in cloud LLM providers, or external AI agents via `python run.py --mcp`.

### System Requirements
- **Operating Systems:** Windows 10/11 (64-bit), macOS 13+ (Apple Silicon or Intel), or modern 64-bit Linux (Ubuntu 22.04+, Debian 12+, Fedora, etc., or headless Docker).
- **Browser:** Any modern browser with WebGL support (Chrome, Edge, Firefox, Safari) for the interactive **Map** and **Family Roots** views.
- **Hardware:**
  - **Core App (Zero-AI):** 4 GB RAM minimum (8 GB recommended for large archives), ~500 MB for the app, plus `data_dir` space (typically 1–5% of your archive size since originals stay in place). No GPU required.
  - **Optional Local AI & Enrichment (`fastembed`, `faster-whisper`, OCR, or local LLMs):** 8–16 GB+ RAM and 1–5+ GB extra disk space for cached models; GPU optional.
- **Prerequisites:** **Pinokio** (bundles everything), **Local** (Python 3.12+, `uv`, Node.js 20+), or **Docker** (Docker Engine + Compose; includes `exiftool`, `tesseract-ocr`, and `ffmpeg` pre-installed).

### Launching the App
- **Windows (Local):** Run `.\scripts\start.ps1` (or `uv run python run.py`). The app opens at `http://127.0.0.1:8749`.
- **macOS / Linux (Local):** Run `./scripts/start.sh`.
- **Pinokio (1-Click):** Install from the repository URL inside Pinokio and click **Start** to launch on an automatic loopback port.
- **Docker / Self-Hosted LAN:** Set `LIFESCRIBE_LAN_TOKEN` (minimum 12 characters) in `docker-compose.yml` and run `docker compose up -d`. When opening the app over your LAN, sign in with your LAN token.

### Confirming Your Storage Directory (`data_dir`)
On first launch, LifeScribe Atlas asks you to confirm a **Data Directory** (`data_dir`). All generated application state lives in this single folder:
- `archive.sqlite3` — Main structured database, FTS5 search index, and vector embeddings
- `thumbnails/` — Cached image thumbnails and offline genealogy portraits
- `uploads/` — Files added via browser drag-and-drop (only for managed uploads)
- `models/`, `exports/`, `logs/` — Local model cache, Obsidian exports, and runtime logs

Your original archive files stay untouched wherever they already live on disk. You can switch or migrate `data_dir` later with checksum verification in **Settings → Storage**.

### Configuring Your Primary User Profile
Before importing genealogy trees, chats, or contacts, set up your profile in **Settings → Profile**:
- Enter your **preferred first and last name** (e.g., `Mark Krynsky`) so it displays cleanly across the app.
- Add your known **aliases, email addresses, phone numbers, and social handles** so Atlas recognizes which messages, emails, and posts belong to `"Me"`.
- Link or match your profile to your node in your family tree so Atlas can compute exact kinship labels (`Spouse`, `Father`, `Mother`, `Brother`, `Grandparent`, etc.) automatically.

---

## 2. Preparing Your Archive (Naming, Deduplication & Cleanup)

A consistent naming convention keeps your raw archive clean on disk, sorts chronologically, and stays readable outside of LifeScribe Atlas.

### Recommended Naming Pattern
- **Date-Range Archives (chat logs, databases, multi-year exports):**
  ```text
  <Software> - <Type> - <YYYY-MM-DD> to <YYYY-MM-DD>[ (<Note>)][.<ext>]
  ```
- **Point-in-Time Snapshots (contacts, DNA reports, current exports):**
  ```text
  <Software> - <Type> - <YYYY-MM-DD>[ (<Note>)][.<ext>]
  ```
- **Historical Year-Span Archives (genealogy trees):**
  ```text
  <Software> - <Type> - <YYYY> to <YYYY>[ (<Note>)][.<ext>]
  ```

### Standardized `<Type>` Labels
Use a small, consistent vocabulary for `<Type>`:
- `Database` — Binary client databases (e.g., ICQ `.dat`/`.idx`, Outlook `.pst`)
- `Chat Logs` — Plain-text, XML, or HTML chat log trees (e.g., Trillian, Digsby)
- `Family Tree` — Structured genealogy exports (e.g., MyHeritage `.ged`)
- `Ancestry` / `Ancestry Composition` / `Ancestry Percentages` / `Ancestry Timeline` / `DNA Painting` — DNA heritage exports (e.g., 23andMe)
- `Export` or `Google Takeout` — Official platform exports (e.g., Google Contacts, Google Voice)

### Real-World Examples
| Data Type | Before | After |
| :--- | :--- | :--- |
| ICQ 2000b (Primary) | `ICQ 11-25-02` | `ICQ - Database - 1997-07-10 to 2001-11-10 (ICQ 2000b)` |
| ICQ 2000b (Work PC) | `Work ICQ` | `ICQ - Database - 1997-07-10 to 2001-04-07 (Work PC, ICQ 2000b)` |
| ICQ 98a (Separate PC) | `ICQ-04-06-00` | `ICQ - Database - 1998-01-17 to 1999-06-13 (ICQ 98a)` |
| Trillian Logs | `Trillian` | `Trillian - Chat Logs - 2003-05-12 to 2007-09-29` |
| Digsby Logs | `Digsby Logs` | `Digsby - Chat Logs - 2009-12-16 to 2012-09-23` |
| Google Contacts | `Google_Contacts_12-18-26.csv` | `Google Contacts - Export - 2026-12-18.csv` |
| MyHeritage Tree | `MyHeritage-Export-12-18-26.ged` | `MyHeritage - Family Tree - 1785 to 2022.ged` |
| 23andMe Reports | `23andme\23andMe_percentages.pdf` | `23andMe - Ancestry - 2026-12-18\23andMe - Ancestry Percentages - 2026-12-18.pdf` |

### Critical Rules When Naming & Renaming
1. **Rename top-level archive folders and standalone export files ONLY — never internal application files.**
   - Many extractors depend on exact internal filenames or folder layouts:
     - **ICQ:** `icq_legacy` matches strict numeric stems (`2063396.dat`, `2063396msg.dat`) and pairs `.dat` with same-stem `.idx`/`.uin` files. Renaming internal files breaks extraction.
     - **Trillian:** `trillian_log` expects `.log` files inside the `logs\<PROTOCOL>\` tree.
     - **Digsby:** Encodes protocol, your account, contact handle, and date in the path (`<user>\<protocol>\<account>\<contact>\<YYYY-MM-DD>.html`).
2. **Use real content dates, not clock-glitch outliers.**
   - Old client databases occasionally contain bogus timestamps from CMOS battery resets (e.g., `1996-01-02` in ICQ databases created before ICQ launched). Name folders using the true start and end dates of your actual messages.
3. **Use `(<Note>)` sparingly for disambiguation.**
   - Reserve parenthetical notes for distinguishing parallel archives of the same software (e.g., `(ICQ 98a)`, `(Work PC, ICQ 2000b)`).

### Duplicate File & Overlap Detection (Before Importing)
Not all overlapping archives are duplicates. Always distinguish between **strict subsets**, **divergent branches**, and **cache bloat** before deleting anything:

1. **Strict Subsets vs. Divergent Branches:**
   - **Strict Subset (Safe to Delete):** An earlier incremental backup whose messages and contacts are 100% contained inside a newer snapshot (e.g., `ICQ_06-15-01` having 0 unique messages compared to `ICQ 11-25-02`).
   - **Divergent Branch (MUST Keep):** An archive that overlaps heavily with another snapshot because it started from the same database, **but diverged on a second computer** (e.g., a work-PC ICQ install with unique work messages, or a delta SMS XML containing unique MMS messages missing from the main backup).
   - **Rule of Thumb:** Never delete an older snapshot based on folder size or date range alone — verify message/record-level overlap first.
2. **Removing Cache & Export Bloat Before Importing:**
   - **Empty temp files:** e.g., `2063396tmp.dat` / `.idx` with 0 messages.
   - **Offline plugin caches:** e.g., Trillian's `instantlookup\wiki.dat` (8+ MB offline Wikipedia cache).
   - **Cached avatar directories:** e.g., Trillian's `buddyicons\` (hundreds of tiny, heavily duplicated contact avatars that would otherwise be indexed as photos).
   - **Duplicate format copies:** e.g., `.png` screenshots of `.pdf` reports you already have, or exporting both `.csv` and `.vcf` when `.csv` already captures all structured fields.
3. **Choosing a Single Source of Truth:**
   - When you have multiple exports of the same underlying dataset (e.g., MyHeritage `.ged`, Geni `.ged`, older `export-BloodTree.ged`, and 23andMe's predicted `family_tree.json`), **import only the single richest, most accurate source** into LifeScribe's structured graph. Keep older/secondary exports unimported on disk (or outside the registered source folder) for reference.

---

## 3. Importing Data & Managing Sources

Open **Workspace → Import** (`/sources`) to register folders or individual files for indexing.

### Reference-in-Place Model
LifeScribe Atlas indexes your files **in place** without copying your original archive. Your folder structure on disk remains your master archive, while LifeScribe stores extracted text, metadata, thumbnails, and relationship graphs in `archive.sqlite3`.

- **Browser Drag-and-Drop Uploads** are also available on the Import page for one-off files; these are stored in `<data_dir>/uploads/` as managed uploads.

### Supported Data Sources & Extractors
LifeScribe Atlas currently includes **43 dedicated extractors** (plus 1 fallback inventory recorder) supporting **61 directly indexed file extensions**, **6 audio formats** (metadata inventory + optional Whisper transcription), and **15 legacy binary formats** with built-in conversion guidance. Unzip downloaded archive bundles into a folder and register it on the **Import** page — Atlas detects each format automatically:

| Category | Extractors | Supported Data Sources / Formats |
| :--- | ---: | :--- |
| **Health & Clinical** | 9 | Google Health Takeout, FHIR JSON, Google Health Coach Chat, Oura, Withings, Wyze Scale, C-CDA Medical Records (XML), 23andMe Health, Clinical PDFs |
| **Finance** | 5 | Quicken (`.qif`), Mint CSV, Simplifi CSV, Charles Schwab CSV, Vanguard CSV |
| **Career & Earnings** | 3 | LinkedIn Data Export (`.zip` / `Positions.csv`), SSA Earnings Record (`.xlsx` / `.csv`), Resume / CV (`.docx`) |
| **Messaging, Email & Calls** | 7 | Outlook `.pst`, Outlook `.msg`, Google Voice (SMS, calls & voicemail MP3s), SMS Backup & Restore XML, OPML / generic SMS XML, Trillian chat logs, Legacy ICQ logs |
| **Social Media, Blogs & Web** | 6 | Instagram & Threads exports (with cross-post dedup), Facebook exports, Twitter/X archives, WordPress Markdown Archive Kit vaults, WordPress WXR XML, Netscape / Firefox / Delicious bookmarks HTML |
| **Photos, Video & Transcripts** | 3 | Photos (EXIF, GPS, XMP, MWG-RS face tags), Videos (QuickTime/EXIF metadata), Transcripts (`.srt`, `.vtt`, `.txt` sidecars) |
| **Location & Maps** | 3 | Google Timeline / Location History JSON, KML location files, GPX GPS tracks & waypoints (`.gpx`) |
| **Documents, Calendars & Diagrams** | 4 | Text & Office (`.txt`, `.md`, `.csv`, `.tsv`, `.json`, `.xml`, `.html`, `.url`, `.pdf`, `.docx`, `.xlsx`, `.xls`, `.pptx`, `.eml`), ICS Calendars (`.ics`, `.ical`), Microsoft Visio (`.vsdx`), Balsamiq (`.bmpr`) |
| **Contacts & Genealogy** | 3 | GEDCOM (`.ged`) family trees (+ 23andMe Ancestry), Google Contacts CSV, vCard (`.vcf`) |

*(Legacy binaries such as `.qdf`, `.qdt`, `.doc`, `.ppt`, `.mdb`, `.accdb`, `.wpd`, `.pub`, `.qxd`, and `.snag` are never silently skipped — they are cataloged in **Data Audit** with conversion guidance.)*

### Folder Sources vs. Single-File Sources
- **Use a Consolidated Folder Source** when every file/subfolder inside is clean and meant to be indexed (e.g., `D:\My Data\Archive\Messengers`, `D:\My Data\Archive\Contacts`, `D:\My Data\Archive\Genealogy\23andMe - Ancestry - 2026-12-18`).
- **Use a Single-File Source** when a folder contains legacy or unready files you do **not** want indexed yet (e.g., registering only `MyHeritage - Family Tree - 1785 to 2022.ged` inside `D:\My Data\Archive\Genealogy\`).
- **Overlap Protection:** LifeScribe automatically checks for overlaps and blocks registering a parent folder if a child folder is already registered (and vice versa) to prevent double-indexing.

### Source Configuration Options
When registering or editing a source, you can preview its file counts, extensions, and proposed mappings before scanning:
- **Default Life Domain & Folder-to-Domain Map:** Assign a default top-level Life Domain (e.g., `Finance`, `Health`, `Family`, `Work`) to the source or map specific subfolders to different domains automatically at import time.
- **Default Tags:** Leave blank when extractors already tag items automatically; use only when you want every item in a folder to carry a specific custom tag.
- **Tag Import Policy:** Control how extracted tags from a source are handled (`auto_clean`, `stage_review`, `known_only`, or `ignore_all`).
- **Live File Monitoring (`watch_enabled`):** Automatically detects modified files (re-scans), moved files (relinks via content hash / device+inode), and deleted files.
- **Delete Policy:**
  - `auto_delete` (default): Removes index entries when source files are deleted on disk (protected by the configurable **Mass-Delete Guard** and offline-drive detection so an unplugged external drive never wipes your history).
  - `keep_missing`: Keeps metadata and notes in the index marked as `missing` even if the file is removed from disk.

### Safely Renaming or Reorganizing Already-Imported Folders
Because LifeScribe stores each source's `root_path` and runs a live file watcher:
- **Do NOT rename a registered source's root folder on disk while it is still registered in LifeScribe.** LifeScribe's offline-root safeguard will mark its items `offline` rather than auto-deleting them, leaving the source broken.
- **Safe 3-Step Reorganization Workflow:**
  1. **Remove the old source(s) in LifeScribe first** (after checking whether any items have manual notes or domain overrides you want to keep). This cleanly removes old FTS/index entries and tells the live watcher to release those paths.
  2. **Clean up, deduplicate, and rename folders/files on disk.**
  3. **Register the new consolidated folder (or single-file) source** in LifeScribe and run a full scan.

---

## 4. Updating, Overwriting & Re-Importing Without Duplication

### Source-of-Truth Philosophy: Update Upstream, Synthesize in Atlas
LifeScribe Atlas is designed as a **read-and-synthesize layer** over your real archive files — not a siloed database that forks your data:
- **Fix factual records in their upstream source first:** When a birth/death date is missing in your Family Tree, a contact's birthday or phone number changes, or a financial/health export is updated, edit it in the upstream platform (e.g., **MyHeritage**, **Google Contacts**) and refresh the exported file on disk. This keeps your raw archive portable and prevents "split brain" between Atlas and your source services.
- **Use in-app curation for cross-source glue:** Reserve in-app edits for metadata that no single upstream platform owns — such as linking a GEDCOM relative to a canonical Person in your People Directory, merging duplicate contacts across email/SMS/photos, assigning Life Domains & Tags, or adding personal `user_notes`.
- **Automatic multi-source enrichment:** When multiple imported sources describe the same person, Atlas stitches them together automatically using clear source priority — without requiring manual re-entry. For example, on the **Family** page (Tree cards, Life Facts, and Milestones), Atlas uses your **MyHeritage GEDCOM** first and automatically falls back to a linked person's `birth_date` / `birth_place` from **Google Contacts** whenever the GEDCOM entry has no date.

### How to Re-Import Updated Exports (Living Datasets)
For living services you edit over time (such as **MyHeritage**, **Google Contacts**, or **Google Timeline**):
- **Option A — Replace in Place (Recommended):** Overwrite the existing file at the exact same path (e.g., replace `MyHeritage - Family Tree - 1785 to 2022.ged`). LifeScribe's live watcher (or a manual **Scan**) detects the updated file and performs an idempotent `UPSERT` — updating all pages (`Family`, `Map`, `Timeline`, `People`, `Chat`) automatically while preserving your manual links and edits.
- **Option B — New Dated Filename:** If you prefer a new date in the filename (e.g., `Google Contacts - Export - 2027-06-01.csv`), **remove the old file** (or remove the old single-file source) before adding the new one so you don't index two competing snapshots side by side.

### Non-Destructive People Enrichment Rules
When importing structured identity sources (**Google Contacts CSV** or **GEDCOM `.ged`**), LifeScribe follows strict safety rules to avoid data corruption and bad assumptions:
1. **Never Auto-Merges Distinct Named People:**
   - Shared phone numbers (such as a family landline shared between two relatives) or shared emails **never** trigger an automatic merge.
   - Instead, LifeScribe keeps both people separate and surfaces the match in **People → Possible Duplicates** (with a clear reason and a *"verify not a shared household/work line"* warning on phone matches) so you can manually **Merge** or **Dismiss**.
2. **Never Overwrites Manual Edits:**
   - Blank fields (`birth_date`, `birth_place`, `legal_name`, `preferred_name`, `relationship`) are filled automatically; non-empty fields are preserved.
   - **Two safe, strictly-more-specific upgrades are allowed:**
     - Upgrading a yearless birthday (`--10-31`) to a full date (`2001-10-18`) when the month and day match exactly.
     - Upgrading a generic `"family"` relationship (from a Google Contacts label) to an exact immediate kinship (`spouse`, `parent`, `child`, `sibling`) mathematically derived from a GEDCOM family tree.
3. **Idempotent Enrichment Notes:**
   - Structured note blocks (`[Google Contacts]` and `[Genealogy]`) are only appended once — rescanning never creates duplicate note text.
4. **Manual Merges Preserve Genealogy Links:**
   - Merging duplicate people (e.g., `Phillip Smith` → `Philip Smith`) automatically repoints all items, aliases, and `genealogy_individuals` links to the surviving person.

### Preserving Manual Work on Rescans
Whenever a source is rescanned or re-extracted, LifeScribe **never overwrites**:
- Manual Life Domain assignments (`domain_source = 'manual'`)
- Manual tags, manual dates, or manual locations
- Personal `user_notes`
- Existing photo OCR chunks

### Re-Import Caveats to Know
- **Deleting People in MyHeritage:** Rescanning an updated `.ged` file adds new relatives and updates existing ones, but does not automatically prune a person you deleted in MyHeritage. If you delete people from your tree, remove and re-add the GEDCOM source to rebuild the tree cleanly.
- **Expiring Remote Media Links:** MyHeritage GEDCOM exports include signed CDN portrait URLs that expire ~7 days after export. LifeScribe caches portrait avatars locally offline in `<data_dir>\thumbnails\genealogy\` — after adding new relatives with photos in MyHeritage, trigger portrait caching before the links expire.

---

## 5. Data-Type Import Playbooks

### A. Legacy Messengers (`ICQ`, `Trillian`, `Digsby`)
- **Structure:** Keep all messenger folders under one consolidated `Messengers` source (e.g., `D:\My Data\Archive\Messengers`).
- **ICQ (`icq_legacy`):** Keep `.dat`, `.idx`, `.uin`, and `.msg` files together with their original numeric filenames intact. Flatten unnecessary wrapper folders (e.g., `Work ICQ\2000b\*` → `Work ICQ\*`). Delete verified 100% subset snapshots and empty `*tmp.dat/.idx` files.
- **Trillian (`trillian_log`):** Keep `logs\<PROTOCOL>\*.log` intact. Remove `instantlookup\wiki.dat` and `buddyicons\` before importing if you don't want offline wiki caches or hundreds of duplicate avatars indexed.
- **Digsby (`text_office`):** Keep the `<user>\<protocol>\<account>\<contact>\<YYYY-MM-DD>.html` tree intact.

### B. SMS, MMS/RCS, Call Logs & Google Voice
- **SMS Backup & Restore XML (`sms_backup`):**
  - Streams multi-gigabyte XML backups (even 10+ GB files with embedded MMS/RCS media) in constant memory without copying base64 blobs into SQLite; media attachments appear as lightweight inline placeholders (e.g., `[Photo: menu.jpg, 1.4 MB]`).
  - Automatically merges 1:1 SMS and MMS/RCS conversations for the same contact, decodes RCS group chat titles and senders, rolls up short-code/2FA alerts into `SMS — Automated & Short Codes`, and groups call logs (`<calls>`) into yearly `Call Log — YYYY` records.
  - **Live Cloud Backup Tip:** Do **not** point a watched source directly at a live synced Google Drive `sms.xml` that rewrites daily. Instead, periodically copy the latest backup over a single local archive file and run a manual scan.
- **Google Voice Takeout (`google_voice`):**
  - Import the extracted `Google Voice` Takeout folder (`Voice\Calls\`, `Voice\Greetings\`, etc.).
  - Classifies `call_log`, `voicemail`, and `sms_log` distinctly (never grouping calls or voicemails under SMS), maps phone numbers to canonical People aliases, tags `Voice\Spam\` cleanly without creating noisy person entries, and streams paired voicemail `.mp3` recordings in-place in both **Reader** and **Item Inspector**.

### C. Email Archives (`Outlook .pst`, `.msg`, `.eml`)
- **Supported Formats:** Native Outlook `.pst` personal folders (via `libpff`), individual Outlook `.msg` files, and standard `.eml` messages.
- **What Happens on Import:** Extracts sender/recipient identities (linked to canonical People), subject lines, original sent timestamps, message bodies, and attachment lists.

### D. Social Media & Web Exports
- **Instagram & Threads (`instagram_export`):**
  - Indexes posts, reels, stories, and DMs using original post/DM timestamps rather than file `mtime`.
  - Automatically skips non-reply Threads cross-posts whose attached media SHA-256 matches a sibling Instagram post or reel to prevent duplicate entries.
- **Facebook (`social_exports`):**
  - Indexes posts, notes (deduplicated), and messages while excluding standalone comments that lack original post context.
- **Twitter / X (`twitter_export`):**
  - Indexes tweets, DMs, and attached media using original tweet/DM timestamps and applies the Twitter/X platform badge to social videos.
- **Blogs, Bookmarks & Feeds:**
  - Supports WordPress WXR `.xml` exports, Netscape/Firefox/Delicious bookmarks `.html`, `.url` shortcuts, and `.opml` feed lists.

### E. Photos, Videos, Audio & Location History
- **Photos & Videos (`media_metadata`):**
  - Indexes EXIF capture dates, camera metadata, GPS coordinates, and XMP/MWG-RS face tags (enhanced when optional `ExifTool` is installed on your system).
  - Never copies media files; generates lightweight thumbnails in `<data_dir>/thumbnails/`.
- **Audio & Transcripts:**
  - Streams `.mp3`, `.wav`, `.m4a`, etc. directly from disk and pairs `.srt`, `.vtt`, or `.txt` transcript sidecars automatically.
  - Optional local Whisper transcription and Tesseract OCR can be run from **Settings → Enrichment**.
- **Location History (`geo`):**
  - Supports **Google Timeline / Location History JSON** (including Semantic Location History and modern Records/Timeline exports) and **KML** files.
  - Offline geocoding resolves cities, regions, and countries locally without calling any external geocoding API.

### F. Contacts (`Google Contacts` & `vCard`)
- **Format:** Export as **Google CSV** (`.csv`). You do not need a redundant `.vcf` export alongside it (though standalone `.vcf` files are also supported).
- **What Happens on Import (`google_contacts`):** Indexes searchable contact cards, attaches secondary `email`/`phone`/`alias` identities to matched people, fills blank birthdays/relationships/notes, and upgrades email-only or phone-only placeholders to real names — without auto-merging distinct named people.

### G. Genealogy (`MyHeritage` / `GEDCOM .ged`)
- **Format:** Import a single authoritative `.ged` file (use a single-file source if other legacy files live in the same folder).
- **What Happens on Import (`gedcom`):**
  - Populates the structured family graph (`genealogy_individuals`, `genealogy_families`) with multi-marriage support, birth/death dates & places, marriages, residences, occupations, and unescaped emails (`@@` → `@`).
  - Computes exact kinship labels from your Primary User profile (`Self`, `Spouse`, `Father`, `Mother`, `Stepmother`, `Son`, `Daughter`, `Brother`, `Half-Brother`, `Niece`, `Nephew`, `Cousin`, `Grandparents`, `Great-Grandparents`, etc.).
  - Enriches matched living/archive relatives in **People** while keeping unlinked historical ancestors cleanly in the **Family** tree without cluttering your active People Directory.
  - Feeds **Family Tree**, **Family Roots**, **Family Milestones**, and **AI Chat** automatically.

### H. DNA & Heritage (`23andMe`)
- **What to Import:** Ancestry Composition `.csv`, Ancestry Percentages `.pdf`, Ancestry Timeline `.pdf`, and DNA Painting `.pdf` in a dedicated folder (e.g., `23andMe - Ancestry - 2026-12-18`).
- **What to Skip:** Skip screenshot `.png` duplicates of PDFs, and **do not import** `23andme_family_tree_*.json` into your Family Tree (it is mostly anonymous DNA-predicted placeholder nodes and can contain date/relationship errors that conflict with your verified GEDCOM tree).
- **Where It Appears:** Powers **Family → DNA & Heritage** (stacked ancestry bar, generation timeline, interactive 23-chromosome painting, and links to original PDFs) and enriches **Health → Genetics** and **AI Chat** context.

### I. Financial Archives
- **Supported Formats:** Quicken `.qif`, Mint `.csv`, Simplifi `.csv`, Charles Schwab `.csv`, and Vanguard `.csv`.
- **Legacy Quicken Files:** Binary `.qdf` / `.qdt` files cannot be parsed directly; export them to `.qif` from Quicken and import the `.qif` file. (Unsupported legacy files are flagged with conversion guidance in **Workspace → Data Audit**.)
- **Where It Appears:** Powers the **Finance** hub across Overview, Spending & Cash Flow, Investing Journey, and Ledger Explorer.

### J. Health & Clinical Records
- **Supported Formats:** Google Health Takeout, FHIR `.json`, C-CDA `.xml` medical records, Clinical lab/visit `.pdf` reports, Google Health Coach chat logs, Oura, Withings, Wyze Scale, and 23andMe Health exports.
- **Where It Appears:** Powers the **Health** hub across Overview (including interactive anatomy & surgical history), Workouts, Labs, and Genetics.

### K. Documents & Office Files
- **Supported Formats:** `.txt`, `.md`, `.csv`, `.tsv`, `.json`, `.xml`, `.html`, `.pdf`, `.docx`, `.xlsx`, `.xls`, `.pptx`, Visio `.vsdx`, and Balsamiq `.bmpr`.
- **Scanned PDFs:** Text-layer PDFs are extracted immediately at import; image-only scanned PDFs can be processed via optional local OCR in **Settings → Enrichment**.

---

## 6. Navigating Insights (Exploring Your Life Atlas)

The **Insights** section of the sidebar brings all your indexed data together for visual exploration, reading, and analysis.

### On-Page Inspection Everywhere
Across every page in LifeScribe Atlas (Dashboard, Timeline, Map, Domains, Reader, Family, Finance, Health, Chat), clicking **Inspect** or **Details** on an item or group keeps you right where you are and opens a slide-out drawer:
- **Item Inspector Drawer:** View full metadata, source file path, dates, locations, canonical people, tags, Life Domain (editable manually), personal `user_notes`, inline audio player (if applicable), and raw text preview.
- **Filtered Items Drawer:** Inspect all items belonging to a chart bar, map cluster, domain, or tag without losing your current view.

### Dashboard (`/dashboard`)
Your high-level overview of the entire archive:
- **Unified Search / Ask Atlas Command Bar:** Search your archive directly from the hero banner or switch to **Ask Atlas** to launch an AI Chat query immediately.
- **Archive Totals & Activity Across Years:** Stacked yearly breakdown across Documents & Office, Social/Blogs/Bookmarks, Emails/Chats/SMS, Photos/Videos/Timeline, Transcripts, and Other.
- **Interactive Travel Map Preview & Life Pillars:** Preview your geographic footprint right on the Dashboard and jump into Finance, Health, Family, or the full Travel Map.
- **Top Life Domains, Top People & Top Tags:** Top People (canonical rolled-up identities) and Top Tags (cleanly excluding people names/aliases) appear in separate cards — click any entry to inspect or jump straight to filtered items.
- **Workspace & Curation Pulse:** Shows pending triage items, unreviewed social handles, and indexing status at a glance.

### Timeline (`/timeline`)
Explore your life chronologically across years, months, and individual days:
- **Three View Modes:** Switch between **Chronological Feed** (by Specific Day or Date Range), **On This Day** (memories from the same month/day across every year, with Previous/Next day stepping), and **Years Overview**.
- **Activity Calendar Heatmap & Random Day:** Expand the yearly heatmap calendar to spot high-activity days, jump to busiest dates, or click **Random Day** to rediscover a moment.
- **Year in Review Panel:** Open any year for an annual digest of top content types, domains, people, and activity highlights.
- **True Event Dates & Multi-Layer Toggles:** Uses true capture/event dates rather than filesystem `mtime`, and lets you overlay **Archive Items**, **Places & Routes**, **Health & Workouts**, **Finance Transactions**, and **Family Milestones**.

### Map (`/map`)
An interactive WebGL geographic map (powered by MapLibre GL) built from photo EXIF GPS, Google Timeline / Location History, and KML exports:
- **Three Tabs:** **Explore** (interactive map), **Trips & Journeys** (auto-detected multi-day trips and getaways), and **Analytics** (**Travel Across Years** and **Geographic Breakdown** of countries, cities, and tracked days).
- **Basemap Styles & Overlays:** Switch between vector styles (`Fiord`, `Dark`, `Liberty`, `Bright`, `Positron`), Satellite imagery (Esri), and Terrain (OpenTopoMap); toggle **Flight Arcs**, **Country Shading**, and **Heatmaps**, and color pins by **Density**, **Recency**, or **Content Type**.
- **Date Scope, Local Time & Day Context:** Filter by **All Time / Years**, **Specific Day**, or **Date Range**. Point popups and the time-of-day gradient display **local time at the visited location**, with daily route playback, matching social post overlays, and daily steps/sleep context.

### Domains (`/domains`)
Browse your archive organized by flat, top-level **Life Domains** (`Family`, `Finance`, `Health`, `Work`, `Travel`, `Social`, etc.):
- **Shared Analytics Filters:** Slice by year range, domain, platform, or content type.
- **Over-Time Modes & Platform Lifelines:** Switch between **By Domain**, **By Platform**, **Platform Lifelines** (horizontal lifespan chart across Social Media, Communications, Finance, Health, and Media/Web), and **By Content Type**.
- **Top Mentions & Provenance:** Explore tabbed **Top Mentions** across **People**, **Places**, **Keywords**, **Organizations**, and **Recurring Terms**, inspect **Classification Provenance** (Platform Signature, Folder Rule, Custom Rule, Manual Lock, Auto Fallback), and compare Content Types and Top File Extensions by disk footprint.

### Reader (`/reader`)
The unified full-width archive reader and full-text search workbench:
- **Two Browse Modes:**
  - **All Items:** Search and browse across your entire archive with type filters (`Calls & Voicemails`, `Chats`, `Emails`, `Finance`, `Photos & Videos`, `Posts & Notes`, `Social Media`, `Texts`, `Unclassified / Misc`) and multi-entity pickers for domains, platforms, people, and tags.
  - **By Person:** Browse or search your canonical People list on the left; click any person to open their rich **Person Header** (aliases, date span, and activity breakdown) and view every conversation, email, photo, call, and document involving them. (Nothing is auto-selected until you pick a person.)
- **Layouts & Timeline Scrubber:** Switch between **Feed**, **Compact**, and **Grid** views, and use the **Timeline Strip** above the list to jump straight to active years or months.
- **Shared Date Scope:** Pick a **Specific Day** or **Date Range** — applies across both **All Items** and **By Person** (filtering the people list to that date range too) and automatically jumps to matching dates inside multi-day chat logs.
- **Lexical (FTS5) & Hybrid Search:** Live debounced search (`300 ms`) across chats, emails, documents, photos, people, locations, bookmarks, and notes — toggle **Hybrid** mode when local semantic embeddings are enabled. Press **Enter** to submit immediately or click **X** to clear.
- **Smart Sorting:**
  - Default browse sort is **Event Date (Newest)**.
  - Entering a search query automatically switches to **Sort: Relevance**; clearing the query restores your previous browse sort.
  - Choosing an explicit sort (e.g., **Event Date (Newest)**, **Event Date (Oldest)**, **Recently Indexed**, **Title (A–Z)**, **Largest Files**) while searching is always respected.
- **Full-Width Reading Experience:**
  - Click any readable item to enter full-width reading view with a `Back to ...` breadcrumb, **Prev / Next** item stepper, and a **Details / Inspect** button that opens the slide-out `ItemInspectorDrawer`.
  - **Chat Views:** Conversations default to **Slack** view with **IRC** and **Raw** toggles and consistent speaker color-coding across views.
  - **Audio & Voicemails:** Plays standalone audio and Google Voice voicemail `.mp3` recordings inline right from disk.

### Family (`/family`)
Your complete genealogy and heritage hub with six sub-views:
- **Overview:** Family Archive Activity Across Years, key genealogy counts, and quick curation & AI exploration shortcuts.
- **Family Tree:** Interactive multi-generation tree powered by your GEDCOM import, with **Hourglass**, **Ancestors**, and **Descendants** view modes, zoom controls, search/focus person, locally cached portraits, kinship badges relative to your profile, multi-marriage support, and automatic Google Contacts birthday/birthplace fallback.
- **Directory:** Searchable roster of family members with quick jumps to **Open on Map** and **Open on Timeline**.
- **Milestones:** Chronological feed of **Births**, **Marriages**, and **Passings** with decade filtering.
- **Roots:** Geographic map of ancestral birthplaces, residences, generational migration lines, and family archive items.
- **DNA & Heritage:** Visualizes 23andMe Ancestry Composition, Ancestry Timeline, interactive 23-chromosome painting, and direct **Open in Reader** links to original PDF reports.

### Finance (`/finance`)
Personal financial analytics across Quicken, Mint, Simplifi, Schwab, and Vanguard exports:
- **Overview:** Toggle **Financial Activity Across Years** between **By Scope**, **By Platform**, and **Income vs. Expenses Cash Flow**, plus **Platform Coverage & Source Lifelines** and **Accounts by Type**.
- **Spending & Cash Flow:** Filter by year, toggle **Exclude Transfers**, exclude specific categories via the category filter modal, view **Category Spending Trends Across Years**, drill into categories, and sort **Top Merchants & Places** by visit count or total spend.
- **Investing Journey:** Track buy/sell/dividend volume, search holdings, filter by **Companies** vs **ETFs**, and inspect individual security histories.
- **Ledger Explorer:** Searchable, paginated transaction ledger with filters for flow (`All`, `Spending`, `Income`), account type, and transfer visibility. Click any transaction's source to inspect the underlying file on-page.

### Health (`/health`)
Your personal health and clinical hub with five tabs:
- **Overview:** Interactive multi-year **Health Archive Coverage** strip (click any year to scope the entire Health Hub; biometric gap years with clinical records only are highlighted in amber), **Interactive Anatomy & Surgical History** body map, plus daily steps and nightly sleep trends.
- **Biometrics:** Dedicated charts for **Body Composition** (Weight, Body Fat, Muscle Mass, BMI), **Cardiovascular Fitness & Recovery** (Resting Heart Rate, HRV, VO2max, Readiness Score, SpO2), **Daily Activity Intensity** (Vigorous/Moderate/Light minutes, Steps, Distance, Floors), and **Sleep Architecture & Quality**.
- **Workouts:** Workout sessions by activity type and yearly workout cadence.
- **Labs:** Track lab biomarkers over time (Cholesterol, A1c, Glucose, Liver/Kidney panels, CBC, Thyroid, etc.) with **plain-English explanations**, reference ranges, color-coded `Normal` / `High` / `Low` / `Abnormal` flags, and a **Clinical Blood Pressure Trend** chart (Systolic/Diastolic with 120/80 reference lines).
- **Genetics:** Structured 23andMe health traits, carrier status, and genetic wellness reports linked to original documents.

### Chat (`/chat`)
Ask natural-language questions across your entire personal archive with grounded, cited answers:
- **Tool-Calling RAG & Trace Inspection:** The assistant searches your archive, people, timeline, genealogy, finance, and health records using local read-only tools. Click any tool-call badge to inspect its arguments, and click citations to open items in the on-page **Item Inspector** or **Open in Reader**.
- **Cross-Hub Deep Links & Scoped Filters:** Launch **Ask Atlas** from Dashboard, Map, Health, Finance, Family, Timeline, or Reader, and scope conversations by Life Domain, Person, or Date Range.
- **Provider Switching & Markdown Export:** Switch between your configured local models (Ollama, LM Studio, llama.cpp) or opt-in cloud providers right from the chat bar, manage saved sessions in the left sidebar, **Regenerate** answers, **Copy answer as Markdown**, or **Export conversation as Markdown**.

---

## 7. Workspace & Data Curation

The **Workspace** section gives you full control over how data enters Atlas and how identities, tags, and classifications are curated.

### Import (`/sources`)
Register reference-in-place folders or single files, upload drag-and-drop files, monitor background scan jobs, trigger manual rescans, and view per-source statistics (file counts, date range, content types, people, and locations).

### People (`/people`)
Manage your canonical **People Directory** — the single source of truth for people across Dashboard, Reader, Timeline, and Family:
- **Alias Roll-Up:** Every person unifies their display name, legal/preferred name, email addresses, normalized phone numbers (`+1...`), and social handles.
- **Possible Duplicates:** Review suggested merges (flagged by shared phone, email, or name similarity) and choose **Merge** or **Dismiss**. Merging automatically repoints all items, aliases, and genealogy links to the surviving person.
- **Unreviewed Social `@handles`:** Unmatched standalone social handles (e.g., `@xprize`) are staged as `unreviewed` so brands and organizations never pollute **Top People**. Confirm real people, link them to an existing person, or **Convert to Organization / Tag** — Atlas permanently remembers that conversion for future imports.
- **Relationship & Profile Details:** Set relationship types (`Spouse`, `Partner`, `Parent`, `Child`, `Sibling`, `Extended Family`, `Friend`, `Colleague`, `Acquaintance`) and inspect all linked items on-page.

### Tags (`/tags`)
Manage your hierarchical **Tags & Vocabulary** (`concepts`):
- **Flat Domains vs. Hierarchical Tags:** Life Domains stay flat top-level pillars; all multi-level categorization (topics, organizations, places, events, projects) lives here in **Tags**.
- **Clean Separation from People:** Canonical people names and aliases are excluded from Top Tags. If legacy slug-style person tags (e.g., `matt-mullenweg`) appear, you can bulk-convert them into canonical People (automatically formatted in Title Case like `Matt Mullenweg`).
- **Curate & Clean Up:** Search, filter by tag type (`keyword`, `category`, `place`, `topic`, `organization`, `event`), rename, merge duplicates, or ignore noisy tags. (Ignore actions are always reversible.)

### Rules (`/rules`)
Two-layer classification workflow to keep your archive neatly organized:
- **Saved Auto-Classification Rules:** Create deterministic rules matching file paths, extensions, platforms, senders, or keywords to assign Life Domains and Tags automatically on scan or retroactively.
- **Bulk Manual Triage:** Filter unclassified items and apply Life Domains or Tags in bulk. Manual assignments are locked (`domain_source = 'manual'`) so rescans never overwrite them.
- **AI Suggestion Queue (Optional):** When an LLM is configured, review and approve/reject AI-suggested domains and tags before they are applied.

### Data Audit (`/audit`)
Monitor archive completeness and data health:
- **Coverage & Indexing Status:** See extraction success rates, OCR/transcription progress, and items with missing dates or domains.
- **Offline & Missing Files:** Identify sources on unplugged external drives (`offline`) or deleted files (`missing`) without losing your index metadata.
- **Unsupported Legacy Formats:** Lists legacy binary files (such as Quicken `.qdf`/`.qdt` or older proprietary formats) alongside step-by-step conversion guidance so you know how to bring them into Atlas.

### Settings (`/settings`)
Displays the current **LifeScribe Atlas version** badge in the header alongside focused configuration tabs:
- **Profile:** Configure your primary user identity, display name, and personal aliases.
- **Storage & Preferences:** View current `data_dir` usage, switch to another existing data directory, or run a **checksum-verified migration** to move your entire Atlas database and thumbnails to a new drive. Also configures thumbnail generation, ExifTool usage, default privacy label, live watcher debounce, startup catch-up scan, default delete policy, and mass-delete guard threshold.
- **Life Domains:** Add, rename, or manage your flat top-level Life Domains.
- **AI, Embeddings & MCP:** Configure local OpenAI-compatible servers (Ollama, LM Studio, llama.cpp) or opt-in cloud API providers. API keys are stored securely in your **OS credential manager** (`keyring`), never in plaintext in SQLite. Also shows ready-to-copy configuration for the **Local MCP Server** (`run.py --mcp`).
- **Enrichment & Export:**
  - Run background **OCR** (photos & scanned PDFs), **Whisper Transcription** (audio & video), and **Local Semantic Embeddings** (hybrid FTS5 + vector search).
  - Run a **one-way Obsidian Markdown Export** to write clean, linked `.md` notes from your archive into an Obsidian vault.

### User Guide (`/guide`)
Built-in searchable documentation viewer loaded directly from `docs/USER_GUIDE.md`, with live table-of-contents highlighting, keyword search with match counts, and a **Refresh** button to pick up local edits immediately.

---

## 8. Maintenance, Backups & Troubleshooting

### Backing Up Your Atlas
Because your original archive files stay untouched in place, backing up LifeScribe Atlas itself only requires backing up your **`data_dir`** (especially `archive.sqlite3`). Stop the server (or let active scans finish) before copying `archive.sqlite3` so SQLite WAL files are cleanly checkpointed.

### Installing Optional Local Enrichment Extras
To enable local semantic embeddings, Whisper transcription, or OCR on a local workstation, run inside the project folder:
```bash
uv sync --extra embeddings --extra transcription --extra ocr
```
For the richest media support, optionally install **ExifTool** (deep photo/video EXIF & face tags), **Tesseract OCR**, and **FFmpeg** (audio/video decoding) on your system `PATH`. (All three are pre-installed in the Docker image.)

### Handling External Drives & Offline Items
If an indexed source lives on an external USB or network drive that is unplugged:
- LifeScribe's offline-root safeguard marks items `offline` instead of deleting them.
- Reconnect the drive at the same drive letter / mount point and run a scan (or let startup catch-up run) — items return to `available` automatically with all manual notes and domains intact.

### LAN Mode & Security Guardrails
- By default, LifeScribe binds strictly to `127.0.0.1` (loopback only).
- Binding to `0.0.0.0` for home-server / Docker access requires `LIFESCRIBE_LAN_TOKEN` (at least 12 characters). All API requests require authentication, and foreign browser origins are blocked.

### Keeping This User Guide Updated
The master copy of this guide lives at `docs/USER_GUIDE.md` in your LifeScribe Atlas repository. Whenever you edit and save `docs/USER_GUIDE.md`, click **Refresh** (or reload the page) in **Workspace → User Guide** to see your updates immediately.
