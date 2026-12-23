# LifeScribe Atlas

[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)](https://www.python.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![SQLite](https://img.shields.io/badge/SQLite-FTS5%20%2B%20vec-003B57?logo=sqlite&logoColor=white)](https://www.sqlite.org)
[![MapLibre GL](https://img.shields.io/badge/MapLibre%20GL-5-396CB2?logo=maplibre&logoColor=white)](https://maplibre.org)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](docker-compose.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](#license)

**Explore the life you've lived.**  
Bring decades of your digital life together in one private, searchable, interactive experience.

Rediscover forgotten conversations. Retrace your travels. Explore your family history. Understand your health and financial journey. Ask questions about your past and uncover connections you never knew existed.

All powered by your own data, on your own computer.

*Your history. Your data. Your discoveries.*

---

A local-first, single-person personal digital life atlas and analytics platform. LifeScribe Atlas indexes heterogeneous personal files, documents, service exports, chats, emails, calls, health & financial records, genealogy trees, and photo/video metadata + transcripts into a single structured SQLite repository — providing **automatic LLM-free visualizations, statistics, and hybrid search**, plus **optional AI chat and local MCP access** — without copying your original files or sending your data to the cloud.

- 🔒 **Local-first & reference-in-place** — original files stay untouched where they live; your data stays on your machine
- 📊 **Zero-AI core** — search, filtering, people/tag graphs, classification, and all analytical dashboards work 100% locally with no LLM configured
- 🧠 **Optional AI & local MCP** — connect local models (Ollama, LM Studio, llama.cpp), opt-in cloud APIs, or external agents (Antigravity, Claude Code, Codex, Gemini CLI) via `python run.py --mcp`
- 🐳 **Single codebase, portable runtime** — run locally with `uv` + Python/React, 1-click install with [Pinokio](https://pinokio.co), or self-host on your LAN with Docker

**Platform:** Windows, macOS, Linux (local web app & Docker)  
**Status:** Active development (`v0.4.0`)

[<img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" width="150">](https://www.buymeacoffee.com/krynsky)

---

## Table of Contents

- [What It Does](#-what-it-does)
- [Supported Formats & Data Sources](#-supported-formats--data-sources)
- [Privacy & Trust Model](#-privacy--trust-model)
- [Tech Stack & External Dependencies](#-tech-stack--external-dependencies)
- [Architecture](#️-architecture)
- [Getting Started](#-getting-started)
- [Development](#-development)
- [Documentation](#-documentation)
- [Contributors](#-contributors)
- [License](#-license)

---

## 🧭 What It Does

LifeScribe Atlas organizes your personal digital footprint into two main sidebar sections — **Insights** (exploration & analytics) and **Workspace** (import & data curation) — with on-page slide-out inspection drawers (`ItemInspectorDrawer` and `FilteredItemsDrawer`) everywhere.

### Insights

| View | What it gives you |
|---|---|
| **Overview** | High-level atlas metrics, Life Domain breakdown, growth over time, Top People & Top Tags, and indexing status |
| **Timeline** | Chronological exploration across years, months, and days using capture/event dates (distinct from file `mtime`) |
| **Map** | Interactive WebGL travel & presence map (MapLibre GL) powered by EXIF GPS and Google Timeline exports, with local-time popups, a time-of-day gradient bar, vector/satellite/terrain layers, and social post overlays |
| **Domains** | Browse flat, top-level Life Domains (`Health`, `Finance`, `Work`, `Family`, `Travel`, `Social`, etc.) |
| **Reader** | Unified full-width archive reader & FTS5 search supporting **All Items** and **By Person** modes, shared date scope, Slack/IRC/Raw chat renderers with consistent speaker color-coding, inline voicemail/audio playback, and Prev/Next item stepping |
| **Family** | Interactive **Family Tree** (GEDCOM with locally cached portraits), **Family Milestones**, **Family Roots** ancestral map, and **DNA Heritage** (23andMe) |
| **Finance** | Personal financial dashboard across Quicken, Mint, Simplifi, Schwab, and Vanguard exports — income, spending, net cash flow, accounts, categories, merchants, and transaction ledger |
| **Health** | Personal health & clinical hub — biometrics, workouts, lab results, clinical records (C-CDA, FHIR, PDFs), wearable/scale exports, and an interactive body-system view |
| **Chat** | Grounded RAG chat over your atlas with source citations, powered by local or opt-in cloud LLMs |

### Workspace

| View | What it gives you |
|---|---|
| **Import** | Register folders and data exports in-place, configure folder-to-domain mappings, and monitor live file changes |
| **People** | Canonical people & identity graph with alias rollup across emails/phones/handles, duplicate detection & merge, and unreviewed social `@handle` triage (including converting org handles into Tags) |
| **Tags** | Hierarchical **Tags & Vocabulary** (`concepts`) taxonomy, tag merging, and bulk conversion of person tags into canonical People |
| **Rules** | Deterministic auto-classification rules, bulk manual triage (locked against overwrite), and an opt-in AI suggestion review queue |
| **Data Audit** | Inventory coverage, missing/offline drives, unsupported legacy binaries with conversion guidance, and OCR/transcription enrichment status |
| **Settings** | User Profile, Storage (`data_dir`) switching & checksum-verified migration, Life Domains, Vocabulary, AI provider config (OS keyring secrets), MCP setup, and one-way Obsidian Markdown export |

---

## 📦 Supported Formats & Data Sources

Self-contained extractors under `backend/src/lifescribe/extractors/` handle:

- **Text, Documents & Email:** `.txt`, `.md`, `.csv`, `.tsv`, `.json`, `.xml`, `.html`, `.url`, `.pdf`, `.docx`, `.xlsx`, `.xls`, `.pptx`, `.eml`, `.msg`, Outlook `.pst`, Visio `.vsdx`, Balsamiq `.bmpr`
- **Messaging, Calls & Contacts:** SMS Backup & Restore XML, Google Voice (distinct `sms_log`, `call_log`, and `voicemail` items with in-place MP3 streaming), Trillian chat logs, legacy ICQ logs, Google Contacts CSV, vCard `.vcf`
- **Social Media & Web:** Instagram & Threads exports (with automatic SHA-256 cross-post deduplication), Facebook exports, Twitter/X archives, WordPress WXR XML, Netscape/Firefox/Delicious bookmarks HTML, OPML
- **Photos, Video, Audio & Location:** Photo EXIF/GPS/XMP/MWG-RS face tags, video metadata (via optional `exiftool`), audio inventory & local transcription, `.srt`/`.vtt`/`.txt` transcript sidecars, Google Timeline / Location History JSON, and KML
- **Genealogy & DNA:** GEDCOM `.ged` family trees (with cached portrait resolution) and 23andMe Ancestry exports
- **Finance:** Quicken `.qif`, Mint CSV, Simplifi CSV, Charles Schwab CSV, and Vanguard CSV (plus inventory guidance for legacy Quicken `.qdf`/`.qdt` files)
- **Health & Clinical:** Google Health Takeout, FHIR JSON, C-CDA XML medical records, Clinical PDFs, Google Health Coach chat, Oura, Withings, Wyze Scale, and 23andMe Health exports
- **Offline Geocoding:** Bundled country polygons (`countries.geojson`) and offline city/region resolution (`geonamescache`)

---

## 🔐 Privacy & Trust Model

- **Local-only by default** — binds to `127.0.0.1:8749`; no telemetry, no cloud sync required
- **Reference-in-place indexing** — multi-GB folders and photo/video libraries are never duplicated (optional copy-on-import applies only to browser drag-and-drop uploads)
- **Epistemic provenance** — distinguishes capture/event dates from filesystem `mtime`, camera GPS from confirmed presence, and `manual` annotations from `folder_rule`, `signature`, `custom_rule`, or `llm_suggested` tags
- **Non-destructive reconciliation** — moved or renamed files re-link via content hash / device+inode without losing manual work (`domain_source = 'manual'`, manual tags/dates/locations, `user_notes`, or OCR chunks); unplugged drives are marked `offline`/`missing` instead of deleting history
- **OS-secured secrets** — optional LLM API keys are stored in the OS credential manager (`keyring`), never plaintext in SQLite
- **LAN guardrails** — binding to a non-loopback host (`0.0.0.0`) requires `LIFESCRIBE_LAN_TOKEN` (minimum 12 characters)

---

## 🧰 Tech Stack & External Dependencies

### Backend Python Libraries (Core)

Managed via [`pyproject.toml`](pyproject.toml) and `uv.lock` (Python 3.12+):

| Library | Version | Purpose |
|---|---|---|
| [`fastapi`](https://fastapi.tiangolo.com) | `>=0.115,<1` | REST API framework, OpenAPI schema, and static SPA serving |
| [`uvicorn`](https://www.uvicorn.org) | `>=0.30,<1` | ASGI server powering local and Docker deployments |
| [`pydantic`](https://docs.pydantic.dev) | `>=2.9,<3` | Request/response validation and typed settings models |
| [`python-multipart`](https://multipart.fastapi.tiangolo.com) | `>=0.0.20` | Multipart form & browser file upload parsing |
| [`httpx`](https://www.python-httpx.org) | `>=0.28,<1` | Async/streaming HTTP client for OpenAI-compatible LLM endpoints & portrait caching |
| [`sqlite-vec`](https://github.com/asg017/sqlite-vec) | `>=0.1.9` | SQLite vector similarity search extension paired with built-in SQLite FTS5 & WAL |
| [`mcp`](https://github.com/modelcontextprotocol/python-sdk) | `>=2.3.0` | Official Model Context Protocol Python SDK for `run.py --mcp` stdio server |
| [`watchdog`](https://github.com/gorakhargosh/watchdog) | `>=6.0,<7` | Real-time filesystem watcher for live modify/move/delete reconciliation |
| [`keyring`](https://github.com/jaraco/keyring) | `>=25.7.0` | Native OS credential store (Windows Credential Manager, macOS Keychain, Linux Secret Service) |
| [`pypdf`](https://pypdf.readthedocs.io) | `>=5,<7` | PDF text and metadata extraction |
| [`python-docx`](https://python-docx.readthedocs.io) | `>=1.1,<2` | Microsoft Word `.docx` extraction |
| [`openpyxl`](https://openpyxl.readthedocs.io) | `>=3.1,<4` | Modern Excel `.xlsx` extraction |
| [`xlrd`](https://xlrd.readthedocs.io) | `>=2,<3` | Legacy Excel `.xls` extraction |
| [`python-pptx`](https://python-pptx.readthedocs.io) | `>=1,<2` | PowerPoint `.pptx` slide text extraction |
| [`Pillow`](https://python-pillow.org) | `>=11,<13` | Image decoding, EXIF/GPS parsing, and thumbnail generation |
| [`beautifulsoup4`](https://www.crummy.com/software/BeautifulSoup/) | `>=4.12,<5` | HTML parsing for bookmarks, web exports, emails, and Google Voice |
| [`defusedxml`](https://github.com/tiran/defusedxml) | `>=0.7,<1` | Hardened XML parsing for WordPress WXR, SMS Backup, C-CDA, KML, and OPML |
| [`charset-normalizer`](https://charset-normalizer.readthedocs.io) | `>=3,<4` | Automatic character encoding detection for legacy text, chat logs, and exports |
| [`geonamescache`](https://github.com/yaph/geonamescache) | `>=3.0.2` | Offline city/region/country lookup database (no external geocoding API calls) |
| [`libpff-python`](https://github.com/libyal/libpff) | `>=20261030` | Native Outlook `.pst` personal folder archive reader |
| [`extract-msg`](https://github.com/TeamMsgExtractor/msg-extractor) | `>=0.55,<1` | Outlook `.msg` email message parser |

### Optional Python Extras (Local AI & Enrichment)

Installable on demand via `uv sync --extra <name>`:

| Extra | Library | Version | Purpose |
|---|---|---|---|
| `embeddings` | [`fastembed`](https://github.com/qdrant/fastembed) | `>=0.9.1` | Local ONNX text embeddings for hybrid semantic + FTS5 search |
| `transcription` | [`faster-whisper`](https://github.com/SYSTRAN/faster-whisper) | `>=1.1.0` | Local CTranslate2 Whisper speech-to-text for audio, voicemails, and video |
| `ocr` | [`pytesseract`](https://github.com/madmaze/pytesseract), [`pypdfium2`](https://github.com/pypdfium2-team/pypdfium2) | `>=0.3.13`, `>=4.30.0` | Photo OCR and scanned-PDF page rendering + text recognition |

### Frontend Libraries (`web/`)

Managed via [`web/package.json`](web/package.json) (Node.js 20+):

| Library | Version | Purpose |
|---|---|---|
| [`react`](https://react.dev) & `react-dom` | `^19.0.0` | Component UI framework |
| [`react-router-dom`](https://reactrouter.com) | `^7.2.0` | Client-side routing across Insights and Workspace views |
| [`@tanstack/react-query`](https://tanstack.com/query) | `^5.66.0` | Server-state caching, background refreshes, and mutations |
| [`maplibre-gl`](https://maplibre.org) | `^5.24.1` | Hardware-accelerated WebGL vector & raster map rendering (Map & Family Roots) |
| [`recharts`](https://recharts.org) | `^3.11.3` | Interactive timelines, domain charts, health biometrics, and financial visualizations |
| [`lucide-react`](https://lucide.dev) | `^0.475.0` | Consistent SVG icon system |
| [`tailwindcss`](https://tailwindcss.com) & `@tailwindcss/vite` | `^4.0.9` | Utility-first CSS styling |
| [`typescript`](https://www.typescriptlang.org) & [`vite`](https://vite.dev) | `^5.7.3`, `^6.2.0` | Static type checking and fast production bundling |

### External System Binaries & Runtime Tools

Optional on local workstations (auto-detected when present on `PATH`) and pre-installed in the [`Dockerfile`](Dockerfile):

| Tool | Required? | Purpose |
|---|---|---|
| [`uv`](https://docs.astral.sh/uv/) | Required (local dev) | Fast Python environment & dependency management |
| [Node.js](https://nodejs.org) (`20+` / `22` in Docker) | Required (building UI) | Compiles `web/` into static assets served by FastAPI from `web/dist` |
| [`ExifTool`](https://exiftool.org) (`libimage-exiftool-perl`) | Optional | Deep photo/video EXIF, XMP, QuickTime GPS, and MWG-RS face-tag extraction |
| [`Tesseract OCR`](https://github.com/tesseract-ocr/tesseract) (`tesseract-ocr`) | Optional | OCR engine used by `pytesseract` for image and scanned-PDF text extraction |
| [`FFmpeg`](https://ffmpeg.org) (`ffmpeg`) | Optional | Audio/video decoding for Whisper transcription and media processing |

### External Map Tiles & Opt-In Network Services

All indexed personal data stays local. The only outbound network requests are client-side map tiles and explicitly opt-in features:

- **Map Basemap Tiles (browser-side, Map & Family Roots pages):**
  - **[OpenFreeMap](https://openfreemap.org)** (`tiles.openfreemap.org`) — default free vector basemaps (`Fiord`, `Dark`, `Liberty`, `Bright`, `Positron`) and glyphs
  - **Esri ArcGIS World Imagery & Reference** (`server.arcgisonline.com`) — optional Satellite layer
  - **OpenTopoMap** — optional Terrain layer
- **Optional LLM Providers (Settings → AI):** Local OpenAI-compatible servers (Ollama, LM Studio, llama.cpp) by default; cloud LLM providers require explicitly enabling `allow_cloud` and supplying an API key.
- **Genealogy Portrait Caching (opt-in):** On-demand downloading of remote GEDCOM portrait URLs into `<data_dir>/thumbnails/genealogy/` so Family Tree portraits load offline afterward.

### Development & Quality Tools

- **[`pytest`](https://pytest.org)** (`>=8,<10`) — Automated backend, extractor, API, and migration test suite (`tests/` & `backend/tests/`)
- **[`ruff`](https://docs.astral.sh/ruff/)** (`>=0.12`) — Python linting and import sorting
- **[`hatchling`](https://hatch.pypa.io)** — PEP 517 Python package build backend

---

## 🏗️ Architecture

### Configurable Storage (`data_dir`)
All generated app state lives in a single user-chosen directory (`archive.sqlite3`, `thumbnails/`, `uploads/`, `models/`, `exports/`, `logs/`), resolved via:
1. `LIFESCRIBE_DATA_DIR` environment variable
2. OS-specific `bootstrap.json` pointer file (`%APPDATA%\LifeScribeAtlas\bootstrap.json` on Windows, with automatic fallback to legacy `LifeScribeArchive\bootstrap.json`)
3. First-run setup screen (supports safe switching or full checksum-verified migration in **Settings → Storage**)

### Canonical People, Life Domains & Tags
- **Life Domains** are flat top-level pillars (no nested subdomains).
- **Tags & Vocabulary (`concepts`)** provide hierarchical categorization and exclude canonical people names/aliases.
- **Canonical People (`people` / `item_people`)** unify names, emails, phone numbers, and social handles across every view.

### Two-Layer Classification
1. **Deterministic at import:** Folder-to-domain mappings, content-type signatures, and platform detection
2. **Post-import triage:** Saved auto-classification rules, bulk manual triage (locked against overwrite), and an opt-in AI suggestion review queue

### Local MCP Server
Run `uv run python run.py --mcp` (or point your MCP client at `.venv/Scripts/python.exe` + `run.py --mcp --data-dir "<data_dir>"`) to expose read-only archive query tools over stdio to MCP-compatible clients such as Antigravity, Claude Code, Codex, or Gemini CLI.

---

## 🚀 Getting Started

### Pinokio (1-Click Install)

LifeScribe Atlas includes a built-in [Pinokio](https://pinokio.co) 1-click launcher (`pinokio.json`, `pinokio.js`, `install.js`, `start.js`, `update.js`, `reset.js`), so you can install, launch, and update the app without manually configuring Python or Node.js:

1. Install and open [Pinokio](https://pinokio.co).
2. Click **Discover** → **Download from URL**.
3. Enter this repository URL and click **Download**:
   ```text
   https://github.com/krynsky/LifeScribe-Atlas
   ```
4. Click **Install** — Pinokio automatically uses its bundled `uv` and `npm` to set up the Python 3.12+ virtual environment (`.venv`) and build the React frontend (`web/dist`).
5. Click **Start** — LifeScribe Atlas launches on an automatically assigned loopback port (`127.0.0.1`) and opens inside Pinokio's **Open Web UI** tab.

**Pinokio Notes:**
- **Updates:** Click **Update** in the sidebar to pull the latest commits, sync Python dependencies, and rebuild the frontend.
- **Reset:** Click **Reset** to wipe `.venv`, `web/node_modules`, and `web/dist` for a clean reinstall. Your personal archive data (`data_dir`) lives outside the app folder and is never deleted by Reset.
- **Custom Data Directory:** You can optionally set `LIFESCRIBE_DATA_DIR` in Pinokio's **Configure** (`ENVIRONMENT`) tab, or choose your storage location on the first-run setup screen.
- **Optional Enrichment Extras:** To enable local semantic embeddings, Whisper transcription, or OCR inside the Pinokio install, open the app's terminal in Pinokio and run:
  ```bash
  uv sync --extra embeddings --extra transcription --extra ocr
  ```

### Quick Start (Local)

**Windows (PowerShell):**
```powershell
.\scripts\start.ps1
```

**macOS / Linux:**
```bash
./scripts/start.sh
```

The startup script installs Python dependencies with `uv`, builds the React frontend if needed, and launches the server at `http://127.0.0.1:8749`.

### Docker (Self-Hosted / LAN)

1. Set a strong `LIFESCRIBE_LAN_TOKEN` (at least 12 characters) and optionally uncomment read-only vault volume mounts in [docker-compose.yml](docker-compose.yml).
2. Start the container:
   ```bash
   docker compose up -d
   ```
3. Open `http://<host>:8749` and enter your LAN token when prompted.

---

## 💻 Development

### Prerequisites
- Python 3.12+ and [`uv`](https://docs.astral.sh/uv/)
- Node.js 20+

### Commands

```powershell
# Install backend dependencies (including dev tools)
uv sync --group dev

# Install optional enrichment extras (embeddings, transcription, ocr)
uv sync --extra embeddings --extra transcription --extra ocr

# Install and build frontend (required so FastAPI serves updated web/dist)
cd web
npm install
npm run build
cd ..

# Run backend tests and linter
uv run pytest
uv run ruff check .

# Run frontend in dev mode (Vite hot reload)
cd web
npm run dev

# Run backend server (without auto-opening browser)
uv run python run.py --no-browser
```

### Project Structure

```text
LifeScribe Atlas/
├── backend/src/lifescribe/
│   ├── api/            # FastAPI app, runtime, and REST routers (analytics, chat, finance, genealogy, health, items, people, profile, rules, search, sources, storage, taxonomy)
│   ├── classify/       # Deterministic rules and AI suggestion queue
│   ├── db/             # SQLite connection, sequential migrations (001–013), and repositories
│   ├── enrich/         # Background OCR, transcription, and embedding worker
│   ├── export/         # One-way Obsidian Markdown exporter
│   ├── extractors/     # Format extractors (Office, PST/MSG, SMS/Voice, social, finance, health, GEDCOM, offline geo)
│   ├── ingest/         # Reference-in-place scanner and watchdog file monitor
│   ├── llm/            # OpenAI-compatible client, RAG orchestrator, privacy guards
│   ├── search/         # Hybrid FTS5 + sqlite-vec search and local embeddings
│   ├── tools/          # Shared read-only archive tools (used by chat & MCP)
│   └── mcp_server.py   # Local stdio MCP server
├── web/                # React 19 + TypeScript + Vite + MapLibre GL SPA
├── docs/               # User guide and import documentation
├── tests/              # pytest suite
├── scripts/            # Cross-platform startup scripts & app icon
├── pinokio.json        # Pinokio launcher metadata & icon.png
├── pinokio.js          # Pinokio dynamic sidebar menu (install.js, start.js, update.js, reset.js)
├── run.py              # CLI & server entrypoint
├── Dockerfile
└── docker-compose.yml
```

---

## 📚 Documentation

- [docs/USER_GUIDE.md](docs/USER_GUIDE.md) — end-to-end user guide for importing, organizing, and exploring your atlas
- [docs/sms-and-calls-import.md](docs/sms-and-calls-import.md) — importing SMS Backup & Restore and Google Voice archives
- [ARCHITECTURE.md](ARCHITECTURE.md) — system architecture, schema, and design principles
- [BACKLOG.md](BACKLOG.md) — planned features and deferred v2 items

---

## 👥 Contributors

- **krynsky** — Creator & maintainer
- **Gemini** — AI development contributor

---

## 📄 License

MIT
