# LifeScribe Atlas — Project Guidelines & Decisions

This file captures project-level build workflows, architecture rules, and product/UX decisions across sessions so every new conversation stays consistent.

---

## 1. Local Build & Server Workflow (Critical)

- **How the app runs**: Locally launched via `scripts/start.ps1` → `python run.py` (FastAPI/uvicorn **without** `--reload`), which serves the compiled frontend statically from `web/dist` (`WEB_DIST_DIR` in `backend/src/lifescribe/api/app.py`).
- **After any frontend (`web/`) edit**:
  - Always run `npm run build` inside `web/` (not just `tsc --noEmit`) so `web/dist` is rebuilt and the user sees changes immediately on browser refresh.
- **After any backend (`backend/`) edit**:
  - Run relevant tests with `.\.venv\Scripts\python.exe -m pytest ...`.
  - Remind the user to restart the running `start.ps1` / `run.py` server if Python backend code changed, since `run.py` does not hot-reload.
- **Database migrations**:
  - Add new SQLite migrations to `backend/src/lifescribe/db/migrations/` using the next sequential numeric prefix (e.g. `012_...sql`). `Database.run_migrations()` applies them automatically on startup.
- **Git & GitHub Workflow (Active Public Repo)**:
  - Remote: `origin` (`https://github.com/krynsky/LifeScribe-Atlas.git`, branch `main`).
  - **Proactively prompt to commit & push**: After completing a cohesive, verified feature, fix, or refactor (tests passing + `web/dist` rebuilt), let the user know it's a good checkpoint to commit and push.
  - **Keep commits clean & atomic**: Check `git status` before staging; never mix unrelated modified files from other tasks/agents into the same commit. Use clear Conventional Commit messages (e.g., `feat(scope): ...`, `fix(scope): ...`).
  - **Never push unverified code**: Run relevant `pytest` tests and `npm run build` before committing. Never commit secrets, personal `.env` files, or local database/archive data.
  - **Versioning & Releases**: Keep `pyproject.toml`, `backend/src/lifescribe/__init__.py`, and `web/package.json` in sync when bumping versions. Do not bump on every commit—batch related work and cut a tagged release (`v0.x.y`) at logical milestones. Always update `CHANGELOG.md` with all new features, improvements, and fixes for every release moving forward, and always publish a matching GitHub Release (`gh release create v0.x.y --title "v0.x.y" ...`) with **just** the `v0.x.y` version number as the title (no extra subtitle text) so GitHub's Releases sidebar stays in parity with the app version.
  - **Pull Request Security Review**: Always inspect the full diff of every external PR for security issues (injection, path traversal, arbitrary code/script execution, dependency tampering, credential/data exfiltration, auth/CSP weakening) before approving or merging.
  - **Multi-agent hygiene**: Keep the working tree clean before handing off to another agent, or isolate parallel work on a short-lived feature branch.
  - **Demo auto-sync**: Note that pushing demo-relevant commits on `main` triggers the local `[demo-sync]` hook, which rebuilds and deploys `/atlas/demo` to `LifeScribe` `master` (Vercel).

---

## 2. SQLite Query Performance Rules

- In `ItemsRepository.search_items` (`backend/src/lifescribe/db/repositories/items.py`), filter link tables (`item_people`, `item_tags`, `item_concepts`, `item_locations`) using `i.id IN (SELECT DISTINCT ...)` instead of correlated `EXISTS (SELECT 1 FROM ... WHERE item_id = i.id AND ...)` so SQLite drives from the link-table index rather than scanning `items`.
- Keep covering composite indexes for high-frequency lookups (e.g., `item_people(person_id, item_id)`, `item_people(item_id, person_id)`, `chunks(item_id, chunk_index)`).

---

## 3. Core Data Model, Identity & Taxonomy Decisions

- **Unified 3-Level Type Taxonomy (Single Source of Truth)**:
  - Maintain one consistent 3-level hierarchy across Dashboard, Timeline, Year Review, Reader, and Sources:
    1. **Type Categories** (6 non-overlapping rollups in `TYPE_CATEGORIES` in `web/src/lib/labels.ts` and `TIMELINE_BUCKETS` in `backend/src/lifescribe/db/repositories/analytics.py`): `Communications`, `Social, Blogs & Web`, `Documents & Notes`, `Photos, Videos & Audio`, `Life Records`, `Other`.
    2. **Content Types** (22 canonical atomic types in `CONTENT_TYPES` / `formatContentType()` / `formatContentTypePlural()`).
    3. **Source Platforms** (`formatSourcePlatform()`, e.g., `Instagram`, `Facebook`, `Twitter / X`, `WordPress`, `Outlook`).
  - Never introduce ad-hoc duplicate type/category label maps in individual pages.
