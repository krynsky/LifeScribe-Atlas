import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { CalendarRange, ChevronDown, ChevronUp } from 'lucide-react';

interface YearBin {
  year: number;
  count: number;
}

interface Props {
  years: YearBin[];
  isLoading?: boolean;
  activeYear?: number | null;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onSelectYear?: (year: number) => void;
  title?: string;
  compact?: boolean;
}

export function ReaderTimelineStrip({
  years,
  isLoading = false,
  activeYear = null,
  collapsed = false,
  onToggleCollapse,
  onSelectYear,
  title = 'Results Over Time',
  compact = false,
}: Props) {
  if (!isLoading && years.length === 0) return null;

  const totalDated = years.reduce((acc, y) => acc + y.count, 0);
  const spanLabel =
    years.length > 0
      ? years[0].year === years[years.length - 1].year
        ? String(years[0].year)
        : `${years[0].year}–${years[years.length - 1].year}`
      : '';

  if (compact) {
    return (
      <div className="rounded-xl border border-stone-200 bg-stone-50/60 px-3 py-2">
        <div className="mb-1 flex items-center justify-between text-[11px] text-stone-500">
          <span className="inline-flex items-center gap-1 font-medium text-stone-700">
            <CalendarRange className="h-3 w-3 text-teal-700" />
            {title}
          </span>
          <span className="font-mono text-[10px]">
            {spanLabel} · {totalDated.toLocaleString()} dated
          </span>
        </div>
        <div className="h-12 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={years}
              margin={{ top: 2, right: 2, left: 2, bottom: 0 }}
              onClick={(e) => {
                const yr = Number(e?.activeLabel);
                if (yr && onSelectYear) onSelectYear(yr);
              }}
            >
              <XAxis
                dataKey="year"
                tick={{ fontSize: 9, fill: '#626f91' }}
                axisLine={false}
                tickLine={false}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <Tooltip
                cursor={{ fill: 'rgba(64, 84, 178, 0.08)' }}
                contentStyle={{
                  borderRadius: '10px',
                  borderColor: '#dce2f3',
                  fontSize: '11px',
                  padding: '4px 8px',
                }}
                formatter={(val) => [`${Number(val ?? 0).toLocaleString()} items`, 'Count']}
              />
              <Bar dataKey="count" radius={[2, 2, 0, 0]} className={onSelectYear ? 'cursor-pointer' : undefined}>
                {years.map((entry) => (
                  <Cell
                    key={entry.year}
                    fill={activeYear === entry.year ? '#4054b2' : '#afc0ff'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  return (
    <section className="rounded-2xl border border-stone-200 bg-white px-4 py-2.5 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-stone-800">
            <CalendarRange className="h-3.5 w-3.5 text-teal-700" />
            {title}
          </span>
          {spanLabel && (
            <span className="text-[11px] text-stone-500">
              {spanLabel} · {totalDated.toLocaleString()} dated items
              {onSelectYear ? ' · click a year to filter' : ''}
            </span>
          )}
        </div>
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-stone-500 hover:bg-stone-100 hover:text-stone-800"
          >
            {collapsed ? (
              <>
                Show <ChevronDown className="h-3 w-3" />
              </>
            ) : (
              <>
                Hide <ChevronUp className="h-3 w-3" />
              </>
            )}
          </button>
        )}
      </div>

      {!collapsed && (
        <div className="mt-2 h-16 w-full">
          {isLoading && years.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[11px] text-stone-400">
              Loading timeline distribution…
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={years}
                margin={{ top: 2, right: 4, left: 4, bottom: 0 }}
                onClick={(e) => {
                  const yr = Number(e?.activeLabel);
                  if (yr && onSelectYear) onSelectYear(yr);
                }}
              >
                <XAxis
                  dataKey="year"
                  tick={{ fontSize: 10, fill: '#626f91' }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={24}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(64, 84, 178, 0.08)' }}
                  contentStyle={{
                    borderRadius: '10px',
                    borderColor: '#dce2f3',
                    fontSize: '11px',
                    padding: '5px 10px',
                  }}
                  formatter={(val) => [`${Number(val ?? 0).toLocaleString()} items`, 'Matching']}
                />
                <Bar dataKey="count" radius={[3, 3, 0, 0]} className={onSelectYear ? 'cursor-pointer' : undefined}>
                  {years.map((entry) => (
                    <Cell
                      key={entry.year}
                      fill={
                        activeYear === entry.year
                          ? '#4054b2'
                          : activeYear !== null
                            ? '#cbd5e1'
                            : '#7185e4'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      )}
    </section>
  );
}
