import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Cake,
  Calendar,
  Camera,
  Dumbbell,
  Flower2,
  Footprints,
  Heart,
  HeartPulse,
  HelpCircle,
  Landmark,
  MapPin,
  Moon,
  Tag,
  User,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildExplorerUrl,
  type AnalyticsTimelineYearReviewResponse,
} from '../api/client';
import { computeAgeAtDate, TYPE_CATEGORIES } from '../lib/labels';
import { itemThumbnailUrl } from '../lib/mediaUrls';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Props {
  year: number;
  data?: AnalyticsTimelineYearReviewResponse;
  isLoading: boolean;
  birthDate?: string | null;
  onClose: () => void;
  onInspectYear: (year: number) => void;
  onInspectItem: (itemId: string) => void;
  onJumpToMonth: (year: number, month: number) => void;
  onOpenTagDrawer: (conceptId: string, label: string) => void;
  onExplainGap?: (year: number) => void;
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  return n.toLocaleString();
}

function formatSleep(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function TimelineYearReviewPanel({
  year,
  data,
  isLoading,
  birthDate,
  onClose,
  onInspectYear,
  onInspectItem,
  onJumpToMonth,
  onOpenTagDrawer,
  onExplainGap,
}: Props) {
  const navigate = useNavigate();
  const ageInYear = computeAgeAtDate(`${year}-12-31`, birthDate);

  const chartData = (data?.monthly_series || []).map((m) => ({
    ...m,
    label: MONTH_SHORT[m.month - 1] || String(m.month),
  }));

  return (
    <section className="space-y-4 rounded-2xl border-2 border-teal-200 bg-white p-5 shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Calendar className="h-4 w-4 text-teal-700" />
            <h2 className="text-base font-semibold text-stone-900">{year} — Year in Review</h2>
            {ageInYear !== null && (
              <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800">
                Age {ageInYear}
              </span>
            )}
          </div>
          {data && (
            <p className="mt-1 text-xs text-stone-500">
              <strong className="font-mono text-stone-800">{data.total_items.toLocaleString()}</strong> dated items ·{' '}
              <strong className="font-mono text-stone-800">{formatCompact(data.total_words)}</strong> words ·{' '}
              <strong className="font-mono text-stone-800">{data.active_days_count}</strong> active days · Click any month bar to open its feed
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
          {onExplainGap && (
            <button
              type="button"
              onClick={() => onExplainGap(year)}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-amber-900 hover:bg-amber-100"
              title="Inspect source boundaries, offline folders, and extraction failures for this year"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Explain Gap
            </button>
          )}
          <button
            type="button"
            onClick={() => onInspectYear(year)}
            className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-1.5 text-stone-700 hover:bg-stone-100"
          >
            Inspect All Items
          </button>
          <button
            type="button"
            onClick={() => onJumpToMonth(year, 1)}
            className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-white hover:bg-teal-800"
          >
            Open in Feed <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
            title="Close Year in Review"
            aria-label="Close Year in Review"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {isLoading || !data ? (
        <div className="flex h-48 items-center justify-center text-sm text-stone-500">
          Loading {year} Year in Review...
        </div>
      ) : (
        <>
          {/* Monthly Activity Bar Chart (click month -> jump into Feed) */}
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                onClick={(state) => {
                  const lbl = state?.activeLabel ? String(state.activeLabel) : '';
                  const found = chartData.find((m) => m.label === lbl);
                  if (found) onJumpToMonth(year, found.month);
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#4b5574' }} />
                <YAxis tick={{ fontSize: 11, fill: '#4b5574' }} width={36} />
                <Tooltip contentStyle={{ borderRadius: '12px', borderColor: '#dce2f3', fontSize: '12px' }} />
                {TYPE_CATEGORIES.map((s) => (
                  <Bar key={s.key} dataKey={s.key} name={s.label} stackId="m" fill={s.color} cursor="pointer" />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Health, Finance & Family Summary Strip */}
          {(data.health || data.finance || data.family_events.length > 0) && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {data.health && (
                <Link
                  to={`/health?year=${year}`}
                  className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-rose-200/80 bg-rose-50/50 px-3 py-1.5 font-medium text-rose-950 hover:bg-rose-100/60"
                >
                  <HeartPulse className="h-3.5 w-3.5 text-rose-600" />
                  {data.health.avg_steps != null && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Footprints className="h-3 w-3 text-rose-600" />
                      {data.health.avg_steps.toLocaleString()} avg steps
                    </span>
                  )}
                  {data.health.avg_sleep_min != null && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Moon className="h-3 w-3 text-indigo-600" />
                      {formatSleep(data.health.avg_sleep_min)} avg sleep
                    </span>
                  )}
                  {data.health.workouts_count > 0 && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Dumbbell className="h-3 w-3 text-rose-600" />
                      {data.health.workouts_count} workouts
                    </span>
                  )}
                </Link>
              )}

              {data.finance && (
                <Link
                  to={`/finance?tab=spending&year=${data.year}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3 py-1.5 font-medium text-emerald-950 hover:bg-emerald-100/60"
                  title={`Open ${data.year} Spending & Cash Flow`}
                >
                  <Landmark className="h-3.5 w-3.5 text-emerald-700" />
                  <span className="font-mono">{data.finance.transactions_count.toLocaleString()} txs</span>
                  {data.finance.total_spend > 0 && (
                    <span className="font-mono">
                      · ${Math.round(data.finance.total_spend).toLocaleString()} spent
                    </span>
                  )}
                </Link>
              )}

              {data.family_events.map((ev) => {
                const isBirth = ev.event_type === 'birth';
                const isMarriage = ev.event_type === 'marriage';
                const url = ev.individual_id
                  ? `/family?individual=${encodeURIComponent(ev.individual_id)}`
                  : '/family';
                return (
                  <Link
                    key={ev.id}
                    to={url}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-medium ${
                      isBirth
                        ? 'border-rose-200 bg-rose-50/70 text-rose-900'
                        : isMarriage
                          ? 'border-violet-200 bg-violet-50/70 text-violet-900'
                          : 'border-stone-200 bg-stone-100 text-stone-700'
                    }`}
                  >
                    {isBirth ? (
                      <Cake className="h-3.5 w-3.5 text-rose-600" />
                    ) : isMarriage ? (
                      <Heart className="h-3.5 w-3.5 text-violet-600" />
                    ) : (
                      <Flower2 className="h-3.5 w-3.5 text-stone-500" />
                    )}
                    <span>{ev.display_name}</span>
                    <span className="font-mono text-[10px] opacity-75">{ev.date}</span>
                  </Link>
                );
              })}
            </div>
          )}

          {/* 3-Column Highlights: Top People | Top Places | Top Tags */}
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-stone-200/80 bg-stone-50/50 p-3 text-xs">
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-stone-800">
                <User className="h-3.5 w-3.5 text-amber-600" />
                Top People in {year}
              </div>
              {data.top_people.length === 0 ? (
                <div className="text-[11px] text-stone-400">No linked people this year.</div>
              ) : (
                <div className="space-y-1">
                  {data.top_people.map((p) => (
                    <button
                      key={p.person_id}
                      type="button"
                      onClick={() =>
                        navigate(
                          `${buildExplorerUrl({ person_id: p.person_id, person_name: p.display_name })}&year_from=${year}&year_to=${year}`,
                        )
                      }
                      className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left hover:bg-white"
                    >
                      <span className="truncate font-medium text-stone-800">{p.display_name}</span>
                      <span className="ml-2 font-mono text-[11px] text-amber-800">{p.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-stone-200/80 bg-stone-50/50 p-3 text-xs">
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-stone-800">
                <MapPin className="h-3.5 w-3.5 text-teal-700" />
                Top Places in {year}
              </div>
              {data.top_places.length === 0 ? (
                <div className="text-[11px] text-stone-400">No geotagged places this year.</div>
              ) : (
                <div className="space-y-1">
                  {data.top_places.map((pl) => (
                    <Link
                      key={pl.label}
                      to={`/map?date_from=${year}-01-01&date_to=${year}-12-31`}
                      className="flex w-full items-center justify-between rounded-md px-1.5 py-1 hover:bg-white"
                    >
                      <span className="truncate font-medium text-stone-800">{pl.label}</span>
                      <span className="ml-2 font-mono text-[11px] text-teal-800">{pl.count}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-stone-200/80 bg-stone-50/50 p-3 text-xs">
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-stone-800">
                <Tag className="h-3.5 w-3.5 text-violet-600" />
                Top Tags in {year}
              </div>
              {data.top_tags.length === 0 ? (
                <div className="text-[11px] text-stone-400">No canonical tags this year.</div>
              ) : (
                <div className="space-y-1">
                  {data.top_tags.map((t) => (
                    <button
                      key={t.concept_id}
                      type="button"
                      onClick={() => onOpenTagDrawer(t.concept_id, t.label)}
                      className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left hover:bg-white"
                    >
                      <span className="truncate font-medium text-stone-800">{t.label}</span>
                      <span className="ml-2 font-mono text-[11px] text-violet-800">{t.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Photo Highlights Strip */}
          {data.photo_highlights.length > 0 && (
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                <Camera className="h-3.5 w-3.5 text-amber-600" />
                Photo Highlights from {year}
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {data.photo_highlights.map((photo) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => onInspectItem(photo.id)}
                    title={photo.title}
                    className="group relative aspect-square overflow-hidden rounded-xl border border-stone-200 bg-stone-100 text-left"
                  >
                    <img
                      src={itemThumbnailUrl(photo.id)}
                      alt={photo.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    {(photo.place || photo.primary_date) && (
                      <div className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/75 to-transparent px-2 py-1 text-[10px] font-medium text-white">
                        {photo.place || photo.primary_date?.slice(0, 10)}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
