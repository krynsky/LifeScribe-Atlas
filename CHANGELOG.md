# Changelog

All notable changes to **LifeScribe Atlas** are documented in this file.

---

## [0.5.0] — 2026-12-31

### Added
- **Career Hub (`/career`)**: New five-tab Insights hub (`Overview`, `Role History`, `Compensation & Tax`, `Ventures & Partnerships`, `Business Cards & Media`) with an `All Career | W-2 Roles | Partner / Owner` scope switcher, **Hide \$ / Show \$** privacy toggle, interactive HTML/CSS **Career Lifelines & Tenure Map**, Recharts **SSA Earnings Progression** chart (Taxed Medicare vs. Social Security earnings cross-referenced to active employers), Partner/Owner Finance ledger bridge (`business_entity`), scanned **Business Card Wall**, **Work Photos**, and ready-made shelves for **Conference Badges**, **Press Clippings**, and **Slide Decks**.
- **3 New Career Extractors (41 dedicated extractors across 58 extensions)**:
  - `LinkedInExportExtractor` (`.zip` / `.zip.zip` & `Positions.csv`): Extracts structured roles, education, certifications, honors, skills, and recommendations into the Career Hub, and unpacks `Shares.csv` (`social_post`), `Articles/**/*.html` (`blog_post`), and `messages.csv` (`chat_log`, grouped by conversation with `person` tags) into individual readable Reader items (automatically skipping duplicate sub-items when both Basic and Complete LinkedIn exports coexist in the same folder).
  - `SsaEarningsExtractor` (`.xlsx` / `.csv`): Parses multi-decade Social Security Administration annual earnings records (Taxed Social Security & uncapped Taxed Medicare earnings).
  - `ResumeDocxExtractor` (`.docx`): Extracts structured job history and bullet details from Word resumes to supplement LinkedIn.
- **Database Migration (`015_career_hub.sql`) & Career API**: Added `career_positions`, `career_earnings`, `career_credentials`, and `career_company_links` tables along with `GET /api/career/overview` and `PATCH /api/career/company-link`.
- **LinkedIn Social Filter Support**: Added `linkedin` to `ReaderPage` social platform filters (`All Social Platforms`), `DomainsPage` social classification, and `labels.ts` platform display labels.
- **UI Style Guide (`docs/STYLE_GUIDE.md`)**: Documented the shared LifeScribe Atlas design system (typography scale, hero header + segmented pill tab bar anatomy, HTML/CSS swimlane standard, Recharts sizing, color tokens, and drawer/table rules) and linked it from `AGENTS.md`.
- **Automatic LinkedIn Extractor Upgrade**: `ScanManager` detects previously indexed `linkedin_export` ZIPs missing unpacked post/article/message metadata and automatically upgrades them on Re-scan.

---

## [0.4.3] — 2026-12-30

