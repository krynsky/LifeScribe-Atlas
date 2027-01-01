import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  ArrowUpDown,
  BarChart3,
  BookOpen,
  Bot,
  Briefcase,
  Building2,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Database,
  Filter,
  FolderSync,
  GitFork,
  Globe2,
  HardDrive,
  Hash,
  HeartPulse,
  Landmark,
  Layers,
  MapPin,
  PieChart as PieIcon,
  Search,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  User,
  Wand2,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  api,
  buildExplorerUrl,
  formatBytes,
  type AnalyticsFilterParams,
  type DomainBreakdownRow,
  type DomainMetric,
  type MentionItem,
  type PlatformBreakdownRow,
} from '../api/client';
import { AnalyticsFilterBar } from '../components/AnalyticsFilterBar';
import { FilteredItemsDrawer, type FilteredItemsDrawerRequest } from '../components/FilteredItemsDrawer';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { PlatformLifelinesChart } from '../components/PlatformLifelinesChart';
import { formatContentType, formatSourcePlatform } from '../lib/labels';
import { itemThumbnailUrl } from '../lib/mediaUrls';

const PALETTE = [
  '#4054b2',
  '#0284c7',
  '#7c3aed',
  '#d97706',
  '#e11d48',
  '#16a34a',
  '#ea580c',
  '#6366f1',
  '#0d9488',
  '#626f91',
  '#db2777',
  '#2563eb',
];

const PROVENANCE_META: Record<string, { label: string; color: string }> = {
  signature: { label: 'Platform Signature', color: '#4054b2' },
  folder_rule: { label: 'Folder Rule', color: '#0284c7' },
  custom_rule: { label: 'Custom Rule', color: '#7c3aed' },
  manual: { label: 'Manual Lock', color: '#16a34a' },
  auto: { label: 'Auto Fallback', color: '#d97706' },
};

type MentionTab = 'people' | 'places' | 'keywords' | 'organizations' | 'recurring_terms';
type OverTimeMode = 'domain' | 'platform' | 'lifelines' | 'content_type';
type PlatformCategory = 'all' | 'social' | 'communications' | 'finance' | 'health' | 'other';
type DomainSortKey = 'item_count' | 'record_count' | 'word_count' | 'total_bytes' | 'min_year';
type ExtSortKey = 'item_count' | 'total_bytes';

