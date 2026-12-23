import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Calendar,
  Camera,
  FileText,
  Info,
  ListOrdered,
  Mail,
  Map as MapIcon,
  MapPin,
  Navigation,
  Video,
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
  formatDuration,
  type AnalyticsFilterParams,
  type TimelineFeedEntry,
} from '../api/client';
import { AnalyticsFilterBar } from '../components/AnalyticsFilterBar';
import { CalendarDatePicker } from '../components/CalendarDatePicker';
import { FilteredItemsDrawer, type FilteredItemsDrawerRequest } from '../components/FilteredItemsDrawer';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { MiniMapPreview } from '../components/MiniMapPreview';
import { formatContentType, formatSourcePlatform } from '../lib/labels';
import {
  formatActivityLabel,
  formatDistanceMeters,
  formatDwellDuration,
  formatPlaceTitle,
  formatTimeShort,
  shiftIsoDate,
} from '../lib/mapLayers';

const SERIES_META = [
  { key: 'documents', label: 'Documents & Office', color: '#0f766e' },
  { key: 'blog_posts', label: 'Blog Posts, Bookmarks & Social', color: '#7c3aed' },
  { key: 'communications', label: 'Emails, Chats & SMS', color: '#0284c7' },
  { key: 'transcripts', label: 'Transcripts', color: '#ea580c' },
  { key: 'photos_videos', label: 'Photos, Videos & Timeline', color: '#d97706' },
  { key: 'other', label: 'Other', color: '#78716c' },
] as const;

type ViewMode = 'feed' | 'overview';
type FeedRangeMode = 'day' | 'range';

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

