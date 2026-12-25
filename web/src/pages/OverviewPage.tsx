import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  Bot,
  Cake,
  Calendar,
  CalendarRange,
  Camera,
  ClipboardCheck,
  FileText,
  Flower2,
  FolderSync,
  GitFork,
  Globe2,
  HardDrive,
  HeartPulse,
  Landmark,
  Layers,
  Radar,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Tag,
  User,
  Users,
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
import { api, buildExplorerUrl, formatBytes } from '../api/client';
import { FilteredItemsDrawer, type FilteredItemsDrawerRequest } from '../components/FilteredItemsDrawer';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { OverviewTravelMap } from '../components/OverviewTravelMap';
import { formatContentType, formatSourcePlatform } from '../lib/labels';
import { IS_DEMO_MODE, itemThumbnailUrl } from '../lib/mediaUrls';

const TIMELINE_SERIES = [
  { key: 'documents', label: 'Documents & Office', color: '#4054b2' },
  { key: 'blog_posts', label: 'Social, Blogs & Bookmarks', color: '#7c3aed' },
  { key: 'communications', label: 'Emails, Chats & SMS', color: '#0284c7' },
  { key: 'photos_videos', label: 'Photos, Videos & Timeline', color: '#d97706' },
  { key: 'transcripts', label: 'Transcripts', color: '#ea580c' },
  { key: 'other', label: 'Other', color: '#626f91' },
] as const;

const DOMAIN_HUB_LINKS: Record<string, { to: string; label: string }> = {
  Finance: { to: '/finance', label: 'Finance Hub' },
  Health: { to: '/health', label: 'Health Hub' },
  Genealogy: { to: '/family', label: 'Family Hub' },
  'Travel & Places': { to: '/map', label: 'Travel Map' },
};

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  return n.toLocaleString();
}

function formatYearSpan(minYear: number | null | undefined, maxYear: number | null | undefined): string {
  if (!minYear && !maxYear) return '—';
  if (minYear && maxYear) return minYear === maxYear ? String(minYear) : `${minYear}–${maxYear}`;
  return String(minYear || maxYear);
}

function formatMonthDayLabel(mmDd: string | undefined): string {
  if (!mmDd || !/^\d{2}-\d{2}$/.test(mmDd)) return 'Today';
  const [m, d] = mmDd.split('-').map(Number);
  const dt = new Date(Date.UTC(2024, m - 1, d));
  return dt.toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
}

