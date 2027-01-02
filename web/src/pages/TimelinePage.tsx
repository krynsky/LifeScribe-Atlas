import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  Cake,
  Calendar,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Dumbbell,
  FileHeart,
  FileText,
  Flame,
  Flower2,
  Footprints,
  GitFork,
  Heart,
  HeartPulse,
  Info,
  Landmark,
  Layers,
  ListOrdered,
  Mail,
  Map as MapIcon,
  MapPin,
  MessageSquare,
  Moon,
  Navigation,
  Phone,
  Sparkles,
  Tag,
  User,
  Video,
  Voicemail,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  api,
  buildExplorerUrl,
  formatDuration,
  type AnalyticsFilterParams,
  type TimelineDaySummary,
  type TimelineFeedEntry,
} from '../api/client';
import { AnalyticsFilterBar } from '../components/AnalyticsFilterBar';
import { buildScopedUrl, parseAnalyticsFiltersFromParams } from '../lib/filterScope';
import { CalendarDatePicker } from '../components/CalendarDatePicker';
import { FilteredItemsDrawer, type FilteredItemsDrawerRequest } from '../components/FilteredItemsDrawer';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { MiniMapPreview } from '../components/MiniMapPreview';
import { TimelineGapPanel } from '../components/TimelineGapPanel';
import { TimelineOnThisDayView } from '../components/TimelineOnThisDayView';
import { TimelineYearHeatmap } from '../components/TimelineYearHeatmap';
import { TimelineYearReviewPanel } from '../components/TimelineYearReviewPanel';
import {
  computeAgeAtDate,
  formatContentType,
  formatLocationKind,
  formatSourcePlatform,
  TYPE_CATEGORIES,
} from '../lib/labels';
import {
  formatActivityLabel,
  formatDistanceMeters,
  formatDwellDuration,
  formatPlaceTitle,
  formatTimeShort,
  shiftIsoDate,
} from '../lib/mapLayers';
import { itemThumbnailUrl } from '../lib/mediaUrls';

const COMM_CONTENT_TYPES = new Set(['email', 'chat_log', 'sms_log', 'call_log', 'voicemail']);
const READABLE_CONTENT_TYPES = new Set([
  'email',
  'chat_log',
  'sms_log',
  'call_log',
  'voicemail',
  'blog_post',
  'note',
  'social_post',
  'document',
  'transcript',
  'web_archive',
]);

type ViewMode = 'feed' | 'on_this_day' | 'overview';
type FeedRangeMode = 'day' | 'range';

