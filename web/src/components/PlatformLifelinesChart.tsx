import { useMemo } from 'react';
import type { PlatformLifelineRow } from '../api/client';
import { formatSourcePlatform } from '../lib/labels';

const SOCIAL_PLATFORMS = new Set([
  'twitter',
  'facebook',
  'instagram',
  'threads',
  'google_plus',
  'google_buzz',
  'posterous',
]);
const COMM_PLATFORMS = new Set([
  'google_voice',
  'sms_backup',
  'outlook',
  'gmail',
  'digsby',
  'icq',
  'trillian',
  'whatsapp',
  'imessage',
]);
const FINANCE_PLATFORMS = new Set(['schwab', 'mint', 'quicken', 'simplifi', 'vanguard']);
const HEALTH_PLATFORMS = new Set([
  'kaiser',
  'google_health',
  'oura',
  'withings',
  'wyze',
  'followmyhealth',
  '23andme',
]);

type CategoryKey = 'social' | 'communications' | 'finance' | 'health' | 'other';

const CATEGORY_META: Record<CategoryKey, { label: string; color: string; track: string }> = {
  social: { label: 'Social Media', color: '#7c3aed', track: '#ede9fe' },
  communications: { label: 'Communications', color: '#0284c7', track: '#e0f2fe' },
  finance: { label: 'Finance', color: '#059669', track: '#d1fae5' },
  health: { label: 'Health', color: '#e11d48', track: '#ffe4e6' },
  other: { label: 'Media, Web & Other', color: '#4054b2', track: '#e0e6ff' },
};

function classifyLifelineCategory(row: PlatformLifelineRow): CategoryKey {
  const sp = row.source_platform.toLowerCase();
  if (SOCIAL_PLATFORMS.has(sp)) return 'social';
  if (COMM_PLATFORMS.has(sp)) return 'communications';
  if (FINANCE_PLATFORMS.has(sp) || row.domains.includes('Finance')) return 'finance';
  if (HEALTH_PLATFORMS.has(sp) || row.domains.includes('Health')) return 'health';
  return 'other';
}

interface Props {
  lifelines: PlatformLifelineRow[];
  activePlatform?: string;
  onSelectPlatform: (sourcePlatform: string) => void;
  onInspectPlatformYear: (sourcePlatform: string, year: number, count: number) => void;
}