### Fixed
- **Multi-File Health Bundle Rescans**: Added companion dependency tracking (`find_health_bundle_companions()` / `resolve_health_bundle_anchor()`) for Oura, Withings, Google Health Takeout, and C-CDA IHE_XDM bundles so modifications, additions, moves, or deletions of companion CSV/XML files automatically trigger an in-place refresh of the owning anchor item (both on manual rescans and via the background watcher) while preserving stable item IDs and manual annotations.
- **Overly Broad XML Exclusion**: Verified IHE_XDM C-CDA bundles case-insensitively (`_inspect_ccda_bundle()`) and excluded only verified `DOC*.XML` and `.XSL` bundle members so unrelated `METADATA.XML` files no longer hide neighboring exports such as WordPress WXR XML.
- **WordPress Archive Single-Item Rescan**: Fixed a `NameError` in `ScanManager.rescan_item_sync()` when rescanning an item inside a WordPress Markdown Archive Kit source.
- **Hybrid Search Filter Parity & Explicit Sort**: Compiled one shared filter predicate (`_build_search_where()`) across lexical search, semantic RRF hybrid search, and lexical fallback, forwarding all 22+ filters (`person_id`, `concept_id`, `month_day`, `extension`, `exclude_containers`, `include_children`, `has_notes`, `has_location`, etc.) before candidate limiting and honoring explicit user `sort` selections with deterministic tie-breakers.
- **Stable Hybrid Search Pagination**: Eliminated drifting pagination totals (`80 → 160 → 200 → 0`) by delegating lexical fallback directly to full FTS5 pagination and using a fixed candidate cap (`200`) with `bounded_total` reporting when semantic vectors are active.
- **Reader Truncation on Large Documents (>200 Chunks / Children)**: Added `match_chunk_id` to search results, window centering (`around_chunk_id` / `q`) and total/continuation metadata on `GET /api/items/{id}`, plus paginated `GET /api/items/{id}/chunks` and `/children` endpoints and "Load earlier / more sections" controls in Reader.
- **Cross-Page Filter Preservation**: Added shared URL scope utilities (`filterScope.ts`) so navigating between Timeline, Map, and Reader preserves active person, concept, domain, content type, platform, country, and tag filters alongside date ranges.
- **Extractor Capabilities & Documentation Sync**: Derived `get_capabilities()` dynamically from `ExtractorRegistry` (exposing all 38 dedicated extractors including the 9 health extractors) and synchronized counts across `README.md`, `docs/USER_GUIDE.md`, and `SourcesPage.tsx`.
- **Settings Cleanup & Version Test**: Removed ~800 lines of disabled legacy Settings editors and an unconditional `api.getTags()` query; replaced the hardcoded `0.4.0` assertion in `tests/test_phase4.py` with a cross-manifest version consistency test (`pyproject.toml`, `__init__.py`, `web/package.json`, runtime API).
- **Test Fixture Privacy Hygiene**: Replaced real-looking phone numbers, family names, and personal email addresses in test fixtures and code comments with clearly fictional sample data.

### Performance
- **Filtered Facets (−84% latency)**: Consolidated 11 repeated filtered CTE queries in `ItemsRepository.get_facets()` into a single `MATERIALIZED` CTE + `UNION ALL` statement (409.7 ms → ~65 ms on 20k matching records).
- **FTS5 Search (−35% latency)**: Deferred `snippet(chunks_fts, ...)` evaluation to only the paginated winning chunk rowids instead of computing snippets across all matching chunks (123.2 ms → ~75–80 ms on 20k matches).
- **Scanner Health Discovery Cache (−93% latency)**: Added scan-local directory/ancestor caching (`HealthBundleScanCache`) during `_discover_indexable_files()` (646.7 ms → 45.0 ms across 2,000 nested files).
- **Frontend Route-Level Code Splitting (−88% initial JS)**: Lazy-loaded all 16 route pages in `App.tsx`, lazy-loaded `OverviewTravelMap` on Dashboard, and split `vendor-react`, `vendor-charts`, and `vendor-maplibre` chunks in `vite.config.ts` (production entry + React shell reduced from 3,074 kB / 791 kB gz to 379 kB / 116 kB gz; demo similarly reduced by 87%).
- **Deferred Reader & Settings Queries**: Scoped `reader-filtered-facets` to when facets are visible and not in full-width reading mode, and scoped `storage` / `demoStatus` queries to the Storage settings tab.

### Repository & CI
- Added read-only GitHub Actions CI workflow (`.github/workflows/ci.yml`) running `pytest` (Linux & Windows) plus production and static demo frontend builds on PRs and pushes to `main`.
- Added root `LICENSE` (MIT) and a privacy-aware GitHub bug report template (`.github/ISSUE_TEMPLATE/bug_report.md`).

---

## [0.4.2] — 2026-12-29

