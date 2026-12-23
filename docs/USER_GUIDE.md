# LifeScribe Atlas — User Guide

> **Document Status:** Foundational Draft — Covers archive preparation, folder & file naming, duplicate/overlap handling, safe importing, updating/re-importing without duplication, and data-type playbooks. Additional chapters covering everyday browsing, search, AI Chat, and administration will be added next.

---

## 1. Archive Folder & File Naming Best Practices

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
1. **Rename top-level archive folders and standalone export files ONLY—never internal application files.**
   - Many extractors depend on exact internal filenames or folder layouts:
     - **ICQ:** `icq_legacy` matches strict numeric stems (`2063396.dat`, `2063396msg.dat`) and pairs `.dat` with same-stem `.idx`/`.uin` files. Renaming internal files breaks extraction.
     - **Trillian:** `trillian_log` expects `.log` files inside the `logs\<PROTOCOL>\` tree.
     - **Digsby:** Encodes protocol, your account, contact handle, and date in the path (`<user>\<protocol>\<account>\<contact>\<YYYY-MM-DD>.html`).
2. **Use real content dates, not clock-glitch outliers.**
   - Old client databases occasionally contain bogus timestamps from CMOS battery resets (e.g., `1996-01-02` in ICQ databases created before ICQ launched). Name folders using the true start and end dates of your actual messages.
3. **Use `(<Note>)` sparingly for disambiguation.**
   - Reserve parenthetical notes for distinguishing parallel archives of the same software (e.g., `(ICQ 98a)`, `(Work PC, ICQ 2000b)`).

---

## 2. Duplicate File & Overlap Detection (Before Importing)

Not all overlapping archives are duplicates. Always distinguish between **strict subsets**, **divergent branches**, and **cache bloat** before deleting anything.

### 1. Strict Subsets vs. Divergent Branches
- **Strict Subset (Safe to Delete):** An earlier incremental backup whose messages and contacts are 100% contained inside a newer snapshot (for example, `ICQ_06-15-01` had 0 unique messages and 0 unique contacts compared to `ICQ 11-25-02`).
- **Divergent Branch (MUST Keep):** An archive that overlaps heavily with another snapshot (e.g., 94.5% overlap) because it started from the same database, **but diverged on a second computer** (e.g., `Work ICQ` contained 1,133 unique work-PC messages and 2 unique contacts after Oct 2000; `ICQ-04-06-00` came from a separate 1998–1999 install with 99.9% unique messages).
- **Rule of Thumb:** Never delete an older snapshot based on folder size or date range alone—verify message/record-level overlap first.

### 2. Removing Cache & Export Bloat Before Importing
Cleaning non-content files before importing prevents cluttering LifeScribe's search index and media galleries:
- **Empty temp files:** e.g., `2063396tmp.dat` / `.idx` with 0 messages.
- **Offline plugin caches:** e.g., Trillian's `instantlookup\wiki.dat` (8+ MB offline Wikipedia cache).
- **Cached avatar directories:** e.g., Trillian's `buddyicons\` (hundreds of tiny, heavily duplicated contact avatars that would otherwise be indexed as photos).
- **Duplicate format copies:** e.g., `.png` screenshots of `.pdf` reports you already have, or exporting both `.csv` and `.vcf` when `.csv` already captures all structured fields.

### 3. Choosing a Single Source of Truth
When you have multiple exports of the same underlying dataset (e.g., MyHeritage `.ged`, Geni `.ged`, older `export-BloodTree.ged`, and 23andMe's predicted `family_tree.json`), **import only the single richest, most accurate source** into LifeScribe's structured graph. Keep older/secondary exports unimported on disk (or outside the registered source folder) for reference.

---

## 3. Import Architecture & Considerations

### Reference-in-Place Model
LifeScribe Atlas indexes your files **in place** without copying your original archive. Your folder structure on disk remains your master archive, while LifeScribe stores extracted text, metadata, thumbnails, and relationship graphs in `archive.sqlite3`.

### Folder Sources vs. Single-File Sources
- **Use a Consolidated Folder Source** when every file/subfolder inside is clean and meant to be indexed (e.g., `D:\My Data\Archive\Messengers`, `D:\My Data\Archive\Contacts`, `D:\My Data\Archive\Genealogy\23andMe - Ancestry - 2026-12-18`).
- **Use a Single-File Source** when a folder contains legacy or unready files you do **not** want indexed yet (e.g., registering only `MyHeritage - Family Tree - 1785 to 2022.ged` inside `D:\My Data\Archive\Genealogy\`).
- **Avoid Overlapping Sources:** LifeScribe blocks registering a parent folder if a child folder is already registered (and vice versa) to prevent double-indexing the same files.

### Safely Renaming or Reorganizing Already-Imported Folders
Because LifeScribe stores each source's `root_path` and runs a live file watcher:
- **Do NOT rename a registered source's root folder on disk while it is still registered in LifeScribe.** LifeScribe's offline-root safeguard will mark its items `offline` (it will not auto-delete them), leaving the source broken.
- **Safe 3-Step Reorganization Workflow:**
  1. **Remove the old source(s) in LifeScribe first** (after checking whether any items have manual notes or domain overrides you want to keep). This cleanly removes old FTS/index entries and tells the live watcher to release those paths.
  2. **Clean up, deduplicate, and rename folders/files on disk.**
  3. **Register the new consolidated folder (or single-file) source** in LifeScribe and run a full scan.

---

## 4. Updating, Overwriting & Re-Importing Without Duplication

### How to Re-Import Updated Exports (Living Datasets)
For living services you edit over time (such as **MyHeritage**, **Google Contacts**, or **Google Timeline**):
- **Option A — Replace in Place (Recommended):** Overwrite the existing file at the exact same path (e.g., replace `MyHeritage - Family Tree - 1785 to 2022.ged`). LifeScribe's live watcher (or a manual **Scan**) detects the updated file and performs an idempotent `UPSERT`—updating all pages (`Family Tree`, `Map`, `Timeline`, `People`, `AI Chat`) automatically while preserving your manual links and edits.
- **Option B — New Dated Filename:** If you prefer a new date in the filename (e.g., `Google Contacts - Export - 2027-06-01.csv`), **remove the old file** (or remove the old single-file source) before adding the new one so you don't index two competing snapshots side by side.

### Non-Destructive People Enrichment Rules
When importing structured identity sources (**Google Contacts CSV** or **GEDCOM `.ged`**), LifeScribe follows strict safety rules to avoid data corruption and bad assumptions:
1. **Never Auto-Merges Distinct Named People:**
   - Shared phone numbers (such as a family landline shared between two relatives) or shared emails **never** trigger an automatic merge.
   - Instead, LifeScribe keeps both people separate and surfaces the match in **People → Possible Duplicates** (with a clear reason and a *"verify not a shared household/work line"* warning on phone matches) so you can manually **Merge** or **Dismiss**.
2. **Never Overwrites Manual Edits:**
   - Blank fields (`birth_date`, `birth_place`, `legal_name`, `preferred_name`, `relationship`) are filled automatically; non-empty fields are preserved.
   - **Two safe, strictly-more-specific upgrades are allowed:**
     - Upgrading a yearless birthday (`--10-31`) to a full date (`1998-10-31`) when the month and day match exactly.
     - Upgrading a generic `"family"` relationship (from a Google Contacts label) to an exact immediate kinship (`spouse`, `parent`, `child`, `sibling`) mathematically derived from a GEDCOM family tree.
3. **Idempotent Enrichment Notes:**
   - Structured note blocks (`[Google Contacts]` and `[Genealogy]`) are only appended once—rescanning never creates duplicate note text.
4. **Manual Merges Preserve Genealogy Links:**
   - Merging duplicate people (e.g., `Phillip Krynsky` → `Philip Krynsky`) automatically repoints all items, aliases, and `genealogy_individuals` links to the surviving person.

### Re-Import Caveats to Know
- **Deleting People in MyHeritage:** Rescanning an updated `.ged` file adds new relatives and updates existing ones, but does not automatically prune a person you deleted in MyHeritage. If you delete people from your tree, remove and re-add the GEDCOM source to rebuild the tree cleanly.
- **Expiring Remote Media Links:** MyHeritage GEDCOM exports include signed CDN portrait URLs that expire ~7 days after export. LifeScribe caches portrait avatars locally offline in `<data_dir>\thumbnails\genealogy\`—after adding new relatives with photos in MyHeritage, trigger portrait caching before the links expire.

---

## 5. Data-Type Import Playbooks

### A. Legacy Messengers (`ICQ`, `Trillian`, `Digsby`)
- **Structure:** Keep all messenger folders under one consolidated `Messengers` source (`D:\My Data\Archive\Messengers`).
- **ICQ (`icq_legacy`):** Keep `.dat`, `.idx`, `.uin`, and `.msg` files together with their original numeric filenames intact. Flatten unnecessary wrapper folders (e.g., `Work ICQ\2000b\*` → `Work ICQ\*`). Delete verified 100% subset snapshots and empty `*tmp.dat/.idx` files.
- **Trillian (`trillian_log`):** Keep `logs\<PROTOCOL>\*.log` intact. Remove `instantlookup\wiki.dat` and `buddyicons\` before importing if you don't want offline wiki caches or hundreds of duplicate avatars indexed.
- **Digsby (`text_office`):** Keep the `<user>\<protocol>\<account>\<contact>\<YYYY-MM-DD>.html` tree intact.

### B. Contacts (`Google Contacts`)
- **Format:** Export as **Google CSV** (`.csv`). You do not need a redundant `.vcf` export alongside it.
- **What Happens on Import (`google_contacts`):** Indexes searchable contact cards, attaches secondary `email`/`phone`/`alias` identities to matched people, fills blank birthdays/relationships/notes, and upgrades email-only or phone-only placeholders to real names—without auto-merging distinct named people.

### C. Genealogy (`MyHeritage` / `GEDCOM .ged`)
- **Format:** Import a single authoritative `.ged` file (single-file source if other legacy files live in the same folder).
- **What Happens on Import (`gedcom`):**
  - Populates the structured family graph (`genealogy_individuals`, `genealogy_families`) with multi-marriage support, birth/death dates & places, marriages, residences, occupations, and unescaped emails (`@@` → `@`).
  - Computes exact kinship labels from your Primary User profile (`Self`, `Spouse`, `Father`, `Mother`, `Stepmother`, `Son`, `Daughter`, `Brother`, `Half-Brother`, `Niece`, `Nephew`, `Cousin`, `Grandparents`, `Great-Grandparents`, etc.).
  - Enriches matched living/archive relatives in `People` while keeping unlinked historical ancestors (e.g., 1700s–1800s) cleanly in the Family Tree without cluttering your active People Directory.
  - Feeds **Family Tree**, **Map (`Family Roots`)**, **Timeline (`Family Milestones`)**, and **AI Chat** automatically.

### D. DNA & Heritage (`23andMe`)
- **What to Import:** Ancestry Composition `.csv`, Ancestry Percentages `.pdf`, Ancestry Timeline `.pdf`, and DNA Painting `.pdf` in a dedicated folder (e.g., `23andMe - Ancestry - 2026-12-18`).
- **What to Skip:** Skip screenshot `.png` duplicates of PDFs, and **do not import** `23andme_family_tree_*.json` into your Family Tree (it is mostly anonymous DNA-predicted placeholder nodes and can contain date/relationship errors that conflict with your verified GEDCOM tree).
- **Where It Appears:** Powers the **Family Tree → DNA & Heritage** tab (stacked ancestry bar, generation timeline, interactive 23-chromosome painting, and links to original PDFs) and enriches AI Chat context.

---

## 6. Planned Sections (To Be Expanded Next)
- Getting Started & Storage Setup (`data_dir`, local-first privacy, LAN mode)
- Exploring Your Archive (`Overview`, `Explorer`, `Reader`, `Timeline`, `Map`, `Domains`)
- People Directory & Family Tree Guide (managing aliases, merging duplicates, linking historical relatives)
- AI Chat & Privacy Controls (local vs. cloud providers, profile & kinship context)
- Maintenance, Backups & Archive Health
