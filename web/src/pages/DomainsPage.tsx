import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Building2,
  ClipboardCheck,
  Clock,
  GitFork,
  Globe2,
  Hash,
  HeartPulse,
  Landmark,
  Layers,
  MapPin,
  PieChart as PieIcon,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  User,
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
  type DomainMetric,
  type MentionItem,
  type PlatformBreakdownRow,
} from '../api/client';
import { AnalyticsFilterBar } from '../components/AnalyticsFilterBar';
import { FilteredItemsDrawer, type FilteredItemsDrawerRequest } from '../components/FilteredItemsDrawer';
import { formatContentType, formatSourcePlatform } from '../lib/labels';

const PALETTE = [
  '#0f766e',
  '#0284c7',
  '#7c3aed',
  '#d97706',
  '#e11d48',
  '#16a34a',
  '#ea580c',
  '#6366f1',
  '#0d9488',
  '#78716c',
];

type MentionTab = 'people' | 'places' | 'keywords' | 'organizations' | 'recurring_terms';
type OverTimeMode = 'domain' | 'platform' | 'content_type';
type PlatformCategory = 'all' | 'social' | 'communications' | 'finance' | 'health' | 'other';

const SOCIAL_PLATFORMS = new Set(['twitter', 'facebook', 'instagram', 'threads', 'google_plus', 'google_buzz']);
const COMM_PLATFORMS = new Set(['google_voice', 'sms_backup', 'outlook', 'gmail', 'digsby', 'icq', 'trillian', 'whatsapp', 'imessage']);
const FINANCE_PLATFORMS = new Set(['schwab', 'mint', 'quicken', 'simplifi', 'vanguard']);
const HEALTH_PLATFORMS = new Set(['kaiser', 'google_health', 'oura', 'withings', 'wyze', 'followmyhealth', '23andme']);

