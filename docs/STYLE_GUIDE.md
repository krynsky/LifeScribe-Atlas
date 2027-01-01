# LifeScribe Atlas — UI Style Guide

A single visual and structural reference for all Insights hubs (`Dashboard`, `Timeline`, `Map`, `Domains`, `Reader`, `Family`, `Finance`, `Career`, `Health`) and Workspace pages.

---

## 1. Layout & Page Rhythm

- **Page canvas**: `bg-[#f6f8ff]` (provided by `AppShell`), top-level page wrapper `space-y-5`.
- **Card surface**: `rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs`.
- **Sub-card / inset surface**: `rounded-xl border border-stone-200 bg-stone-50 p-3`.
- **Empty state**: `rounded-2xl border border-dashed border-stone-300 bg-white p-10 text-center`.

---

## 2. Typography Scale

| Role | Classes | Notes |
|---|---|---|
| Page `<h1>` | `text-xl font-bold tracking-tight text-stone-900` | Plain text without a heavy icon tile; pair with an `Archive Span:` pill |
| Page subtitle | `mt-1 text-xs text-stone-500` | 1–2 concise lines |
| Section `<h2>` | `text-sm font-semibold text-stone-900` (or `font-bold`) | Paired with `text-xs text-stone-500` helper text |
| Card `<h3>` | `text-sm font-semibold text-stone-900` or `text-base font-bold` | Consistent across hub cards |
| KPI label | `text-[11px] font-semibold uppercase tracking-wider text-stone-500` | Single line |
| KPI value | `mt-1 text-xl font-bold tabular-nums text-stone-900` | Use `tabular-nums` for all numbers & currency |
| KPI subtext | `mt-0.5 text-xs text-stone-500` | Context, year, or breakdown |
| Body / table cell | `text-xs text-stone-700` | Dense, scannable archive UI |
| Axis / micro metadata | `text-[10px] font-mono text-stone-500` or `text-[11px]` | Used for chart ticks, counts, and timestamps |

---

## 3. Hub Header & Tab Bar Anatomy

Every domain hub (`Finance`, `Career`, `Health`, `Family`, `Domains`) follows the same two-tier top rhythm:

1. **Hero Header Card** (`rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs`):
   - **Top row**: `<h1>` + `Archive Span` pill (`rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200/80`) on the left; **Scope Switcher** (`inline-flex rounded-xl border border-stone-200 bg-stone-50 p-1 text-xs`) with active button `bg-teal-700 text-white shadow-2xs` on the right.
   - **Second row**: Unified Search input (`rounded-xl border border-stone-300 bg-stone-50/70 py-2 pl-10 text-xs sm:text-sm`) + **Ask AI Chat** button (`rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100`).
2. **Segmented Pill Tab Bar** (placed **below** the hero card, not inside it):
   - Left: `inline-flex flex-wrap gap-1 rounded-xl border border-stone-200 bg-white p-1 text-xs font-medium shadow-2xs`, active tab `rounded-lg px-3.5 py-1.5 bg-teal-700 text-white shadow-2xs`.
   - Right: Quick cross-hub links (`Life Timeline`, `Import Updates`) styled as `rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 font-medium text-stone-600 hover:border-teal-300 hover:text-teal-800`.

---

## 4. Charts & Data Visualizations

- **Never use a fixed-`viewBox` SVG with `w-full h-auto` for text-heavy charts or lifelines.** Scaling a fixed `viewBox` up on wide desktop screens stretches SVG `<text>` to oversized fonts and inflates vertical height.
- **Swimlane / Lifeline charts** (e.g., `PlatformLifelinesChart`, `CareerLifelinesSVG`):
  - Build with **HTML + CSS percentage positioning** inside a `max-h-[400px] overflow-y-auto` container.
  - Sticky `text-[10px] font-mono text-stone-500` year axis header, fixed-width left label column (`w-36`–`w-44`, `text-xs font-medium truncate`), `h-5` bars, and fixed-width right summary column (`w-24 font-mono text-[11px]`).
  - Guard tick placement so the final year tick never collides with the previous step tick.
- **Bar / Line / Area / Composed charts**:
  - Use **Recharts** inside `<ResponsiveContainer width="100%" height="100%">` with a fixed container height (`h-64` or `h-72`).
  - Grid: `strokeDasharray="3 3" stroke="#e7e5e4"`; Axis ticks: `fontSize: 11, fill: '#78716c'`.

---

## 5. Color Palette & Status Badges

- **Primary brand accent**: `teal-700` (`#0f766e`) for active tabs, active scopes, primary CTAs; `teal-50` / `teal-200` / `teal-800` for soft pills and highlights.
- **Neutral chrome**: `stone-900` (primary text), `stone-600`/`stone-500` (secondary/muted), `stone-200` (borders), `stone-50` (inset surfaces).
- **Chart palette**: `#0f766e` (teal), `#4054b2` (atlas cobalt), `#d97706` (amber), `#7c3aed` (violet), `#0284c7` (sky), `#059669` (emerald), `#db2777` (pink), `#ea580c` (orange).
- **Badges**: Always `rounded-full px-2.5 py-0.5 text-[11px] font-semibold` with `ring-1` subtle border.

---

## 6. Drawers & Interaction Rules

- **Inspect stays on-page**: Always open `ItemInspectorDrawer` or `FilteredItemsDrawer` in a slide-out right drawer (`max-w-md` or `max-w-lg`) rather than navigating away.
- **Tables**: Sticky header (`sticky top-0 bg-stone-50 border-b border-stone-200`), `text-xs`, `divide-y divide-stone-100`, `hover:bg-stone-50/70`, bounded height (`max-h-96 overflow-auto rounded-xl border border-stone-200`).
- **Media cards**: Use `object-contain` inside white framed containers for scanned documents/business cards (which mix vertical and horizontal orientations), and `object-cover` inside `aspect-square` tiles for photo grids.