export function PlatformLifelinesChart({
  lifelines,
  activePlatform,
  onSelectPlatform,
  onInspectPlatformYear,
}: Props) {
  const { minYear, maxYear, years, tickYears } = useMemo(() => {
    if (!lifelines.length) {
      return { minYear: 2000, maxYear: 2026, years: [] as number[], tickYears: [] as number[] };
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const row of lifelines) {
      if (row.min_year < lo) lo = row.min_year;
      if (row.max_year > hi) hi = row.max_year;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      return { minYear: 2000, maxYear: 2026, years: [] as number[], tickYears: [] as number[] };
    }
    const span = Math.max(1, hi - lo);
    const yrs: number[] = [];
    for (let y = lo; y <= hi; y++) yrs.push(y);

    const step = span > 24 ? 5 : span > 12 ? 3 : span > 6 ? 2 : 1;
    const ticks: number[] = [];
    for (let y = lo; y <= hi; y += step) ticks.push(y);
    if (ticks[ticks.length - 1] !== hi && hi - ticks[ticks.length - 1] >= Math.max(1, Math.floor(step / 2))) {
      ticks.push(hi);
    }
    return { minYear: lo, maxYear: hi, years: yrs, tickYears: ticks };
  }, [lifelines]);

  if (!lifelines.length || !years.length) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-stone-200 text-xs text-stone-400">
        No dated platform activity matches the active filters.
      </div>
    );
  }

  const totalYears = Math.max(1, maxYear - minYear + 1);

  return (
    <div className="space-y-3">
      {/* Category legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
        <div className="flex flex-wrap items-center gap-3">
          {(Object.keys(CATEGORY_META) as CategoryKey[]).map((key) => (
            <span key={key} className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-xs"
                style={{ backgroundColor: CATEGORY_META[key].color }}
              />
              {CATEGORY_META[key].label}
            </span>
          ))}
        </div>
        <span>Sorted chronologically by first active year · Click any year cell to inspect</span>
      </div>

      {/* Scrollable swimlanes */}
      <div className="max-h-[420px] overflow-y-auto pr-1">
        {/* Year Axis Header */}
        <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-stone-200 bg-white pb-1.5 text-[10px] font-mono text-stone-500">
          <div className="w-36 shrink-0 font-sans font-semibold uppercase tracking-wide text-stone-400">
            Platform
          </div>
          <div className="relative h-4 flex-1">
            {tickYears.map((yr) => {
              const leftPct = totalYears === 1 ? 0 : ((yr - minYear) / (totalYears - 1)) * 100;
              return (
                <span
                  key={yr}
                  className="absolute -translate-x-1/2"
                  style={{ left: `${Math.min(98, Math.max(2, leftPct))}%` }}
                >
                  {yr}
                </span>
              );
            })}
          </div>
          <div className="w-24 shrink-0 text-right font-sans font-semibold uppercase tracking-wide text-stone-400">
            Span &amp; Items
          </div>
        </div>

        {/* Rows */}
        <div className="divide-y divide-stone-100">
          {lifelines.map((row) => {
            const cat = classifyLifelineCategory(row);
            const meta = CATEGORY_META[cat];
            const isSelected = activePlatform === row.source_platform;
            const maxYrCount = Math.max(...row.yearly.map((y) => y.count), 1);
            const spanLeftPct = ((row.min_year - minYear) / totalYears) * 100;
            const spanWidthPct = Math.max(
              100 / totalYears,
              ((row.max_year - row.min_year + 1) / totalYears) * 100,
            );
            const cellWidthPct = 100 / totalYears;

            return (
              <div
                key={row.source_platform}
                className={`flex items-center gap-3 py-1.5 transition-colors ${
                  isSelected ? 'bg-teal-50/60' : 'hover:bg-stone-50/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectPlatform(row.source_platform)}
                  className={`w-36 shrink-0 truncate text-left text-xs font-medium transition-colors ${
                    isSelected ? 'text-teal-800 underline' : 'text-stone-800 hover:text-teal-700'
                  }`}
                  title={`Filter page to ${formatSourcePlatform(row.source_platform)}`}
                >
                  {formatSourcePlatform(row.source_platform)}
                </button>

                <div className="relative h-6 flex-1 rounded-md bg-stone-50/70">
                  {/* Connecting span ribbon */}
                  <div
                    className="pointer-events-none absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full"
                    style={{
                      left: `${spanLeftPct}%`,
                      width: `${spanWidthPct}%`,
                      backgroundColor: meta.track,
                    }}
                  />

                  {/* Yearly intensity blocks */}
                  {row.yearly.map((pt) => {
                    const leftPct = ((pt.year - minYear) / totalYears) * 100;
                    // Log-normalized intensity so lower-volume years stay clearly visible
                    const rel =
                      maxYrCount <= 1 ? 1 : Math.log10(pt.count + 1) / Math.log10(maxYrCount + 1);
                    const opacity = Number((0.28 + rel * 0.72).toFixed(2));
                    const heightPct = Math.round(42 + rel * 54);
                    return (
                      <button
                        key={pt.year}
                        type="button"
                        onClick={() => onInspectPlatformYear(row.source_platform, pt.year, pt.count)}
                        title={`${formatSourcePlatform(row.source_platform)} · ${pt.year}: ${pt.count.toLocaleString()} ${pt.count === 1 ? 'item' : 'items'}`}
                        className="absolute top-1/2 -translate-y-1/2 rounded-[3px] transition-transform hover:z-10 hover:scale-y-110 hover:ring-1 hover:ring-stone-900/40"
                        style={{
                          left: `calc(${leftPct}% + 1px)`,
                          width: `max(4px, calc(${cellWidthPct}% - 2px))`,
                          height: `${heightPct}%`,
                          backgroundColor: meta.color,
                          opacity,
                        }}
                      />
                    );
                  })}
                </div>

                <div className="w-24 shrink-0 text-right font-mono text-[11px]">
                  <div className="text-stone-700">{row.item_count.toLocaleString()}</div>
                  <div className="text-[10px] text-stone-400">
                    {row.min_year === row.max_year ? row.min_year : `${row.min_year}–${row.max_year}`}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