- **Life Domains are flat (single-level) top-level pillars only**:
  - Do not reintroduce subdomains or treat `life_domains.parent_id` as active; hierarchical organization lives in **Tags & Vocabulary** (`concepts`), not Life Domains.
- **Canonical People (`people` / `item_people`) vs. Tags (`concepts`)**:
  - Always query and display people via canonical `person_id` (`people` / `item_people`), never raw `item_tags` strings, so aliases roll up cleanly everywhere (Dashboard, Reader).
  - Unmatched standalone social `@handles` (e.g., `@xprize`) are staged as `unreviewed` so brand/org handles do not pollute **Top People**. Converting a handle to an Organization/Tag (`convert_people_to_concepts`) permanently remembers the alias for future imports.
  - Keep **Top People** and **Top Tags** in separate UI sections/boxes; exclude people names/aliases from **Top Tags**.
  - When bulk-converting slug-style tags (e.g. `matt-mullenweg`) into People, format display names in Title Case (`Matt Mullenweg`).
- **Primary User Profile**:
  - Display the user's preferred first + last name (e.g., `Mark Krynsky`) everywhere rather than full legal name.
  - Do not include a `pronouns` field on the Profile page (intentionally removed).
  - Never assume or fabricate personal/family relationships that are not explicitly verified in the data.

---

## 4. Global Navigation, Drawers & UI Copy Conventions

- **UI Style Guide**: Follow [docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md) for page layout, typography scale, hero header + segmented pill tab bar anatomy, HTML/CSS swimlanes (never scale fixed-`viewBox` SVGs with text), Recharts sizing, and color tokens so every hub stays visually uniform.
- **Inspect always stays on-page**:
  - Every **Inspect** link across the entire app (Dashboard, Timeline, Map, Reader, etc.) must keep the user on the current page and open a slide-out drawer (`ItemInspectorDrawer` for individual items, `FilteredItemsDrawer` for groups/collections). Never redirect to `/explorer?inspect=...`.
- **Sidebar Navigation structure**:
  - Under **Workspace**: place **People** directly under **Import**, and **Tags** directly under **People** (data-curation tools feeding Insights).
  - **Family** (renamed from `Family Tree`) lives under **Reader** in Insights and contains subpages for **Family Tree**, **Family Milestones** (moved off Overview/Timeline), **Family Roots** (moved off Map), and **DNA Heritage**.
- **Human-friendly labels & copy**:
  - Always format raw internal slugs (`content_type`, `source_platform`, `location_source`, `availability`, `extraction_status`) via `web/src/lib/labels.ts` (e.g., `google_timeline` → `Google Timeline`). Never display raw lowercase/underscore keys in the UI.
  - Label ignore actions **"Ignore"** (not `"Ignore forever"`), since ignored items are reversible.
  - On Sources/Settings, use **"Data Imports"** (not `"Data Exports"`), keep file-type extension lists sorted **alphabetically**, and do not prepopulate the **Default Tags** field when extractors already tag items automatically.

---

## 5. Page-Specific Product Decisions

### ReaderPage (`/reader`)
*(Unified consolidation of the former `ReaderPage` + `ExplorerPage`; legacy `/explorer` and `/reader-new` routes redirect to `/reader` preserving query params.)*
- **Full-width Reader (Option B)**: Opening a readable item switches to a full-width reading view with a `Back to ...` breadcrumb and `Prev` / `Next` item stepper; `Details` / `Inspect` opens the unchanged `ItemInspectorDrawer`.
- **Chat views**: Default to `Slack` view with `IRC` and `Raw` toggles; color-code speakers consistently in both `Slack` and `IRC` views.
- **Shared Date Scope**: Specific Day or Date Range only (no time-of-day selector). Applies across both **All Items** and **By Person** (filtering the left people list to the active date range as well) and jumps to matching dates inside multi-day logs.
- **By Person default state**:
  - Do **not** auto-select any person (especially not the primary user) when switching to **By Person** mode. Show the people list on the left and the empty-state prompt on the right until the user searches for or clicks a person (unless a `?person_id=` or `?person=` URL parameter is explicitly passed).
  - Hide person-specific type-filter pills and history search controls until a person is selected.