function getTodayMmDd(): string {
  const now = new Date();
  return `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function lastDayOfMonth(year: number, month1Based: number): string {
  const d = new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
  return `${year}-${String(month1Based).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  return n.toLocaleString();
}

type GroupedStreamBlock =
  | { kind: 'entry'; entry: TimelineFeedEntry; index: number }
  | { kind: 'photo_strip'; entries: TimelineFeedEntry[]; startIndex: number }
  | { kind: 'finance_group'; entries: TimelineFeedEntry[]; startIndex: number };

function groupStreamBlocks(entries: TimelineFeedEntry[]): GroupedStreamBlock[] {
  const blocks: GroupedStreamBlock[] = [];
  let i = 0;
  while (i < entries.length) {
    const cur = entries[i];
    if (cur.entry_type === 'finance_transaction') {
      let j = i + 1;
      while (j < entries.length && entries[j].entry_type === 'finance_transaction') {
        j++;
      }
      blocks.push({ kind: 'finance_group', entries: entries.slice(i, j), startIndex: i });
      i = j;
      continue;
    }
    const isStandalonePhoto =
      cur.entry_type === 'item' && cur.content_type === 'photo' && cur.has_thumbnail;
    if (isStandalonePhoto) {
      let j = i + 1;
      while (
        j < entries.length &&
        entries[j].entry_type === 'item' &&
        entries[j].content_type === 'photo' &&
        entries[j].has_thumbnail
      ) {
        j++;
      }
      if (j - i >= 3) {
        blocks.push({ kind: 'photo_strip', entries: entries.slice(i, j), startIndex: i });
        i = j;
        continue;
      }
    }
    blocks.push({ kind: 'entry', entry: cur, index: i });
    i++;
  }
  return blocks;
}

function formatUsdSigned(amount: number): string {
  const abs = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `-$${abs}` : `+$${abs}`;
}

function formatClinicalTypeLabel(raw?: string): string {
  if (!raw) return 'Clinical';
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatFriendlyDayHeader(isoDay: string): string {
  const parts = isoDay.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDay;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function formatSleepMinutes(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  if (h <= 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatUsdCompact(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

export function TimelinePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialDate = searchParams.get('date') || '';
  const initialFrom = searchParams.get('date_from') || '';
  const initialTo = searchParams.get('date_to') || '';
  const initialView = (searchParams.get('view') as ViewMode | null) || 'feed';

  const [viewMode, setViewMode] = useState<ViewMode>(initialView);
  const [filters, setFilters] = useState<AnalyticsFilterParams>(() =>
    parseAnalyticsFiltersFromParams(searchParams),
  );

  // Toggleable feed layers
  const [includeItems, setIncludeItems] = useState<boolean>(true);
  const [includeLocations, setIncludeLocations] = useState<boolean>(true);
  const [includeHealth, setIncludeHealth] = useState<boolean>(true);
  const [includeFinance, setIncludeFinance] = useState<boolean>(false);
  const [includeFamily, setIncludeFamily] = useState<boolean>(true);
  const [expandedFinanceGroups, setExpandedFinanceGroups] = useState<Record<string, boolean>>({});

  // Overview chart state
  const [granularity, setGranularity] = useState<'decade' | 'year' | 'month'>('year');
  const [chartMode, setChartMode] = useState<'bar' | 'area'>('bar');
  const [overviewMetric, setOverviewMetric] = useState<'items' | 'words'>('items');
  const [reviewYear, setReviewYear] = useState<number | null>(null);
  const [gapExplainYear, setGapExplainYear] = useState<number | null>(null);

  // On This Day view state
  const [otdMonthDay, setOtdMonthDay] = useState<string>(() => {
    const md = searchParams.get('month_day');
    if (md && /^\d{2}-\d{2}$/.test(md)) return md;
    return getTodayMmDd();
  });

  // Chronological feed state
  const [feedRangeMode, setFeedRangeMode] = useState<FeedRangeMode>(initialFrom ? 'range' : 'day');
  const [selectedDay, setSelectedDay] = useState<string>(initialDate);
  const [dateFrom, setDateFrom] = useState<string>(initialFrom);
  const [dateTo, setDateTo] = useState<string>(initialTo || initialFrom);
  const [timeFrom, setTimeFrom] = useState<string>('');
  const [timeTo, setTimeTo] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [heatmapYear, setHeatmapYear] = useState<number | null>(() => {
    const seed = initialDate || initialFrom;
    if (seed && seed.length >= 4 && /^\d{4}/.test(seed)) return Number(seed.slice(0, 4));
    return null;
  });
  const [heatmapCollapsed, setHeatmapCollapsed] = useState<boolean>(false);
  const [expandedMaps, setExpandedMaps] = useState<Record<string, boolean>>({});
  const [expandedMeta, setExpandedMeta] = useState<Record<string, boolean>>({});
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [filteredDrawer, setFilteredDrawer] = useState<FilteredItemsDrawerRequest | null>(null);

  const { data: facets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
    staleTime: 30000,
  });

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: api.getProfile,
    staleTime: 60000,
  });

  const activeFeedFrom = feedRangeMode === 'day' ? selectedDay || undefined : dateFrom || undefined;
  const activeFeedTo = feedRangeMode === 'day' ? selectedDay || undefined : dateTo || dateFrom || undefined;

  const { data: overviewData, isLoading: isOverviewLoading } = useQuery({
    queryKey: ['analytics-timeline', granularity, filters],
    queryFn: () => api.getAnalyticsTimeline({ ...filters, granularity }),
    enabled: viewMode === 'overview',
  });

  const { data: yearReviewData, isLoading: isYearReviewLoading } = useQuery({
    queryKey: ['analytics-timeline-year-review', reviewYear, filters],
    queryFn: () => api.getAnalyticsTimelineYearReview({ ...filters, year: reviewYear! }),
    enabled: viewMode === 'overview' && reviewYear !== null,
  });

  const { data: gapExplainData, isLoading: isGapExplainLoading } = useQuery({
    queryKey: ['analytics-timeline-gap-explain', gapExplainYear, filters],
    queryFn: () => api.getAnalyticsTimelineGapExplain({ ...filters, year: gapExplainYear! }),
    enabled: viewMode === 'overview' && gapExplainYear !== null,
  });

  const { data: otdData, isLoading: isOtdLoading } = useQuery({
    queryKey: ['analytics-timeline-otd', otdMonthDay, filters],
    queryFn: () => api.getAnalyticsTimelineOnThisDay({ ...filters, month_day: otdMonthDay }),
    enabled: viewMode === 'on_this_day',
  });

  const { data: feedData, isLoading: isFeedLoading } = useQuery({
    queryKey: [
      'analytics-timeline-feed',
      filters,
      activeFeedFrom,
      activeFeedTo,
      timeFrom,
      timeTo,
      sortOrder,
      includeItems,
      includeLocations,
      includeHealth,
      includeFinance,
      includeFamily,
    ],
    queryFn: () =>
      api.getAnalyticsTimelineFeed({
        ...filters,
        date_from: activeFeedFrom,
        date_to: activeFeedTo,
        time_from: timeFrom || undefined,
        time_to: timeTo || undefined,
        include_items: includeItems,
        include_locations: includeLocations,
        include_health: includeHealth,
        include_finance: includeFinance,
        include_family: includeFamily,
        sort: sortOrder,
      }),
    enabled: viewMode === 'feed',
  });

  const { data: activityData, isLoading: isActivityLoading } = useQuery({
    queryKey: ['analytics-timeline-activity', heatmapYear, filters],
    queryFn: () =>
      api.getAnalyticsTimelineActivity({
        ...filters,
        year: heatmapYear ?? undefined,
      }),
    enabled: viewMode === 'feed',
    placeholderData: (prev) => prev,
  });

  // Sync the date picker & heatmap year with the backend's auto-selected latest date on first load
  useEffect(() => {
    if (viewMode !== 'feed' || !feedData?.date_from) return;
    if (feedRangeMode === 'day' && !selectedDay) {
      setSelectedDay(feedData.date_from);
    } else if (feedRangeMode === 'range' && !dateFrom) {
      setDateFrom(shiftIsoDate(feedData.date_from, -6));
      setDateTo(feedData.date_from);
    }
    if (heatmapYear === null && feedData.date_from.length >= 4) {
      const yr = Number(feedData.date_from.slice(0, 4));
      if (!Number.isNaN(yr)) setHeatmapYear(yr);
    }
  }, [viewMode, feedRangeMode, selectedDay, dateFrom, heatmapYear, feedData?.date_from]);

  const series = overviewData?.series || [];

  const jumpToDay = (isoDay: string) => {
    setViewMode('feed');
    setFeedRangeMode('day');
    setSelectedDay(isoDay);
    setDateFrom(isoDay);
    setDateTo(isoDay);
    if (isoDay.length >= 4) {
      const yr = Number(isoDay.slice(0, 4));
      if (!Number.isNaN(yr)) setHeatmapYear(yr);
    }
  };

  const jumpToMonth = (year: number, month1Based: number) => {
    const start = `${year}-${String(month1Based).padStart(2, '0')}-01`;
    const end = lastDayOfMonth(year, month1Based);
    setViewMode('feed');
    setFeedRangeMode('range');
    setDateFrom(start);
    setDateTo(end);
    setSelectedDay(start);
    setHeatmapYear(year);
  };

  const handleOverviewPeriodClick = (row: { period: string; year_from: number; year_to: number }) => {
    if (granularity === 'decade') {
      setGranularity('year');
      setFilters((prev) => ({ ...prev, year_from: row.year_from, year_to: row.year_to }));
      setReviewYear(null);
      return;
    }
    if (granularity === 'year') {
      setReviewYear(row.year_from);
      return;
    }
    // Month granularity: YYYY-MM -> jump straight into Chronological Feed for that month
    const mMatch = /^(\d{4})-(\d{2})$/.exec(row.period);
    if (mMatch) {
      jumpToMonth(Number(mMatch[1]), Number(mMatch[2]));
    } else {
      handleDrillPeriod(row.period, row.year_from, row.year_to);
    }
  };

  const handleRandomActiveDay = () => {
    const days = activityData?.days || [];
    if (days.length === 0) return;
    const candidates = days.length > 1 ? days.filter((d) => d.date !== selectedDay) : days;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    if (pick) jumpToDay(pick.date);
  };

  const handleDrillPeriod = (period: string, yearFrom: number, yearTo: number) => {
    setFilteredDrawer({
      title: `Period: ${period}`,
      subtitle: 'Click any item to inspect or edit its metadata without leaving the Timeline.',
      filters: {
        ...filters,
        year_from: yearFrom,
        year_to: yearTo,
      },
    });
  };

  const openOnMap = (day?: string) => {
    if (day) {
      navigate(buildScopedUrl('/map', { date: day, filters }));
      return;
    }
    if (feedRangeMode === 'day' && (selectedDay || feedData?.date_from)) {
      navigate(buildScopedUrl('/map', { date: selectedDay || feedData!.date_from!, filters }));
    } else if (activeFeedFrom) {
      const to = activeFeedTo || activeFeedFrom;
      navigate(buildScopedUrl('/map', { date_from: activeFeedFrom, date_to: to, filters }));
    } else {
      navigate(buildScopedUrl('/map', { filters }));
    }
  };

  const toggleMap = (key: string) => setExpandedMaps((prev) => ({ ...prev, [key]: !prev[key] }));
  const toggleMeta = (key: string) => setExpandedMeta((prev) => ({ ...prev, [key]: !prev[key] }));

  const renderCommIcon = (contentType: string) => {
    if (contentType === 'chat_log' || contentType === 'sms_log') {
      return <MessageSquare className="h-2.5 w-2.5" />;
    }
    if (contentType === 'call_log') {
      return <Phone className="h-2.5 w-2.5" />;
    }
    if (contentType === 'voicemail') {
      return <Voicemail className="h-2.5 w-2.5" />;
    }
    return <Mail className="h-2.5 w-2.5" />;
  };

  const renderDaySummaryStrip = (isoDay: string, summary?: TimelineDaySummary) => {
    if (!summary) return null;
    const hasPlaces = summary.places.length > 0 || (summary.total_distance_meters ?? 0) > 0;
    const hasHealth = Boolean(summary.health);
    const hasFinance = Boolean(summary.finance && summary.finance.transactions_count > 0);
    const hasPeople = summary.people.length > 0;
    const hasFamily = summary.family_events.length > 0;

    if (!hasPlaces && !hasHealth && !hasFinance && !hasPeople && !hasFamily) return null;

    const health = summary.health;
    const finance = summary.finance;
    const dayYear = Number(isoDay.slice(0, 4));

    return (
      <div className="space-y-2 rounded-2xl border border-stone-200/90 bg-white/90 px-3.5 py-2.5 text-xs shadow-2xs">
        {/* Top Row: Places, Health, Finance pills */}
        {(hasPlaces || hasHealth || hasFinance) && (
          <div className="flex flex-wrap items-center gap-2">
            {hasPlaces && (
              <button
                type="button"
                onClick={() => openOnMap(isoDay)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200/80 bg-teal-50/70 px-2.5 py-1 text-[11px] font-medium text-teal-900 hover:bg-teal-100/70"
              >
                <MapPin className="h-3 w-3 shrink-0 text-teal-700" />
                <span className="truncate max-w-[260px]">
                  {summary.places.length > 0 ? summary.places.slice(0, 3).join(' · ') : 'Mapped activity'}
                </span>
                {summary.total_distance_meters != null && summary.total_distance_meters > 0 && (
                  <span className="font-mono text-[10px] text-teal-700">
                    ({formatDistanceMeters(summary.total_distance_meters)})
                  </span>
                )}
              </button>
            )}

            {hasHealth && health && (
              <Link
                to={`/health?year=${isoDay.slice(0, 4)}&date=${encodeURIComponent(isoDay)}`}
                className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-rose-200/80 bg-rose-50/60 px-2.5 py-1 text-[11px] font-medium text-rose-950 hover:bg-rose-100/60"
                title={`Open Personal Health Hub for ${isoDay}`}
              >
                <HeartPulse className="h-3 w-3 shrink-0 text-rose-600" />
                {health.steps != null && (
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Footprints className="h-3 w-3 text-rose-600" />
                    {health.steps.toLocaleString()}
                  </span>
                )}
                {health.sleep_total_min != null && (
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Moon className="h-3 w-3 text-indigo-600" />
                    {formatSleepMinutes(health.sleep_total_min)}
                    {health.sleep_score != null ? ` (${health.sleep_score})` : ''}
                  </span>
                )}
                {health.readiness_score != null && (
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Activity className="h-3 w-3 text-emerald-600" />
                    Ready {health.readiness_score}
                  </span>
                )}
                {health.rhr_bpm != null && (
                  <span className="font-mono text-rose-800">{health.rhr_bpm} bpm</span>
                )}
                {health.workouts_count > 0 && (
                  <span className="inline-flex items-center gap-1 text-rose-900">
                    <Dumbbell className="h-3 w-3 text-rose-600" />
                    {health.workout_minutes > 0 ? `${health.workout_minutes}m ` : ''}
                    {health.workout_types.length > 0
                      ? health.workout_types.slice(0, 2).join(', ')
                      : `${health.workouts_count} workout${health.workouts_count === 1 ? '' : 's'}`}
                  </span>
                )}
              </Link>
            )}

            {hasFinance && finance && (
              <Link
                to={`/finance?tab=ledger&date=${encodeURIComponent(isoDay)}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/60 px-2.5 py-1 text-[11px] font-medium text-emerald-950 hover:bg-emerald-100/60"
                title={`View ${isoDay} transactions in Finance Ledger`}
              >
                <Landmark className="h-3 w-3 shrink-0 text-emerald-700" />
                <span>
                  {finance.transactions_count} {finance.transactions_count === 1 ? 'tx' : 'txs'}
                </span>
                {finance.total_spend > 0 && (
                  <span className="font-mono text-emerald-900">· {formatUsdCompact(finance.total_spend)} spent</span>
                )}
                {finance.total_income > 0 && (
                  <span className="font-mono text-emerald-700">· +{formatUsdCompact(finance.total_income)}</span>
                )}
              </Link>
            )}
          </div>
        )}

        {/* People of the Day */}
        {hasPeople && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500">
              <User className="h-3 w-3 text-amber-600" />
              People:
            </span>
            {summary.people.map((person) => (
              <button
                key={person.person_id}
                type="button"
                onClick={() =>
                  navigate(
                    `${buildExplorerUrl({ person_id: person.person_id, person_name: person.display_name })}&date=${encodeURIComponent(isoDay)}`,
                  )
                }
                className="inline-flex items-center gap-1 rounded-full border border-amber-200/80 bg-amber-50/60 px-2 py-0.5 text-[11px] font-medium text-amber-950 hover:border-amber-300 hover:bg-amber-100/70"
              >
                <span>{person.display_name}</span>
                {person.count && person.count > 1 && (
                  <span className="font-mono text-[10px] text-amber-700">{person.count}</span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Family Milestones / Birthdays on this date */}
        {hasFamily && (
          <div className="flex flex-wrap items-center gap-1.5">
            {summary.family_events.map((ev) => {
              const isBirth = ev.event_type === 'birth';
              const targetUrl = ev.individual_id
                ? `/family?individual=${encodeURIComponent(ev.individual_id)}`
                : ev.person_id
                  ? `/people?person=${encodeURIComponent(ev.person_id)}`
                  : '/family';
              const yearsDiff = ev.year != null && !Number.isNaN(dayYear) ? dayYear - ev.year : null;
              const label = ev.is_exact_year
                ? isBirth
                  ? `Born on this day`
                  : `Passed on this day`
                : isBirth
                  ? yearsDiff != null && yearsDiff > 0
                    ? `Birthday (Age ${yearsDiff})`
                    : 'Birthday'
                  : ev.year != null
                    ? `In Memoriam (${ev.year})`
                    : 'In Memoriam';
              return (
                <Link
                  key={ev.id}
                  to={targetUrl}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    isBirth
                      ? 'border-rose-200 bg-rose-50/70 text-rose-900 hover:bg-rose-100/80'
                      : 'border-stone-200 bg-stone-100/80 text-stone-700 hover:bg-stone-200/70'
                  }`}
                >
                  {isBirth ? <Cake className="h-3 w-3 text-rose-600" /> : <Flower2 className="h-3 w-3 text-stone-500" />}
                  <span className="font-semibold">{ev.display_name}</span>
                  <span className="text-[10px] opacity-80">· {label}</span>
                  {ev.kinship_label && (
                    <span className="text-[10px] opacity-70">({ev.kinship_label})</span>
                  )}
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderPhotoStrip = (entries: TimelineFeedEntry[], key: string) => {
    const firstTime = entries[0]?.local_time ? formatTimeShort(entries[0].timestamp) : null;
    const lastTime = entries[entries.length - 1]?.local_time
      ? formatTimeShort(entries[entries.length - 1].timestamp)
      : null;
    const timeRange =
      firstTime && lastTime && firstTime !== lastTime ? `${firstTime} – ${lastTime}` : firstTime || '';
    const placeHint = entries.find((e) => e.city || e.place_label);
    const placeText = placeHint
      ? [placeHint.city, placeHint.country].filter(Boolean).join(', ') || placeHint.place_label || ''
      : '';

    return (
      <div
        key={key}
        className="rounded-xl border border-amber-200/80 bg-white p-3.5 text-xs shadow-2xs"
      >
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {timeRange && (
              <span className="font-mono text-[11px] font-semibold text-stone-700">{timeRange}</span>
            )}
            <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
              <Camera className="h-2.5 w-2.5" />
              {entries.length} Photos
            </span>
            {placeText && (
              <span className="inline-flex items-center gap-1 text-[11px] text-stone-500">
                <MapPin className="h-3 w-3 text-teal-700" />
                {placeText}
              </span>
            )}
          </div>
          <span className="text-[11px] text-stone-400">Click any photo to inspect</span>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
          {entries.map((photo) => (
            <button
              key={photo.item_id}
              type="button"
              onClick={() => setInspectItemId(photo.item_id)}
              title={`${photo.title}${photo.local_time ? ` (${formatTimeShort(photo.timestamp)})` : ''}`}
              className="group relative aspect-square overflow-hidden rounded-lg border border-stone-200 bg-stone-100 text-left hover:ring-2 hover:ring-teal-500/50"
            >
              <img
                src={itemThumbnailUrl(photo.item_id)}
                alt={photo.title}
                loading="lazy"
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
              />
              {photo.local_time && (
                <span className="absolute right-1 bottom-1 rounded bg-black/65 px-1 py-0.5 font-mono text-[9px] text-white">
                  {formatTimeShort(photo.timestamp)}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderEntryCard = (entry: TimelineFeedEntry, key: string) => {
    const hasCoords = entry.latitude != null && entry.longitude != null;

    if (entry.entry_type === 'health_workout') {
      return (
        <div
          key={key}
          className="rounded-xl border border-rose-200/80 bg-rose-50/40 px-3.5 py-2.5 text-xs shadow-2xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {entry.local_time && (
                <span className="font-mono text-[11px] font-semibold text-stone-700">
                  {formatTimeShort(entry.timestamp)}
                  {entry.end_timestamp && <> – {formatTimeShort(entry.end_timestamp)}</>}
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-md bg-rose-100 px-2 py-0.5 font-medium text-rose-900">
                <Dumbbell className="h-3 w-3" />
                {entry.activity_type || entry.title}
              </span>
              {entry.duration_seconds != null && entry.duration_seconds > 0 && (
                <span className="font-mono text-stone-600">{formatDwellDuration(entry.duration_seconds)}</span>
              )}
              {entry.distance_meters != null && entry.distance_meters > 0 && (
                <span className="font-mono font-medium text-rose-900">
                  · {formatDistanceMeters(entry.distance_meters)}
                </span>
              )}
              {entry.calories != null && entry.calories > 0 && (
                <span className="inline-flex items-center gap-0.5 font-mono text-stone-600">
                  · <Flame className="h-3 w-3 text-amber-600" />
                  {entry.calories.toLocaleString()} kcal
                </span>
              )}
              {entry.avg_hr != null && (
                <span className="inline-flex items-center gap-0.5 font-mono text-rose-800">
                  · <HeartPulse className="h-3 w-3" />
                  {entry.avg_hr} bpm{entry.peak_hr ? ` (max ${entry.peak_hr})` : ''}
                </span>
              )}
              {entry.source_platform && (
                <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] text-stone-600">
                  {formatSourcePlatform(entry.source_platform)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Link
                to={`/health?tab=workouts${entry.timestamp?.length >= 4 ? `&year=${entry.timestamp.slice(0, 4)}` : ''}${entry.timestamp?.length >= 10 ? `&date=${encodeURIComponent(entry.timestamp.slice(0, 10))}` : ''}`}
                className="text-[11px] font-medium text-rose-700 hover:underline"
              >
                Health Hub
              </Link>
              <button
                type="button"
                onClick={() => setInspectItemId(entry.item_id)}
                className="font-medium text-teal-700 hover:underline"
              >
                Inspect
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (entry.entry_type === 'health_clinical') {
      const flag = (entry.abnormal_flag || '').toLowerCase();
      const flagCls =
        flag === 'high' || flag === 'low' || flag === 'abnormal'
          ? 'bg-amber-100 text-amber-900'
          : flag === 'normal'
            ? 'bg-emerald-100 text-emerald-900'
            : 'bg-stone-100 text-stone-700';
      return (
        <div
          key={key}
          className="rounded-xl border border-rose-200/70 bg-white px-3.5 py-2.5 text-xs shadow-2xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {entry.local_time && (
                  <span className="font-mono text-[11px] font-semibold text-stone-700">
                    {formatTimeShort(entry.timestamp)}
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-medium text-rose-900">
                  <FileHeart className="h-2.5 w-2.5" />
                  {formatClinicalTypeLabel(entry.record_type)}
                </span>
                {entry.value_display && (
                  <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-stone-900">
                    {entry.value_display}
                  </span>
                )}
                {flag && (
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium capitalize ${flagCls}`}>
                    {flag}
                  </span>
                )}
                {entry.source_platform && (
                  <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                    {formatSourcePlatform(entry.source_platform)}
                  </span>
                )}
              </div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{entry.title}</div>
              {(entry.provider || entry.institution) && (
                <div className="mt-0.5 text-[11px] text-stone-500">
                  {[entry.provider, entry.institution].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Link
                to={`/health?tab=labs${entry.timestamp?.length >= 4 ? `&year=${entry.timestamp.slice(0, 4)}` : ''}${entry.timestamp?.length >= 10 ? `&date=${encodeURIComponent(entry.timestamp.slice(0, 10))}` : ''}`}
                className="text-[11px] font-medium text-rose-700 hover:underline"
              >
                Health Hub
              </Link>
              <button
                type="button"
                onClick={() => setInspectItemId(entry.item_id)}
                className="font-medium text-teal-700 hover:underline"
              >
                Inspect
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (entry.entry_type === 'family_event') {
      const isBirth = entry.event_type === 'birth';
      const isMarriage = entry.event_type === 'marriage';
      const targetUrl = entry.individual_id
        ? `/family?individual=${encodeURIComponent(entry.individual_id)}`
        : entry.person_id
          ? `/people?person=${encodeURIComponent(entry.person_id)}`
          : '/family';
      return (
        <div
          key={key}
          className={`rounded-xl border px-3.5 py-2.5 text-xs shadow-2xs ${
            isBirth
              ? 'border-rose-200 bg-rose-50/40'
              : isMarriage
                ? 'border-violet-200 bg-violet-50/40'
                : 'border-stone-200 bg-stone-50/80'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                  isBirth
                    ? 'bg-rose-100 text-rose-900'
                    : isMarriage
                      ? 'bg-violet-100 text-violet-900'
                      : 'bg-stone-200 text-stone-800'
                }`}
              >
                {isBirth ? (
                  <Cake className="h-3 w-3" />
                ) : isMarriage ? (
                  <Heart className="h-3 w-3" />
                ) : (
                  <Flower2 className="h-3 w-3" />
                )}
                {entry.kinship_label || 'Family Milestone'}
              </span>
              <span className="text-sm font-semibold text-stone-900">{entry.title}</span>
              {entry.place_label && (
                <span className="inline-flex items-center gap-1 text-[11px] text-stone-500">
                  <MapPin className="h-3 w-3 text-teal-700" />
                  {entry.place_label}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Link to={targetUrl} className="inline-flex items-center gap-1 font-medium text-violet-700 hover:underline">
                <GitFork className="h-3 w-3" />
                Family Hub
              </Link>
              <button
                type="button"
                onClick={() => setInspectItemId(entry.item_id)}
                className="font-medium text-teal-700 hover:underline"
              >
                Inspect
              </button>
            </div>
          </div>
        </div>
      );
    }

    const isActivity = entry.entry_type === 'location_event' && entry.location_kind === 'activity';
    const isVisit = entry.entry_type === 'location_event' && entry.location_kind !== 'activity';
    const isMedia = entry.content_type === 'photo' || entry.content_type === 'video';
    const isComm = COMM_CONTENT_TYPES.has(entry.content_type);
    const isReadable = entry.entry_type === 'item' && READABLE_CONTENT_TYPES.has(entry.content_type);
    const attachments = entry.attachments || [];
    const primaryThumbAttachment = !entry.has_thumbnail
      ? attachments.find((a) => a.has_thumbnail)
      : undefined;
    const extraAttachments = primaryThumbAttachment
      ? attachments.filter((a) => a.item_id !== primaryThumbAttachment.item_id)
      : attachments;
    const mapOpen = Boolean(expandedMaps[key]);
    const metaOpen = Boolean(expandedMeta[key]);
    const hasRawMeta = entry.metadata && Object.keys(entry.metadata).length > 0;
    const entryPeople = (entry.people || []).filter((p) => !p.is_primary_user);
    const entryTags = entry.tags || [];

    if (isActivity) {
      return (
        <div
          key={key}
          className="rounded-xl border border-sky-200/80 bg-sky-50/50 px-3.5 py-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-sky-100 px-2 py-0.5 font-medium text-sky-900">
                <Navigation className="h-3 w-3" />
                {formatActivityLabel(entry.activity_type)}
              </span>
              <span className="font-mono text-stone-600">
                {formatTimeShort(entry.timestamp)}
                {entry.end_timestamp && <> – {formatTimeShort(entry.end_timestamp)}</>}
              </span>
              {entry.duration_seconds != null && (
                <span className="font-mono text-stone-500">· {formatDwellDuration(entry.duration_seconds)}</span>
              )}
              {entry.distance_meters != null && (
                <span className="font-mono font-medium text-sky-900">
                  · {formatDistanceMeters(entry.distance_meters)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {hasCoords && (
                <button
                  type="button"
                  onClick={() => toggleMap(key)}
                  className="font-medium text-sky-800 hover:underline"
                >
                  {mapOpen ? 'Hide Route' : 'Show Route'}
                </button>
              )}
              {hasRawMeta && (
                <button
                  type="button"
                  onClick={() => toggleMeta(key)}
                  className="text-stone-500 hover:text-stone-800 hover:underline"
                >
                  {metaOpen ? 'Hide JSON' : 'Raw'}
                </button>
              )}
            </div>
          </div>

          {mapOpen && hasCoords && (
            <div className="mt-2.5">
              <MiniMapPreview
                latitude={entry.latitude!}
                longitude={entry.longitude!}
                endLatitude={entry.end_latitude}
                endLongitude={entry.end_longitude}
                label={formatActivityLabel(entry.activity_type)}
              />
            </div>
          )}

          {metaOpen && hasRawMeta && (
            <pre className="mt-2 max-h-32 overflow-auto rounded-lg bg-stone-900 p-2 font-mono text-[10px] text-stone-100">
              {JSON.stringify(entry.metadata, null, 2)}
            </pre>
          )}
        </div>
      );
    }

    return (
      <div
        key={key}
        className={`rounded-xl border bg-white p-3.5 text-xs shadow-2xs transition hover:border-stone-300 ${
          isVisit ? 'border-teal-200/80' : isMedia ? 'border-amber-200/80' : 'border-stone-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            {/* Thumbnail for photos or primary attached social photo */}
            {entry.has_thumbnail ? (
              <button
                type="button"
                onClick={() => setInspectItemId(entry.item_id)}
                className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-stone-200 bg-stone-100"
              >
                <img
                  src={itemThumbnailUrl(entry.item_id)}
                  alt={entry.title}
                  className="h-full w-full object-cover"
                  loading="lazy"
                />
              </button>
            ) : primaryThumbAttachment ? (
              <button
                type="button"
                onClick={() => setInspectItemId(primaryThumbAttachment.item_id)}
                title="Inspect attached photo"
                className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-stone-200 bg-stone-100 hover:ring-2 hover:ring-teal-500/40"
              >
                <img
                  src={itemThumbnailUrl(primaryThumbAttachment.item_id)}
                  alt={primaryThumbAttachment.title}
                  className="h-full w-full object-cover"
                  loading="lazy"
                />
              </button>
            ) : null}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {entry.local_time && (
                  <span className="font-mono text-[11px] font-semibold text-stone-700">
                    {formatTimeShort(entry.timestamp)}
                    {entry.end_timestamp && <> – {formatTimeShort(entry.end_timestamp)}</>}
                  </span>
                )}
                {entry.duration_seconds != null && isVisit && (
                  <span className="rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-teal-800">
                    {formatDwellDuration(entry.duration_seconds)}
                  </span>
                )}
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    isVisit
                      ? 'bg-teal-100 text-teal-900'
                      : isMedia
                        ? 'bg-amber-100 text-amber-900'
                        : isComm
                          ? 'bg-sky-100 text-sky-900'
                          : 'bg-stone-100 text-stone-700'
                  }`}
                >
                  {isVisit && <MapPin className="h-2.5 w-2.5" />}
                  {entry.content_type === 'photo' && <Camera className="h-2.5 w-2.5" />}
                  {entry.content_type === 'video' && <Video className="h-2.5 w-2.5" />}
                  {isComm && renderCommIcon(entry.content_type)}
                  {!isVisit && !isMedia && !isComm && <FileText className="h-2.5 w-2.5" />}
                  {isVisit ? formatLocationKind(entry.location_kind) : formatContentType(entry.content_type)}
                </span>
                {entry.source_platform && !isVisit && (
                  <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                    {formatSourcePlatform(entry.source_platform)}
                  </span>
                )}
                <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-500">
                  {entry.domain}
                </span>
              </div>

              <div className="mt-1 truncate text-sm font-semibold text-stone-900">
                {isVisit ? formatPlaceTitle(entry) : entry.title}
              </div>

              {entry.snippet && (
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-stone-600">
                  {entry.snippet}
                </p>
              )}

              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                {(entry.place_label || entry.city || entry.country) && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3 text-teal-700" />
                    {[entry.city, entry.region, entry.country].filter(Boolean).join(', ') || entry.place_label}
                  </span>
                )}
                {entry.content_type === 'video' && entry.duration_seconds != null && (
                  <span>Duration: {formatDuration(entry.duration_seconds)}</span>
                )}
                {entry.word_count != null && entry.word_count > 0 && (
                  <span>{entry.word_count.toLocaleString()} words</span>
                )}
              </div>

              {/* Canonical People & Tags chips */}
              {(entryPeople.length > 0 || entryTags.length > 0) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {entryPeople.map((person) => (
                    <button
                      key={person.person_id}
                      type="button"
                      onClick={() =>
                        navigate(
                          buildExplorerUrl({ person_id: person.person_id, person_name: person.display_name }),
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-100"
                    >
                      <User className="h-2.5 w-2.5 text-amber-600" />
                      {person.display_name}
                    </button>
                  ))}
                  {entryTags.map((t) => (
                    <button
                      key={t.concept_id}
                      type="button"
                      onClick={() =>
                        setFilteredDrawer({
                          title: `Tag: ${t.label}`,
                          subtitle: 'Archive items tagged with this concept',
                          filters: { concept_id: t.concept_id },
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-800 hover:bg-violet-100"
                    >
                      <Tag className="h-2.5 w-2.5 text-violet-500" />
                      {t.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Inline attached media chips/thumbnails for grouped social posts */}
              {extraAttachments.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {extraAttachments.map((att) =>
                    att.has_thumbnail ? (
                      <button
                        key={att.item_id}
                        type="button"
                        onClick={() => setInspectItemId(att.item_id)}
                        title="Inspect attached photo"
                        className="h-12 w-12 overflow-hidden rounded-lg border border-stone-200 bg-stone-100 hover:ring-2 hover:ring-teal-500/40"
                      >
                        <img
                          src={itemThumbnailUrl(att.item_id)}
                          alt={att.title}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      </button>
                    ) : (
                      <button
                        key={att.item_id}
                        type="button"
                        onClick={() => setInspectItemId(att.item_id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100/70"
                      >
                        {att.content_type === 'video' ? (
                          <Video className="h-3 w-3" />
                        ) : (
                          <Camera className="h-3 w-3" />
                        )}
                        <span>
                          {att.content_type === 'video' ? 'Attached Video' : 'Attached Photo'}
                          {att.duration_seconds != null ? ` (${formatDuration(att.duration_seconds)})` : ''}
                        </span>
                      </button>
                    ),
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {hasCoords && (
              <button
                type="button"
                onClick={() => toggleMap(key)}
                className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
              >
                {mapOpen ? 'Hide Map' : 'Map'}
              </button>
            )}
            {hasRawMeta && (
              <button
                type="button"
                onClick={() => toggleMeta(key)}
                className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-100"
              >
                {metaOpen ? 'Hide JSON' : 'Raw'}
              </button>
            )}
            {isReadable && (
              <Link
                to={`/reader?item=${encodeURIComponent(entry.item_id)}`}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                title="Open full text in Reader"
              >
                <BookOpen className="h-3 w-3" />
                Read
              </Link>
            )}
            <button
              type="button"
              onClick={() => setInspectItemId(entry.item_id)}
              className="font-medium text-teal-700 hover:underline"
            >
              Inspect
            </button>
          </div>
        </div>

        {mapOpen && hasCoords && (
          <div className="mt-3">
            <MiniMapPreview
              latitude={entry.latitude!}
              longitude={entry.longitude!}
              label={entry.title}
            />
          </div>
        )}

        {metaOpen && hasRawMeta && (
          <pre className="mt-2.5 max-h-36 overflow-auto rounded-lg bg-stone-900 p-2.5 font-mono text-[10px] text-stone-100">
            {JSON.stringify(entry.metadata, null, 2)}
          </pre>
        )}
      </div>
    );
  };

  const renderFinanceGroupCard = (entries: TimelineFeedEntry[], key: string) => {
    const totalSpend = entries.reduce((sum, e) => sum + ((e.amount ?? 0) < 0 ? -(e.amount ?? 0) : 0), 0);
    const totalIncome = entries.reduce((sum, e) => sum + ((e.amount ?? 0) > 0 ? e.amount ?? 0 : 0), 0);
    const expanded = expandedFinanceGroups[key] ?? entries.length <= 6;
    const txDay = (entries[0]?.timestamp || '').slice(0, 10);
    const financeHref = txDay ? `/finance?tab=ledger&date=${encodeURIComponent(txDay)}` : '/finance?tab=ledger';

    return (
      <div
        key={key}
        className="rounded-xl border border-emerald-200/80 bg-emerald-50/30 p-3.5 text-xs shadow-2xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 font-medium text-emerald-900">
              <Landmark className="h-3 w-3" />
              {entries.length} {entries.length === 1 ? 'Transaction' : 'Transactions'}
            </span>
            {totalSpend > 0 && (
              <span className="font-mono font-semibold text-stone-800">
                ${totalSpend.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} spent
              </span>
            )}
            {totalIncome > 0 && (
              <span className="font-mono font-semibold text-emerald-700">
                +${totalIncome.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} income
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Link to={financeHref} className="text-[11px] font-medium text-emerald-700 hover:underline">
              Open in Ledger
            </Link>
            <button
              type="button"
              onClick={() => setExpandedFinanceGroups((prev) => ({ ...prev, [key]: !expanded }))}
              className="inline-flex items-center gap-0.5 rounded-md border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-900 hover:bg-emerald-50"
            >
              {expanded ? (
                <>
                  Hide <ChevronUp className="h-3 w-3" />
                </>
              ) : (
                <>
                  Show all <ChevronDown className="h-3 w-3" />
                </>
              )}
            </button>
          </div>
        </div>

        {expanded && (
          <div className="mt-2.5 divide-y divide-emerald-100/80 rounded-lg border border-emerald-200/60 bg-white">
            {entries.map((tx, idx) => (
              <div
                key={`${key}-tx-${tx.record_id ?? idx}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium text-stone-900">{tx.title}</span>
                    {tx.category && (
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                        {tx.category}
                      </span>
                    )}
                    {tx.account_name && (
                      <span className="text-[10px] text-stone-400">{tx.account_name}</span>
                    )}
                  </div>
                  {tx.memo && (
                    <div className="truncate text-[10px] text-stone-500">{tx.memo}</div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  <span
                    className={`font-mono font-semibold ${
                      (tx.amount ?? 0) < 0 ? 'text-stone-900' : 'text-emerald-700'
                    }`}
                  >
                    {formatUsdSigned(tx.amount ?? 0)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setInspectItemId(tx.item_id)}
                    className="text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    Inspect
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderStreamEntries = (entries: TimelineFeedEntry[], prefix: string) => {
    const blocks = groupStreamBlocks(entries);
    return blocks.map((block) => {
      if (block.kind === 'photo_strip') {
        return renderPhotoStrip(block.entries, `${prefix}-strip-${block.startIndex}`);
      }
      if (block.kind === 'finance_group') {
        return renderFinanceGroupCard(block.entries, `${prefix}-fin-${block.startIndex}`);
      }
      const entry = block.entry;
      return renderEntryCard(
        entry,
        `${prefix}-${entry.entry_type}-${entry.location_id ?? entry.record_id ?? entry.item_id}-${block.index}`,
      );
    });
  };

  return (
    <div className="space-y-4">
      {/* Header + View Mode Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-stone-900">Life Timeline & Activity</h1>
          <p className="mt-1 text-sm text-stone-600">
            Explore your unified chronological dossier day-by-day across photos, locations, communications, health, finance, and family, or zoom out to the multi-decade overview.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
          <Link
            to={`/chat?q=${encodeURIComponent(
              viewMode === 'on_this_day'
                ? 'What happened on this day across my archive and family milestones?'
                : reviewYear
                  ? `Summarize my life highlights, places, and key items from ${reviewYear}`
                  : 'Summarize my life timeline highlights and busiest years',
            )}&from=timeline${reviewYear ? `&year_from=${reviewYear}&year_to=${reviewYear}` : ''}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-teal-900 hover:bg-teal-100"
          >
            <Bot className="h-3.5 w-3.5 text-teal-700" />
            Ask Chat
          </Link>
          <div className="inline-flex rounded-xl border border-stone-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('feed')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${
                viewMode === 'feed' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5" />
              Chronological Feed
            </button>
            <button
              type="button"
              onClick={() => setViewMode('on_this_day')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${
                viewMode === 'on_this_day' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              On This Day
            </button>
            <button
              type="button"
              onClick={() => setViewMode('overview')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${
                viewMode === 'overview' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Overview Chart
            </button>
          </div>
        </div>
      </div>

      {/* Metadata Filters (with Person & Tag pickers) */}
      <AnalyticsFilterBar
        filters={filters}
        onChange={setFilters}
        hideYearInputs={viewMode !== 'overview'}
        showEntityPickers
      />

      {viewMode === 'on_this_day' ? (
        <TimelineOnThisDayView
          monthDay={otdMonthDay}
          data={otdData}
          isLoading={isOtdLoading}
          birthDate={profile?.birth_date}
          onChangeMonthDay={setOtdMonthDay}
          onInspectItem={(id) => setInspectItemId(id)}
          onOpenFullDay={(isoDay) => jumpToDay(isoDay)}
        />
      ) : viewMode === 'feed' ? (
        <>
          {/* Year Activity Calendar Heatmap */}
          <TimelineYearHeatmap
            data={activityData}
            isLoading={isActivityLoading}
            selectedYear={heatmapYear}
            selectedDateFrom={activeFeedFrom}
            selectedDateTo={activeFeedTo}
            collapsed={heatmapCollapsed}
            onToggleCollapse={() => setHeatmapCollapsed((v) => !v)}
            onSelectYear={(yr) => setHeatmapYear(yr)}
            onSelectDay={jumpToDay}
            onRandomDay={handleRandomActiveDay}
          />

          {/* Day / Date-Range / Prev-Next Active Day + Layer Toggles */}
          <div className="space-y-2.5 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-2xs">
            <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 font-medium">
              <button
                type="button"
                onClick={() => setFeedRangeMode('day')}
                className={`rounded-lg px-2.5 py-1.5 ${
                  feedRangeMode === 'day' ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                Specific Day
              </button>
              <button
                type="button"
                onClick={() => {
                  setFeedRangeMode('range');
                  if (!dateFrom && selectedDay) {
                    setDateFrom(shiftIsoDate(selectedDay, -6));
                    setDateTo(selectedDay);
                  }
                }}
                className={`rounded-lg px-2.5 py-1.5 ${
                  feedRangeMode === 'range' ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                Date Range
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!feedData?.prev_active_day}
                onClick={() => feedData?.prev_active_day && jumpToDay(feedData.prev_active_day)}
                title={
                  feedData?.prev_active_day
                    ? `Jump to previous active day (${feedData.prev_active_day})`
                    : 'No earlier active day'
                }
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1.5 text-[11px] font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev Active
              </button>

              <CalendarDatePicker
                mode={feedRangeMode}
                dateFrom={feedRangeMode === 'day' ? selectedDay : dateFrom}
                dateTo={feedRangeMode === 'day' ? selectedDay : dateTo}
                timeFrom={timeFrom}
                timeTo={timeTo}
                onChange={(next) => {
                  setFeedRangeMode(next.mode);
                  if (next.mode === 'day') {
                    setSelectedDay(next.dateFrom);
                  } else {
                    setDateFrom(next.dateFrom);
                    setDateTo(next.dateTo);
                  }
                  if (next.dateFrom && next.dateFrom.length >= 4) {
                    const yr = Number(next.dateFrom.slice(0, 4));
                    if (!Number.isNaN(yr)) setHeatmapYear(yr);
                  }
                  setTimeFrom(next.timeFrom);
                  setTimeTo(next.timeTo);
                }}
              />

              <button
                type="button"
                disabled={!feedData?.next_active_day}
                onClick={() => feedData?.next_active_day && jumpToDay(feedData.next_active_day)}
                title={
                  feedData?.next_active_day
                    ? `Jump to next active day (${feedData.next_active_day})`
                    : 'No later active day'
                }
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1.5 text-[11px] font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next Active
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
                className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-stone-700"
                aria-label="Sort order"
              >
                <option value="asc">Oldest first</option>
                <option value="desc">Newest first</option>
              </select>

              <button
                type="button"
                onClick={() => openOnMap()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-800"
              >
                <MapIcon className="h-3.5 w-3.5" />
                View on Map
              </button>
            </div>
            </div>

            {/* Toggleable Structured Layers */}
            <div className="flex flex-wrap items-center gap-1.5 border-t border-stone-100 pt-2.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500">
                <Layers className="h-3 w-3 text-teal-700" />
                Layers:
              </span>
              {[
                {
                  key: 'items',
                  label: 'Archive Items',
                  active: includeItems,
                  toggle: () => setIncludeItems((v) => !v),
                  activeCls: 'border-teal-300 bg-teal-50 text-teal-900',
                },
                {
                  key: 'places',
                  label: 'Places & Routes',
                  active: includeLocations,
                  toggle: () => setIncludeLocations((v) => !v),
                  activeCls: 'border-sky-300 bg-sky-50 text-sky-900',
                },
                {
                  key: 'health',
                  label: 'Health & Workouts',
                  active: includeHealth,
                  toggle: () => setIncludeHealth((v) => !v),
                  activeCls: 'border-rose-300 bg-rose-50 text-rose-900',
                },
                {
                  key: 'finance',
                  label: 'Finance Transactions',
                  active: includeFinance,
                  toggle: () => setIncludeFinance((v) => !v),
                  activeCls: 'border-emerald-300 bg-emerald-50 text-emerald-900',
                },
                {
                  key: 'family',
                  label: 'Family Milestones',
                  active: includeFamily,
                  toggle: () => setIncludeFamily((v) => !v),
                  activeCls: 'border-violet-300 bg-violet-50 text-violet-900',
                },
              ].map((layer) => (
                <button
                  key={layer.key}
                  type="button"
                  onClick={layer.toggle}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    layer.active
                      ? layer.activeCls
                      : 'border-stone-200 bg-stone-50 text-stone-400 hover:bg-stone-100 hover:text-stone-600'
                  }`}
                >
                  {layer.label}
                </button>
              ))}
            </div>
          </div>

          {/* Chronological Day Feed */}
          {isFeedLoading ? (
            <div className="flex h-64 items-center justify-center rounded-2xl border border-stone-200 bg-white text-sm text-stone-500">
              Loading chronological timeline...
            </div>
          ) : !feedData || feedData.days.length === 0 ? (
            <div className="flex h-56 flex-col items-center justify-center gap-3 rounded-2xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
              <span>No dated items or location records found for this date/time range.</span>
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                {feedData?.prev_active_day && (
                  <button
                    type="button"
                    onClick={() => jumpToDay(feedData.prev_active_day!)}
                    className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 font-medium text-teal-900 hover:bg-teal-100"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Jump to {feedData.prev_active_day}
                  </button>
                )}
                {feedData?.next_active_day && (
                  <button
                    type="button"
                    onClick={() => jumpToDay(feedData.next_active_day!)}
                    className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 font-medium text-teal-900 hover:bg-teal-100"
                  >
                    Jump to {feedData.next_active_day}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <span className="text-xs text-stone-400">
                Or click any highlighted day on the Activity Calendar above.
              </span>
            </div>
          ) : (
            <div className="space-y-6">
              {feedData.days.map((day) => {
                const ageOnDay = computeAgeAtDate(day.date, profile?.birth_date);
                return (
                  <section key={day.date} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Calendar className="h-4 w-4 text-teal-700" />
                        <h2 className="text-sm font-semibold text-stone-900">
                          {formatFriendlyDayHeader(day.date)}
                        </h2>
                        {ageOnDay !== null && (
                          <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800">
                            Age {ageOnDay}
                          </span>
                        )}
                        <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] text-stone-600">
                          {day.count} {day.count === 1 ? 'entry' : 'entries'}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs font-medium">
                        <Link
                          to={buildScopedUrl('/reader', { date: day.date, filters })}
                          className="inline-flex items-center gap-1 text-stone-600 hover:text-teal-800 hover:underline"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          Open in Reader →
                        </Link>
                        <button
                          type="button"
                          onClick={() => openOnMap(day.date)}
                          className="inline-flex items-center gap-1 text-teal-700 hover:underline"
                        >
                          <MapIcon className="h-3.5 w-3.5" />
                          Map this day →
                        </button>
                      </div>
                    </div>

                    {/* Day-at-a-Glance Summary Strip */}
                    {renderDaySummaryStrip(day.date, day.summary)}

                    {/* Date-Only / All-Day Items */}
                    {day.all_day.length > 0 && (
                      <div className="space-y-2 rounded-2xl border border-stone-200/80 bg-stone-50/70 p-3">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                          Date-Only / All-Day ({day.all_day.length})
                        </div>
                        <div className="space-y-2">
                          {renderStreamEntries(day.all_day, `${day.date}-all`)}
                        </div>
                      </div>
                    )}

                    {/* Timestamped Stream */}
                    {day.timed.length > 0 && (
                      <div className="space-y-2.5 border-l-2 border-teal-200/80 pl-4">
                        {renderStreamEntries(day.timed, `${day.date}-t`)}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          {/* Overview Chart Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5 font-medium text-stone-800">
                <Calendar className="h-4 w-4 text-teal-700" />
                <strong>{(overviewData?.dated_items ?? 0).toLocaleString()}</strong> dated items across{' '}
                <strong>{series.length}</strong> {granularity}(s)
              </span>
              {(overviewData?.undated_items ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1 text-stone-500">
                  <Info className="h-3.5 w-3.5 text-amber-600" />
                  <strong>{overviewData!.undated_items.toLocaleString()}</strong> item(s) have no verified event date
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 font-medium">
              <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5">
                {(['decade', 'year', 'month'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setGranularity(g);
                      if (g !== 'year') setReviewYear(null);
                    }}
                    className={`rounded-lg px-2.5 py-1 capitalize ${
                      granularity === g ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setOverviewMetric('items')}
                  className={`rounded-lg px-2.5 py-1 ${
                    overviewMetric === 'items' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600'
                  }`}
                >
                  Items
                </button>
                <button
                  type="button"
                  onClick={() => setOverviewMetric('words')}
                  className={`rounded-lg px-2.5 py-1 ${
                    overviewMetric === 'words' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600'
                  }`}
                >
                  Words
                </button>
              </div>
              {overviewMetric === 'items' && (
                <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setChartMode('bar')}
                    className={`rounded-lg px-2.5 py-1 ${chartMode === 'bar' ? 'bg-stone-900 text-white' : 'text-stone-600'}`}
                  >
                    Stacked Bar
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('area')}
                    className={`rounded-lg px-2.5 py-1 ${chartMode === 'area' ? 'bg-stone-900 text-white' : 'text-stone-600'}`}
                  >
                    Area
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Main Chart */}
          <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
              <span>
                {granularity === 'decade'
                  ? 'Click any decade to zoom into its years.'
                  : granularity === 'year'
                    ? 'Click any year to open its Year in Review dossier below.'
                    : 'Click any month to jump directly into its Chronological Feed.'}
              </span>
              {(filters.year_from != null || filters.year_to != null) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilters((prev) => ({ ...prev, year_from: undefined, year_to: undefined }));
                    setReviewYear(null);
                  }}
                  className="font-medium text-teal-700 hover:underline"
                >
                  Reset Zoom ({filters.year_from ?? '…'}–{filters.year_to ?? '…'})
                </button>
              )}
            </div>

            {isOverviewLoading ? (
              <div className="flex h-80 items-center justify-center text-sm text-stone-500">Loading timeline...</div>
            ) : series.length === 0 ? (
              <div className="flex h-64 items-center justify-center text-sm text-stone-500">
                No dated items match the current filters.
              </div>
            ) : (
              <div className="h-80 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {overviewMetric === 'words' ? (
                    <AreaChart
                      data={series}
                      onClick={(state) => {
                        const lbl = state?.activeLabel ? String(state.activeLabel) : '';
                        const row = series.find((r) => r.period === lbl);
                        if (row) handleOverviewPeriodClick(row);
                      }}
                    >
                      <defs>
                        <linearGradient id="timelineWordsArea" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#4054b2" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#4054b2" stopOpacity={0.03} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f8" />
                      <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#4b5574' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#4b5574' }} width={48} tickFormatter={formatCompactCount} />
                      <Tooltip contentStyle={{ borderRadius: '12px', borderColor: '#dce2f3', fontSize: '12px' }} />
                      <Area
                        type="monotone"
                        dataKey="words"
                        name="Words"
                        stroke="#4054b2"
                        strokeWidth={2}
                        fill="url(#timelineWordsArea)"
                        cursor="pointer"
                      />
                    </AreaChart>
                  ) : chartMode === 'bar' ? (
                    <BarChart
                      data={series}
                      onClick={(state) => {
                        const lbl = state?.activeLabel ? String(state.activeLabel) : '';
                        const row = series.find((r) => r.period === lbl);
                        if (row) handleOverviewPeriodClick(row);
                      }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f8" />
                      <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#4b5574' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#4b5574' }} width={40} tickFormatter={formatCompactCount} />
                      <Tooltip contentStyle={{ borderRadius: '12px', borderColor: '#dce2f3', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      {TYPE_CATEGORIES.map((s) => (
                        <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color} cursor="pointer" />
                      ))}
                    </BarChart>
                  ) : (
                    <AreaChart
                      data={series}
                      onClick={(state) => {
                        const lbl = state?.activeLabel ? String(state.activeLabel) : '';
                        const row = series.find((r) => r.period === lbl);
                        if (row) handleOverviewPeriodClick(row);
                      }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f8" />
                      <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#4b5574' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#4b5574' }} width={40} tickFormatter={formatCompactCount} />
                      <Tooltip contentStyle={{ borderRadius: '12px', borderColor: '#dce2f3', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      {TYPE_CATEGORIES.map((s) => (
                        <Area
                          key={s.key}
                          type="monotone"
                          dataKey={s.key}
                          name={s.label}
                          stackId="a"
                          stroke={s.color}
                          fill={s.color}
                          fillOpacity={0.65}
                        />
                      ))}
                    </AreaChart>
                  )}
                </ResponsiveContainer>
              </div>
            )}

            {/* Quiet & Missing Years ("Ask What Is Missing") Strip */}
            {granularity === 'year' && series.length >= 2 && (() => {
              const countsByYear = new Map<number, number>();
              for (const r of series) countsByYear.set(r.year_from, r.total);
              const sortedCounts = [...countsByYear.values()].sort((a, b) => a - b);
              const median = sortedCounts[Math.floor(sortedCounts.length / 2)] || 0;
              const minY = series[0].year_from;
              const maxY = series[series.length - 1].year_from;
              const quietThreshold = Math.max(1, Math.floor(median * 0.25));
              const candidates: Array<{ year: number; count: number }> = [];
              for (let y = minY; y <= maxY; y += 1) {
                const c = countsByYear.get(y) ?? 0;
                if (c === 0 || (median >= 8 && c <= quietThreshold)) {
                  candidates.push({ year: y, count: c });
                }
              }
              candidates.sort((a, b) => (a.count !== b.count ? a.count - b.count : b.year - a.year));
              const shown = candidates.slice(0, 12);
              if (shown.length === 0) return null;
              return (
                <div className="mt-4 border-t border-stone-100 pt-3">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                      Quiet &amp; Missing Years — Click to Explain Gap
                    </span>
                    <span className="text-[11px] text-stone-400">
                      Median: <strong className="font-mono text-stone-600">{median.toLocaleString()}/yr</strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {shown.map((q) => {
                      const active = gapExplainYear === q.year;
                      return (
                        <button
                          key={q.year}
                          type="button"
                          onClick={() => setGapExplainYear(active ? null : q.year)}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                            active
                              ? 'border-amber-600 bg-amber-600 text-white'
                              : q.count === 0
                                ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                : 'border-stone-200 bg-stone-50 text-stone-700 hover:border-amber-300 hover:bg-amber-50/70'
                          }`}
                        >
                          <span className="font-mono font-semibold">{q.year}</span>
                          <span className={`font-mono text-[10px] ${active ? 'text-amber-100' : 'text-stone-500'}`}>
                            ({q.count.toLocaleString()})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Life & Family Milestones Strip */}
            {(overviewData?.milestones?.length || 0) > 0 && (
              <div className="mt-4 border-t border-stone-100 pt-3">
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                  Family &amp; Life Milestones in Span
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {overviewData!.milestones!.map((m, idx) => (
                    <button
                      key={`${m.date}-${m.label}-${idx}`}
                      type="button"
                      onClick={() => {
                        if (m.date.length === 10) {
                          jumpToDay(m.date);
                        } else {
                          setReviewYear(m.year);
                        }
                      }}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                        m.event_type === 'birth'
                          ? 'border-rose-200 bg-rose-50/70 text-rose-900 hover:bg-rose-100'
                          : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                      }`}
                    >
                      {m.event_type === 'birth' ? (
                        <Cake className="h-3 w-3 text-rose-600" />
                      ) : (
                        <Flower2 className="h-3 w-3 text-stone-500" />
                      )}
                      <span className="font-mono text-[10px] font-semibold">{m.year}</span>
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Ask What Is Missing — Coverage & Gap Analysis */}
          {gapExplainYear !== null && (
            <TimelineGapPanel
              year={gapExplainYear}
              data={gapExplainData}
              isLoading={isGapExplainLoading}
              onClose={() => setGapExplainYear(null)}
              onClearFilters={() => setFilters({})}
            />
          )}

          {/* Interactive Year-in-Review Dossier */}
          {reviewYear !== null && (
            <TimelineYearReviewPanel
              year={reviewYear}
              data={yearReviewData}
              isLoading={isYearReviewLoading}
              birthDate={profile?.birth_date}
              onClose={() => setReviewYear(null)}
              onInspectYear={(yr) => handleDrillPeriod(String(yr), yr, yr)}
              onInspectItem={(id) => setInspectItemId(id)}
              onJumpToMonth={jumpToMonth}
              onExplainGap={(yr) => setGapExplainYear(yr)}
              onOpenTagDrawer={(conceptId, label) =>
                setFilteredDrawer({
                  title: `Tag: ${label} (${reviewYear})`,
                  subtitle: `Items tagged ${label} in ${reviewYear}`,
                  filters: { ...filters, concept_id: conceptId, year_from: reviewYear, year_to: reviewYear },
                })
              }
            />
          )}

          {/* Clickable Period Breakdown Table */}
          {series.length > 0 && (
            <section className="overflow-x-auto rounded-2xl border border-stone-200 bg-white shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase tracking-wider text-stone-500">
                  <tr>
                    <th className="px-4 py-2.5">Period</th>
                    <th className="px-3 py-2.5">Items</th>
                    <th className="px-3 py-2.5">Words</th>
                    <th className="px-3 py-2.5">Communications</th>
                    <th className="px-3 py-2.5">Social, Blogs &amp; Web</th>
                    <th className="px-3 py-2.5">Documents &amp; Notes</th>
                    <th className="px-3 py-2.5">Photos, Videos &amp; Audio</th>
                    <th className="px-3 py-2.5">Life Records</th>
                    <th className="px-3 py-2.5">Workouts</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {[...series].reverse().map((row) => (
                    <tr
                      key={row.period}
                      className={`hover:bg-stone-50/70 ${
                        granularity === 'year' && reviewYear === row.year_from ? 'bg-teal-50/50' : ''
                      }`}
                    >
                      <td className="px-4 py-2 font-mono font-semibold text-stone-900">
                        <button
                          type="button"
                          onClick={() => handleOverviewPeriodClick(row)}
                          className="hover:text-teal-700 hover:underline"
                        >
                          {row.period}
                        </button>
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold text-teal-800">{row.total.toLocaleString()}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{formatCompactCount(row.words ?? 0)}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.communications.toLocaleString()}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.social_web.toLocaleString()}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.documents_notes.toLocaleString()}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.media.toLocaleString()}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.life_records.toLocaleString()}</td>
                      <td className="px-3 py-2 font-mono text-rose-700">
                        {(row.workouts_count ?? 0) > 0 ? row.workouts_count!.toLocaleString() : '—'}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleOverviewPeriodClick(row)}
                            className="font-medium text-stone-600 hover:text-teal-800 hover:underline"
                          >
                            {granularity === 'decade' ? 'Zoom' : granularity === 'year' ? 'Review' : 'Feed'}
                          </button>
                          {granularity === 'year' && (
                            <button
                              type="button"
                              onClick={() => setGapExplainYear(row.year_from)}
                              className="font-medium text-amber-700 hover:text-amber-900 hover:underline"
                              title={`Explain archive coverage and gaps for ${row.year_from}`}
                            >
                              Explain gap
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDrillPeriod(row.period, row.year_from, row.year_to)}
                            className="font-medium text-teal-700 hover:text-teal-900 hover:underline"
                          >
                            Inspect
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}

      <FilteredItemsDrawer
        request={filteredDrawer}
        canonicalDomains={facets?.canonical_domains || []}
        onClose={() => setFilteredDrawer(null)}
      />

      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={facets?.canonical_domains || []}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </div>
  );
}
