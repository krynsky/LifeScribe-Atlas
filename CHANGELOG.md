# Changelog

All notable changes to **LifeScribe Atlas** are documented in this file.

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
