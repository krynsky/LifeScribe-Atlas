import { useMemo } from 'react';
import { Calendar, ChevronDown, ChevronUp, Flame, Shuffle } from 'lucide-react';
import type { AnalyticsTimelineActivityResponse } from '../api/client';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Props {
  data?: AnalyticsTimelineActivityResponse;
  isLoading: boolean;
  selectedYear: number | null;
  selectedDateFrom?: string;
  selectedDateTo?: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectYear: (year: number) => void;
  onSelectDay: (isoDay: string) => void;
  onRandomDay: () => void;
}

function formatShortMonthDay(iso: string): string {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function cellIntensityClass(count: number, maxCount: number): string {
  if (count <= 0) return 'bg-stone-100 hover:bg-stone-200';
  const ratio = maxCount > 0 ? count / maxCount : 0;
  if (count === 1 || ratio <= 0.12) return 'bg-teal-100 hover:bg-teal-200';
  if (ratio <= 0.35) return 'bg-teal-300 hover:bg-teal-400';
  if (ratio <= 0.65) return 'bg-teal-500 hover:bg-teal-600';
  return 'bg-teal-700 hover:bg-teal-800';
}

export function TimelineYearHeatmap({
  data,
  isLoading,
  selectedYear,
  selectedDateFrom,
  selectedDateTo,
  collapsed,
  onToggleCollapse,
  onSelectYear,
  onSelectDay,
  onRandomDay,
}: Props) {
  const activeYear = selectedYear ?? data?.year ?? null;

  const { weeks, monthLabels, countsMap } = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of data?.days || []) {
      map.set(d.date, d.count);
    }

    if (!activeYear) {
      return {
        weeks: [] as ({ iso: string; count: number; inYear: boolean } | null)[][],
        monthLabels: [] as { col: number; label: string }[],
        countsMap: map,
      };
    }

    const jan1 = new Date(Date.UTC(activeYear, 0, 1));
    const dec31 = new Date(Date.UTC(activeYear, 11, 31));
    const startDow = jan1.getUTCDay(); // 0 = Sun .. 6 = Sat

    const gridWeeks: ({ iso: string; count: number; inYear: boolean } | null)[][] = [];
    const mLabels: { col: number; label: string }[] = [];
    const seenMonths = new Set<number>();

    let currentWeek: ({ iso: string; count: number; inYear: boolean } | null)[] = [];
    for (let i = 0; i < startDow; i++) {
      currentWeek.push(null);
    }

    const cursor = new Date(jan1.getTime());
    while (cursor <= dec31) {
      const m = cursor.getUTCMonth();
      const d = cursor.getUTCDate();
      const iso = `${activeYear}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (!seenMonths.has(m)) {
        seenMonths.add(m);
        mLabels.push({ col: gridWeeks.length, label: MONTHS_SHORT[m] });
      }
      currentWeek.push({ iso, count: map.get(iso) || 0, inYear: true });
      if (currentWeek.length === 7) {
        gridWeeks.push(currentWeek);
        currentWeek = [];
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    if (currentWeek.length > 0) {
      while (currentWeek.length < 7) currentWeek.push(null);
      gridWeeks.push(currentWeek);
    }

    return { weeks: gridWeeks, monthLabels: mLabels, countsMap: map };
  }, [activeYear, data?.days]);

  const maxCount = data?.max_day_count || 0;
  const availableYears = data?.available_years || [];
  const busiestDays = data?.busiest_days || [];
  const hasPopulatedDays = (data?.days?.length || 0) > 0;

  return (
    <section className="rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 font-semibold text-stone-800">
            <Calendar className="h-3.5 w-3.5 text-teal-700" />
            Activity Calendar
          </span>

          {availableYears.length > 0 && activeYear != null && (
            <select
              value={activeYear}
              onChange={(e) => onSelectYear(Number(e.target.value))}
              className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 font-mono text-xs font-semibold text-stone-800"
              aria-label="Select heatmap year"
            >
              {availableYears.map((y) => (
                <option key={y.year} value={y.year}>
                  {y.year} ({y.count.toLocaleString()})
                </option>
              ))}
            </select>
          )}

          {data && activeYear != null && (
            <span className="text-[11px] text-stone-500">
              <strong className="font-mono text-stone-700">{data.active_days_count}</strong> active{' '}
              {data.active_days_count === 1 ? 'day' : 'days'} ·{' '}
              <strong className="font-mono text-stone-700">{data.total_entries.toLocaleString()}</strong> entries
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasPopulatedDays && (
            <button
              type="button"
              onClick={onRandomDay}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
              title="Jump to a random active day in this year"
            >
              <Shuffle className="h-3 w-3 text-teal-700" />
              Time Machine
            </button>
          )}

          <button
            type="button"
            onClick={onToggleCollapse}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-stone-500 hover:bg-stone-100 hover:text-stone-800"
          >
            {collapsed ? (
              <>
                Show Calendar <ChevronDown className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                Hide <ChevronUp className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="mt-3 space-y-2.5">
          {isLoading && !data ? (
            <div className="flex h-24 items-center justify-center text-stone-400">
              Loading year activity...
            </div>
          ) : weeks.length === 0 ? (
            <div className="flex h-16 items-center justify-center text-stone-400">
              No dated activity matches the current filters.
            </div>
          ) : (
            <div className="overflow-x-auto pb-1">
              <div className="inline-block min-w-max">
                {/* Month header row */}
                <div className="relative mb-1 ml-6 h-3.5 text-[10px] font-medium text-stone-400">
                  {monthLabels.map((m) => (
                    <span
                      key={m.label}
                      className="absolute top-0"
                      style={{ left: `${m.col * 13}px` }}
                    >
                      {m.label}
                    </span>
                  ))}
                </div>

                {/* Grid: weekday labels + 52/53 week columns */}
                <div className="flex items-start gap-1.5">
                  <div className="grid grid-rows-7 gap-[2px] pt-[1px] text-[9px] leading-[11px] text-stone-400">
                    <span className="h-[11px]" />
                    <span className="h-[11px]">M</span>
                    <span className="h-[11px]" />
                    <span className="h-[11px]">W</span>
                    <span className="h-[11px]" />
                    <span className="h-[11px]">F</span>
                    <span className="h-[11px]" />
                  </div>

                  <div className="flex gap-[2px]">
                    {weeks.map((week, wIdx) => (
                      <div key={wIdx} className="grid grid-rows-7 gap-[2px]">
                        {week.map((cell, dIdx) => {
                          if (!cell) {
                            return <div key={dIdx} className="h-[11px] w-[11px]" />;
                          }
                          const isSelected = Boolean(
                            selectedDateFrom &&
                              (cell.iso === selectedDateFrom ||
                                (selectedDateTo && cell.iso >= selectedDateFrom && cell.iso <= selectedDateTo)),
                          );
                          const cnt = countsMap.get(cell.iso) || 0;
                          const cls = cellIntensityClass(cnt, maxCount);
                          return (
                            <button
                              key={cell.iso}
                              type="button"
                              onClick={() => onSelectDay(cell.iso)}
                              title={`${cell.iso} · ${cnt} ${cnt === 1 ? 'entry' : 'entries'}`}
                              aria-label={`${cell.iso}: ${cnt} entries`}
                              className={`h-[11px] w-[11px] rounded-[2px] transition-colors ${cls} ${
                                isSelected ? 'ring-2 ring-stone-900 ring-offset-1' : ''
                              }`}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Footer: Busiest Days Quick-Jumps + Legend */}
          {weeks.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                {busiestDays.length > 0 && (
                  <>
                    <span className="inline-flex items-center gap-1 font-medium text-stone-500">
                      <Flame className="h-3 w-3 text-amber-500" />
                      Busiest in {activeYear}:
                    </span>
                    {busiestDays.map((bd) => {
                      const active = selectedDateFrom === bd.date && (!selectedDateTo || selectedDateTo === bd.date);
                      return (
                        <button
                          key={bd.date}
                          type="button"
                          onClick={() => onSelectDay(bd.date)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                            active
                              ? 'border-teal-600 bg-teal-50 text-teal-900'
                              : 'border-stone-200 bg-stone-50 text-stone-700 hover:border-teal-300 hover:bg-teal-50/60'
                          }`}
                        >
                          <span>{formatShortMonthDay(bd.date)}</span>
                          <span className="font-mono text-[10px] text-stone-500">{bd.count}</span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>

              <div className="flex items-center gap-1 text-[10px] text-stone-400">
                <span>Less</span>
                <span className="h-2.5 w-2.5 rounded-[2px] bg-stone-100" />
                <span className="h-2.5 w-2.5 rounded-[2px] bg-teal-100" />
                <span className="h-2.5 w-2.5 rounded-[2px] bg-teal-300" />
                <span className="h-2.5 w-2.5 rounded-[2px] bg-teal-500" />
                <span className="h-2.5 w-2.5 rounded-[2px] bg-teal-700" />
                <span>More</span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