### Fixed
- **C-CDA Negated Observations** (PR #4 by `@DBrotkatze`, closes #1): Skip HL7 C-CDA `observation`, `substanceAdministration`, and `procedure` records when the element or an enclosing section ancestor has `negationInd="true"` (preventing *"No known drug allergies"* from being imported as active allergies).
- **Windows 64-Bit Drive ID Crash** (reported by `@two-headed-ogre`, closes #2): Mask `st_dev` and `st_ino` to signed 63 bits (`0x7FFF_FFFF_FFFF_FFFF`) in `_stat_identity()` so Windows Python 3.12+ unsigned 64-bit volume serials never trigger SQLite `OverflowError` during scans.
- **Large Import FTS5 Performance** (reported by `@two-headed-ogre`, closes #3): Skip the unindexed `DELETE FROM chunks_fts WHERE item_id = ?` full-table scan in `rebuild_item_fts()` for newly inserted items (`upsert_scanned_item` with `existing_item_id=None` and `insert_auto_children_batch`), dramatically speeding up large initial imports.

---

## [0.4.1] — 2026-12-29

### Added
- **WordPress Markdown Archive Kit Importer (`wordpress_markdown_archive`)**:
  - Manifest-driven ingestion (`Metadata/manifest.json`, format `wordpress-archive-kit` v1) with stable `(site_url, wordpress_id)` identity, per-article content hashing, incremental rescans, file-rename handling, and Obsidian workspace noise filtering.
  - Dedicated `article_bodies` table (migration `014_wordpress_archive.sql`) keeping rich Markdown, comments, embeds, and internal links separate from searchable plain-text chunks (`Metadata/text/*.txt`).
  - Zero media duplication: all local images, videos, and audio remain in-place in the archive folder and are served via path-validated `/api/items/{id}/media/{index}` (extended with audio MIME & range support).
  - **Safe In-Place XML → Markdown Migration**: Pre-import reconciliation preview (`POST /api/sources/wordpress-archive/migration-preview`) and in-place migration (`POST /api/sources/wordpress-archive/migrate`) that preserves existing Atlas item IDs, tags, concepts, People links, manual domains, and user notes while retiring the obsolete parent XML summary and legacy XML source.
- **Enhanced Article Reader (`WordPressArticleRenderer`)**:
  - Rich blog-post layout with prominent title, Draft/Private badges, reading time, deduplicated featured hero image, inline images & multi-image galleries, click-to-enlarge full-resolution lightbox (with keyboard navigation), captions, poetry hard line breaks, and nested inline formatting.
  - Local HTML5 video and audio players, privacy-first click-to-load YouTube embeds with 16:9 thumbnails, archived-text X/Twitter post cards with optional live embed toggle, internal Atlas Reader article links, and expandable threaded comments (with pingbacks and trackbacks separated).
- **Unified 3-Level Type Taxonomy**:
  - Single source of truth across Dashboard, Timeline, Year Review, Reader, and Sources: 6 **Type Categories** (`Communications`, `Social, Blogs & Web`, `Documents & Notes`, `Photos, Videos & Audio`, `Life Records`, `Other`) → 22 canonical **Content Types** → **Source Platforms**.
  - Grouped `<optgroup>` category/type dropdown in Reader synced 1:1 with the Filters sidebar.
- **Reader Top-Bar Year Filter & Cleaner Left Filters**:
  - Added a **`Year`** mode directly to the shared top-right date bar (`All Time | Year | Specific Day | Date Range`), working across both **All Items** and **By Person**.
  - Removed redundant `Sources` and `Event Years` boxes from the left Filters pane (preserving `?source_id=` drill-down from the Import page) and promoted `Source Platforms` higher in the sidebar.
- **Interactive Static Web Demo & Sample Archive**:
  - Added the Alicia Smith sample archive, static read-only web demo bundle, auto-sync pipeline, and README dashboard screenshot/demo callout.
- **AI Chat Improvements**:
  - Added LLM auto-load & crash recovery, increased `max_tokens`, and capped tool-call evidence budgets.

### Fixed
- **Markdown + Linked Media Rendering**: Removed the `linkedMediaUris.length === 0` restriction in `ReaderContent.tsx` so any Markdown item with linked media renders rich Markdown cleanly (while preserving plain-text social posts).
- **Embed CSP & Referrer Policy**: Added an explicit `frame-src` / `child-src` allowlist for YouTube, X/Twitter, and Vimeo in `app.py` and switched `Referrer-Policy` to `strict-origin-when-cross-origin` so click-to-load embeds play reliably on localhost.
- **Duplicate Category/Tag Chips**: Deduplicated slugified WordPress tags against identical Categories in the article header (e.g., `My Poetry` / `my-poetry`).
- **Demo & UI Hardening**: Hardened static demo read-only mode and fixed AI Review Queue, Inspector, Finance filter, and local badge bugs.

---

## [0.4.0] — 2026-12-26

- Atlas palette & branding, dedicated Finance / Health / Family analytics hubs, User Guide, Pinokio 1-click launcher support, and MCP tools.