const SOCIAL_PLATFORMS = new Set([
  'twitter',
  'facebook',
  'instagram',
  'threads',
  'linkedin',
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

function classifyPlatformCategory(p: PlatformBreakdownRow): PlatformCategory {
  const sp = p.source_platform.toLowerCase();
  if (SOCIAL_PLATFORMS.has(sp)) return 'social';
  if (COMM_PLATFORMS.has(sp)) return 'communications';
  if (FINANCE_PLATFORMS.has(sp) || p.domains.includes('Finance')) return 'finance';
  if (HEALTH_PLATFORMS.has(sp) || p.domains.includes('Health')) return 'health';
  return 'other';
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  return n.toLocaleString();
}

function formatMetricValue(val: number, metric: DomainMetric): string {
  if (metric === 'bytes') return formatBytes(val);
  return val.toLocaleString();
}

function formatCompactAxis(val: number, metric: DomainMetric): string {
  if (metric === 'bytes') return formatBytes(val);
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(0)}k`;
  return String(val);
}

function formatYearSpan(minYear: number | null | undefined, maxYear: number | null | undefined): string {
  if (!minYear && !maxYear) return '—';
  if (minYear && maxYear) return minYear === maxYear ? String(minYear) : `${minYear}–${maxYear}`;
  return String(minYear || maxYear);
}

function formatHours(seconds: number): string {
  if (!seconds || seconds <= 0) return '';
  const hrs = seconds / 3600;
  if (hrs >= 10) return `${hrs.toFixed(0)} hrs`;
  if (hrs >= 1) return `${hrs.toFixed(1)} hrs`;
  return `${Math.round(seconds / 60)} min`;
}

interface DomainHubMeta {
  to: string;
  label: string;
  shortLabel: string;
  icon: typeof Landmark;
}

const DOMAIN_HUBS: Record<string, DomainHubMeta> = {
  Finance: { to: '/finance', label: 'Open Finance Hub', shortLabel: 'Finance', icon: Landmark },
  Career: { to: '/career', label: 'Open Career Hub', shortLabel: 'Career', icon: Briefcase },
  Health: { to: '/health', label: 'Open Health Hub', shortLabel: 'Health', icon: HeartPulse },
  Genealogy: { to: '/family', label: 'Open Family Hub', shortLabel: 'Family', icon: GitFork },
  'Travel & Places': { to: '/map', label: 'Open Travel Map', shortLabel: 'Map', icon: Globe2 },
  Unclassified: { to: '/rules', label: 'Classify with Rules', shortLabel: 'Rules', icon: SlidersHorizontal },
};

function parseFiltersFromSearchParams(sp: URLSearchParams): AnalyticsFilterParams {
  const next: AnalyticsFilterParams = {};
  const domain = sp.get('domain');
  const content_type = sp.get('content_type');
  const source_platform = sp.get('source_platform');
  const country = sp.get('country');
  const tag = sp.get('tag');
  const person_id = sp.get('person_id');
  const concept_id = sp.get('concept_id');
  const yf = sp.get('year_from');
  const yt = sp.get('year_to');
  if (domain) next.domain = domain;
  if (content_type) next.content_type = content_type;
  if (source_platform) next.source_platform = source_platform;
  if (country) next.country = country;
  if (tag) next.tag = tag;
  if (person_id) next.person_id = person_id;
  if (concept_id) next.concept_id = concept_id;
  if (yf && /^\d{4}$/.test(yf)) next.year_from = Number(yf);
  if (yt && /^\d{4}$/.test(yt)) next.year_to = Number(yt);
  return next;
}

function parseMetricFromSearchParams(sp: URLSearchParams): DomainMetric {
  const m = sp.get('metric');
  if (m === 'items' || m === 'records' || m === 'words' || m === 'bytes') return m;
  return 'items';
}

export function DomainsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [filters, setFilters] = useState<AnalyticsFilterParams>(() =>
    parseFiltersFromSearchParams(searchParams),
  );
  const [metric, setMetric] = useState<DomainMetric>(() => parseMetricFromSearchParams(searchParams));
  const [overTimeMode, setOverTimeMode] = useState<OverTimeMode>('domain');
  const [normalizeOverTime, setNormalizeOverTime] = useState(false);
  const [platformCategory, setPlatformCategory] = useState<PlatformCategory>('all');
  const [domainSort, setDomainSort] = useState<DomainSortKey>('item_count');
  const [extSort, setExtSort] = useState<ExtSortKey>('total_bytes');
  const [mentionTab, setMentionTab] = useState<MentionTab>('people');
  const [mentionSearch, setMentionSearch] = useState('');
  const [includeSelf, setIncludeSelf] = useState(false);
  const [canonicalOnly, setCanonicalOnly] = useState(false);
  const [filteredDrawer, setFilteredDrawer] = useState<FilteredItemsDrawerRequest | null>(null);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  // Keep URL query params synced with active filters + metric for shareable/back-button navigation
  useEffect(() => {
    const params = new URLSearchParams();
    if (filters.domain) params.set('domain', filters.domain);
    if (filters.content_type) params.set('content_type', filters.content_type);
    if (filters.source_platform) params.set('source_platform', filters.source_platform);
    if (filters.country) params.set('country', filters.country);
    if (filters.tag) params.set('tag', filters.tag);
    if (filters.person_id) params.set('person_id', filters.person_id);
    if (filters.concept_id) params.set('concept_id', filters.concept_id);
    if (filters.year_from != null) params.set('year_from', String(filters.year_from));
    if (filters.year_to != null) params.set('year_to', String(filters.year_to));
    if (metric !== 'items') params.set('metric', metric);
    const nextStr = params.toString();
    if (nextStr !== searchParams.toString()) {
      setSearchParams(params, { replace: true });
    }
  }, [filters, metric, searchParams, setSearchParams]);

  // Keep table sort synced when user switches global metric
  useEffect(() => {
    if (metric === 'records') setDomainSort('record_count');
    else if (metric === 'words') setDomainSort('word_count');
    else if (metric === 'bytes') setDomainSort('total_bytes');
    else setDomainSort('item_count');
  }, [metric]);

  const { data: facets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
    staleTime: 60000,
  });

  const { data: domainData, isLoading: domainsLoading } = useQuery({
    queryKey: ['analytics-domains', filters, metric],
    queryFn: () => api.getAnalyticsDomains({ ...filters, metric }),
    placeholderData: (prev) => prev,
  });

  const { data: mentionsData, isLoading: mentionsLoading } = useQuery({
    queryKey: ['analytics-mentions', filters, includeSelf, canonicalOnly],
    queryFn: () =>
      api.getAnalyticsMentions({
        ...filters,
        include_self: includeSelf,
        canonical_only: canonicalOnly,
        limit: 36,
      }),
    placeholderData: (prev) => prev,
  });

  const summary = domainData?.summary;
  const pillars = domainData?.pillars;
  const domains = domainData?.domains || [];
  const platforms = domainData?.platforms || [];
  const platformLifelines = domainData?.platform_lifelines || [];
  const contentTypes = domainData?.content_types || [];
  const extensions = domainData?.extensions || [];
  const provenance = domainData?.classification_provenance;
  const spotlightPhotos = domainData?.spotlight_photos || [];

  const metricDataKey: keyof Pick<
    DomainBreakdownRow,
    'item_count' | 'record_count' | 'word_count' | 'total_bytes'
  > =
    metric === 'records'
      ? 'record_count'
      : metric === 'words'
        ? 'word_count'
        : metric === 'bytes'
          ? 'total_bytes'
          : 'item_count';

  // Stable color map per domain (fixes Donut vs. Table vs. Over-Time color mismatch!)
  const domainColorMap = useMemo(() => {
    const map = new Map<string, string>();
    const ordered = [...domains].sort((a, b) => b.item_count - a.item_count || a.domain.localeCompare(b.domain));
    ordered.forEach((d, idx) => {
      map.set(d.domain, PALETTE[idx % PALETTE.length]);
    });
    map.set('Other', '#8694b6');
    return map;
  }, [domains]);

  const getDomainColor = (name: string, fallbackIdx = 0) =>
    domainColorMap.get(name) || PALETTE[fallbackIdx % PALETTE.length];

  // Donut sorted by active metric
  const donutDomains = useMemo(
    () => [...domains].filter((d) => d[metricDataKey] > 0).sort((a, b) => b[metricDataKey] - a[metricDataKey]),
    [domains, metricDataKey],
  );

  // Table sorted by user-selected column
  const sortedDomains = useMemo(() => {
    return [...domains].sort((a, b) => {
      if (domainSort === 'min_year') {
        return (a.min_year ?? 9999) - (b.min_year ?? 9999) || b.item_count - a.item_count;
      }
      return b[domainSort] - a[domainSort] || a.domain.localeCompare(b.domain);
    });
  }, [domains, domainSort]);

  // Content types sorted & plotted by active metric (items/records -> item_count, words -> word_count, bytes -> total_bytes)
  const ctMetricKey = metric === 'words' ? 'word_count' : metric === 'bytes' ? 'total_bytes' : 'item_count';
  const sortedContentTypes = useMemo(
    () =>
      [...contentTypes]
        .filter((c) => c[ctMetricKey] > 0)
        .sort((a, b) => b[ctMetricKey] - a[ctMetricKey])
        .slice(0, 10),
    [contentTypes, ctMetricKey],
  );

  const sortedExtensions = useMemo(
    () => [...extensions].sort((a, b) => b[extSort] - a[extSort] || a.extension.localeCompare(b.extension)),
    [extensions, extSort],
  );

  // Over-time series selection + optional 100% share normalization
  const { rawOverTime, seriesKeys } = useMemo(() => {
    if (overTimeMode === 'platform') {
      return {
        rawOverTime: domainData?.platforms_over_time || [],
        seriesKeys: domainData?.platform_series_keys || [],
      };
    }
    if (overTimeMode === 'content_type') {
      return {
        rawOverTime: domainData?.content_types_over_time || [],
        seriesKeys: domainData?.content_type_series_keys || [],
      };
    }
    return {
      rawOverTime: domainData?.domains_over_time || [],
      seriesKeys: domainData?.domain_series_keys || [],
    };
  }, [domainData, overTimeMode]);

  const overTimeData = useMemo(() => {
    if (!normalizeOverTime) return rawOverTime;
    return rawOverTime.map((row) => {
      const total = seriesKeys.reduce((acc, k) => acc + Number(row[k] || 0), 0);
      const next: Record<string, number> = { year: row.year };
      for (const k of seriesKeys) {
        next[k] = total > 0 ? Number(((Number(row[k] || 0) / total) * 100).toFixed(1)) : 0;
      }
      return next;
    });
  }, [rawOverTime, seriesKeys, normalizeOverTime]);

  const formatSeriesLabel = (key: string) => {
    if (key === 'Other') return 'Other';
    if (overTimeMode === 'platform') return formatSourcePlatform(key);
    if (overTimeMode === 'content_type') return formatContentType(key);
    return key;
  };

  // Platforms filtered by category + stacked content-type breakdown
  const filteredPlatforms = useMemo(() => {
    if (platformCategory === 'all') return platforms;
    return platforms.filter((p) => classifyPlatformCategory(p) === platformCategory);
  }, [platforms, platformCategory]);

  const { platformChartRows, platformStackKeys } = useMemo(() => {
    const topPlats = filteredPlatforms.slice(0, 12);
    const ctTotals = new Map<string, number>();
    for (const p of topPlats) {
      for (const ct of p.content_types) {
        ctTotals.set(ct.content_type, (ctTotals.get(ct.content_type) || 0) + ct.item_count);
      }
    }
    const topCts = [...ctTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k]) => k);
    const topCtSet = new Set(topCts);
    let hasOther = false;

    const rows = topPlats.map((p) => {
      const row: Record<string, string | number> = {
        source_platform: p.source_platform,
        label: formatSourcePlatform(p.source_platform),
        total: p.item_count,
      };
      let otherSum = 0;
      for (const ct of p.content_types) {
        if (topCtSet.has(ct.content_type)) {
          row[ct.content_type] = (Number(row[ct.content_type]) || 0) + ct.item_count;
        } else {
          otherSum += ct.item_count;
        }
      }
      if (otherSum > 0) {
        row.other_types = otherSum;
        hasOther = true;
      }
      return row;
    });

    return {
      platformChartRows: rows,
      platformStackKeys: hasOther ? [...topCts, 'other_types'] : topCts,
    };
  }, [filteredPlatforms]);

  const totalDurationSec = summary?.total_duration_seconds ?? 0;

  const focusedDomainRow = useMemo(
    () => (filters.domain ? domains.find((d) => d.domain === filters.domain) || null : null),
    [domains, filters.domain],
  );

  const focusedPlatformRow = useMemo(
    () =>
      filters.source_platform
        ? platforms.find((p) => p.source_platform === filters.source_platform) || null
        : null,
    [platforms, filters.source_platform],
  );

  const activeMentions: MentionItem[] = useMemo(() => {
    const raw = mentionsData ? mentionsData[mentionTab] || [] : [];
    const q = mentionSearch.trim().toLowerCase();
    if (!q) return raw.slice(0, 24);
    return raw.filter((m) => m.value.toLowerCase().includes(q)).slice(0, 24);
  }, [mentionsData, mentionTab, mentionSearch]);

  const handleMentionClick = (m: MentionItem) => {
    if (mentionTab === 'places') {
      setFilteredDrawer({
        title: `Place: ${m.value}`,
        subtitle: `${m.item_count.toLocaleString()} matching items`,
        filters: {
          ...filters,
          country: m.country || undefined,
          city: m.city || undefined,
          tag: !m.country && !m.city ? m.value : undefined,
        },
      });
    } else if (mentionTab === 'recurring_terms') {
      setFilteredDrawer({
        title: `Term: "${m.value}"`,
        subtitle: `${m.item_count.toLocaleString()} matching items`,
        filters: { ...filters, q: m.value },
      });
    } else if (mentionTab === 'people' && m.person_id) {
      setFilteredDrawer({
        title: `Person: ${m.value}`,
        subtitle: `${m.item_count.toLocaleString()} matching items`,
        filters: { ...filters, person_id: m.person_id },
      });
    } else if ((mentionTab === 'keywords' || mentionTab === 'organizations') && m.concept_id) {
      setFilteredDrawer({
        title: `${mentionTab === 'organizations' ? 'Organization' : 'Topic'}: ${m.value}`,
        subtitle: `${m.item_count.toLocaleString()} matching items`,
        filters: { ...filters, concept_id: m.concept_id },
      });
    } else {
      setFilteredDrawer({
        title: `Tag: ${m.value}`,
        subtitle: `${m.item_count.toLocaleString()} matching items`,
        filters: { ...filters, tag: m.value },
      });
    }
  };

  const toggleDomainFocus = (dom: string) =>
    setFilters((prev) => ({
      ...prev,
      domain: prev.domain === dom ? undefined : dom,
    }));

  const metricLabel =
    metric === 'records'
      ? 'All Records'
      : metric === 'words'
        ? 'Words'
        : metric === 'bytes'
          ? 'Disk Size'
          : 'Items';

  const hasStructuredPillars = Boolean(
    (pillars?.finance.transactions ?? 0) > 0 ||
      (pillars?.health.total_records ?? 0) > 0 ||
      (pillars?.genealogy.individuals ?? 0) > 0 ||
      pillars?.genealogy.has_dna ||
      (pillars?.travel.location_points ?? 0) > 0 ||
      (pillars?.travel.track_points ?? 0) > 0,
  );

  const provenanceTotal = useMemo(
    () => (provenance?.by_source || []).reduce((acc, r) => acc + r.count, 0),
    [provenance],
  );

  return (
    <div className="space-y-6">
      {/* Page Header + Metric Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-stone-900">
            Life Domains, Platforms &amp; Top Mentions
          </h1>
          <p className="mt-1 text-sm text-stone-600">
            Explore how your life archive spans domains, structured pillars, digital eras, platforms, and recurring people, places, and topics.
          </p>
        </div>

        {/* 4-Mode Metric Switcher (including All Records) */}
        <div className="inline-flex items-center rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
          {(
            [
              ['items', 'Items'],
              ['records', 'All Records'],
              ['words', 'Words'],
              ['bytes', 'Disk Size'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMetric(key)}
              title={
                key === 'records'
                  ? 'Combines file items with structured Finance transactions, Health records, Travel points, and Family members'
                  : undefined
              }
              className={`rounded-lg px-3 py-1.5 transition-colors ${
                metric === key ? 'bg-white text-teal-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Global Filter Bar with Person + Tag Pickers */}
      <AnalyticsFilterBar filters={filters} onChange={setFilters} showEntityPickers />

      {/* Reactive KPI Strip */}
      {summary && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          <KpiCard
            label="Active Domains"
            value={`${summary.active_domains} / ${summary.total_canonical_domains || summary.active_domains}`}
            sub={formatYearSpan(summary.min_year, summary.max_year)}
            icon={Layers}
            onClick={() => navigate('/settings')}
          />
          <KpiCard
            label="Platforms"
            value={summary.platforms_count.toLocaleString()}
            sub={`${summary.sources_count} source${summary.sources_count === 1 ? '' : 's'}`}
            icon={FolderSync}
            onClick={() => navigate('/sources')}
          />
          <KpiCard
            label="Items & Records"
            value={formatCompact(summary.total_items)}
            sub={
              summary.total_structured_records > 0
                ? `+ ${formatCompact(summary.total_structured_records)} structured`
                : `${summary.dated_pct}% dated`
            }
            icon={Database}
            onClick={() => setMetric((m) => (m === 'records' ? 'items' : 'records'))}
          />
          <KpiCard
            label="Indexed Words"
            value={formatCompact(summary.total_words)}
            sub={`${summary.dated_pct}% dated items`}
            icon={Activity}
            onClick={() => setMetric('words')}
          />
          <KpiCard
            label="Footprint"
            value={formatBytes(summary.total_bytes)}
            sub={totalDurationSec > 0 ? `${formatHours(totalDurationSec)} audio/video` : 'Referenced in place'}
            icon={HardDrive}
            onClick={() => setMetric('bytes')}
          />
          <KpiCard
            label="Classified"
            value={`${summary.classified_pct}%`}
            sub={
              summary.unclassified_count > 0
                ? `${summary.unclassified_count.toLocaleString()} unclassified`
                : 'All items classified'
            }
            icon={summary.unclassified_count > 0 ? SlidersHorizontal : CheckCircle2}
            accent={summary.unclassified_count > 0 ? 'amber' : 'emerald'}
            onClick={() => {
              if (summary.unclassified_count > 0) toggleDomainFocus('Unclassified');
              else navigate('/rules');
            }}
          />
        </div>
      )}

      {/* DOMAIN DEEP-DIVE SPOTLIGHT BANNER (when a specific domain is focused) */}
      {focusedDomainRow && (() => {
        const hub = DOMAIN_HUBS[focusedDomainRow.domain];
        const HubIcon = hub?.icon;
        const datedPct =
          focusedDomainRow.item_count > 0
            ? Math.round((focusedDomainRow.dated_count / focusedDomainRow.item_count) * 100)
            : 0;
        const isUnclassified = focusedDomainRow.domain === 'Unclassified';
        const askPrompt = `Summarize my ${focusedDomainRow.domain} archive highlights and key themes.`;

        return (
          <section className="space-y-4 rounded-2xl border border-teal-200 bg-gradient-to-r from-teal-50/70 via-white to-white p-5 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: getDomainColor(focusedDomainRow.domain) }}
                  />
                  <span className="rounded-full bg-teal-700 px-2.5 py-0.5 text-[11px] font-medium text-white">
                    Domain Deep-Dive
                  </span>
                  <h2 className="text-base font-semibold text-stone-900">{focusedDomainRow.domain}</h2>
                  {focusedDomainRow.structured_records && (
                    <span className="rounded-full bg-teal-100 px-2.5 py-0.5 text-[11px] font-semibold text-teal-900">
                      {focusedDomainRow.structured_records.count.toLocaleString()}{' '}
                      {focusedDomainRow.structured_records.label}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-600">
                  <span>
                    <strong className="font-mono text-stone-900">
                      {focusedDomainRow.item_count.toLocaleString()}
                    </strong>{' '}
                    items
                  </span>
                  <span>
                    <strong className="font-mono text-stone-900">
                      {focusedDomainRow.word_count.toLocaleString()}
                    </strong>{' '}
                    words
                  </span>
                  <span>
                    <strong className="font-mono text-stone-900">
                      {formatBytes(focusedDomainRow.total_bytes)}
                    </strong>
                  </span>
                  <span>
                    Span:{' '}
                    <strong className="font-mono text-stone-900">
                      {formatYearSpan(focusedDomainRow.min_year, focusedDomainRow.max_year)}
                    </strong>{' '}
                    <span className="text-stone-400">({datedPct}% dated)</span>
                  </span>
                  {focusedDomainRow.duration_seconds > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-teal-700" />
                      <strong className="font-mono text-stone-900">
                        {formatHours(focusedDomainRow.duration_seconds)}
                      </strong>
                    </span>
                  )}
                  {focusedDomainRow.photo_count > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Camera className="h-3.5 w-3.5 text-amber-600" />
                      <strong className="font-mono text-stone-900">
                        {focusedDomainRow.photo_count.toLocaleString()}
                      </strong>{' '}
                      photos
                    </span>
                  )}
                </div>

                {/* Contextual Structured Pillar Callout */}
                {focusedDomainRow.domain === 'Finance' && pillars && pillars.finance.transactions > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-900">
                    <span className="rounded-lg bg-emerald-50 px-2.5 py-1 font-medium">
                      {pillars.finance.transactions.toLocaleString()} transactions · {pillars.finance.accounts} accounts ·{' '}
                      {pillars.finance.platforms} platforms ({formatYearSpan(pillars.finance.min_year, pillars.finance.max_year)})
                    </span>
                  </div>
                )}
                {focusedDomainRow.domain === 'Health' && pillars && pillars.health.total_records > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-rose-900">
                    <span className="rounded-lg bg-rose-50 px-2.5 py-1 font-medium">
                      {pillars.health.daily_days.toLocaleString()} biometric days ·{' '}
                      {pillars.health.workouts.toLocaleString()} workouts ·{' '}
                      {pillars.health.clinical_records.toLocaleString()} clinical records
                    </span>
                  </div>
                )}
                {focusedDomainRow.domain === 'Genealogy' && pillars && pillars.genealogy.individuals > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-violet-900">
                    <span className="rounded-lg bg-violet-50 px-2.5 py-1 font-medium">
                      {pillars.genealogy.individuals.toLocaleString()} individuals · {pillars.genealogy.families}{' '}
                      families · {pillars.genealogy.places_count} ancestral places
                      {pillars.genealogy.has_dna ? ' · DNA Heritage' : ''}
                    </span>
                  </div>
                )}
                {focusedDomainRow.domain === 'Travel & Places' && pillars && (pillars.travel.location_points > 0 || pillars.travel.track_points > 0) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-sky-900">
                    <span className="rounded-lg bg-sky-50 px-2.5 py-1 font-medium">
                      {pillars.travel.location_points.toLocaleString()} visits · {pillars.travel.countries_count}{' '}
                      countries · {pillars.travel.cities_count} cities · {formatCompact(pillars.travel.track_points)} GPS pts
                    </span>
                  </div>
                )}

                {focusedDomainRow.top_platforms.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                    <span className="text-stone-500">Top platforms:</span>
                    {focusedDomainRow.top_platforms.map((tp) => (
                      <button
                        key={tp.source_platform}
                        type="button"
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            source_platform:
                              prev.source_platform === tp.source_platform ? undefined : tp.source_platform,
                          }))
                        }
                        className={`rounded-lg border px-2 py-0.5 font-medium transition-colors ${
                          filters.source_platform === tp.source_platform
                            ? 'border-teal-600 bg-teal-700 text-white'
                            : 'border-stone-200 bg-white text-stone-700 hover:border-teal-300 hover:bg-teal-50'
                        }`}
                      >
                        {formatSourcePlatform(tp.source_platform)} ({tp.item_count.toLocaleString()})
                      </button>
                    ))}
                  </div>
                )}

                {isUnclassified && focusedDomainRow.top_platforms.length > 0 && (
                  <p className="text-xs text-amber-800">
                    Tip: Most unclassified items come from{' '}
                    <strong>
                      {focusedDomainRow.top_platforms
                        .slice(0, 3)
                        .map((p) => formatSourcePlatform(p.source_platform))
                        .join(', ')}
                    </strong>
                    . Use the Unclassified Triage panel below to create one-click rules.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {hub && HubIcon && (
                  <Link
                    to={hub.to}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
                  >
                    <HubIcon className="h-3.5 w-3.5" />
                    {hub.label}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
                <Link
                  to={buildExplorerUrl({ ...filters, domain: focusedDomainRow.domain })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  <BookOpen className="h-3.5 w-3.5 text-teal-700" />
                  Reader
                </Link>
                <Link
                  to={`/timeline?domain=${encodeURIComponent(focusedDomainRow.domain)}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  <BarChart3 className="h-3.5 w-3.5 text-teal-700" />
                  Timeline
                </Link>
                <Link
                  to={`/chat?q=${encodeURIComponent(askPrompt)}&domain=${encodeURIComponent(focusedDomainRow.domain)}&from=domains${filters.year_from ? `&year_from=${encodeURIComponent(String(filters.year_from))}` : ''}${filters.year_to ? `&year_to=${encodeURIComponent(String(filters.year_to))}` : ''}${filters.country ? `&country=${encodeURIComponent(String(filters.country))}` : ''}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100"
                >
                  <Bot className="h-3.5 w-3.5 text-teal-700" />
                  Ask AI
                </Link>
                {isUnclassified && (
                  <Link
                    to="/audit"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" />
                    Data Audit
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setFilteredDrawer({
                      title: `Domain: ${focusedDomainRow.domain}`,
                      subtitle: `${focusedDomainRow.item_count.toLocaleString()} matching items`,
                      filters: { ...filters, domain: focusedDomainRow.domain },
                    })
                  }
                  className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  Inspect Items
                </button>
                <button
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, domain: undefined }))}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-2 text-xs font-medium text-stone-600 hover:bg-stone-100"
                  aria-label="Clear domain spotlight"
                >
                  <X className="h-3.5 w-3.5" />
                  Clear
                </button>
              </div>
            </div>

            {/* Domain Photo Highlights Strip */}
            {spotlightPhotos.length > 0 && (
              <div className="border-t border-teal-100 pt-3">
                <div className="mb-2 flex items-center justify-between text-[11px] text-stone-500">
                  <span className="inline-flex items-center gap-1.5 font-medium text-stone-700">
                    <Camera className="h-3.5 w-3.5 text-amber-600" />
                    Recent Photo Highlights in {focusedDomainRow.domain}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setFilteredDrawer({
                        title: `Photos in ${focusedDomainRow.domain}`,
                        subtitle: `${focusedDomainRow.photo_count.toLocaleString()} photos`,
                        filters: { ...filters, domain: focusedDomainRow.domain, content_type: 'photo' },
                      })
                    }
                    className="font-medium text-teal-700 hover:underline"
                  >
                    Inspect all photos →
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {spotlightPhotos.map((photo) => (
                    <button
                      key={photo.id}
                      type="button"
                      onClick={() => setInspectItemId(photo.id)}
                      className="group relative h-20 overflow-hidden rounded-xl border border-stone-200 bg-stone-100 text-left"
                      title={photo.title}
                    >
                      <img
                        src={itemThumbnailUrl(photo.id)}
                        alt={photo.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-1.5 py-1 text-[10px] text-white">
                        <span className="truncate">{photo.place || photo.title}</span>
                        {photo.year && <span className="shrink-0 font-mono opacity-90">{photo.year}</span>}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        );
      })()}

      {/* PLATFORM SPOTLIGHT BAR */}
      {focusedPlatformRow && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50/50 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-stone-700">
            <span className="rounded-full bg-sky-700 px-2 py-0.5 text-[10px] font-medium text-white">
              Platform Focus
            </span>
            <strong className="text-sm text-stone-900">
              {formatSourcePlatform(focusedPlatformRow.source_platform)}
            </strong>
            <span className="font-mono">{focusedPlatformRow.item_count.toLocaleString()} items</span>
            <span className="font-mono text-stone-500">
              {focusedPlatformRow.word_count.toLocaleString()} words
            </span>
            <span className="font-mono text-stone-500">
              {formatBytes(focusedPlatformRow.total_bytes)}
            </span>
            <span className="font-mono text-stone-500">
              {formatYearSpan(focusedPlatformRow.min_year, focusedPlatformRow.max_year)}
            </span>
            {focusedPlatformRow.duration_seconds > 0 && (
              <span className="font-mono text-stone-500">
                {formatHours(focusedPlatformRow.duration_seconds)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setFilteredDrawer({
                  title: `Platform: ${formatSourcePlatform(focusedPlatformRow.source_platform)}`,
                  subtitle: `${focusedPlatformRow.item_count.toLocaleString()} matching items`,
                  filters: { ...filters, source_platform: focusedPlatformRow.source_platform },
                })
              }
              className="rounded-lg border border-sky-200 bg-white px-2.5 py-1 font-medium text-sky-900 hover:bg-sky-100/60"
            >
              Inspect Platform
            </button>
            <button
              type="button"
              onClick={() => setFilters((prev) => ({ ...prev, source_platform: undefined }))}
              className="inline-flex items-center gap-1 rounded-lg bg-white/80 px-2 py-1 text-stone-600 hover:bg-white hover:text-stone-900"
            >
              <X className="h-3 w-3" />
              Clear
            </button>
          </div>
        </section>
      )}

      {/* STRUCTURED LIFE PILLARS STRIP (inspired by Dashboard, filter-reactive) */}
      {hasStructuredPillars && !focusedDomainRow && pillars && (
        <section>
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
              Structured Life Pillars
            </h2>
            <span className="text-xs text-stone-400">
              Container exports unpacked into queryable records · Switch to{' '}
              <button
                type="button"
                onClick={() => setMetric('records')}
                className="font-medium text-teal-700 hover:underline"
              >
                All Records
              </button>{' '}
              to compare them against file volume
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <DomainPillarCard
              title="Finance"
              domainName="Finance"
              hubTo="/finance"
              icon={Landmark}
              tone="emerald"
              hasData={pillars.finance.transactions > 0}
              headline={
                pillars.finance.transactions > 0
                  ? `${pillars.finance.transactions.toLocaleString()} transactions`
                  : 'No matching transactions'
              }
              detail={
                pillars.finance.transactions > 0
                  ? `${pillars.finance.accounts} accounts · ${formatYearSpan(pillars.finance.min_year, pillars.finance.max_year)}`
                  : 'Filtered out or not imported'
              }
              badge={
                pillars.finance.platforms > 0
                  ? `${pillars.finance.platforms} platform${pillars.finance.platforms === 1 ? '' : 's'}`
                  : undefined
              }
              onFocus={() => toggleDomainFocus('Finance')}
            />
            <DomainPillarCard
              title="Health"
              domainName="Health"
              hubTo="/health"
              icon={HeartPulse}
              tone="rose"
              hasData={pillars.health.total_records > 0}
              headline={
                pillars.health.daily_days > 0
                  ? `${pillars.health.daily_days.toLocaleString()} biometric days`
                  : pillars.health.clinical_records > 0
                    ? `${pillars.health.clinical_records.toLocaleString()} clinical records`
                    : 'No matching health records'
              }
              detail={
                pillars.health.total_records > 0
                  ? `${pillars.health.workouts.toLocaleString()} workouts · ${pillars.health.clinical_records.toLocaleString()} clinical`
                  : 'Filtered out or not imported'
              }
              badge={
                formatYearSpan(pillars.health.min_year, pillars.health.max_year) !== '—'
                  ? formatYearSpan(pillars.health.min_year, pillars.health.max_year)
                  : undefined
              }
              onFocus={() => toggleDomainFocus('Health')}
            />
            <DomainPillarCard
              title="Genealogy & Family"
              domainName="Genealogy"
              hubTo="/family"
              icon={GitFork}
              tone="violet"
              hasData={pillars.genealogy.individuals > 0 || pillars.genealogy.has_dna}
              headline={
                pillars.genealogy.individuals > 0
                  ? `${pillars.genealogy.individuals.toLocaleString()} individuals`
                  : pillars.genealogy.has_dna
                    ? 'DNA Heritage indexed'
                    : 'No matching family tree'
              }
              detail={
                pillars.genealogy.individuals > 0
                  ? `${pillars.genealogy.families} families · ${pillars.genealogy.places_count} ancestral places`
                  : 'Filtered out or not imported'
              }
              badge={pillars.genealogy.has_dna ? 'DNA' : undefined}
              onFocus={() => toggleDomainFocus('Genealogy')}
            />
            <DomainPillarCard
              title="Travel & Places"
              domainName="Travel & Places"
              hubTo="/map"
              icon={Globe2}
              tone="sky"
              hasData={pillars.travel.location_points > 0 || pillars.travel.track_points > 0}
              headline={
                pillars.travel.location_points > 0
                  ? `${formatCompact(pillars.travel.location_points)} mapped visits`
                  : 'No matching travel visits'
              }
              detail={
                pillars.travel.location_points > 0 || pillars.travel.track_points > 0
                  ? `${pillars.travel.countries_count} countries · ${pillars.travel.cities_count} cities · ${formatCompact(pillars.travel.track_points)} GPS pts`
                  : 'Filtered out or not imported'
              }
              badge={pillars.travel.track_points > 0 ? 'GPS Tracks' : undefined}
              onFocus={() => toggleDomainFocus('Travel & Places')}
            />
          </div>
        </section>
      )}

      {/* VIZ 3: LIFE DOMAINS & STRUCTURED RECORDS */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Donut Chart */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
              <PieIcon className="h-4 w-4 text-teal-700" />
              Life Domains by {metricLabel}
            </div>
            <span className="text-[11px] text-stone-400">Click slice to inspect</span>
          </div>
          {domainsLoading ? (
            <div className="flex h-64 items-center justify-center text-xs text-stone-400">Loading...</div>
          ) : donutDomains.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-xs text-stone-400">No items match filters.</div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={donutDomains}
                    dataKey={metricDataKey}
                    nameKey="domain"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={92}
                    paddingAngle={2}
                    onClick={(entry) => {
                      const dom = (entry as unknown as { domain?: string })?.domain;
                      if (dom) {
                        setFilteredDrawer({
                          title: `Domain: ${dom}`,
                          subtitle: 'Matching archive items',
                          filters: { ...filters, domain: dom },
                        });
                      }
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    {donutDomains.map((d, idx) => (
                      <Cell key={d.domain} fill={getDomainColor(d.domain, idx)} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value) => formatMetricValue(Number(value || 0), metric)}
                    contentStyle={{ borderRadius: '12px', borderColor: '#dce2f3', fontSize: '12px' }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Enriched Sortable Domains Table */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-7">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900">
              Domains by Volume, Structured Records, Words &amp; Footprint
            </h2>
            <span className="text-[11px] text-stone-400">Click domain to focus · Click headers to sort</span>
          </div>
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                <tr>
                  <th className="px-2.5 py-2">Domain &amp; Platforms</th>
                  <th className="px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() => setDomainSort((s) => (s === 'item_count' ? 'record_count' : 'item_count'))}
                      className="inline-flex items-center gap-1 hover:text-stone-900"
                      title="Sort by Items or All Records"
                    >
                      {domainSort === 'record_count' ? 'All Records' : 'Items / Records'}
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() => setDomainSort('word_count')}
                      className={`inline-flex items-center gap-1 hover:text-stone-900 ${domainSort === 'word_count' ? 'text-teal-800' : ''}`}
                    >
                      Words
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() => setDomainSort('total_bytes')}
                      className={`inline-flex items-center gap-1 hover:text-stone-900 ${domainSort === 'total_bytes' ? 'text-teal-800' : ''}`}
                    >
                      Disk Size
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() => setDomainSort('min_year')}
                      className={`inline-flex items-center gap-1 hover:text-stone-900 ${domainSort === 'min_year' ? 'text-teal-800' : ''}`}
                    >
                      Span
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2.5 py-2 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {sortedDomains.map((d, idx) => {
                  const datedPct = d.item_count > 0 ? Math.round((d.dated_count / d.item_count) * 100) : 0;
                  const isFocused = filters.domain === d.domain;
                  return (
                    <tr
                      key={d.domain}
                      className={isFocused ? 'bg-teal-50/50' : 'hover:bg-stone-50/70'}
                    >
                      <td className="px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() => toggleDomainFocus(d.domain)}
                          className="flex items-center font-medium text-stone-900 hover:text-teal-700"
                          title={isFocused ? 'Clear domain filter' : `Filter page to ${d.domain}`}
                        >
                          <span
                            className="mr-2 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: getDomainColor(d.domain, idx) }}
                          />
                          <span>{d.domain}</span>
                        </button>
                        {d.top_platforms.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1 pl-4">
                            {d.top_platforms.slice(0, 3).map((tp) => (
                              <button
                                key={tp.source_platform}
                                type="button"
                                onClick={() =>
                                  setFilters((prev) => ({
                                    ...prev,
                                    source_platform:
                                      prev.source_platform === tp.source_platform ? undefined : tp.source_platform,
                                  }))
                                }
                                className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600 hover:bg-teal-50 hover:text-teal-800"
                              >
                                {formatSourcePlatform(tp.source_platform)}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 font-mono text-stone-700">
                        <div>{d.item_count.toLocaleString()}</div>
                        {d.structured_records && (
                          <div className="mt-0.5 inline-block rounded bg-teal-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-teal-800">
                            {d.structured_records.count.toLocaleString()} {d.structured_records.label}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 font-mono text-stone-600">{d.word_count.toLocaleString()}</td>
                      <td className="px-2.5 py-2 font-mono text-stone-600">{formatBytes(d.total_bytes)}</td>
                      <td className="px-2.5 py-2 font-mono text-[11px] text-stone-600">
                        <div>{formatYearSpan(d.min_year, d.max_year)}</div>
                        <div className="text-[10px] text-stone-400">{datedPct}% dated</div>
                      </td>
                      <td className="px-2.5 py-2 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          {DOMAIN_HUBS[d.domain] && (
                            <Link
                              to={DOMAIN_HUBS[d.domain].to}
                              className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[11px] font-medium text-stone-700 hover:bg-teal-50 hover:text-teal-800"
                              title={DOMAIN_HUBS[d.domain].label}
                            >
                              {DOMAIN_HUBS[d.domain].shortLabel} →
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setFilteredDrawer({
                                title: `Domain: ${d.domain}`,
                                subtitle: `${d.item_count.toLocaleString()} matching items`,
                                filters: { ...filters, domain: d.domain },
                              })
                            }
                            className="font-medium text-teal-700 hover:underline"
                          >
                            Inspect
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* MULTI-DIMENSION OVER TIME + PLATFORM LIFELINES (DIGITAL ERAS GANTT) */}
      {(overTimeData.length > 0 || platformLifelines.length > 0) && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
              <TrendingUp className="h-4 w-4 text-teal-700" />
              {overTimeMode === 'lifelines'
                ? 'Platform Lifelines — Your Digital Eras'
                : overTimeMode === 'platform'
                  ? 'Platforms Over Time'
                  : overTimeMode === 'content_type'
                    ? 'Content Types Over Time'
                    : `Life Domains Over Time (${metricLabel})`}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex flex-wrap rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
                {(
                  [
                    ['domain', 'By Domain'],
                    ['platform', 'By Platform'],
                    ['lifelines', 'Platform Lifelines'],
                    ['content_type', 'By Type'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setOverTimeMode(key)}
                    className={`rounded-lg px-2.5 py-1 ${
                      overTimeMode === key ? 'bg-white text-teal-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {overTimeMode !== 'lifelines' && (
                <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setNormalizeOverTime(false)}
                    className={`rounded-lg px-2.5 py-1 ${
                      !normalizeOverTime ? 'bg-white text-teal-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    Volume
                  </button>
                  <button
                    type="button"
                    onClick={() => setNormalizeOverTime(true)}
                    className={`rounded-lg px-2.5 py-1 ${
                      normalizeOverTime ? 'bg-white text-teal-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    100% Share
                  </button>
                </div>
              )}
            </div>
          </div>

          {overTimeMode === 'lifelines' ? (
            <PlatformLifelinesChart
              lifelines={platformLifelines}
              activePlatform={filters.source_platform}
              onSelectPlatform={(sp) =>
                setFilters((prev) => ({
                  ...prev,
                  source_platform: prev.source_platform === sp ? undefined : sp,
                }))
              }
              onInspectPlatformYear={(sp, yr, count) =>
                setFilteredDrawer({
                  title: `${formatSourcePlatform(sp)} · ${yr}`,
                  subtitle: `${count.toLocaleString()} matching ${count === 1 ? 'item' : 'items'}`,
                  filters: { ...filters, source_platform: sp, year_from: yr, year_to: yr },
                })
              }
            />
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={overTimeData}
                  onClick={(s) => {
                    const yr = s?.activeLabel ? Number(s.activeLabel) : null;
                    if (yr) {
                      setFilteredDrawer({
                        title: `Year: ${yr}`,
                        subtitle: 'Matching archive items',
                        filters: { ...filters, year_from: yr, year_to: yr },
                      });
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f8" />
                  <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#4b5574' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#4b5574' }}
                    width={normalizeOverTime ? 40 : 52}
                    domain={normalizeOverTime ? [0, 100] : ['auto', 'auto']}
                    tickFormatter={(v) => (normalizeOverTime ? `${v}%` : formatCompactAxis(Number(v), metric))}
                  />
                  <Tooltip
                    formatter={(value, name) => [
                      normalizeOverTime ? `${value}%` : formatMetricValue(Number(value || 0), metric),
                      formatSeriesLabel(String(name)),
                    ]}
                    contentStyle={{ borderRadius: '12px', borderColor: '#dce2f3', fontSize: '12px' }}
                  />
                  <Legend formatter={(v) => formatSeriesLabel(String(v))} wrapperStyle={{ fontSize: '12px' }} />
                  {seriesKeys.map((key, idx) => {
                    const color =
                      overTimeMode === 'domain' ? getDomainColor(key, idx) : PALETTE[idx % PALETTE.length];
                    return (
                      <Area
                        key={key}
                        type="monotone"
                        dataKey={key}
                        stackId="overtime"
                        stroke={color}
                        fill={color}
                        fillOpacity={0.7}
                      />
                    );
                  })}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      )}

      {/* PLATFORMS & SERVICES BREAKDOWN */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
              <Layers className="h-4 w-4 text-teal-700" />
              Platforms &amp; Services Breakdown
            </h2>
            <p className="text-xs text-stone-500">
              Compare social networks, messaging apps, financial institutions, and health platforms by content mix, domain mapping, and active years.
            </p>
          </div>

          <div className="inline-flex flex-wrap rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
            {(
              [
                ['all', 'All Platforms'],
                ['social', 'Social Media'],
                ['communications', 'Communications'],
                ['finance', 'Finance'],
                ['health', 'Health'],
                ['other', 'Media & Other'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPlatformCategory(key)}
                className={`rounded-lg px-2.5 py-1 ${
                  platformCategory === key ? 'bg-white text-teal-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredPlatforms.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-200 py-8 text-center text-xs text-stone-500">
            No platforms in this category match the active filters.
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Stacked Platform x Content Type Bar Chart */}
            <div className="h-72 w-full lg:col-span-7">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={platformChartRows}
                  layout="vertical"
                  margin={{ left: 10, right: 12 }}
                  onClick={(s) => {
                    const idx = s?.activeTooltipIndex;
                    const row = typeof idx === 'number' ? platformChartRows[idx] : undefined;
                    if (row?.source_platform) {
                      const sp = String(row.source_platform);
                      setFilteredDrawer({
                        title: `Platform: ${formatSourcePlatform(sp)}`,
                        subtitle: `${Number(row.total).toLocaleString()} matching items`,
                        filters: { ...filters, source_platform: sp },
                      });
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f8" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#4b5574' }} />
                  <YAxis dataKey="label" type="category" width={124} tick={{ fontSize: 11, fill: '#4b5574' }} />
                  <Tooltip
                    formatter={(value, name) => [
                      Number(value || 0).toLocaleString(),
                      name === 'other_types' ? 'Other Types' : formatContentType(String(name)),
                    ]}
                    contentStyle={{ borderRadius: '12px', borderColor: '#dce2f3', fontSize: '12px' }}
                  />
                  <Legend
                    formatter={(v) => (v === 'other_types' ? 'Other Types' : formatContentType(String(v)))}
                    wrapperStyle={{ fontSize: '11px' }}
                  />
                  {platformStackKeys.map((ctKey, idx) => (
                    <Bar
                      key={ctKey}
                      dataKey={ctKey}
                      stackId="plat"
                      fill={PALETTE[idx % PALETTE.length]}
                      cursor="pointer"
                      radius={idx === platformStackKeys.length - 1 ? [0, 5, 5, 0] : [0, 0, 0, 0]}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Platforms Table with Domain Mapping Pills */}
            <div className="max-h-72 overflow-y-auto lg:col-span-5">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                  <tr>
                    <th className="px-2.5 py-2">Platform &amp; Domains</th>
                    <th className="px-2.5 py-2">Items</th>
                    <th className="px-2.5 py-2">Span</th>
                    <th className="px-2.5 py-2 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {filteredPlatforms.map((p) => (
                    <tr key={p.source_platform} className="hover:bg-stone-50/70">
                      <td className="px-2.5 py-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setFilters((prev) => ({
                                ...prev,
                                source_platform:
                                  prev.source_platform === p.source_platform ? undefined : p.source_platform,
                              }))
                            }
                            className="font-medium text-stone-900 hover:text-teal-700"
                            title="Filter page by platform"
                          >
                            {formatSourcePlatform(p.source_platform)}
                          </button>
                          {p.duration_seconds > 0 && (
                            <span className="text-[10px] text-stone-400">
                              {formatHours(p.duration_seconds)}
                            </span>
                          )}
                        </div>
                        {p.domains.length > 0 && (
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {p.domains.slice(0, 3).map((dom) => (
                              <button
                                key={dom}
                                type="button"
                                onClick={() => toggleDomainFocus(dom)}
                                className={`rounded px-1.5 py-0.2 text-[10px] ${
                                  dom === 'Unclassified'
                                    ? 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                                    : 'bg-stone-100 text-stone-600 hover:bg-teal-50 hover:text-teal-800'
                                }`}
                              >
                                {dom}
                              </button>
                            ))}
                            {p.domains.length > 3 && (
                              <span className="text-[10px] text-stone-400">+{p.domains.length - 3}</span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-stone-700">{p.item_count.toLocaleString()}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[11px] text-stone-500">
                        {formatYearSpan(p.min_year, p.max_year)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setFilteredDrawer({
                              title: `Platform: ${formatSourcePlatform(p.source_platform)}`,
                              subtitle: `${p.item_count.toLocaleString()} matching items`,
                              filters: { ...filters, source_platform: p.source_platform },
                            })
                          }
                          className="font-medium text-teal-700 hover:underline"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Content Types (synced to metric) & Clickable File Extensions */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900">
              Content Types by {metric === 'words' ? 'Words' : metric === 'bytes' ? 'Disk Size' : 'Items'}
            </h2>
            {totalDurationSec > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
                <Clock className="h-3 w-3 text-teal-700" />
                {formatHours(totalDurationSec)} recorded media &amp; calls
              </span>
            )}
          </div>
          {sortedContentTypes.length === 0 ? (
            <div className="py-8 text-center text-xs text-stone-400">No data.</div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={sortedContentTypes}
                  layout="vertical"
                  margin={{ left: 20 }}
                  onClick={(s) => {
                    const ct = s?.activeLabel ? String(s.activeLabel) : '';
                    if (ct) {
                      setFilteredDrawer({
                        title: `Type: ${formatContentType(ct)}`,
                        subtitle: 'Matching archive items',
                        filters: { ...filters, content_type: ct },
                      });
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f8" />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: '#4b5574' }}
                    tickFormatter={(v) => formatCompactAxis(Number(v), metric === 'records' ? 'items' : metric)}
                  />
                  <YAxis
                    dataKey="content_type"
                    type="category"
                    width={118}
                    tick={{ fontSize: 11, fill: '#4b5574' }}
                    tickFormatter={(v) => formatContentType(String(v))}
                  />
                  <Tooltip
                    contentStyle={{ borderRadius: '12px', borderColor: '#dce2f3', fontSize: '12px' }}
                    labelFormatter={(v) => formatContentType(String(v))}
                    formatter={(value, _name, item) => {
                      const payload = item?.payload as { duration_seconds?: number } | undefined;
                      const extra =
                        payload?.duration_seconds && payload.duration_seconds > 0
                          ? ` (${formatHours(payload.duration_seconds)})`
                          : '';
                      const formatted =
                        metric === 'bytes'
                          ? formatBytes(Number(value || 0))
                          : Number(value || 0).toLocaleString();
                      return [
                        `${formatted}${extra}`,
                        metric === 'words' ? 'Words' : metric === 'bytes' ? 'Disk Size' : 'Items',
                      ];
                    }}
                  />
                  <Bar dataKey={ctMetricKey} name={metricLabel} fill="#4054b2" radius={[0, 6, 6, 0]} cursor="pointer" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">Top File Extensions (Disk Footprint)</h2>
              <p className="text-[11px] text-stone-400">Click any extension row to inspect matching files</p>
            </div>
            <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setExtSort('total_bytes')}
                className={`rounded-md px-2 py-0.5 ${
                  extSort === 'total_bytes' ? 'bg-white text-teal-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                By Size
              </button>
              <button
                type="button"
                onClick={() => setExtSort('item_count')}
                className={`rounded-md px-2 py-0.5 ${
                  extSort === 'item_count' ? 'bg-white text-teal-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                By Files
              </button>
            </div>
          </div>
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                <tr>
                  <th className="px-2.5 py-2">Extension</th>
                  <th className="px-2.5 py-2">Files</th>
                  <th className="px-2.5 py-2 text-right">Disk Size</th>
                  <th className="px-2.5 py-2 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {sortedExtensions.map((ext) => (
                  <tr
                    key={ext.extension}
                    onClick={() =>
                      setFilteredDrawer({
                        title: `Extension: ${ext.extension}`,
                        subtitle: `${ext.item_count.toLocaleString()} physical files · ${formatBytes(ext.total_bytes)}`,
                        filters: { ...filters, extension: ext.extension, include_children: false },
                      })
                    }
                    className="cursor-pointer hover:bg-stone-50/70"
                  >
                    <td className="px-2.5 py-1.5 font-mono font-medium text-stone-900">{ext.extension}</td>
                    <td className="px-2.5 py-1.5 font-mono text-stone-600">{ext.item_count.toLocaleString()}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-stone-600">{formatBytes(ext.total_bytes)}</td>
                    <td className="px-2.5 py-1.5 text-right font-medium text-teal-700">Inspect</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* PHASE 3: CLASSIFICATION PROVENANCE & UNCLASSIFIED TRIAGE */}
      {provenance && (provenance.by_source.length > 0 || provenance.unclassified_by_platform.length > 0) && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                <Wand2 className="h-4 w-4 text-teal-700" />
                Classification Coverage &amp; Unclassified Triage
              </h2>
              <p className="text-xs text-stone-500">
                See how items received their Life Domain and turn unclassified platforms into clean automated rules in one click.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <Link
                to="/rules"
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-teal-700" />
                Manage Rules
              </Link>
              <Link
                to="/settings"
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100"
              >
                Manage Domains →
              </Link>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left: Domain Source Provenance + Unused Pillars */}
            <div className="space-y-4 lg:col-span-5">
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-stone-700">How Items Were Classified</span>
                  <span className="font-mono text-[11px] text-stone-500">
                    {provenanceTotal.toLocaleString()} items
                  </span>
                </div>
                {provenanceTotal > 0 && (
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-stone-100">
                    {provenance.by_source.map((row) => {
                      const pct = (row.count / provenanceTotal) * 100;
                      const meta = PROVENANCE_META[row.domain_source] || {
                        label: row.domain_source,
                        color: '#626f91',
                      };
                      return (
                        <div
                          key={row.domain_source}
                          style={{ width: `${Math.max(1.5, pct)}%`, backgroundColor: meta.color }}
                          title={`${meta.label}: ${row.count.toLocaleString()} (${pct.toFixed(1)}%)`}
                        />
                      );
                    })}
                  </div>
                )}
                <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-xs">
                  {provenance.by_source.map((row) => {
                    const meta = PROVENANCE_META[row.domain_source] || {
                      label: row.domain_source,
                      color: '#626f91',
                    };
                    const pct = provenanceTotal > 0 ? ((row.count / provenanceTotal) * 100).toFixed(1) : '0';
                    return (
                      <div
                        key={row.domain_source}
                        className="flex items-center justify-between rounded-lg bg-stone-50 px-2.5 py-1.5"
                      >
                        <span className="flex items-center gap-1.5 truncate text-stone-700">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: meta.color }}
                          />
                          <span className="truncate">{meta.label}</span>
                        </span>
                        <span className="ml-2 shrink-0 font-mono text-[11px] text-stone-500">
                          {formatCompact(row.count)} <span className="text-stone-400">({pct}%)</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {provenance.empty_canonical_domains.length > 0 && (
                <div className="rounded-xl border border-stone-200/80 bg-stone-50/60 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">
                    Unused Life Pillars ({provenance.empty_canonical_domains.length})
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {provenance.empty_canonical_domains.map((name) => (
                      <span
                        key={name}
                        className="rounded-full border border-stone-200 bg-white px-2 py-0.5 text-[11px] text-stone-600"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Unclassified Breakdown by Platform with 1-Click Rule Prefill */}
            <div className="lg:col-span-7">
              {provenance.unclassified_by_platform.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 p-6 text-center">
                  <CheckCircle2 className="mb-2 h-6 w-6 text-emerald-600" />
                  <div className="text-sm font-semibold text-emerald-950">Zero Unclassified Items</div>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    Every item in the current view has been assigned to a Life Domain.
                  </p>
                </div>
              ) : (
                <div>
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-medium text-stone-700">
                      Top Unclassified Sources ({(summary?.unclassified_count ?? 0).toLocaleString()} items)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setFilteredDrawer({
                          title: 'Unclassified Items',
                          subtitle: 'Items currently in Unclassified or Misc',
                          filters: { ...filters, domain: 'Unclassified' },
                        })
                      }
                      className="font-medium text-teal-700 hover:underline"
                    >
                      Inspect all →
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-stone-200/80">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                        <tr>
                          <th className="px-3 py-2">Platform</th>
                          <th className="px-3 py-2">Items</th>
                          <th className="px-3 py-2">Words / Size</th>
                          <th className="px-3 py-2 text-right">Quick Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {provenance.unclassified_by_platform.map((u) => {
                          const ruleUrl = `/rules?platform=${encodeURIComponent(u.source_platform)}&cond_domain=Unclassified&action_domain=${encodeURIComponent(u.suggested_domain)}`;
                          return (
                            <tr key={u.source_platform} className="hover:bg-stone-50/70">
                              <td className="px-3 py-2 font-medium text-stone-900">
                                {formatSourcePlatform(u.source_platform)}
                              </td>
                              <td className="px-3 py-2 font-mono text-stone-700">
                                {u.item_count.toLocaleString()}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-stone-500">
                                {formatCompact(u.word_count)} words · {formatBytes(u.total_bytes)}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <div className="inline-flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setFilteredDrawer({
                                        title: `Unclassified: ${formatSourcePlatform(u.source_platform)}`,
                                        subtitle: `${u.item_count.toLocaleString()} unclassified items`,
                                        filters: {
                                          ...filters,
                                          domain: 'Unclassified',
                                          source_platform: u.source_platform,
                                        },
                                      })
                                    }
                                    className="font-medium text-stone-600 hover:text-teal-700 hover:underline"
                                  >
                                    Inspect
                                  </button>
                                  <Link
                                    to={ruleUrl}
                                    className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                                    title={`Pre-fill a rule assigning ${formatSourcePlatform(u.source_platform)} to ${u.suggested_domain}`}
                                  >
                                    Rule → {u.suggested_domain}
                                  </Link>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* VIZ 5: TOP MENTIONS & TRENDS OVER TIME */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-base font-semibold text-stone-900">
              <Sparkles className="h-4 w-4 text-teal-700" />
              Top Mentions &amp; Trends Over Time
            </h2>
            <p className="text-xs text-stone-500">
              Canonical people, places, curated topics, organizations, and recurring terms with yearly sparklines. Click any card to inspect matching evidence.
            </p>
          </div>

          <div className="inline-flex flex-wrap rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
            {(
              [
                ['people', 'People', User],
                ['places', 'Places', MapPin],
                ['keywords', 'Topics & Tags', Hash],
                ['organizations', 'Organizations', Building2],
                ['recurring_terms', 'Recurring Terms', Sparkles],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setMentionTab(key);
                  setMentionSearch('');
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 ${
                  mentionTab === key ? 'bg-white text-teal-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Mentions Sub-Toolbar: Search + Show/Hide Me + Canonical Only */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={mentionSearch}
              onChange={(e) => setMentionSearch(e.target.value)}
              placeholder={`Filter top ${mentionTab.replace('_', ' ')}...`}
              className="w-full rounded-lg border border-stone-200 bg-stone-50/70 py-1.5 pr-7 pl-8 text-xs text-stone-800 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
            {mentionSearch && (
              <button
                type="button"
                onClick={() => setMentionSearch('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                aria-label="Clear mention search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {mentionTab === 'people' && (
              <button
                type="button"
                onClick={() => setIncludeSelf((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  includeSelf
                    ? 'border-teal-300 bg-teal-50 text-teal-900'
                    : 'border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100'
                }`}
                title="Toggle showing your own profile in Top People"
              >
                {includeSelf ? 'Hide me' : 'Show me'}
              </button>
            )}
            {(mentionTab === 'keywords' || mentionTab === 'organizations') && (
              <button
                type="button"
                onClick={() => setCanonicalOnly((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  canonicalOnly
                    ? 'border-violet-300 bg-violet-50 text-violet-900'
                    : 'border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100'
                }`}
                title="Show only approved canonical vocabulary concepts"
              >
                {canonicalOnly ? 'Canonical only ✓' : 'Canonical only'}
              </button>
            )}
          </div>
        </div>

        {mentionsLoading ? (
          <div className="py-10 text-center text-xs text-stone-400">Computing mentions...</div>
        ) : activeMentions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-200 py-8 text-center text-xs text-stone-500">
            No {mentionTab.replace('_', ' ')} found for the current filter selection.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {activeMentions.map((m) => (
              <div
                key={`${mentionTab}-${m.person_id || m.concept_id || m.value}`}
                className="group flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50/40 p-3 text-left transition-all hover:border-teal-300 hover:bg-teal-50/30"
              >
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => handleMentionClick(m)}
                    className="block w-full truncate text-left text-xs font-semibold text-stone-900 hover:text-teal-800"
                    title={`Inspect ${m.value}`}
                  >
                    {m.value}
                    {m.is_primary_user && (
                      <span className="ml-1.5 rounded bg-teal-50 px-1.5 py-0.2 text-[10px] font-medium text-teal-700">
                        You
                      </span>
                    )}
                  </button>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                    <span>
                      <strong>{m.item_count.toLocaleString()}</strong> {m.item_count === 1 ? 'item' : 'items'}
                    </span>
                    {mentionTab === 'people' && (
                      <span
                        className={`rounded px-1.5 py-0.2 text-[10px] ${
                          m.verified ? 'bg-indigo-50 text-indigo-800' : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {m.verified ? 'verified' : 'unverified XMP/export'}
                      </span>
                    )}
                    {m.yearly_trend.length > 0 && (
                      <span className="font-mono text-[10px] text-stone-400">
                        {m.yearly_trend[0].year}
                        {m.yearly_trend.length > 1
                          ? `–${m.yearly_trend[m.yearly_trend.length - 1].year}`
                          : ''}
                      </span>
                    )}
                  </div>

                  {/* Quick secondary actions for People & Concepts */}
                  {mentionTab === 'people' && m.person_id && (
                    <div className="mt-1.5 flex items-center gap-2 text-[10px] font-medium">
                      <button
                        type="button"
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            person_id: prev.person_id === m.person_id ? undefined : m.person_id,
                          }))
                        }
                        className="inline-flex items-center gap-0.5 text-stone-500 hover:text-teal-700"
                      >
                        <Filter className="h-2.5 w-2.5" />
                        Filter page
                      </button>
                      <span className="text-stone-300">·</span>
                      <Link
                        to={buildExplorerUrl({ person_id: m.person_id, person_name: m.value })}
                        className="text-teal-700 hover:underline"
                      >
                        Open in Reader →
                      </Link>
                    </div>
                  )}
                  {(mentionTab === 'keywords' || mentionTab === 'organizations') && m.concept_id && (
                    <div className="mt-1.5 flex items-center gap-2 text-[10px] font-medium">
                      <button
                        type="button"
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            concept_id: prev.concept_id === m.concept_id ? undefined : m.concept_id,
                          }))
                        }
                        className="inline-flex items-center gap-0.5 text-stone-500 hover:text-teal-700"
                      >
                        <Filter className="h-2.5 w-2.5" />
                        Filter page
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleMentionClick(m)}
                  className="shrink-0"
                  title="Inspect matching items"
                >
                  <MiniSparkline trend={m.yearly_trend} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <FilteredItemsDrawer
        request={filteredDrawer}
        canonicalDomains={facets?.canonical_domains}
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

function DomainPillarCard({
  title,
  domainName,
  hubTo,
  icon: Icon,
  tone,
  hasData,
  headline,
  detail,
  badge,
  onFocus,
}: {
  title: string;
  domainName: string;
  hubTo: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'emerald' | 'rose' | 'violet' | 'sky';
  hasData: boolean;
  headline: string;
  detail: string;
  badge?: string;
  onFocus: () => void;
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
    <div
      className={`flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 shadow-xs transition-all hover:shadow-sm ${toneMap.hover}`}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onFocus}
          className="flex items-center gap-2 text-left hover:text-teal-800"
          title={`Focus Domains page on ${domainName}`}
        >
          <span className={`rounded-lg p-1.5 ${toneMap.icon}`}>
            <Icon className="h-4 w-4" />
          </span>
          <span className="text-xs font-semibold text-stone-900">{title}</span>
        </button>
        {badge && (
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${toneMap.badge}`}>
            {badge}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={onFocus}
        className={`mt-3 truncate text-left text-base font-semibold tracking-tight ${
          hasData ? 'text-stone-900 hover:text-teal-800' : 'text-stone-400'
        }`}
      >
        {headline}
      </button>

      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-stone-500">
        <span className="truncate">{detail}</span>
        {hasData && (
          <Link
            to={hubTo}
            className="inline-flex shrink-0 items-center gap-0.5 font-medium text-teal-700 hover:text-teal-900"
          >
            Hub <ArrowRight className="h-3 w-3" />
          </Link>
        )}
      </div>
    </div>
  );
}

function MiniSparkline({ trend }: { trend: { year: number; count: number }[] }) {
  if (!trend || trend.length === 0) {
    return <div className="w-16 text-right text-[10px] text-stone-300">undated</div>;
  }
  const max = Math.max(...trend.map((t) => t.count), 1);
  const w = 72;
  const h = 24;
  if (trend.length === 1) {
    return (
      <svg width={w} height={h} className="shrink-0">
        <rect x={w / 2 - 4} y={4} width={8} height={h - 6} rx={2} fill="#4054b2" opacity={0.8} />
      </svg>
    );
  }
  const points = trend
    .map((pt, i) => {
      const x = (i / (trend.length - 1)) * (w - 4) + 2;
      const y = h - 3 - (pt.count / max) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} className="shrink-0" aria-label="Yearly trend sparkline">
      <polyline fill="none" stroke="#4054b2" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={points} />
    </svg>
  );
}
