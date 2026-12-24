import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Calendar,
  Dumbbell,
  FileHeart,
  Footprints,
  HeartPulse,
  Moon,
  Scale,
  X,
} from 'lucide-react';
import {
  api,
  type HealthAnatomyRegion,
  type HealthHeatmapDay,
  type HealthYearlyRow,
} from '../api/client';
import { formatSourcePlatform } from '../lib/labels';

/* ============================================================================
 * 1. Interactive Multi-Year Health Coverage Strip (2006–2026)
 * ========================================================================== */

export function HealthCoverageStrip({
  yearly,
  selectedYear,
  onSelectYear,
}: {
  yearly: HealthYearlyRow[];
  selectedYear: number | null;
  onSelectYear: (yr: number | null) => void;
}) {
  if (!yearly.length) return null;

  const maxBio = Math.max(...yearly.map((r) => r.tracked_days), 1);
  const activeRow =
    selectedYear != null ? yearly.find((r) => r.year === selectedYear) || null : null;

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-stone-900">
            Health Archive Coverage ({yearly[0].year}–{yearly[yearly.length - 1].year})
          </h2>
          <p className="text-xs text-stone-500">
            Click any year to scope the entire Health Hub. Gap years with clinical records only are highlighted in amber.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-teal-700" /> Biometrics + Clinical
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" /> Clinical Only / Biometric Gap
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-stone-200" /> No Data
          </span>
          {selectedYear != null && (
            <button
              type="button"
              onClick={() => onSelectYear(null)}
              className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-teal-700 hover:bg-teal-50"
            >
              Reset to All Years
            </button>
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto pb-1">
        <div className="flex h-24 min-w-[560px] items-end gap-1 pt-2">
          {yearly.map((r) => {
            const hasBio = r.tracked_days > 0;
            const hasClin = r.clinical_events > 0 || r.workouts > 0;
            const hPct = hasBio
              ? Math.max(14, Math.round((r.tracked_days / maxBio) * 100))
              : hasClin
                ? 22
                : 6;
            const isSel = selectedYear === r.year;
            const barColor = hasBio
              ? 'bg-teal-700'
              : hasClin
                ? 'bg-amber-400'
                : 'bg-stone-200';
            const titleParts = [
              `${r.year}:`,
              hasBio ? `${r.tracked_days} biometric days` : 'Biometric gap',
              r.workouts > 0 ? `${r.workouts} workouts` : '',
              r.clinical_events > 0 ? `${r.clinical_events} clinical records` : '',
            ].filter(Boolean);
            return (
              <button
                key={r.year}
                type="button"
                onClick={() => onSelectYear(isSel ? null : r.year)}
                title={titleParts.join(' · ')}
                className="group flex h-full flex-1 flex-col items-center justify-end focus:outline-none"
              >
                <div
                  className={`w-full rounded-t transition-all ${barColor} ${
                    isSel ? 'ring-2 ring-stone-900 ring-offset-1' : 'opacity-85 group-hover:opacity-100'
                  }`}
                  style={{ height: `${hPct}%` }}
                />
                <span
                  className={`mt-1 font-mono text-[10px] ${
                    isSel ? 'font-bold text-stone-900' : 'text-stone-400'
                  }`}
                >
                  {r.year % 2 === 0 || isSel || r.year === yearly[0].year || r.year === yearly[yearly.length - 1].year
                    ? String(r.year).slice(2)
                    : ''}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {activeRow && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-stone-700">
            <span className="font-mono text-sm font-bold text-stone-900">{activeRow.year}</span>
            <span>
              <strong>{activeRow.tracked_days}</strong> tracked days
            </span>
            {activeRow.avg_steps != null && (
              <span>
                <strong>{Math.round(activeRow.avg_steps).toLocaleString()}</strong> avg steps
              </span>
            )}
            {activeRow.avg_sleep_hr != null && (
              <span>
                <strong>{activeRow.avg_sleep_hr.toFixed(1)} hrs</strong> avg sleep
              </span>
            )}
            <span>
              <strong>{activeRow.workouts}</strong> workouts
            </span>
            <span>
              <strong>{activeRow.clinical_events}</strong> clinical records
            </span>
          </div>
          <Link
            to={`/timeline?date_from=${activeRow.year}-01-01&date_to=${activeRow.year}-12-31`}
            className="font-semibold text-teal-700 hover:underline"
          >
            View {activeRow.year} in Timeline →
          </Link>
        </div>
      )}
    </section>
  );
}

/* ============================================================================
 * 2. 365-Day Biometric Calendar Heatmap
 * ========================================================================== */

type HeatmapMetric = 'steps' | 'sleep_hr' | 'rhr_bpm' | 'weight_lb';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function HealthCalendarHeatmap({
  year,
  days,
  onSelectDay,
}: {
  year: number | null;
  days: HealthHeatmapDay[];
  onSelectDay: (dateDay: string) => void;
}) {
  const [metric, setMetric] = useState<HeatmapMetric>('steps');

  const dayMap = useMemo(() => {
    const m = new Map<string, HealthHeatmapDay>();
    for (const d of days) m.set(d.date_day, d);
    return m;
  }, [days]);

  const { weeks, monthLabels, minVal, maxVal, populatedCount } = useMemo(() => {
    if (!year) {
      return { weeks: [] as (string | null)[][], monthLabels: [] as { col: number; label: string }[], minVal: 0, maxVal: 1, populatedCount: 0 };
    }
    const vals: number[] = [];
    for (const d of days) {
      const v = d[metric];
      if (v != null && Number.isFinite(v)) vals.push(v);
    }
    const minV = vals.length ? Math.min(...vals) : 0;
    const maxV = vals.length ? Math.max(...vals) : 1;

    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year, 11, 31));
    const startDow = start.getUTCDay(); // 0=Sun
    const grid: (string | null)[][] = [];
    const mLabels: { col: number; label: string }[] = [];
    let currentWeek: (string | null)[] = Array(startDow).fill(null);
    let lastMonth = -1;

    for (let dt = new Date(start); dt <= end; dt.setUTCDate(dt.getUTCDate() + 1)) {
      const m = dt.getUTCMonth();
      if (m !== lastMonth) {
        mLabels.push({ col: grid.length, label: MONTH_SHORT[m] });
        lastMonth = m;
      }
      const iso = dt.toISOString().slice(0, 10);
      currentWeek.push(iso);
      if (currentWeek.length === 7) {
        grid.push(currentWeek);
        currentWeek = [];
      }
    }
    if (currentWeek.length > 0) {
      while (currentWeek.length < 7) currentWeek.push(null);
      grid.push(currentWeek);
    }
    return { weeks: grid, monthLabels: mLabels, minVal: minV, maxVal: maxV, populatedCount: vals.length };
  }, [year, days, metric]);

  if (!year || !days.length) return null;

  const cellColor = (v: number | null | undefined) => {
    if (v == null) return 'bg-stone-100';
    const span = Math.max(maxVal - minVal, 0.001);
    const ratio = (v - minVal) / span;
    if (metric === 'sleep_hr') {
      if (ratio >= 0.75) return 'bg-violet-700';
      if (ratio >= 0.5) return 'bg-violet-500';
      if (ratio >= 0.25) return 'bg-violet-300';
      return 'bg-violet-100';
    }
    if (metric === 'rhr_bpm') {
      // Lower RHR is calmer/fitter; higher is warmer rose
      if (ratio >= 0.75) return 'bg-rose-600';
      if (ratio >= 0.5) return 'bg-rose-400';
      if (ratio >= 0.25) return 'bg-rose-200';
      return 'bg-emerald-200';
    }
    if (metric === 'weight_lb') {
      if (ratio >= 0.75) return 'bg-sky-700';
      if (ratio >= 0.5) return 'bg-sky-500';
      if (ratio >= 0.25) return 'bg-sky-300';
      return 'bg-sky-100';
    }
    // steps (teal)
    if (ratio >= 0.75) return 'bg-teal-800';
    if (ratio >= 0.5) return 'bg-teal-600';
    if (ratio >= 0.25) return 'bg-teal-400';
    return 'bg-teal-200';
  };

  const fmtVal = (v: number | null | undefined) => {
    if (v == null) return 'No data';
    if (metric === 'steps') return `${Math.round(v).toLocaleString()} steps`;
    if (metric === 'sleep_hr') return `${v.toFixed(1)} hrs sleep`;
    if (metric === 'rhr_bpm') return `${v.toFixed(0)} bpm RHR`;
    return `${v.toFixed(1)} lb`;
  };

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
            <Calendar className="h-4 w-4 text-teal-700" />
            {year} Daily Biometric Heatmap
          </h2>
          <p className="text-xs text-stone-500">
            {populatedCount.toLocaleString()} tracked days in {year} · click any day square to open its Day Health Snapshot &amp; Timeline link
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
          {(
            [
              ['steps', 'Steps'],
              ['sleep_hr', 'Sleep'],
              ['rhr_bpm', 'Resting HR'],
              ['weight_lb', 'Weight'],
            ] as [HeatmapMetric, string][]
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMetric(k)}
              className={`rounded-md px-2.5 py-1 transition-colors ${
                metric === k ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="inline-block min-w-[720px]">
          {/* Month labels row */}
          <div className="mb-1 flex text-[10px] text-stone-400">
            {weeks.map((_, wi) => {
              const ml = monthLabels.find((m) => m.col === wi);
              return (
                <div key={wi} className="w-[14px] shrink-0 text-left">
                  {ml ? ml.label : ''}
                </div>
              );
            })}
          </div>

          {/* 7 rows x ~53 cols */}
          <div className="flex gap-[2px]">
            {weeks.map((wk, wi) => (
              <div key={wi} className="flex flex-col gap-[2px]">
                {wk.map((iso, di) => {
                  if (!iso) {
                    return <div key={di} className="h-[12px] w-[12px]" />;
                  }
                  const rec = dayMap.get(iso);
                  const val = rec ? rec[metric] : null;
                  return (
                    <button
                      key={iso}
                      type="button"
                      onClick={() => onSelectDay(iso)}
                      title={`${iso}: ${fmtVal(val)}`}
                      className={`h-[12px] w-[12px] rounded-[2px] transition-transform hover:scale-125 hover:ring-1 hover:ring-stone-800 ${cellColor(val)}`}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ============================================================================
 * 3. Day Health Snapshot Slide-Out Drawer (/api/health/day)
 * ========================================================================== */

export function HealthDayDrawer({
  dateDay,
  onClose,
  onInspectItem,
}: {
  dateDay: string | null;
  onClose: () => void;
  onInspectItem: (itemId: string) => void;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['health-day', dateDay],
    queryFn: () => api.getHealthDayVitals(dateDay!),
    enabled: Boolean(dateDay),
  });

  if (!dateDay) return null;

  const v = data?.vitals;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-stone-900/35"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-stone-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-5 py-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-teal-700">
              Day Health Snapshot
            </div>
            <h3 className="mt-0.5 font-mono text-lg font-bold text-stone-900">{dateDay}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
            aria-label="Close day snapshot"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/timeline?date=${encodeURIComponent(dateDay)}`}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Calendar className="h-3.5 w-3.5" />
              View {dateDay} on Timeline →
            </Link>
            <Link
              to={`/reader?date_from=${encodeURIComponent(dateDay)}&date_to=${encodeURIComponent(dateDay)}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
            >
              Items in Reader
            </Link>
          </div>

          {isLoading ? (
            <div className="py-10 text-center text-xs text-stone-500">Loading vitals for {dateDay}...</div>
          ) : !data?.has_data ? (
            <div className="rounded-xl border border-dashed border-stone-200 p-6 text-center text-xs text-stone-500">
              No biometric, workout, or clinical records indexed for {dateDay}.
            </div>
          ) : (
            <>
              {v && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                      Daily Biometrics
                    </h4>
                    {v.sources?.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {v.sources.map((s) => (
                          <span
                            key={s}
                            className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600"
                          >
                            {formatSourcePlatform(s)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {v.steps != null && (
                      <MiniVital icon={Footprints} label="Steps" value={v.steps.toLocaleString()} sub={v.distance_mi ? `${v.distance_mi} mi` : undefined} />
                    )}
                    {v.sleep_hr != null && (
                      <MiniVital icon={Moon} label="Sleep" value={`${v.sleep_hr.toFixed(2)} hrs`} sub={v.sleep_score ? `Score ${Math.round(v.sleep_score)}` : undefined} />
                    )}
                    {v.rhr_bpm != null && (
                      <MiniVital icon={HeartPulse} label="Resting HR" value={`${Math.round(v.rhr_bpm)} bpm`} sub={v.hrv_rmssd ? `HRV ${Math.round(v.hrv_rmssd)} ms` : undefined} />
                    )}
                    {v.weight_lb != null && (
                      <MiniVital icon={Scale} label="Weight" value={`${v.weight_lb} lb`} />
                    )}
                    {v.readiness_score != null && (
                      <MiniVital icon={Activity} label="Readiness" value={`${Math.round(v.readiness_score)}`} />
                    )}
                  </div>
                </div>
              )}

              {(data.workouts?.length ?? 0) > 0 && (
                <div className="space-y-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-stone-500">
                    <Dumbbell className="h-3.5 w-3.5 text-teal-700" />
                    Workouts ({data.workouts.length})
                  </h4>
                  <div className="space-y-2">
                    {data.workouts.map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-stone-900">{w.activity_type}</div>
                          <div className="text-[11px] text-stone-500">
                            {w.duration_sec ? `${Math.round(w.duration_sec / 60)} min` : 'Logged session'}
                            {w.distance_m ? ` · ${(w.distance_m / 1609.344).toFixed(2)} mi` : ''}
                            {w.avg_hr ? ` · ${Math.round(w.avg_hr)} bpm` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onInspectItem(w.item_id)}
                          className="font-semibold text-teal-700 hover:underline"
                        >
                          Inspect
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(data.clinical?.length ?? 0) > 0 && (
                <div className="space-y-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-stone-500">
                    <FileHeart className="h-3.5 w-3.5 text-rose-600" />
                    Clinical Events ({data.clinical.length})
                  </h4>
                  <div className="space-y-2">
                    {data.clinical.map((c) => (
                      <div
                        key={c.id}
                        className="flex items-start justify-between gap-2 rounded-xl border border-rose-200/70 bg-rose-50/40 px-3 py-2.5 text-xs"
                      >
                        <div>
                          <div className="text-[10px] font-semibold uppercase text-rose-700">
                            {c.record_type.replace('_', ' ')}
                          </div>
                          <div className="font-semibold text-stone-900">{c.name}</div>
                          {(c.value_text || c.institution) && (
                            <div className="text-[11px] text-stone-500">
                              {[c.value_text, c.institution].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onInspectItem(c.item_id)}
                          className="shrink-0 font-semibold text-teal-700 hover:underline"
                        >
                          Inspect
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function MiniVital({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3">
      <div className="flex items-center justify-between text-[11px] text-stone-500">
        <span>{label}</span>
        <Icon className="h-3.5 w-3.5 text-teal-700" />
      </div>
      <div className="mt-1 font-mono text-sm font-bold text-stone-900">{value}</div>
      {sub && <div className="text-[10px] text-stone-500">{sub}</div>}
    </div>
  );
}

/* ============================================================================
 * 4. Anatomy Region Slide-Out Drawer (standardized per project rules)
 * ========================================================================== */

export function HealthAnatomyDrawer({
  region,
  onClose,
  onInspectItem,
}: {
  region: HealthAnatomyRegion | null;
  onClose: () => void;
  onInspectItem: (itemId: string) => void;
}) {
  if (!region) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-stone-900/35"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-lg flex-col border-l border-stone-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b border-stone-200 px-5 py-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-teal-700">
              Anatomy &amp; Surgical History
            </div>
            <h3 className="mt-0.5 text-base font-bold text-stone-900">{region.title}</h3>
            {region.year_span && <div className="text-xs text-stone-500">{region.year_span}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
            aria-label="Close anatomy details"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 text-xs leading-relaxed text-teal-950">
            <strong>In plain terms: </strong>
            {region.plain_term}
          </div>
          <div className="space-y-2.5">
            {region.events.map((ev, idx) => (
              <div
                key={`${ev.date_day}-${idx}`}
                className="flex items-start justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50/60 p-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-mono font-semibold text-teal-800">{ev.date_day || 'Summary'}</div>
                  <div className="mt-0.5 font-medium text-stone-900">{ev.name}</div>
                  <div className="mt-0.5 text-[11px] text-stone-500">
                    {ev.institution || formatSourcePlatform(ev.source_platform)}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  {ev.item_id && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onInspectItem(ev.item_id);
                      }}
                      className="font-semibold text-teal-700 hover:underline"
                    >
                      Inspect
                    </button>
                  )}
                  {ev.date_day && ev.date_day.length === 10 && (
                    <Link
                      to={`/timeline?date=${encodeURIComponent(ev.date_day)}`}
                      className="text-[11px] font-medium text-stone-600 hover:text-teal-700 hover:underline"
                    >
                      Timeline →
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