function classifyPlatformCategory(p: PlatformBreakdownRow): PlatformCategory {
  const sp = p.source_platform.toLowerCase();
  if (SOCIAL_PLATFORMS.has(sp)) return 'social';
  if (COMM_PLATFORMS.has(sp)) return 'communications';
  if (FINANCE_PLATFORMS.has(sp) || p.domains.includes('Finance')) return 'finance';
  if (HEALTH_PLATFORMS.has(sp) || p.domains.includes('Health')) return 'health';
  return 'other';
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

function formatYearSpan(minYear: number | null, maxYear: number | null): string {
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
  Health: { to: '/health', label: 'Open Health Hub', shortLabel: 'Health', icon: HeartPulse },
  Genealogy: { to: '/family', label: 'Open Family Hub', shortLabel: 'Family', icon: GitFork },
  'Travel & Places': { to: '/map', label: 'Open Travel Map', shortLabel: 'Map', icon: Globe2 },
  Unclassified: { to: '/rules', label: 'Classify with Rules', shortLabel: 'Rules', icon: SlidersHorizontal },
};

export function DomainsPage() {
  const [filters, setFilters] = useState<AnalyticsFilterParams>({});
  const [metric, setMetric] = useState<DomainMetric>('items');
  const [overTimeMode, setOverTimeMode] = useState<OverTimeMode>('domain');
  const [normalizeOverTime, setNormalizeOverTime] = useState(false);
  const [platformCategory, setPlatformCategory] = useState<PlatformCategory>('all');
  const [mentionTab, setMentionTab] = useState<MentionTab>('people');
  const [filteredDrawer, setFilteredDrawer] = useState<FilteredItemsDrawerRequest | null>(null);

  const { data: domainData, isLoading: domainsLoading } = useQuery({
    queryKey: ['analytics-domains', filters, metric],
    queryFn: () => api.getAnalyticsDomains({ ...filters, metric }),
  });

  const { data: mentionsData, isLoading: mentionsLoading } = useQuery({
    queryKey: ['analytics-mentions', filters],
    queryFn: () => api.getAnalyticsMentions({ ...filters, limit: 24 }),
  });

  const domains = domainData?.domains || [];
  const platforms = domainData?.platforms || [];
  const contentTypes = domainData?.content_types || [];
  const extensions = domainData?.extensions || [];

  const metricDataKey = metric === 'words' ? 'word_count' : metric === 'bytes' ? 'total_bytes' : 'item_count';

  // Sort domains for Donut by active metric so the chart highlights the largest contributors for that metric
  const donutDomains = useMemo(
    () => [...domains].filter((d) => d[metricDataKey] > 0).sort((a, b) => b[metricDataKey] - a[metricDataKey]),
    [domains, metricDataKey],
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

  const totalDurationSec = useMemo(
    () => contentTypes.reduce((acc, c) => acc + (c.duration_seconds || 0), 0),
    [contentTypes],
  );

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

  const activeMentions: MentionItem[] = mentionsData ? mentionsData[mentionTab] || [] : [];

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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-stone-900">
            Life Domains, Platforms &amp; Top Mentions
          </h1>
          <p className="mt-1 text-sm text-stone-600">
            Automatic breakdown across Life Domains, source platforms, content types, structured records, and recurring people, places, organizations, and topics over time.
          </p>
        </div>

        {/* Metric Switcher */}
        <div className="inline-flex items-center rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
          {(
            [
              ['items', 'Items'],
              ['words', 'Words'],
              ['bytes', 'Disk Size'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMetric(key)}
              className={`rounded-lg px-3 py-1.5 transition-colors ${
                metric === key ? 'bg-white text-teal-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <AnalyticsFilterBar filters={filters} onChange={setFilters} />

      {/* DOMAIN SPOTLIGHT BANNER (when a specific domain is focused) */}
      {focusedDomainRow && (() => {
        const hub = DOMAIN_HUBS[focusedDomainRow.domain];
        const HubIcon = hub?.icon;
        const datedPct =
          focusedDomainRow.item_count > 0
            ? Math.round((focusedDomainRow.dated_count / focusedDomainRow.item_count) * 100)
            : 0;
        const isUnclassified = focusedDomainRow.domain === 'Unclassified';

        return (
          <section className="rounded-2xl border border-teal-200 bg-gradient-to-r from-teal-50/70 via-white to-white p-5 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-teal-700 px-2.5 py-0.5 text-[11px] font-medium text-white">
                    Domain Spotlight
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
                </div>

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
                    . You can auto-assign them in Rules or review them in Data Audit.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {hub && HubIcon ? (
                  <Link
                    to={hub.to}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
                  >
                    <HubIcon className="h-3.5 w-3.5" />
                    {hub.label}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                ) : (
                  <Link
                    to={buildExplorerUrl({ ...filters, domain: focusedDomainRow.domain })}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
                  >
                    Open in Reader
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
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
          </section>
        );
      })()}

      {/* PLATFORM SPOTLIGHT BAR (when a specific platform is focused without domain spotlight, or alongside it) */}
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

      {/* VIZ 3: LIFE DOMAINS & STRUCTURED RECORDS */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Donut Chart */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
              <PieIcon className="h-4 w-4 text-teal-700" />
              Life Domains by {metric === 'words' ? 'Words' : metric === 'bytes' ? 'Disk Size' : 'Items'}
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
                      const dom = (entry as unknown as { domain?: string; item_count?: number })?.domain;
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
                      <Cell key={d.domain} fill={PALETTE[idx % PALETTE.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value) => formatMetricValue(Number(value || 0), metric)}
                    contentStyle={{ borderRadius: '12px', borderColor: '#e7e5e4', fontSize: '12px' }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Enriched Domains Table */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-7">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900">Domains by Volume, Records, Words &amp; Footprint</h2>
            <span className="text-[11px] text-stone-400">Click a domain name to filter page</span>
          </div>
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                <tr>
                  <th className="px-2.5 py-2">Domain &amp; Platforms</th>
                  <th className="px-2.5 py-2">Items / Records</th>
                  <th className="px-2.5 py-2">Words</th>
                  <th className="px-2.5 py-2">Disk Size</th>
                  <th className="px-2.5 py-2">Span</th>
                  <th className="px-2.5 py-2 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {domains.map((d, idx) => {
                  const datedPct = d.item_count > 0 ? Math.round((d.dated_count / d.item_count) * 100) : 0;
                  return (
                    <tr key={d.domain} className="hover:bg-stone-50/70">
                      <td className="px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setFilters((prev) => ({
                              ...prev,
                              domain: prev.domain === d.domain ? undefined : d.domain,
                            }))
                          }
                          className="flex items-center font-medium text-stone-900 hover:text-teal-700"
                          title={filters.domain === d.domain ? 'Clear domain filter' : `Filter page to ${d.domain}`}
                        >
                          <span
                            className="mr-2 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: PALETTE[idx % PALETTE.length] }}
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

      {/* Multi-Dimension Stacked Area Over Time */}
      {overTimeData.length > 0 && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
              <TrendingUp className="h-4 w-4 text-teal-700" />
              {overTimeMode === 'platform'
                ? 'Digital Eras — Platforms Over Time'
                : overTimeMode === 'content_type'
                  ? 'Content Types Over Time'
                  : 'Life Domains Over Time'}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
                {(
                  [
                    ['domain', 'By Domain'],
                    ['platform', 'By Platform'],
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
            </div>
          </div>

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
                <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" />
                <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#57534e' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#57534e' }}
                  width={normalizeOverTime ? 40 : 52}
                  domain={normalizeOverTime ? [0, 100] : ['auto', 'auto']}
                  tickFormatter={(v) => (normalizeOverTime ? `${v}%` : formatCompactAxis(Number(v), metric))}
                />
                <Tooltip
                  formatter={(value, name) => [
                    normalizeOverTime ? `${value}%` : formatMetricValue(Number(value || 0), metric),
                    formatSeriesLabel(String(name)),
                  ]}
                  contentStyle={{ borderRadius: '12px', borderColor: '#e7e5e4', fontSize: '12px' }}
                />
                <Legend formatter={(v) => formatSeriesLabel(String(v))} wrapperStyle={{ fontSize: '12px' }} />
                {seriesKeys.map((key, idx) => (
                  <Area
                    key={key}
                    type="monotone"
                    dataKey={key}
                    stackId="overtime"
                    stroke={PALETTE[idx % PALETTE.length]}
                    fill={PALETTE[idx % PALETTE.length]}
                    fillOpacity={0.7}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>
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
              Compare social networks, messaging apps, financial institutions, and health platforms by content mix and active years.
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#57534e' }} />
                  <YAxis dataKey="label" type="category" width={124} tick={{ fontSize: 11, fill: '#57534e' }} />
                  <Tooltip
                    formatter={(value, name) => [
                      Number(value || 0).toLocaleString(),
                      name === 'other_types' ? 'Other Types' : formatContentType(String(name)),
                    ]}
                    contentStyle={{ borderRadius: '12px', borderColor: '#e7e5e4', fontSize: '12px' }}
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

            {/* Platforms Table */}
            <div className="max-h-72 overflow-y-auto lg:col-span-5">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                  <tr>
                    <th className="px-2.5 py-2">Platform</th>
                    <th className="px-2.5 py-2">Items</th>
                    <th className="px-2.5 py-2">Span</th>
                    <th className="px-2.5 py-2 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {filteredPlatforms.map((p) => (
                    <tr key={p.source_platform} className="hover:bg-stone-50/70">
                      <td className="px-2.5 py-1.5">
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
                          <span className="ml-1.5 text-[10px] text-stone-400">
                            {formatHours(p.duration_seconds)}
                          </span>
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

      {/* Content Types & File Extensions */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900">Content Types</h2>
            {totalDurationSec > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
                <Clock className="h-3 w-3 text-teal-700" />
                {formatHours(totalDurationSec)} recorded media &amp; calls
              </span>
            )}
          </div>
          {contentTypes.length === 0 ? (
            <div className="py-8 text-center text-xs text-stone-400">No data.</div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={contentTypes.slice(0, 10)}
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#57534e' }} />
                  <YAxis
                    dataKey="content_type"
                    type="category"
                    width={118}
                    tick={{ fontSize: 11, fill: '#57534e' }}
                    tickFormatter={(v) => formatContentType(String(v))}
                  />
                  <Tooltip
                    contentStyle={{ borderRadius: '12px', borderColor: '#e7e5e4', fontSize: '12px' }}
                    labelFormatter={(v) => formatContentType(String(v))}
                    formatter={(value, _name, item) => {
                      const payload = item?.payload as { duration_seconds?: number; word_count?: number } | undefined;
                      const extra =
                        payload?.duration_seconds && payload.duration_seconds > 0
                          ? ` (${formatHours(payload.duration_seconds)})`
                          : '';
                      return [`${Number(value || 0).toLocaleString()}${extra}`, 'Items'];
                    }}
                  />
                  <Bar dataKey="item_count" name="Items" fill="#0f766e" radius={[0, 6, 6, 0]} cursor="pointer" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900">Top File Extensions (Disk Footprint)</h2>
            <span className="text-[11px] text-stone-400">Physical files on disk</span>
          </div>
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                <tr>
                  <th className="px-2.5 py-2">Extension</th>
                  <th className="px-2.5 py-2">Files</th>
                  <th className="px-2.5 py-2 text-right">Disk Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {extensions.map((ext) => (
                  <tr key={ext.extension} className="hover:bg-stone-50/70">
                    <td className="px-2.5 py-1.5 font-mono font-medium text-stone-900">{ext.extension}</td>
                    <td className="px-2.5 py-1.5 font-mono text-stone-600">{ext.item_count.toLocaleString()}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-stone-600">{formatBytes(ext.total_bytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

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
                onClick={() => setMentionTab(key)}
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

        {mentionsLoading ? (
          <div className="py-10 text-center text-xs text-stone-400">Computing mentions...</div>
        ) : activeMentions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-200 py-8 text-center text-xs text-stone-500">
            No {mentionTab.replace('_', ' ')} found for the current filter selection.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {activeMentions.map((m) => (
              <button
                key={`${mentionTab}-${m.person_id || m.concept_id || m.value}`}
                type="button"
                onClick={() => handleMentionClick(m)}
                className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50/40 p-3 text-left transition-all hover:border-teal-300 hover:bg-teal-50/30"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-stone-900">{m.value}</div>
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
                </div>
                <MiniSparkline trend={m.yearly_trend} />
              </button>
            ))}
          </div>
        )}
      </section>

      <FilteredItemsDrawer
        request={filteredDrawer}
        onClose={() => setFilteredDrawer(null)}
      />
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
        <rect x={w / 2 - 4} y={4} width={8} height={h - 6} rx={2} fill="#0f766e" opacity={0.8} />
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
      <polyline fill="none" stroke="#0f766e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={points} />
    </svg>
  );
}