- **Search bar**:
  - Uses the same full-archive SQLite FTS5 backend (`api.searchItems`) as `ExplorerPage`.
  - Keep live debounced search (`300 ms`) wrapped in a `<form>` so pressing **Enter** submits immediately, and clicking **X** clears immediately.
  - Keep the placeholder reflective of full FTS5 coverage (`Search chats, emails, documents, photos, people, locations, bookmarks, or notes...`).
- **Sort dropdown**:
  - Default browse sort (no search query): **Event Date (Newest)** (`date_desc`).
  - When a search query is entered, automatically switch `sort` state to **Sort: Relevance** (`relevance`); when the query is cleared, restore the previous browse sort.
  - Never silently override an explicit user sort selection (if the user chooses **Event Date (Newest)** while searching, sort the search results by event date).
  - Use explicit labels: `Sort: Relevance` (when searching), `Event Date (Newest)`, `Event Date (Oldest)`, `Recently Indexed`, `Title (A–Z)`, `Largest Files`.

### Map Page (`/map`)
- Display **local time** at the visited location (using timezone / same-day visit offsets) for both point popups and the time gradient bar.
- Dropdown counts in `map_facets()` count plotted **points** (`COUNT(*)`), not distinct items, and only show domains/types that actually have mappable points.
- Support displaying social post overlays/summaries when clicking map points.

---

## 6. Importers, File Monitoring & Data Hygiene

- **Source-of-truth & multi-source enrichment (core platform principle)**:
  - Treat imported source files (MyHeritage `.ged`, Google Contacts `.csv`, Quicken/Mint/Schwab ledgers, Health/clinical exports) as the authoritative source of truth for factual data. Do **not** build in-app editors that fork factual upstream records; users should fix factual data upstream (e.g., in MyHeritage or Google Contacts) and refresh the export so the raw archive and Atlas stay in sync.
  - Reserve in-app manual curation for **cross-source glue** that no single upstream platform owns: canonical identity linking/merging (`people`, `genealogy_individuals.person_id`), Life Domains (`domain_source = 'manual'`), Tags/Concepts, and personal `user_notes`.
  - When multiple imported sources cover the same entity, prefer **read-time multi-source enrichment with clear source priority** rather than manual duplication (e.g., `GenealogyRepository.get_tree()` uses GEDCOM birth dates/places first and falls back to linked `people.birth_date` / `people.birth_place` populated from Google Contacts when GEDCOM is blank).
- **Preserve manual work on rescans**: Never overwrite `domain_source = 'manual'`, manual tags/dates/locations, `user_notes`, or photo OCR chunks during re-extraction.
- **File monitoring**: Background watcher + startup catch-up handles modified files (re-scan), moved files (relink via hash/dev+ino), and deleted files (`auto_delete` policy).
- **SMS / Calls / Google Voice**: Classify `call_log`, `voicemail`, and `sms_log` distinctly (never group calls/voicemails under SMS), map phone numbers to canonical people, and stream paired voicemail MP3s in-place.
- **Instagram / Threads**: Automatically skip non-reply Threads cross-posts whose attached media SHA-256 matches a sibling Instagram post/reel.
- **Twitter / Instagram media**: Prioritize original tweet/post/DM timestamps over file mtime, and apply the platform badge (e.g., Twitter/X) to social videos.
- **Facebook**: Exclude standalone comments that lack original post context; deduplicate notes.
- **Keep Supported Data Sources synchronized when adding extractors**: Whenever a new extractor or supported file format is added to `backend/src/lifescribe/extractors/registry.py`, update the extractor counts and Supported Data Sources breakdown table in **all five places**:
  1. `backend/src/lifescribe/extractors/registry.py` (`get_capabilities()`)
  2. `README.md` (`Supported Formats & Data Sources`)
  3. `docs/USER_GUIDE.md` (`Supported Data Sources & Extractors`)
  4. `web/src/pages/SourcesPage.tsx` (`Supported File Types & Platform Data Imports` table & extension chips, keeping extension lists sorted alphabetically)
  5. `D:\My Data\My Apps\LifeScribe\apps\web\src\app\(marketing)\atlas\page.tsx` (`supportedSources` table on the `/atlas` product page)