function formatRelativeScan(iso: string | null | undefined): string {
  if (!iso) return 'Never scanned';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  const diffMs = Date.now() - dt.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 14) return `${days}d ago`;
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function OverviewPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const enterDemoMutation = useMutation({
    mutationFn: () => api.activateDemoArchive(),
    onSuccess: () => qc.invalidateQueries(),
  });
  const [searchInput, setSearchInput] = useState('');
  const [includeSelf, setIncludeSelf] = useState(false);
  const [otdSeed, setOtdSeed] = useState(0);
  const [photoMode, setPhotoMode] = useState<'recent' | 'random'>('recent');
  const [photoSeed, setPhotoSeed] = useState(0);
  const [chartMode, setChartMode] = useState<'stacked' | 'total'>('stacked');
  const [totalMetric, setTotalMetric] = useState<'count' | 'words'>('count');
  const [drawerReq, setDrawerReq] = useState<FilteredItemsDrawerRequest | null>(null);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  const todayMonthDay = useMemo(() => {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${mm}-${dd}`;
  }, []);

  const currentYear = useMemo(() => new Date().getFullYear(), []);

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: api.getProfile,
    staleTime: 60000,
  });

  const { data: watcher } = useQuery({
    queryKey: ['watcher-status'],
    queryFn: api.getWatcherStatus,
    staleTime: 15000,
  });

  const { data: facets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
    staleTime: 60000,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['analytics-overview', includeSelf, todayMonthDay, otdSeed, photoMode, photoSeed],
    queryFn: () =>
      api.getAnalyticsOverview({
        include_self: includeSelf,
        on_this_day: todayMonthDay,
        otd_seed: otdSeed,
        photo_mode: photoMode,
        photo_seed: photoSeed,
      }),
    placeholderData: (prev) => prev,
  });

  const kpis = data?.kpis;
  const pillars = data?.pillars;
  const curation = data?.curation_pulse;
  const otd = data?.on_this_day;

  const spanLabel = formatYearSpan(kpis?.min_year, kpis?.max_year);
  const spanYears =
    kpis?.min_year && kpis?.max_year && kpis.max_year >= kpis.min_year
      ? Math.max(1, kpis.max_year - kpis.min_year)
      : null;

  const healthAlerts =
    (kpis?.duplicate_files || 0) + (kpis?.missing_offline_count || 0) + (kpis?.unclassified_count || 0);

  const firstName = useMemo(() => {
    const name = profile?.display_name?.trim();
    if (!name) return '';
    return name.split(/\s+/)[0] || '';
  }, [profile?.display_name]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) {
      navigate('/reader');
      return;
    }
    navigate(`/reader?q=${encodeURIComponent(q)}`);
  };

  const handleAskChat = () => {
    const q = searchInput.trim();
    if (!q) {
      navigate('/chat');
      return;
    }
    navigate(`/chat?q=${encodeURIComponent(q)}`);
  };

  const timelineData = data?.timeline_stacked || [];

  return (
    <div className="space-y-6">
      {/* Personalized Hero + Unified Command Bar */}
      <section className="atlas-overview rounded-2xl border border-stone-200 p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-stone-900">
              {firstName ? `Welcome back, ${firstName}` : 'LifeScribe Atlas Dashboard'}
            </h1>
            <p className="mt-1 text-sm text-stone-600">
              {kpis?.total_items
                ? `${spanYears ? `${spanYears} ${spanYears === 1 ? 'year' : 'years'}` : 'Local life archive'} (${spanLabel}) · ${(kpis.total_items).toLocaleString()} indexed items across ${kpis.sources_count} source${kpis.sources_count === 1 ? '' : 's'}.`
                : 'Your 100% local life archive across documents, social history, media, finance, health, and family.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/sources"
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
            >
              <FolderSync className="h-3.5 w-3.5 text-stone-500" />
              {IS_DEMO_MODE ? 'Data Sources' : 'Import Data'}
            </Link>
            <Link
              to="/reader"
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
            >
              Open Reader <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Unified Search / Ask Atlas Bar */}
        <form onSubmit={handleSearchSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search chats, emails, photos, documents, people, or ask your archive a question..."
              className="w-full rounded-xl border border-stone-300 bg-stone-50/70 py-2.5 pr-4 pl-10 text-sm text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-stone-800 sm:flex-none"
            >
              <Search className="h-3.5 w-3.5" />
              Search Archive
            </button>
            <button
              type="button"
              onClick={handleAskChat}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-900 hover:bg-teal-100 sm:flex-none"
            >
              <Bot className="h-3.5 w-3.5 text-teal-700" />
              Ask AI Chat
            </button>
          </div>
        </form>
      </section>

      {/* Full-Width Stacked Activity Timeline */}
      {(kpis?.total_items ?? 0) > 0 && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">Activity Across Years</h2>
              <p className="text-xs text-stone-500">
                Click any year to inspect items on-page
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => setChartMode('stacked')}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    chartMode === 'stacked' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  By Category
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode('total')}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    chartMode === 'total' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  Total
                </button>
              </div>
              {chartMode === 'total' && (
                <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => setTotalMetric('count')}
                    className={`rounded-md px-2 py-1 transition-colors ${
                      totalMetric === 'count' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    Items
                  </button>
                  <button
                    type="button"
                    onClick={() => setTotalMetric('words')}
                    className={`rounded-md px-2 py-1 transition-colors ${
                      totalMetric === 'words' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    Words
                  </button>
                </div>
              )}
              <Link
                to="/timeline"
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900"
              >
                Full Timeline <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          {timelineData.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-xs text-stone-400">
              No dated items yet.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'stacked' ? (
                  <BarChart
                    data={timelineData}
                    onClick={(e) => {
                      const yr = Number(e?.activeLabel);
                      if (yr) {
                        setDrawerReq({
                          title: `Archive Items from ${yr}`,
                          subtitle: 'All dated items captured, published, or recorded in this year',
                          filters: { year_from: yr, year_to: yr },
                        });
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                    <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={40} tickFormatter={formatCompact} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        borderColor: '#dce2f3',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                    {TIMELINE_SERIES.map((s) => (
                      <Bar
                        key={s.key}
                        dataKey={s.key}
                        name={s.label}
                        stackId="a"
                        fill={s.color}
                        className="cursor-pointer"
                      />
                    ))}
                  </BarChart>
                ) : (
                  <AreaChart
                    data={timelineData}
                    onClick={(e) => {
                      const yr = Number(e?.activeLabel);
                      if (yr) {
                        setDrawerReq({
                          title: `Archive Items from ${yr}`,
                          subtitle: 'All dated items captured, published, or recorded in this year',
                          filters: { year_from: yr, year_to: yr },
                        });
                      }
                    }}
                  >
                    <defs>
                      <linearGradient id="overviewArea" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#4054b2" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#4054b2" stopOpacity={0.03} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                    <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={44} tickFormatter={formatCompact} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        borderColor: '#dce2f3',
                        fontSize: '12px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey={totalMetric}
                      name={totalMetric === 'words' ? 'Words' : 'Items'}
                      stroke="#4054b2"
                      strokeWidth={2}
                      fill="url(#overviewArea)"
                      className="cursor-pointer"
                    />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
          )}
        </section>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <KpiCard
          label="Indexed Items"
          value={(kpis?.total_items ?? 0).toLocaleString()}
          sub={`${kpis?.sources_count ?? 0} source${kpis?.sources_count === 1 ? '' : 's'}`}
          icon={FileText}
          onClick={() => navigate('/reader')}
        />
        <KpiCard
          label="Indexed Words"
          value={formatCompact(kpis?.total_words ?? 0)}
          sub="Full-text FTS5"
          icon={Activity}
          onClick={() => navigate('/domains')}
        />
        <KpiCard
          label="Time Span"
          value={spanLabel}
          sub={`${(kpis?.dated_items ?? 0).toLocaleString()} dated items`}
          icon={CalendarRange}
          onClick={() => navigate('/timeline')}
        />
        <KpiCard
          label="Places"
          value={`${kpis?.countries_count ?? 0} countries`}
          sub={`${kpis?.cities_count ?? 0} cities · ${formatCompact(kpis?.geotagged_items ?? 0)} items`}
          icon={Globe2}
          onClick={() => navigate('/map')}
        />
        <KpiCard
          label="Footprint"
          value={formatBytes(kpis?.total_bytes ?? 0)}
          sub="Referenced in place"
          icon={HardDrive}
          onClick={() => navigate('/domains')}
        />
        <KpiCard
          label="Data Audit"
          value={healthAlerts.toLocaleString()}
          sub={`${kpis?.duplicate_files ?? 0} dup · ${kpis?.unclassified_count ?? 0} misc`}
          icon={ClipboardCheck}
          accent={healthAlerts > 0 ? 'amber' : 'emerald'}
          onClick={() => navigate('/audit')}
        />
      </div>

      {isLoading && !data ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
          Loading archive analytics...
        </div>
      ) : (kpis?.total_items ?? 0) === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-10 text-center">
          <div className="text-base font-semibold text-stone-900">Your archive is ready for its first scan</div>
          <p className="mx-auto mt-1 max-w-md text-xs text-stone-500">
            Register a local folder or file in <strong>Import</strong> and your Timeline, Map, Domains, Finance, Health, and Family hubs will populate automatically.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <Link
              to="/sources"
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
            >
              Go to Import <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            {!IS_DEMO_MODE && (
              <button
                type="button"
                disabled={enterDemoMutation.isPending}
                onClick={() => enterDemoMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                {enterDemoMutation.isPending ? 'Loading Sample Archive…' : 'Explore Sample Archive (Alicia Smith)'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Structured Life Pillars Hub Strip */}
          <section>
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                Life Pillars &amp; Dedicated Hubs
              </h2>
              <span className="text-xs text-stone-400">
                Structured records extracted from your exports
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <PillarCard
                title="Finance"
                to="/finance"
                icon={Landmark}
                tone="emerald"
                hasData={(pillars?.finance.transactions ?? 0) > 0}
                headline={
                  pillars?.finance.transactions
                    ? `${pillars.finance.transactions.toLocaleString()} transactions`
                    : 'No financial exports yet'
                }
                detail={
                  pillars?.finance.transactions
                    ? `${pillars.finance.accounts} accounts · ${formatYearSpan(pillars.finance.min_year, pillars.finance.max_year)}`
                    : 'Import Schwab, Mint, Quicken, or Simplifi data'
                }
                badge={
                  pillars?.finance.platforms
                    ? `${pillars.finance.platforms} platform${pillars.finance.platforms === 1 ? '' : 's'}`
                    : undefined
                }
              />
              <PillarCard
                title="Personal Health"
                to="/health"
                icon={HeartPulse}
                tone="rose"
                hasData={
                  (pillars?.health.daily_days ?? 0) > 0 ||
                  (pillars?.health.workouts ?? 0) > 0 ||
                  (pillars?.health.clinical_records ?? 0) > 0
                }
                headline={
                  pillars?.health.daily_days
                    ? `${pillars.health.daily_days.toLocaleString()} biometric days`
                    : pillars?.health.clinical_records
                      ? `${pillars.health.clinical_records.toLocaleString()} clinical records`
                      : 'No health exports yet'
                }
                detail={
                  pillars?.health.daily_days || pillars?.health.workouts || pillars?.health.clinical_records
                    ? `${(pillars?.health.workouts ?? 0).toLocaleString()} workouts · ${(pillars?.health.clinical_records ?? 0).toLocaleString()} clinical`
                    : 'Import Kaiser, Google Health, Oura, Withings, or 23andMe'
                }
                badge={formatYearSpan(pillars?.health.min_year, pillars?.health.max_year) !== '—'
                  ? formatYearSpan(pillars?.health.min_year, pillars?.health.max_year)
                  : undefined}
              />
              <PillarCard
                title="Family & Heritage"
                to="/family"
                icon={GitFork}
                tone="violet"
                hasData={(pillars?.genealogy.individuals ?? 0) > 0 || Boolean(pillars?.genealogy.has_dna)}
                headline={
                  pillars?.genealogy.individuals
                    ? `${pillars.genealogy.individuals.toLocaleString()} individuals`
                    : pillars?.genealogy.has_dna
                      ? 'DNA Heritage indexed'
                      : 'No family tree yet'
                }
                detail={
                  pillars?.genealogy.individuals
                    ? `${pillars.genealogy.families} families · ${pillars.genealogy.places_count} ancestral places`
                    : 'Import a GEDCOM family tree or 23andMe heritage file'
                }
                badge={pillars?.genealogy.has_dna ? 'DNA' : undefined}
              />
              <PillarCard
                title="Travel & Map"
                to="/map"
                icon={Globe2}
                tone="sky"
                hasData={(pillars?.travel.location_points ?? 0) > 0 || (pillars?.travel.track_points ?? 0) > 0}
                headline={
                  pillars?.travel.location_points
                    ? `${formatCompact(pillars.travel.location_points)} mapped places`
                    : 'No geotagged places yet'
                }
                detail={
                  pillars?.travel.location_points || pillars?.travel.track_points
                    ? `${pillars.travel.countries_count} countries · ${pillars.travel.cities_count} cities · ${formatCompact(pillars.travel.track_points)} GPS pts`
                    : 'Import Google Timeline or geotagged photos'
                }
                badge={pillars?.travel.track_points ? 'GPS Tracks' : undefined}
              />
            </div>
          </section>

          {/* Visual Band: Travel Footprint Mini-Map + Photo Highlights */}
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Travel Footprint Mini-Map */}
            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                    <Globe2 className="h-4 w-4 text-sky-600" />
                    Travel Footprint
                  </h2>
                  <p className="text-xs text-stone-500">
                    {pillars?.travel.countries_count ?? 0} countries · {pillars?.travel.cities_count ?? 0} cities ·{' '}
                    {formatCompact(pillars?.travel.track_points ?? 0)} GPS pts
                  </p>
                </div>
                <Link
                  to="/map"
                  className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900"
                >
                  Open Map <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {(data?.travel_pins?.length || 0) === 0 ? (
                <div className="flex h-56 flex-col items-center justify-center rounded-xl border border-dashed border-stone-200 text-xs text-stone-400">
                  <Globe2 className="mb-2 h-5 w-5 text-stone-300" />
                  No geotagged locations indexed yet.
                </div>
              ) : (
                <div className="space-y-3">
                  <OverviewTravelMap
                    pins={data!.travel_pins}
                    onSelectPlace={({ country, city }) =>
                      setDrawerReq({
                        title: [city, country].filter(Boolean).join(', '),
                        subtitle: 'Geotagged items from this location',
                        filters: {
                          ...(country ? { country } : {}),
                          ...(city ? { city } : {}),
                        },
                      })
                    }
                  />
                  {(data?.top_countries?.length || 0) > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {data!.top_countries.slice(0, 5).map((c) => (
                        <button
                          key={c.country}
                          type="button"
                          onClick={() =>
                            setDrawerReq({
                              title: c.country,
                              subtitle: 'Archive items located in this country',
                              filters: { country: c.country },
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-[11px] font-medium text-stone-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-900"
                        >
                          <span>{c.country}</span>
                          <span className="font-mono text-[10px] text-stone-500">{c.count.toLocaleString()}</span>
                        </button>
                      ))}
                      {(pillars?.travel.countries_count ?? 0) > 5 && (
                        <Link
                          to="/map"
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium text-stone-500 hover:text-teal-700"
                        >
                          +{(pillars!.travel.countries_count - 5).toLocaleString()} more
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Photo Highlights Mosaic */}
            <section className="flex flex-col rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                    <Camera className="h-4 w-4 text-amber-600" />
                    Photo Highlights
                  </h2>
                  <p className="text-xs text-stone-500">
                    {(data?.photo_highlights?.total_photos ?? 0).toLocaleString()} indexed photos · click to inspect
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => setPhotoMode('recent')}
                      className={`rounded-md px-2 py-1 transition-colors ${
                        photoMode === 'recent' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                      }`}
                    >
                      Recent
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoMode('random');
                        setPhotoSeed((s) => s + 1);
                      }}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors ${
                        photoMode === 'random' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                      }`}
                    >
                      <Shuffle className="h-3 w-3" />
                      Shuffle
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDrawerReq({
                        title: 'Photos',
                        subtitle: 'All indexed photos in your archive',
                        filters: { content_type: 'photo' },
                      })
                    }
                    className="text-xs font-medium text-teal-700 hover:text-teal-900"
                  >
                    All →
                  </button>
                </div>
              </div>

              {(data?.photo_highlights?.items?.length || 0) === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-stone-200 py-12 text-xs text-stone-400">
                  <Camera className="mb-2 h-5 w-5 text-stone-300" />
                  No photos indexed yet.
                </div>
              ) : (
                <div className="grid flex-1 grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {data!.photo_highlights.items.map((photo) => {
                    const caption =
                      photo.place ||
                      (photo.primary_date && photo.primary_date.length >= 7
                        ? photo.primary_date.slice(0, 7)
                        : photo.title);
                    return (
                      <button
                        key={photo.id}
                        type="button"
                        onClick={() => setInspectItemId(photo.id)}
                        className="group relative h-28 overflow-hidden rounded-xl border border-stone-200 bg-stone-100 text-left"
                        title={photo.title}
                      >
                        <img
                          src={itemThumbnailUrl(photo.id)}
                          alt={photo.title}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2 py-1.5 text-[11px] text-white">
                          <span className="truncate font-medium">{caption}</span>
                          {photo.year && (
                            <span className="shrink-0 font-mono text-[10px] opacity-90">{photo.year}</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Full-Width On This Day in Your Archive (4 across × 2 rows = up to 8 compact cards) */}
          {(() => {
            const familyEvents = otd?.family_events || [];
            const maxArchiveCards = Math.max(0, 8 - familyEvents.length);
            const visibleItems = (otd?.items || []).slice(0, maxArchiveCards);

            return (
              <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div>
                    <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                      <Sparkles className="h-4 w-4 text-amber-500" />
                      On This Day
                    </h2>
                    <p className="text-xs text-stone-500">
                      {formatMonthDayLabel(otd?.month_day || todayMonthDay)}
                      {familyEvents.length > 0
                        ? ` · ${familyEvents.length} family ${familyEvents.length === 1 ? 'milestone' : 'milestones'}`
                        : ''}
                      {otd && otd.total_count > 0
                        ? ` · ${otd.total_count.toLocaleString()} items across ${otd.distinct_years} yr${otd.distinct_years === 1 ? '' : 's'}`
                        : ''}
                    </p>
                  </div>
                  {otd && otd.total_count > maxArchiveCards && maxArchiveCards > 0 && (
                    <button
                      type="button"
                      onClick={() => setOtdSeed((s) => s + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                      title="Show another set of memories from this date"
                    >
                      <Shuffle className="h-3 w-3" />
                      Shuffle
                    </button>
                  )}
                </div>

                {visibleItems.length === 0 && familyEvents.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-stone-200 p-6 text-center text-xs text-stone-400">
                    <Calendar className="mb-2 h-5 w-5 text-stone-300" />
                    No dated items found for {formatMonthDayLabel(otd?.month_day || todayMonthDay)}.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    {familyEvents.map((ev) => {
                      const isBirth = ev.event_type === 'birth';
                      const yearsAgo = ev.year != null ? currentYear - ev.year : null;
                      const badgeText = isBirth
                        ? ev.year != null
                          ? ev.is_deceased
                            ? `Born ${ev.year}${yearsAgo != null && yearsAgo > 0 ? ` · ${yearsAgo}y` : ''}`
                            : `Born ${ev.year}${yearsAgo != null && yearsAgo > 0 ? ` · Age ${yearsAgo}` : ''}`
                          : 'Birthday'
                        : ev.year != null
                          ? `Passed ${ev.year}${yearsAgo != null && yearsAgo > 0 ? ` · ${yearsAgo}y` : ''}`
                          : 'In Memoriam';
                      const targetUrl = ev.individual_id
                        ? `/family?individual=${encodeURIComponent(ev.individual_id)}`
                        : ev.person_id
                          ? `/people?person=${encodeURIComponent(ev.person_id)}`
                          : '/family';

                      return (
                        <Link
                          key={ev.id}
                          to={targetUrl}
                          className={`group flex items-start gap-2 rounded-xl border p-2.5 transition-colors ${
                            isBirth
                              ? 'border-rose-200/70 bg-rose-50/40 hover:border-rose-300 hover:bg-rose-50/80'
                              : 'border-stone-200 bg-stone-50/80 hover:border-stone-300 hover:bg-stone-100/70'
                          }`}
                        >
                          <div
                            className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
                              isBirth ? 'bg-rose-100 text-rose-700' : 'bg-stone-200/80 text-stone-600'
                            }`}
                          >
                            {isBirth ? <Cake className="h-3.5 w-3.5" /> : <Flower2 className="h-3.5 w-3.5" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className={`truncate rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  isBirth ? 'bg-rose-100/80 text-rose-900' : 'bg-stone-200/80 text-stone-700'
                                }`}
                              >
                                {badgeText}
                              </span>
                              <span className="shrink-0 text-[10px] font-medium text-stone-400 group-hover:text-teal-700">
                                Family →
                              </span>
                            </div>
                            <div className="mt-1 truncate text-xs font-semibold text-stone-900 group-hover:text-teal-800">
                              {ev.display_name}
                            </div>
                            <div className="mt-0.5 truncate text-[10px] text-stone-500">
                              {[ev.kinship_label, ev.place].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        </Link>
                      );
                    })}

                    {visibleItems.map((item) => {
                      const yearsAgo = currentYear - item.year;
                      const agoLabel =
                        yearsAgo === 0 ? 'This yr' : yearsAgo === 1 ? '1y ago' : `${yearsAgo}y ago`;
                      const isoDay = item.primary_date.slice(0, 10);
                      return (
                        <div
                          key={item.id}
                          className="group flex gap-2.5 rounded-xl border border-stone-100 bg-stone-50/60 p-2.5 transition-colors hover:border-teal-200 hover:bg-teal-50/30"
                        >
                          {item.has_thumbnail && (
                            <button
                              type="button"
                              onClick={() => setInspectItemId(item.id)}
                              className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-stone-200 bg-stone-100"
                            >
                              <img
                                src={itemThumbnailUrl(item.id)}
                                alt={item.title}
                                loading="lazy"
                                className="h-full w-full object-cover transition-transform group-hover:scale-105"
                              />
                            </button>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate rounded-md bg-amber-100/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-900">
                                {item.year} · {agoLabel}
                              </span>
                              <Link
                                to={`/timeline?date=${encodeURIComponent(isoDay)}`}
                                className="shrink-0 text-[10px] font-medium text-stone-400 hover:text-teal-700"
                                title={`Open ${isoDay} on Timeline`}
                              >
                                Day →
                              </Link>
                            </div>
                            <button
                              type="button"
                              onClick={() => setInspectItemId(item.id)}
                              className="mt-1 block w-full truncate text-left text-xs font-semibold text-stone-900 hover:text-teal-800"
                              title={item.title}
                            >
                              {item.title}
                            </button>
                            <div className="mt-0.5 truncate text-[10px] text-stone-500">
                              {[formatContentType(item.content_type), item.source_platform ? formatSourcePlatform(item.source_platform) : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                            {item.snippet && !item.has_thumbnail && (
                              <p className="mt-0.5 line-clamp-1 text-[10px] leading-snug text-stone-600">
                                {item.snippet}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })()}

          {/* Archive Composition Row: Content Types + Top Source Platforms */}
          <div className="grid gap-5 md:grid-cols-2">
            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                    <Layers className="h-4 w-4 text-teal-600" />
                    What&apos;s in Your Archive
                  </h2>
                  <p className="text-xs text-stone-500">Indexed items by content type</p>
                </div>
                <Link to="/domains" className="text-xs font-medium text-teal-700 hover:text-teal-900">
                  Full Breakdown →
                </Link>
              </div>
              <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                {(data?.content_types || []).slice(0, 10).map((ct) => {
                  const maxCnt = Math.max(1, data?.content_types?.[0]?.count || 1);
                  const pct = Math.max(4, Math.round((ct.count / maxCnt) * 100));
                  const label = formatContentType(ct.content_type);
                  return (
                    <button
                      key={ct.content_type}
                      type="button"
                      onClick={() =>
                        setDrawerReq({
                          title: label,
                          subtitle: `All indexed ${label.toLowerCase()} items`,
                          filters: { content_type: ct.content_type },
                        })
                      }
                      className="group block w-full text-left"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="truncate font-medium text-stone-800 group-hover:text-teal-800">
                          {label}
                        </span>
                        <span className="ml-2 font-mono text-[11px] text-stone-500">
                          {ct.count.toLocaleString()}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
                        <div
                          className="h-full rounded-full bg-teal-600 transition-all group-hover:bg-teal-700"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                    <FolderSync className="h-4 w-4 text-sky-600" />
                    Top Source Platforms
                  </h2>
                  <p className="text-xs text-stone-500">Connected services &amp; data imports</p>
                </div>
                <Link to="/sources" className="text-xs font-medium text-teal-700 hover:text-teal-900">
                  Manage Imports →
                </Link>
              </div>
              {(data?.top_platforms?.length || 0) === 0 ? (
                <div className="text-xs text-stone-400">No source platforms detected yet.</div>
              ) : (
                <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                  {data!.top_platforms.slice(0, 10).map((pl) => {
                    const maxCnt = Math.max(1, data!.top_platforms[0]?.count || 1);
                    const pct = Math.max(4, Math.round((pl.count / maxCnt) * 100));
                    const label = formatSourcePlatform(pl.source_platform);
                    return (
                      <button
                        key={pl.source_platform}
                        type="button"
                        onClick={() =>
                          setDrawerReq({
                            title: label,
                            subtitle: `Items imported from ${label}`,
                            filters: { source_platform: pl.source_platform },
                          })
                        }
                        className="group block w-full text-left"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="truncate font-medium text-stone-800 group-hover:text-sky-800">
                            {label}
                          </span>
                          <span className="ml-2 font-mono text-[11px] text-stone-500">
                            {pl.count.toLocaleString()}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
                          <div
                            className="h-full rounded-full bg-sky-600 transition-all group-hover:bg-sky-700"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Connections & Taxonomy Row: Top People | Top Tags | Top Life Domains */}
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {/* Top People (excludes primary user by default) */}
            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                  <User className="h-4 w-4 text-amber-600" />
                  Top People
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIncludeSelf((v) => !v)}
                    className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[10px] font-medium text-stone-600 hover:bg-stone-100"
                    title="Toggle showing your own profile in Top People"
                  >
                    {includeSelf ? 'Hide me' : 'Show me'}
                  </button>
                  <Link to="/people" className="text-xs font-medium text-teal-700 hover:text-teal-900">
                    People →
                  </Link>
                </div>
              </div>
              {(data?.top_people?.length || 0) === 0 ? (
                <div className="text-xs text-stone-400">No people linked to archive items yet.</div>
              ) : (
                <div className="space-y-1 text-xs">
                  {data!.top_people.map((p) => (
                    <button
                      key={p.person_id || p.value}
                      type="button"
                      onClick={() =>
                        navigate(
                          p.person_id
                            ? buildExplorerUrl({ person_id: p.person_id, person_name: p.value })
                            : buildExplorerUrl({ tag: p.value }),
                        )
                      }
                      className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-stone-50"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 font-medium text-stone-800">
                        <span className="truncate">{p.value}</span>
                        {p.is_primary_user && (
                          <span className="rounded bg-teal-50 px-1.5 py-0.2 text-[10px] font-medium text-teal-700">
                            You
                          </span>
                        )}
                      </span>
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[11px] text-amber-900">
                        {p.count.toLocaleString()}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Top Tags (separate box from People) */}
            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                  <Tag className="h-4 w-4 text-violet-600" />
                  Top Tags
                </h2>
                <Link to="/tags" className="text-xs font-medium text-teal-700 hover:text-teal-900">
                  Tags →
                </Link>
              </div>
              {(data?.top_tags?.length || 0) === 0 ? (
                <div className="text-xs text-stone-400">No canonical tags indexed yet.</div>
              ) : (
                <div className="space-y-1 text-xs">
                  {data!.top_tags.slice(0, 8).map((t) => (
                    <button
                      key={t.concept_id}
                      type="button"
                      onClick={() =>
                        setDrawerReq({
                          title: `Tag: ${t.label}`,
                          subtitle: 'Items tagged with this concept',
                          filters: { concept_id: t.concept_id },
                        })
                      }
                      className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-stone-50"
                    >
                      <span className="truncate font-medium text-stone-800">{t.label}</span>
                      <span className="rounded-full bg-violet-50 px-2 py-0.5 font-mono text-[11px] text-violet-800">
                        {t.count.toLocaleString()}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Top Life Domains */}
            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs md:col-span-2 lg:col-span-1">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-stone-900">Top Life Domains</h2>
                  <p className="text-xs text-stone-500">By indexed files &amp; records</p>
                </div>
                <Link to="/domains" className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900">
                  Breakdown <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              <div className="space-y-2.5">
                {(data?.top_domains || []).map((d) => {
                  const maxCnt = Math.max(1, data?.top_domains[0]?.count || 1);
                  const pct = Math.max(4, Math.round((d.count / maxCnt) * 100));
                  const hub = DOMAIN_HUB_LINKS[d.domain];
                  return (
                    <div key={d.domain} className="group">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() =>
                            setDrawerReq({
                              title: d.domain,
                              subtitle: `All items classified under ${d.domain}`,
                              filters: { domain: d.domain },
                            })
                          }
                          className="truncate font-medium text-stone-800 hover:text-teal-800"
                        >
                          {d.domain}
                        </button>
                        <div className="flex shrink-0 items-center gap-2">
                          {hub && (
                            <Link
                              to={hub.to}
                              className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600 hover:bg-teal-50 hover:text-teal-800"
                            >
                              {hub.label}
                            </Link>
                          )}
                          <span className="font-mono text-stone-500">{d.count.toLocaleString()}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDrawerReq({
                            title: d.domain,
                            subtitle: `All items classified under ${d.domain}`,
                            filters: { domain: d.domain },
                          })
                        }
                        className="mt-1 block h-2 w-full overflow-hidden rounded-full bg-stone-100 text-left"
                      >
                        <div
                          className="h-full rounded-full bg-teal-600 transition-all group-hover:bg-teal-700"
                          style={{ width: `${pct}%` }}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Workspace & Curation Pulse Strip */}
          {curation && (
            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-stone-900">Workspace &amp; Curation Pulse</h2>
                  <p className="text-xs text-stone-500">
                    Actionable queues to keep your people, domains, and files clean
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-medium text-stone-700">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      watcher?.running ? 'bg-emerald-500' : 'bg-stone-400'
                    }`}
                  />
                  {watcher?.running
                    ? `Live Watcher Active (${curation.watched_sources_count}/${curation.total_sources_count})`
                    : 'Watcher Paused'}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <PulseCard
                  to="/people"
                  icon={Users}
                  label="Unreviewed People"
                  value={curation.unreviewed_people_count.toLocaleString()}
                  sub="Social handles & new names"
                  tone={curation.unreviewed_people_count > 0 ? 'amber' : 'emerald'}
                />
                <PulseCard
                  to="/rules"
                  icon={SlidersHorizontal}
                  label="Unclassified Items"
                  value={curation.unclassified_count.toLocaleString()}
                  sub="Classify with automated rules"
                  tone={curation.unclassified_count > 0 ? 'amber' : 'emerald'}
                />
                <PulseCard
                  to="/audit"
                  icon={ClipboardCheck}
                  label="File Audit Issues"
                  value={(
                    curation.duplicate_files +
                    curation.missing_offline_count +
                    curation.unsupported_count
                  ).toLocaleString()}
                  sub={`${curation.duplicate_files} dup · ${curation.missing_offline_count} missing`}
                  tone={
                    curation.duplicate_files + curation.missing_offline_count > 0 ? 'amber' : 'emerald'
                  }
                />
                <PulseCard
                  to="/sources"
                  icon={Radar}
                  label="Last Archive Scan"
                  value={formatRelativeScan(curation.last_scan_at)}
                  sub={`${curation.total_sources_count} registered source${curation.total_sources_count === 1 ? '' : 's'}`}
                  tone="teal"
                />
              </div>
            </section>
          )}
        </>
      )}

      {/* On-page Drawers */}
      <FilteredItemsDrawer
        request={drawerReq}
        canonicalDomains={facets?.canonical_domains}
        onClose={() => setDrawerReq(null)}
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

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  accent,
  onClick,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  accent?: 'amber' | 'emerald';
  onClick?: () => void;
}) {
  const accentCls =
    accent === 'amber'
      ? 'text-amber-700 bg-amber-50'
      : accent === 'emerald'
        ? 'text-emerald-700 bg-emerald-50'
        : 'text-teal-700 bg-teal-50';
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 text-left shadow-xs transition-all hover:border-teal-300 hover:shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-stone-500">{label}</span>
        <span className={`rounded-lg p-1.5 ${accentCls}`}>
          <Icon className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="mt-2 truncate text-lg font-semibold tracking-tight text-stone-900">{value}</div>
      <div className="mt-0.5 truncate text-[11px] text-stone-500">{sub}</div>
    </button>
  );
}

function PillarCard({
  title,
  to,
  icon: Icon,
  tone,
  hasData,
  headline,
  detail,
  badge,
}: {
  title: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'emerald' | 'rose' | 'violet' | 'sky';
  hasData: boolean;
  headline: string;
  detail: string;
  badge?: string;
}) {
  const toneMap = {
    emerald: {
      icon: 'bg-emerald-50 text-emerald-700',
      badge: 'bg-emerald-50 text-emerald-800',
      hover: 'hover:border-emerald-300',
    },
    rose: {
      icon: 'bg-rose-50 text-rose-700',
      badge: 'bg-rose-50 text-rose-800',
      hover: 'hover:border-rose-300',
    },
    violet: {
      icon: 'bg-violet-50 text-violet-700',
      badge: 'bg-violet-50 text-violet-800',
      hover: 'hover:border-violet-300',
    },
    sky: {
      icon: 'bg-sky-50 text-sky-700',
      badge: 'bg-sky-50 text-sky-800',
      hover: 'hover:border-sky-300',
    },
  }[tone];

  return (
    <Link
      to={hasData ? to : '/sources'}
      className={`group flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 shadow-xs transition-all hover:shadow-sm ${toneMap.hover}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`rounded-lg p-1.5 ${toneMap.icon}`}>
            <Icon className="h-4 w-4" />
          </span>
          <span className="text-xs font-semibold text-stone-900">{title}</span>
        </div>
        {badge ? (
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${toneMap.badge}`}>
            {badge}
          </span>
        ) : (
          <ArrowRight className="h-3.5 w-3.5 text-stone-300 transition-transform group-hover:translate-x-0.5 group-hover:text-stone-600" />
        )}
      </div>
      <div className={`mt-3 truncate text-base font-semibold tracking-tight ${hasData ? 'text-stone-900' : 'text-stone-400'}`}>
        {headline}
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-stone-500">
        <span className="truncate">{detail}</span>
        <ArrowRight className="h-3 w-3 shrink-0 text-stone-400 transition-transform group-hover:translate-x-0.5 group-hover:text-teal-700" />
      </div>
    </Link>
  );
}

function PulseCard({
  to,
  icon: Icon,
  label,
  value,
  sub,
  tone,
}: {
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  sub: string;
  tone: 'amber' | 'emerald' | 'teal';
}) {
  const toneCls =
    tone === 'amber'
      ? 'bg-amber-50 text-amber-700'
      : tone === 'emerald'
        ? 'bg-emerald-50 text-emerald-700'
        : 'bg-teal-50 text-teal-700';

  return (
    <Link
      to={to}
      className="group flex items-center gap-3 rounded-xl border border-stone-200/80 bg-stone-50/50 p-3 transition-colors hover:border-teal-300 hover:bg-white"
    >
      <span className={`rounded-lg p-2 ${toneCls}`}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-medium text-stone-500">{label}</div>
        <div className="truncate text-sm font-semibold text-stone-900">{value}</div>
        <div className="truncate text-[11px] text-stone-500">{sub}</div>
      </div>
      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-stone-300 transition-transform group-hover:translate-x-0.5 group-hover:text-teal-700" />
    </Link>
  );
}