export function TimelinePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialDate = searchParams.get('date') || '';
  const initialFrom = searchParams.get('date_from') || '';
  const initialTo = searchParams.get('date_to') || '';
  const initialView = (searchParams.get('view') as ViewMode | null) || (initialDate || initialFrom ? 'feed' : 'feed');

  const [viewMode, setViewMode] = useState<ViewMode>(initialView);
  const [filters, setFilters] = useState<AnalyticsFilterParams>({});

  // Overview chart state
  const [granularity, setGranularity] = useState<'decade' | 'year' | 'month'>('year');
  const [chartMode, setChartMode] = useState<'bar' | 'area'>('bar');

  // Chronological feed state
  const [feedRangeMode, setFeedRangeMode] = useState<FeedRangeMode>(initialFrom ? 'range' : 'day');
  const [selectedDay, setSelectedDay] = useState<string>(initialDate);
  const [dateFrom, setDateFrom] = useState<string>(initialFrom);
  const [dateTo, setDateTo] = useState<string>(initialTo || initialFrom);
  const [timeFrom, setTimeFrom] = useState<string>('');
  const [timeTo, setTimeTo] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [expandedMaps, setExpandedMaps] = useState<Record<string, boolean>>({});
  const [expandedMeta, setExpandedMeta] = useState<Record<string, boolean>>({});
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [filteredDrawer, setFilteredDrawer] = useState<FilteredItemsDrawerRequest | null>(null);

  const { data: facets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
    staleTime: 30000,
  });

  const activeFeedFrom = feedRangeMode === 'day' ? selectedDay || undefined : dateFrom || undefined;
  const activeFeedTo = feedRangeMode === 'day' ? selectedDay || undefined : dateTo || dateFrom || undefined;

  const { data: overviewData, isLoading: isOverviewLoading } = useQuery({
    queryKey: ['analytics-timeline', granularity, filters],
    queryFn: () => api.getAnalyticsTimeline({ ...filters, granularity }),
    enabled: viewMode === 'overview',
  });

  const { data: feedData, isLoading: isFeedLoading } = useQuery({
    queryKey: ['analytics-timeline-feed', filters, activeFeedFrom, activeFeedTo, timeFrom, timeTo, sortOrder],
    queryFn: () =>
      api.getAnalyticsTimelineFeed({
        ...filters,
        date_from: activeFeedFrom,
        date_to: activeFeedTo,
        time_from: timeFrom || undefined,
        time_to: timeTo || undefined,
        sort: sortOrder,
      }),
    enabled: viewMode === 'feed',
  });

  // Sync the date picker with the backend's auto-selected latest date on first load
  useEffect(() => {
    if (viewMode !== 'feed' || !feedData?.date_from) return;
    if (feedRangeMode === 'day' && !selectedDay) {
      setSelectedDay(feedData.date_from);
    } else if (feedRangeMode === 'range' && !dateFrom) {
      setDateFrom(shiftIsoDate(feedData.date_from, -6));
      setDateTo(feedData.date_from);
    }
  }, [viewMode, feedRangeMode, selectedDay, dateFrom, feedData?.date_from]);

  const series = overviewData?.series || [];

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
      navigate(`/map?date=${encodeURIComponent(day)}`);
      return;
    }
    if (feedRangeMode === 'day' && (selectedDay || feedData?.date_from)) {
      navigate(`/map?date=${encodeURIComponent(selectedDay || feedData!.date_from!)}`);
    } else if (activeFeedFrom) {
      const to = activeFeedTo || activeFeedFrom;
      navigate(`/map?date_from=${encodeURIComponent(activeFeedFrom)}&date_to=${encodeURIComponent(to)}`);
    } else {
      navigate('/map');
    }
  };

  const toggleMap = (key: string) => setExpandedMaps((prev) => ({ ...prev, [key]: !prev[key] }));
  const toggleMeta = (key: string) => setExpandedMeta((prev) => ({ ...prev, [key]: !prev[key] }));

  const renderEntryCard = (entry: TimelineFeedEntry, key: string) => {
    const hasCoords = entry.latitude != null && entry.longitude != null;
    const isActivity = entry.entry_type === 'location_event' && entry.location_kind === 'activity';
    const isVisit = entry.entry_type === 'location_event' && entry.location_kind !== 'activity';
    const isMedia = entry.content_type === 'photo' || entry.content_type === 'video';
    const isComm = entry.content_type === 'email' || entry.content_type === 'chat' || entry.content_type === 'sms';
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
                  src={`/api/items/${entry.item_id}/thumbnail`}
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
                  src={`/api/items/${primaryThumbAttachment.item_id}/thumbnail`}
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
                  {isComm && <Mail className="h-2.5 w-2.5" />}
                  {!isVisit && !isMedia && !isComm && <FileText className="h-2.5 w-2.5" />}
                  {isVisit ? entry.location_kind || 'visit' : formatContentType(entry.content_type)}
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

              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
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
                          src={`/api/items/${att.item_id}/thumbnail`}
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

  return (
    <div className="space-y-4">
      {/* Header + View Mode Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-stone-900">Life Timeline & Activity</h1>
          <p className="mt-1 text-sm text-stone-600">
            Explore your unified chronological feed day-by-day across photos, locations, emails, and documents, or zoom out to the multi-decade overview.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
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

      {/* Metadata Filters */}
      <AnalyticsFilterBar filters={filters} onChange={setFilters} hideYearInputs={viewMode === 'feed'} />

      {viewMode === 'feed' ? (
        <>
          {/* Day / Date-Range / Time-Window Controls */}
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-2xs">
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
                setTimeFrom(next.timeFrom);
                setTimeTo(next.timeTo);
              }}
            />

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

          {/* Chronological Day Feed */}
          {isFeedLoading ? (
            <div className="flex h-64 items-center justify-center rounded-2xl border border-stone-200 bg-white text-sm text-stone-500">
              Loading chronological timeline...
            </div>
          ) : !feedData || feedData.days.length === 0 ? (
            <div className="flex h-56 flex-col items-center justify-center gap-2 rounded-2xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
              <span>No dated items or location records found for this date/time range.</span>
              <span className="text-xs text-stone-400">
                Try stepping to another day, widening the Date Range, or switching to Overview Chart to see populated years.
              </span>
            </div>
          ) : (
            <div className="space-y-6">
              {feedData.days.map((day) => (
                <section key={day.date} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4 text-teal-700" />
                      <h2 className="text-sm font-semibold text-stone-900">
                        {formatFriendlyDayHeader(day.date)}
                      </h2>
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] text-stone-600">
                        {day.count} {day.count === 1 ? 'entry' : 'entries'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openOnMap(day.date)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
                    >
                      <MapIcon className="h-3.5 w-3.5" />
                      Map this day →
                    </button>
                  </div>

                  {/* Date-Only / All-Day Items */}
                  {day.all_day.length > 0 && (
                    <div className="space-y-2 rounded-2xl border border-stone-200/80 bg-stone-50/70 p-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                        Date-Only / All-Day ({day.all_day.length})
                      </div>
                      <div className="space-y-2">
                        {day.all_day.map((entry, idx) =>
                          renderEntryCard(entry, `${day.date}-all-${entry.item_id}-${idx}`),
                        )}
                      </div>
                    </div>
                  )}

                  {/* Timestamped Stream */}
                  {day.timed.length > 0 && (
                    <div className="space-y-2.5 border-l-2 border-teal-200/80 pl-4">
                      {day.timed.map((entry, idx) =>
                        renderEntryCard(
                          entry,
                          `${day.date}-t-${entry.entry_type}-${entry.location_id ?? entry.item_id}-${idx}`,
                        ),
                      )}
                    </div>
                  )}
                </section>
              ))}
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
                    onClick={() => setGranularity(g)}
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
            </div>
          </div>

          {/* Main Chart */}
          <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
            {isOverviewLoading ? (
              <div className="flex h-80 items-center justify-center text-sm text-stone-500">Loading timeline...</div>
            ) : series.length === 0 ? (
              <div className="flex h-64 items-center justify-center text-sm text-stone-500">
                No dated items match the current filters.
              </div>
            ) : (
              <div className="h-80 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {chartMode === 'bar' ? (
                    <BarChart
                      data={series}
                      onClick={(state) => {
                        const lbl = state?.activeLabel ? String(state.activeLabel) : '';
                        const row = series.find((r) => r.period === lbl);
                        if (row) handleDrillPeriod(row.period, row.year_from, row.year_to);
                      }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" />
                      <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#57534e' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#57534e' }} width={40} />
                      <Tooltip contentStyle={{ borderRadius: '12px', borderColor: '#e7e5e4', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      {SERIES_META.map((s) => (
                        <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color} cursor="pointer" />
                      ))}
                    </BarChart>
                  ) : (
                    <AreaChart
                      data={series}
                      onClick={(state) => {
                        const lbl = state?.activeLabel ? String(state.activeLabel) : '';
                        const row = series.find((r) => r.period === lbl);
                        if (row) handleDrillPeriod(row.period, row.year_from, row.year_to);
                      }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" />
                      <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#57534e' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#57534e' }} width={40} />
                      <Tooltip contentStyle={{ borderRadius: '12px', borderColor: '#e7e5e4', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      {SERIES_META.map((s) => (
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
          </section>

          {/* Clickable Period Breakdown Table */}
          {series.length > 0 && (
            <section className="overflow-x-auto rounded-2xl border border-stone-200 bg-white shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase tracking-wider text-stone-500">
                  <tr>
                    <th className="px-4 py-2.5">Period</th>
                    <th className="px-3 py-2.5">Total</th>
                    <th className="px-3 py-2.5">Documents</th>
                    <th className="px-3 py-2.5">Blog / Web</th>
                    <th className="px-3 py-2.5">Comms</th>
                    <th className="px-3 py-2.5">Transcripts</th>
                    <th className="px-3 py-2.5">Photos / Videos</th>
                    <th className="px-4 py-2.5 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {[...series].reverse().map((row) => (
                    <tr key={row.period} className="hover:bg-stone-50/70">
                      <td className="px-4 py-2 font-mono font-semibold text-stone-900">{row.period}</td>
                      <td className="px-3 py-2 font-mono font-semibold text-teal-800">{row.total}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.documents}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.blog_posts}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.communications}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.transcripts}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">{row.photos_videos}</td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleDrillPeriod(row.period, row.year_from, row.year_to)}
                          className="font-medium text-teal-700 hover:text-teal-900 hover:underline"
                        >
                          Inspect
                        </button>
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
