import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Cake,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Flower2,
  Heart,
  MapPin,
  Sparkles,
  User,
} from 'lucide-react';
import type { AnalyticsTimelineOnThisDayResponse } from '../api/client';
import {
  computeAgeAtDate,
  formatContentType,
  formatSourcePlatform,
} from '../lib/labels';
import { itemThumbnailUrl } from '../lib/mediaUrls';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const READABLE_TYPES = new Set([
  'email', 'chat_log', 'sms_log', 'call_log', 'voicemail',
  'blog_post', 'note', 'social_post', 'document', 'transcript', 'web_archive',
]);

interface Props {
  monthDay: string; // MM-DD
  data?: AnalyticsTimelineOnThisDayResponse;
  isLoading: boolean;
  birthDate?: string | null;
  onChangeMonthDay: (nextMmDd: string) => void;
  onInspectItem: (itemId: string) => void;
  onOpenFullDay: (isoDay: string) => void;
}

function shiftMonthDay(mmDd: string, delta: number): string {
  const [m, d] = mmDd.split('-').map(Number);
  // Use leap year 2024 so Feb 29 is preserved cleanly
  const dt = new Date(Date.UTC(2024, (m || 1) - 1, (d || 1) + delta));
  return `${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function getTodayMmDd(): string {
  const now = new Date();
  return `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function TimelineOnThisDayView({
  monthDay,
  data,
  isLoading,
  birthDate,
  onChangeMonthDay,
  onInspectItem,
  onOpenFullDay,
}: Props) {
  const [mNum, dNum] = monthDay.split('-').map(Number);
  const monthIdx = Math.max(0, Math.min(11, (mNum || 1) - 1));
  const maxDay = DAYS_IN_MONTH[monthIdx];
  const dayNum = Math.max(1, Math.min(maxDay, dNum || 1));
  const currentYear = new Date().getFullYear();

  const updateMonth = (nextMIdx: number) => {
    const clampedDay = Math.min(dayNum, DAYS_IN_MONTH[nextMIdx]);
    onChangeMonthDay(`${String(nextMIdx + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`);
  };

  const updateDay = (nextD: number) => {
    onChangeMonthDay(`${String(monthIdx + 1).padStart(2, '0')}-${String(nextD).padStart(2, '0')}`);
  };

  const familyEvents = data?.family_events || [];
  const years = data?.years || [];

  return (
    <div className="space-y-4">
      {/* Month / Day Selector Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-stone-900">
            <Sparkles className="h-4 w-4 text-amber-500" />
            On This Day:
          </span>

          <button
            type="button"
            onClick={() => onChangeMonthDay(shiftMonthDay(monthDay, -1))}
            className="rounded-lg border border-stone-200 bg-stone-50 p-1.5 text-stone-600 hover:bg-stone-100"
            title="Previous day"
            aria-label="Previous day"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          <select
            value={monthIdx}
            onChange={(e) => updateMonth(Number(e.target.value))}
            className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-medium text-stone-800"
            aria-label="Select month"
          >
            {MONTHS.map((name, idx) => (
              <option key={name} value={idx}>
                {name}
              </option>
            ))}
          </select>

          <select
            value={dayNum}
            onChange={(e) => updateDay(Number(e.target.value))}
            className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-mono font-medium text-stone-800"
            aria-label="Select day of month"
          >
            {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onChangeMonthDay(shiftMonthDay(monthDay, 1))}
            className="rounded-lg border border-stone-200 bg-stone-50 p-1.5 text-stone-600 hover:bg-stone-100"
            title="Next day"
            aria-label="Next day"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onChangeMonthDay(getTodayMmDd())}
            className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
          >
            Today
          </button>
        </div>

        {data && (
          <div className="text-stone-500">
            <strong className="font-mono text-stone-800">{data.total_items.toLocaleString()}</strong> items across{' '}
            <strong className="font-mono text-stone-800">{data.distinct_years}</strong>{' '}
            {data.distinct_years === 1 ? 'year' : 'years'}
          </div>
        )}
      </div>

      {/* Family Milestones on this Month-Day */}
      {familyEvents.length > 0 && (
        <section className="rounded-2xl border border-rose-200/80 bg-rose-50/40 p-4">
          <div className="mb-2 text-xs font-semibold text-rose-950">
            Family Milestones on {MONTHS[monthIdx]} {dayNum}
          </div>
          <div className="flex flex-wrap gap-2">
            {familyEvents.map((ev) => {
              const isBirth = ev.event_type === 'birth';
              const isMarriage = ev.event_type === 'marriage';
              const targetUrl = ev.individual_id
                ? `/family?individual=${encodeURIComponent(ev.individual_id)}`
                : ev.person_id
                  ? `/people?person=${encodeURIComponent(ev.person_id)}`
                  : '/family';
              return (
                <Link
                  key={ev.id}
                  to={targetUrl}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/80 bg-white px-3 py-1.5 text-xs shadow-2xs hover:border-rose-300"
                >
                  {isBirth ? (
                    <Cake className="h-3.5 w-3.5 text-rose-600" />
                  ) : isMarriage ? (
                    <Heart className="h-3.5 w-3.5 text-violet-600" />
                  ) : (
                    <Flower2 className="h-3.5 w-3.5 text-stone-500" />
                  )}
                  <span className="font-semibold text-stone-900">{ev.display_name}</span>
                  {ev.year && <span className="font-mono text-[11px] text-stone-500">{ev.year}</span>}
                  {ev.kinship_label && (
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                      {ev.kinship_label}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Year-by-Year Memory Sections */}
      {isLoading ? (
        <div className="flex h-64 items-center justify-center rounded-2xl border border-stone-200 bg-white text-sm text-stone-500">
          Loading memories for {MONTHS[monthIdx]} {dayNum}...
        </div>
      ) : years.length === 0 ? (
        <div className="flex h-56 flex-col items-center justify-center gap-2 rounded-2xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
          <Calendar className="h-6 w-6 text-stone-300" />
          <span>No archive items found on {MONTHS[monthIdx]} {dayNum} matching the current filters.</span>
          <span className="text-xs text-stone-400">Try stepping to another date or clearing filters.</span>
        </div>
      ) : (
        <div className="space-y-5">
          {years.map((yrGroup) => {
            const yearsAgo = currentYear - yrGroup.year;
            const agoLabel =
              yearsAgo === 0 ? 'This year' : yearsAgo === 1 ? '1 year ago' : `${yearsAgo} years ago`;
            const ageThatYear = computeAgeAtDate(yrGroup.date, birthDate);
            return (
              <section
                key={yrGroup.year}
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-amber-100 px-2.5 py-0.5 font-mono text-sm font-bold text-amber-950">
                      {yrGroup.year}
                    </span>
                    <span className="text-xs font-medium text-stone-500">{agoLabel}</span>
                    {ageThatYear !== null && (
                      <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800">
                        Age {ageThatYear}
                      </span>
                    )}
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] text-stone-600">
                      {yrGroup.total_count} {yrGroup.total_count === 1 ? 'item' : 'items'}
                    </span>
                    {yrGroup.places.length > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs text-stone-500">
                        <MapPin className="h-3 w-3 text-teal-700" />
                        {yrGroup.places.join(' · ')}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenFullDay(yrGroup.date)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 hover:underline"
                  >
                    Open Full Day <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {yrGroup.items.map((item) => {
                    const isReadable = READABLE_TYPES.has(item.content_type);
                    return (
                      <div
                        key={item.id}
                        className="flex gap-3 rounded-xl border border-stone-200/80 bg-stone-50/40 p-3 text-xs transition hover:border-teal-300 hover:bg-white"
                      >
                        {item.has_thumbnail && (
                          <button
                            type="button"
                            onClick={() => onInspectItem(item.id)}
                            className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-stone-200 bg-stone-100"
                          >
                            <img
                              src={itemThumbnailUrl(item.id)}
                              alt={item.title}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          </button>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="rounded bg-stone-200/70 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                              {formatContentType(item.content_type)}
                            </span>
                            {item.source_platform && (
                              <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-500">
                                {formatSourcePlatform(item.source_platform)}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onInspectItem(item.id)}
                            className="mt-1 block w-full truncate text-left font-semibold text-stone-900 hover:text-teal-800"
                            title={item.title}
                          >
                            {item.title}
                          </button>
                          {item.snippet && (
                            <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-stone-600">
                              {item.snippet}
                            </p>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                            <div className="flex flex-wrap items-center gap-1 text-stone-500">
                              {item.people.slice(0, 2).map((p) => (
                                <span
                                  key={p.person_id}
                                  className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 font-medium text-amber-900"
                                >
                                  <User className="h-2.5 w-2.5 text-amber-600" />
                                  {p.display_name}
                                </span>
                              ))}
                            </div>
                            <div className="flex items-center gap-2 font-medium">
                              {isReadable && (
                                <Link
                                  to={`/reader?item=${encodeURIComponent(item.id)}`}
                                  className="inline-flex items-center gap-0.5 text-stone-600 hover:text-teal-800 hover:underline"
                                >
                                  <BookOpen className="h-3 w-3" />
                                  Read
                                </Link>
                              )}
                              <button
                                type="button"
                                onClick={() => onInspectItem(item.id)}
                                className="text-teal-700 hover:underline"
                              >
                                Inspect
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
