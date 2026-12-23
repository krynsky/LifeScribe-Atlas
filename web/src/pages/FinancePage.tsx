import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileSpreadsheet,
  Filter,
  Landmark,
  Search,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  api,
  type FinanceSecurityRecord,
} from '../api/client';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { formatContentType, formatSourcePlatform } from '../lib/labels';

type FinanceTab = 'overview' | 'spending' | 'investing' | 'ledger';

const CHART_PALETTE = [
  '#0f766e', // teal-700
  '#2563eb', // blue-600
  '#7c3aed', // violet-600
  '#d97706', // amber-600
  '#dc2626', // red-600
  '#059669', // emerald-600
  '#db2777', // pink-600
  '#4f46e5', // indigo-600
  '#0284c7', // sky-600
  '#ca8a04', // yellow-600
  '#ea580c', // orange-600
  '#57534e', // stone-600
];

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');
const fmtUsd = (n: number) =>
  `${n < 0 ? '-$' : '$'}${Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
const fmtUsdShort = (n: number) =>
  `${n < 0 ? '-$' : '$'}${Math.round(Math.abs(n)).toLocaleString('en-US')}`;

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function FinancePage() {
  const navigate = useNavigate();
  const [scope, setScope] = useState<string>('all');
  const [tab, setTab] = useState<FinanceTab>('overview');
  const [sourcesExpanded, setSourcesExpanded] = useState<boolean>(false);
  const [sourcePlatformFilter, setSourcePlatformFilter] = useState<string>('all');
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [expandedGroup, setExpandedGroup] = useState<string>('');

  // Spending & Cash Flow state
  const [spendYear, setSpendYear] = useState<string>('all');
  const [excludeTransfers, setExcludeTransfers] = useState(true);
  const [excludedCategories, setExcludedCategories] = useState<string[]>([]);
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [draftExcluded, setDraftExcluded] = useState<Set<string>>(new Set());
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [merchantSort, setMerchantSort] = useState<'visits' | 'spend'>('visits');

  // Investing Journey state
  const [stockSearch, setStockSearch] = useState('');
  const [stockKind, setStockKind] = useState<'all' | 'company' | 'etf'>('all');
  const [activeSecurity, setActiveSecurity] = useState<FinanceSecurityRecord | null>(null);

  // Ledger Explorer state
  const [ledgerFlow, setLedgerFlow] = useState<'all' | 'spending' | 'income'>('all');
  const [ledgerAcctType, setLedgerAcctType] = useState<string>('all');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerHideTransfers, setLedgerHideTransfers] = useState(true);
  const [ledgerPage, setLedgerPage] = useState(0);

  // On-page ItemInspectorDrawer
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  const { data: facets } = useQuery({
    queryKey: ['item-facets'],
    queryFn: () => api.getFacets(),
    staleTime: 60000,
  });

  const { data: overview, isLoading: overviewLoading } = useQuery({
    queryKey: ['finance-overview', scope],
    queryFn: () => api.getFinanceOverview(scope),
  });

  const parsedSpendYear = spendYear === 'all' ? null : Number(spendYear);
  const { data: spending } = useQuery({
    queryKey: ['finance-spending', scope, parsedSpendYear, excludeTransfers, excludedCategories.join(',')],
    queryFn: () =>
      api.getFinanceSpending({
        scope,
        year: parsedSpendYear,
        exclude_transfers: excludeTransfers,
        excluded_categories: excludedCategories.join(','),
      }),
    enabled: tab === 'spending',
  });

  const { data: investing } = useQuery({
    queryKey: ['finance-investing', stockSearch, stockKind],
    queryFn: () => api.getFinanceInvesting({ q: stockSearch, kind: stockKind }),
    enabled: tab === 'investing',
  });

  const { data: ledger } = useQuery({
    queryKey: [
      'finance-ledger',
      scope,
      ledgerFlow,
      ledgerAcctType,
      ledgerSearch,
      ledgerHideTransfers,
      ledgerPage,
    ],
    queryFn: () =>
      api.getFinanceLedger({
        scope,
        flow: ledgerFlow,
        account_type: ledgerAcctType,
        q: ledgerSearch,
        hide_transfers: ledgerHideTransfers,
        limit: 100,
        offset: ledgerPage * 100,
      }),
    enabled: tab === 'ledger',
  });

  // Build full continuous year range (including gap years!) for the timeline bar chart
  const continuousYears = useMemo(() => {
    const rows = overview?.yearly || [];
    if (!rows.length) return [];
    const byYr = new Map(rows.map((r) => [r.year, r]));
    const minY = rows[0].year;
    const maxY = rows[rows.length - 1].year;
    const out = [];
    for (let y = minY; y <= maxY; y++) {
      out.push(
        byYr.get(y) || {
          year: y,
          tx_count: 0,
          biz_count: 0,
          inv_count: 0,
          inflow: 0,
          outflow: 0,
        },
      );
    }
    return out;
  }, [overview]);

  const activeYearRow = useMemo(() => {
    if (!continuousYears.length) return null;
    if (selectedYear !== null) {
      return continuousYears.find((r) => r.year === selectedYear) || continuousYears[continuousYears.length - 1];
    }
    // Default to peak year
    return continuousYears.reduce((best, cur) => (cur.tx_count > best.tx_count ? cur : best), continuousYears[0]);
  }, [continuousYears, selectedYear]);

  const sortedMerchants = useMemo(() => {
    const list = spending?.merchants || [];
    return [...list].sort((a, b) => (merchantSort === 'visits' ? b.visits - a.visits : b.spend - a.spend));
  }, [spending, merchantSort]);

  const topCategoriesForDonut = useMemo(() => {
    const cats = spending?.categories || [];
    if (cats.length <= 11) return cats;
    const head = cats.slice(0, 11);
    const rest = cats.slice(11);
    const restAmt = rest.reduce((s, c) => s + c.amount, 0);
    const restTx = rest.reduce((s, c) => s + c.tx_count, 0);
    return [
      ...head,
      {
        name: 'Everything Else',
        amount: Math.round(restAmt * 100) / 100,
        tx_count: restTx,
        subcategories: rest.slice(0, 6).map((r) => ({ name: r.name, amount: r.amount, tx_count: r.tx_count })),
      },
    ];
  }, [spending]);

  const activeCatObj = useMemo(() => {
    if (!topCategoriesForDonut.length) return null;
    return topCategoriesForDonut.find((c) => c.name === selectedCategory) || topCategoriesForDonut[0];
  }, [topCategoriesForDonut, selectedCategory]);

  const hasData = (overview?.totals.all || 0) > 0;

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      {/* Header + Scope Switcher */}
      <div className="flex flex-col justify-between gap-4 border-b border-stone-200 pb-4 md:flex-row md:items-end">
        <div>
          <div className="flex items-center gap-2 text-xs text-stone-500">
            <Landmark className="h-3.5 w-3.5 text-teal-700" />
            <span>Insights / Finance</span>
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-stone-900">Financial Archive</h1>
          <p className="mt-0.5 text-sm text-stone-500">
            Multi-decade historical ledger across banking, credit cards, investments, and business accounts.
          </p>
        </div>

        {/* Scope Switcher */}
        <div className="inline-flex flex-wrap rounded-xl border border-stone-200 bg-white p-1 text-xs shadow-xs">
          <button
            onClick={() => { setScope('all'); setLedgerPage(0); }}
            className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
              scope === 'all' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            All ({fmtInt(overview?.totals.all || 0)})
          </button>
          <button
            onClick={() => { setScope('personal'); setLedgerPage(0); }}
            className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
              scope === 'personal' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            Personal ({fmtInt(overview?.totals.personal || 0)})
          </button>
          {(overview?.totals.business_entities || []).map((be) => (
            <button
              key={be.name}
              onClick={() => { setScope(be.name); setLedgerPage(0); }}
              className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                scope === be.name ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
              }`}
            >
              Business: {be.name.replace('The Computer Network (TCN)', 'TCN')} ({fmtInt(be.count)})
            </button>
          ))}
        </div>
      </div>

      {/* Empty State before first import */}
      {!overviewLoading && !hasData ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center shadow-xs">
          <Landmark className="mx-auto h-10 w-10 text-stone-300" />
          <h2 className="mt-3 text-base font-semibold text-stone-900">No structured financial transactions indexed yet</h2>
          <p className="mx-auto mt-1 max-w-lg text-sm text-stone-500">
            Import your clean Quicken (.qif), Mint (.csv), Simplifi (.csv), or Charles Schwab (.csv) folders on the{' '}
            <a href="/sources" className="font-medium text-teal-700 underline">Import</a> page and this dashboard will populate automatically.
          </p>
        </div>
      ) : (
        <>
          {/* Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-stone-200 text-sm">
            {(
              [
                ['overview', 'Overview & Accounts'],
                ['spending', 'Spending & Cash Flow'],
                ['investing', 'Investing Journey'],
                ['ledger', 'Ledger Explorer'],
              ] as [FinanceTab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`border-b-2 px-4 py-2.5 font-medium transition-colors ${
                  tab === key
                    ? 'border-teal-700 text-stone-900'
                    : 'border-transparent text-stone-500 hover:text-stone-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Contextual Expandable Banner: Imported Financial Sources (matches HealthPage pattern) */}
          {(() => {
            const sourceItems = overview?.source_items || [];
            const platformNames = Array.from(
              new Set(sourceItems.map((it) => formatSourcePlatform(it.source_platform))),
            ).sort((a, b) => a.localeCompare(b));
            const filteredSources =
              sourcePlatformFilter === 'all'
                ? sourceItems
                : sourceItems.filter((it) => formatSourcePlatform(it.source_platform) === sourcePlatformFilter);

            return (
              <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs">
                <button
                  type="button"
                  onClick={() => setSourcesExpanded((v) => !v)}
                  className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-stone-50/70"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileSpreadsheet className="h-4 w-4 text-teal-700" />
                      <span className="text-sm font-semibold text-stone-900">Imported Financial Sources</span>
                      <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200/70">
                        {sourceItems.length} Items · {platformNames.length} Platforms
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {platformNames.map((plat) => (
                        <span
                          key={plat}
                          className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] font-medium text-stone-600"
                        >
                          {plat}
                        </span>
                      ))}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700">
                    {sourcesExpanded ? 'Hide Sources' : 'Inspect All Sources'}
                    {sourcesExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </span>
                </button>

                {sourcesExpanded && (
                  <div className="border-t border-stone-200 bg-stone-50/50 px-4 py-3">
                    {platformNames.length > 1 && (
                      <div className="mb-3 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSourcePlatformFilter('all')}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                            sourcePlatformFilter === 'all'
                              ? 'border-teal-700 bg-teal-700 text-white'
                              : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
                          }`}
                        >
                          All ({sourceItems.length})
                        </button>
                        {platformNames.map((plat) => {
                          const cnt = sourceItems.filter((it) => formatSourcePlatform(it.source_platform) === plat).length;
                          const active = sourcePlatformFilter === plat;
                          return (
                            <button
                              key={plat}
                              type="button"
                              onClick={() => setSourcePlatformFilter(active ? 'all' : plat)}
                              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                                active
                                  ? 'border-teal-700 bg-teal-700 text-white'
                                  : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
                              }`}
                            >
                              {plat} ({cnt})
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="max-h-[420px] overflow-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 z-10 border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                          <tr>
                            <th className="px-2 py-2">Source Title</th>
                            <th className="px-2 py-2">Platform</th>
                            <th className="px-2 py-2">Type</th>
                            <th className="px-2 py-2 text-right">Records</th>
                            <th className="px-2 py-2">Date</th>
                            <th className="px-2 py-2 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {filteredSources.map((item) => (
                            <tr key={item.id} className="hover:bg-white">
                              <td className="px-2 py-2 font-medium text-stone-900">{item.title}</td>
                              <td className="px-2 py-2 text-stone-600">{formatSourcePlatform(item.source_platform)}</td>
                              <td className="px-2 py-2 text-stone-500">
                                {item.extension.toLowerCase() === '.pdf'
                                  ? 'Tax / Statement PDF'
                                  : formatContentType(item.content_type)}
                              </td>
                              <td className="px-2 py-2 text-right font-mono text-[11px] tabular-nums text-stone-500">
                                {item.tx_count > 0 ? `${fmtInt(item.tx_count)} tx` : '—'}
                              </td>
                              <td className="px-2 py-2 font-mono text-[11px] text-stone-500">
                                {item.primary_date?.slice(0, 10) || '—'}
                              </td>
                              <td className="px-2 py-2 text-right">
                                <div className="inline-flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => setInspectItemId(item.id)}
                                    className="font-medium text-teal-700 hover:underline"
                                  >
                                    Inspect
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/reader?item=${encodeURIComponent(item.id)}`)}
                                    className="inline-flex items-center gap-1 font-medium text-stone-600 hover:text-stone-900"
                                  >
                                    <BookOpen className="h-3.5 w-3.5" />
                                    Reader
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </section>
            );
          })()}

          {/* ===================================================== */}
          {/* TAB 1: OVERVIEW & ACCOUNTS                            */}
          {/* ===================================================== */}
          {tab === 'overview' && overview && (
            <div className="space-y-5">
              {/* KPI Strip */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
                  <div className="text-xs text-stone-500">Transactions</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
                    {fmtInt(overview.kpis.tx_count)}
                  </div>
                  <div className="mt-0.5 text-xs text-stone-500">
                    {scope === 'all' ? 'All personal & business' : scope === 'personal' ? 'Personal accounts' : scope}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
                  <div className="text-xs text-stone-500">Archive Span</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
                    {overview.kpis.min_date && overview.kpis.max_date
                      ? `${overview.kpis.min_date.slice(0, 4)}–${overview.kpis.max_date.slice(0, 4)}`
                      : '—'}
                  </div>
                  <div className="mt-0.5 text-xs text-stone-500">
                    {overview.kpis.min_date || '—'} to {overview.kpis.max_date || '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
                  <div className="text-xs text-stone-500">Distinct Accounts</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
                    {fmtInt(overview.kpis.account_count)}
                  </div>
                  <div className="mt-0.5 text-xs text-stone-500">
                    Across {overview.account_groups.length} account types
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
                  <div className="text-xs text-stone-500">Securities / Tickers</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
                    {fmtInt(overview.kpis.symbol_count)}
                  </div>
                  <div className="mt-0.5 text-xs text-stone-500">Tracked in Investing Journey</div>
                </div>
              </div>

              {/* 36-Year Interactive Timeline */}
              <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
                <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                  <div>
                    <h2 className="text-base font-semibold text-stone-900">Financial Activity Timeline</h2>
                    <p className="text-xs text-stone-500">
                      Click any year bar to inspect transaction volume and jump straight to its Spending or Ledger view.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-stone-500">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-amber-600" /> Business
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-teal-700" /> Personal
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-stone-200" /> Gap
                    </span>
                  </div>
                </div>

                <div className="w-full overflow-x-auto pb-1">
                  <div className="flex h-44 min-w-[640px] items-end gap-1 pt-4">
                    {(() => {
                      const maxTx = Math.max(...continuousYears.map((r) => r.tx_count), 1);
                      return continuousYears.map((r) => {
                        const hPct = r.tx_count === 0 ? 4 : Math.max(8, Math.round((r.tx_count / maxTx) * 100));
                        const isSel = activeYearRow?.year === r.year;
                        const barColor =
                          r.tx_count === 0
                            ? 'bg-stone-200'
                            : r.biz_count > r.tx_count / 2
                              ? 'bg-amber-600'
                              : 'bg-teal-700';
                        return (
                          <button
                            key={r.year}
                            onClick={() => setSelectedYear(r.year)}
                            title={`${r.year}: ${fmtInt(r.tx_count)} transactions`}
                            className="group flex h-full flex-1 flex-col items-center justify-end focus:outline-none"
                          >
                            <div
                              className={`w-full rounded-t transition-all ${barColor} ${
                                isSel ? 'ring-2 ring-stone-900 ring-offset-1' : 'opacity-85 group-hover:opacity-100'
                              }`}
                              style={{ height: `${hPct}%` }}
                            />
                            <span
                              className={`mt-1.5 font-mono text-[11px] ${
                                isSel ? 'font-semibold text-stone-900' : 'text-stone-400'
                              }`}
                            >
                              {r.year % 5 === 0 || isSel || r.year === continuousYears[0].year || r.year === continuousYears[continuousYears.length - 1].year
                                ? String(r.year).slice(2)
                                : ''}
                            </span>
                          </button>
                        );
                      });
                    })()}
                  </div>
                </div>

                {activeYearRow && (
                  <div className="flex flex-col justify-between gap-2 rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-xs sm:flex-row sm:items-center">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-sm font-semibold text-stone-900">{activeYearRow.year}</span>
                      <span className="text-stone-600">
                        <strong>{fmtInt(activeYearRow.tx_count)}</strong> transactions
                      </span>
                      {activeYearRow.outflow > 0 && (
                        <span className="text-stone-500">
                          Outflow: <strong className="font-mono text-stone-800">{fmtUsdShort(activeYearRow.outflow)}</strong>
                        </span>
                      )}
                      {activeYearRow.inflow > 0 && (
                        <span className="text-stone-500">
                          Inflow: <strong className="font-mono text-emerald-700">{fmtUsdShort(activeYearRow.inflow)}</strong>
                        </span>
                      )}
                    </div>
                    {activeYearRow.tx_count > 0 && (
                      <button
                        onClick={() => {
                          setSpendYear(String(activeYearRow.year));
                          setTab('spending');
                        }}
                        className="font-medium text-teal-700 hover:underline"
                      >
                        View {activeYearRow.year} Spending &amp; Cash Flow →
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Accounts by Type (Simplifi-inspired) */}
              <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
                <div className="mb-3">
                  <h2 className="text-base font-semibold text-stone-900">Accounts by Type</h2>
                  <p className="text-xs text-stone-500">
                    Organized by financial account type across all decades. Click any category to expand individual accounts.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {(() => {
                    const maxGroup = Math.max(...overview.account_groups.map((g) => g.tx_count), 1);
                    return overview.account_groups.map((g, idx) => {
                      const isOpen = expandedGroup === g.account_type;
                      return (
                        <div
                          key={g.account_type}
                          className="overflow-hidden rounded-lg border border-stone-200 bg-stone-50/70"
                        >
                          <button
                            onClick={() => setExpandedGroup(isOpen ? '' : g.account_type)}
                            className="w-full space-y-1.5 px-3.5 py-2.5 text-left hover:bg-stone-100/70"
                          >
                            <div className="flex items-center justify-between text-xs">
                              <span className="flex items-center gap-1.5 font-semibold text-stone-800">
                                {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-stone-400" /> : <ChevronRight className="h-3.5 w-3.5 text-stone-400" />}
                                {g.account_type}
                                <span className="font-normal text-stone-400">({g.accounts.length})</span>
                              </span>
                              <span className="font-mono tabular-nums text-stone-700">{fmtInt(g.tx_count)} tx</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(4, Math.round((g.tx_count / maxGroup) * 100))}%`,
                                  backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length],
                                }}
                              />
                            </div>
                          </button>
                          {isOpen && (
                            <div className="flex flex-wrap gap-1.5 border-t border-stone-200 bg-white px-3.5 py-2.5">
                              {g.accounts.map((a) => (
                                <button
                                  key={a.name}
                                  onClick={() => {
                                    setLedgerAcctType(g.account_type);
                                    setLedgerSearch(a.name);
                                    setLedgerPage(0);
                                    setTab('ledger');
                                  }}
                                  className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-700 hover:border-teal-600 hover:text-teal-800"
                                  title={`${a.min_year}–${a.max_year} · ${fmtInt(a.tx_count)} transactions`}
                                >
                                  {a.name} <span className="font-mono text-stone-400">({fmtInt(a.tx_count)})</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            </div>
          )}

          {/* ===================================================== */}
          {/* TAB 2: SPENDING & CASH FLOW                           */}
          {/* ===================================================== */}
          {tab === 'spending' && (
            <div className="space-y-5">
              {/* Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={spendYear}
                    onChange={(e) => setSpendYear(e.target.value)}
                    className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-medium text-stone-800"
                  >
                    <option value="all">All Time</option>
                    {[...(overview?.available_years || [])].reverse().map((y) => (
                      <option key={y} value={String(y)}>
                        {y}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => {
                      setDraftExcluded(new Set(excludedCategories));
                      setFilterModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-3 py-1.5 font-medium text-stone-800 hover:bg-stone-100"
                  >
                    <Filter className="h-3.5 w-3.5 text-teal-700" />
                    <span>Categories</span>
                    {excludedCategories.length > 0 && (
                      <span className="rounded-full bg-teal-700 px-1.5 text-[11px] text-white">
                        -{excludedCategories.length}
                      </span>
                    )}
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-stone-700">
                    <input
                      type="checkbox"
                      checked={excludeTransfers}
                      onChange={(e) => setExcludeTransfers(e.target.checked)}
                      className="accent-teal-700"
                    />
                    <span>Exclude Transfers &amp; CC Payments</span>
                  </label>
                </div>
                <div className="flex items-center gap-4 font-mono text-stone-600">
                  <span>
                    Income: <strong className="text-emerald-700">{fmtUsdShort(spending?.total_income || 0)}</strong>
                  </span>
                  <span>
                    Expenses: <strong className="text-stone-900">{fmtUsdShort(spending?.total_expenses || 0)}</strong>
                  </span>
                </div>
              </div>

              {/* Spending Summary Donut + Legend + Drilldown */}
              <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
                <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                  <div>
                    <h2 className="text-base font-semibold text-stone-900">
                      Spending Summary by Category {spendYear === 'all' ? '(All Time)' : `(${spendYear})`}
                    </h2>
                    <p className="text-xs text-stone-500">Click any category slice or chip to inspect subcategories.</p>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-stone-500">Total Expenses</div>
                    <div className="font-mono text-xl font-semibold tabular-nums text-stone-900">
                      {fmtUsd(spending?.total_expenses || 0)}
                    </div>
                  </div>
                </div>

                {topCategoriesForDonut.length > 0 ? (
                  <>
                    <div className="grid grid-cols-1 items-center gap-5 md:grid-cols-12">
                      {/* SVG Donut */}
                      <div className="flex justify-center md:col-span-4">
                        <svg viewBox="0 0 192 192" className="h-48 w-48 -rotate-90">
                          {(() => {
                            const r = 70;
                            const C = 2 * Math.PI * r;
                            const total = Math.max(spending?.total_expenses || 1, 1);
                            let offset = 0;
                            return topCategoriesForDonut.map((c, idx) => {
                              const dash = (c.amount / total) * C;
                              const isSel = activeCatObj?.name === c.name;
                              const el = (
                                <circle
                                  key={c.name}
                                  cx={96}
                                  cy={96}
                                  r={r}
                                  fill="none"
                                  stroke={CHART_PALETTE[idx % CHART_PALETTE.length]}
                                  strokeWidth={isSel ? 28 : 22}
                                  strokeDasharray={`${dash} ${Math.max(0, C - dash)}`}
                                  strokeDashoffset={-offset}
                                  onClick={() => setSelectedCategory(c.name)}
                                  className="cursor-pointer transition-all"
                                />
                              );
                              offset += dash;
                              return el;
                            });
                          })()}
                        </svg>
                      </div>

                      {/* Category Legend */}
                      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 md:col-span-8">
                        {topCategoriesForDonut.map((c, idx) => {
                          const isSel = activeCatObj?.name === c.name;
                          return (
                            <button
                              key={c.name}
                              onClick={() => setSelectedCategory(c.name)}
                              className={`rounded-lg border p-2 text-left transition-colors ${
                                isSel
                                  ? 'border-teal-600 bg-teal-50/50'
                                  : 'border-transparent hover:bg-stone-50'
                              }`}
                            >
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                                />
                                <span className="truncate font-medium text-stone-900">{c.name}</span>
                              </div>
                              <div className="pl-4 font-mono tabular-nums text-stone-500">{fmtUsd(c.amount)}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {activeCatObj && (
                      <div className="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-stone-900">
                            {activeCatObj.name} — Breakdown ({fmtInt(activeCatObj.tx_count)} transactions)
                          </span>
                          <span className="font-mono font-semibold text-stone-900">
                            {fmtUsd(activeCatObj.amount)} (
                            {((activeCatObj.amount / Math.max(spending?.total_expenses || 1, 1)) * 100).toFixed(1)}%)
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          {activeCatObj.subcategories.map((sub) => (
                            <div
                              key={sub.name}
                              className="flex items-center justify-between rounded-md border border-stone-200 bg-white px-3 py-2"
                            >
                              <span className="mr-2 truncate text-stone-600">{sub.name}</span>
                              <span className="font-mono font-medium text-stone-900">{fmtUsdShort(sub.amount)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="py-6 text-center text-xs text-stone-500">No expense categories in this view.</p>
                )}
              </div>

              {/* Income vs. Expenses Diverging Bar Chart */}
              {spending && spending.cashflow.length > 0 && (
                <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
                  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                    <div>
                      <h2 className="text-base font-semibold text-stone-900">
                        Income vs. Expenses ({spendYear === 'all' ? 'By Year' : `${spendYear} Monthly`})
                      </h2>
                      <p className="text-xs text-stone-500">
                        Green bars above zero show income; teal/slate bars below zero show expenses; amber dashed line shows net cash flow.
                      </p>
                    </div>
                    <div className="font-mono text-xs text-stone-600">
                      Net: <strong className={spending.net_income >= 0 ? 'text-emerald-700' : 'text-amber-700'}>{fmtUsdShort(spending.net_income)}</strong>
                    </div>
                  </div>
                  <div className="w-full overflow-x-auto">
                    {(() => {
                      const cf = spending.cashflow;
                      const W = Math.max(640, cf.length * 46 + 60);
                      const H = 210;
                      const midY = 95;
                      const maxMag = Math.max(...cf.map((d) => Math.max(d.income, d.expenses, Math.abs(d.net))), 100);
                      const scale = 76 / maxMag;
                      const step = (W - 56) / cf.length;
                      const bw = Math.max(8, Math.min(28, step - 10));
                      const pts = cf
                        .map((d, i) => `${(48 + i * step + step / 2).toFixed(1)},${(midY - d.net * scale).toFixed(1)}`)
                        .join(' ');
                      return (
                        <svg viewBox={`0 0 ${W} ${H}`} className="h-52 w-full min-w-[620px]">
                          <line x1={42} y1={midY} x2={W - 8} y2={midY} stroke="#d6d3cb" strokeWidth={1} />
                          <text x={38} y={24} textAnchor="end" fontSize={11} fill="#78716c">
                            +{fmtUsdShort(maxMag)}
                          </text>
                          <text x={38} y={midY + 4} textAnchor="end" fontSize={11} fill="#78716c">
                            $0
                          </text>
                          <text x={38} y={midY + 72} textAnchor="end" fontSize={11} fill="#78716c">
                            -{fmtUsdShort(maxMag)}
                          </text>
                          {cf.map((d, i) => {
                            const cx = 48 + i * step + step / 2;
                            const x = cx - bw / 2;
                            const incH = Math.max(d.income > 0 ? 2 : 0, d.income * scale);
                            const expH = Math.max(d.expenses > 0 ? 2 : 0, d.expenses * scale);
                            return (
                              <g key={d.label}>
                                <rect x={x} y={midY - incH} width={bw} height={incH} rx={3} fill="#059669" opacity={0.85}>
                                  <title>{`${d.label} Income: ${fmtUsd(d.income)}`}</title>
                                </rect>
                                <rect x={x} y={midY} width={bw} height={expH} rx={3} fill="#4f46e5" opacity={0.8}>
                                  <title>{`${d.label} Expenses: ${fmtUsd(d.expenses)}`}</title>
                                </rect>
                                <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} fill="#78716c">
                                  {cf.length > 16 ? d.label.slice(-2) : d.label}
                                </text>
                              </g>
                            );
                          })}
                          <polyline fill="none" stroke="#d97706" strokeWidth={2} strokeDasharray="4 3" points={pts} />
                          {cf.map((d, i) => {
                            const cx = 48 + i * step + step / 2;
                            const cy = midY - d.net * scale;
                            return (
                              <circle key={`dot-${d.label}`} cx={cx} cy={cy} r={3} fill="#ffffff" stroke="#d97706" strokeWidth={2}>
                                <title>{`${d.label} Net: ${fmtUsd(d.net)}`}</title>
                              </circle>
                            );
                          })}
                        </svg>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* Lifetime Merchants & Places */}
              <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-stone-900">Top Merchants &amp; Places</h2>
                    <p className="text-xs text-stone-500">Click any merchant to view all matching transactions in the Ledger.</p>
                  </div>
                  <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs">
                    <button
                      onClick={() => setMerchantSort('visits')}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        merchantSort === 'visits' ? 'bg-teal-700 text-white' : 'text-stone-600'
                      }`}
                    >
                      Most Visited
                    </button>
                    <button
                      onClick={() => setMerchantSort('spend')}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        merchantSort === 'spend' ? 'bg-teal-700 text-white' : 'text-stone-600'
                      }`}
                    >
                      Most Spent
                    </button>
                  </div>
                </div>
                <div className="divide-y divide-stone-100 text-xs">
                  {sortedMerchants.slice(0, 15).map((m, i) => (
                    <button
                      key={m.name}
                      onClick={() => {
                        setLedgerSearch(m.name);
                        setLedgerPage(0);
                        setTab('ledger');
                      }}
                      className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-stone-50"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="w-5 font-mono text-stone-400">{i + 1}.</span>
                        <span className="truncate font-medium text-stone-900">{m.name}</span>
                        <span className="hidden text-stone-400 sm:inline">{m.category}</span>
                      </div>
                      <div className="flex items-center gap-4 whitespace-nowrap font-mono tabular-nums">
                        <span className={merchantSort === 'visits' ? 'font-semibold text-stone-900' : 'text-stone-500'}>
                          {fmtInt(m.visits)}×
                        </span>
                        <span className={merchantSort === 'spend' ? 'font-semibold text-stone-900' : 'text-stone-500'}>
                          {fmtUsdShort(m.spend)}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ===================================================== */}
          {/* TAB 3: INVESTING JOURNEY                              */}
          {/* ===================================================== */}
          {tab === 'investing' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
                  <div className="text-xs text-stone-500">Total Securities Traded</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
                    {fmtInt(investing?.total_securities || 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
                  <div className="text-xs text-stone-500">Individual Companies</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-teal-700">
                    {fmtInt(investing?.company_count || 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
                  <div className="text-xs text-stone-500">ETFs &amp; Index Funds</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
                    {fmtInt(investing?.etf_count || 0)}
                  </div>
                </div>
              </div>

              <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-semibold text-stone-900">
                      <TrendingUp className="h-4 w-4 text-teal-700" />
                      Companies &amp; Funds Invested In (Buy / Sell History)
                    </h2>
                    <p className="text-xs text-stone-500">
                      Click Trades on any row to view exact buy/sell dates, share counts, prices, and amounts.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-stone-400" />
                      <input
                        type="text"
                        value={stockSearch}
                        onChange={(e) => setStockSearch(e.target.value)}
                        placeholder="Filter ticker or company..."
                        className="w-48 rounded-lg border border-stone-200 bg-stone-50 py-1.5 pr-3 pl-8 text-stone-800 placeholder:text-stone-400"
                      />
                    </div>
                    <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5">
                      {(
                        [
                          ['all', 'All'],
                          ['company', 'Companies'],
                          ['etf', 'ETFs & Funds'],
                        ] as ['all' | 'company' | 'etf', string][]
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          onClick={() => setStockKind(k)}
                          className={`rounded-md px-2.5 py-1 font-medium ${
                            stockKind === k ? 'bg-teal-700 text-white' : 'text-stone-600'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[660px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 text-stone-500">
                        <th className="py-2 pr-3 font-medium">Ticker</th>
                        <th className="py-2 pr-3 font-medium">Company / Security</th>
                        <th className="py-2 pr-3 font-medium">Active Window</th>
                        <th className="py-2 pr-3 font-medium">Buys</th>
                        <th className="py-2 pr-3 font-medium">Sells</th>
                        <th className="py-2 pr-3 font-medium">Dividends</th>
                        <th className="py-2 text-right font-medium">Trade Log</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {(investing?.securities || []).map((s) => (
                        <tr key={s.key} className="hover:bg-stone-50">
                          <td className="py-2.5 pr-3 font-mono font-semibold text-teal-800">{s.symbol}</td>
                          <td className="py-2.5 pr-3 font-medium text-stone-900">{s.name}</td>
                          <td className="py-2.5 pr-3 whitespace-nowrap font-mono text-stone-500">
                            {s.first_date === s.last_date ? s.first_date : `${s.first_date} – ${s.last_date}`}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-stone-700">
                            {s.buy_count > 0 ? `${s.buy_count} (${fmtUsdShort(s.buy_total)})` : '—'}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-stone-700">
                            {s.sell_count > 0 ? `${s.sell_count} (${fmtUsdShort(s.sell_total)})` : '—'}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-stone-500">
                            {s.div_count > 0 ? `${s.div_count} (${fmtUsdShort(s.div_total)})` : '—'}
                          </td>
                          <td className="py-2.5 text-right">
                            <button
                              onClick={() => setActiveSecurity(s)}
                              className="rounded-md border border-stone-200 bg-white px-2.5 py-1 font-medium text-stone-700 hover:border-teal-600 hover:text-teal-800"
                            >
                              Trades
                            </button>
                          </td>
                        </tr>
                      ))}
                      {(investing?.securities || []).length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-stone-400">
                            No investment transactions match your current filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ===================================================== */}
          {/* TAB 4: LEDGER EXPLORER                                */}
          {/* ===================================================== */}
          {tab === 'ledger' && (
            <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
              {/* Top Controls (Simplifi Transaction Explorer style) */}
              <div className="flex flex-col justify-between gap-3 border-b border-stone-200 pb-3 sm:flex-row sm:items-center">
                <div className="inline-flex w-fit rounded-lg border border-stone-200 bg-stone-50 p-1 text-xs">
                  {(
                    [
                      ['all', 'All'],
                      ['spending', 'Spending'],
                      ['income', 'Income'],
                    ] as ['all' | 'spending' | 'income', string][]
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      onClick={() => { setLedgerFlow(k); setLedgerPage(0); }}
                      className={`rounded-md px-3 py-1 font-medium ${
                        ledgerFlow === k ? 'bg-teal-700 text-white' : 'text-stone-600'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-stone-400" />
                    <input
                      type="text"
                      value={ledgerSearch}
                      onChange={(e) => { setLedgerSearch(e.target.value); setLedgerPage(0); }}
                      placeholder="Search payee, category, account..."
                      className="w-56 rounded-lg border border-stone-200 bg-stone-50 py-1.5 pr-3 pl-8 text-stone-800 placeholder:text-stone-400"
                    />
                  </div>
                  <select
                    value={ledgerAcctType}
                    onChange={(e) => { setLedgerAcctType(e.target.value); setLedgerPage(0); }}
                    className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-stone-800"
                  >
                    <option value="all">All Account Types</option>
                    <option value="Checking">Checking</option>
                    <option value="Credit">Credit</option>
                    <option value="Savings">Savings</option>
                    <option value="Brokerage">Brokerage</option>
                    <option value="Retirement">Retirement</option>
                    <option value="Liability">Liability</option>
                    <option value="Asset">Asset</option>
                    <option value="Business">Business</option>
                  </select>
                  <button
                    onClick={() => { setLedgerHideTransfers((v) => !v); setLedgerPage(0); }}
                    className={`rounded-lg border px-2.5 py-1.5 font-medium ${
                      ledgerHideTransfers
                        ? 'border-teal-600 bg-teal-50 text-teal-800'
                        : 'border-stone-200 bg-stone-50 text-stone-600'
                    }`}
                  >
                    <SlidersHorizontal className="mr-1 inline h-3 w-3" />
                    Hide Transfers
                  </button>
                </div>
              </div>

              {/* Month-Grouped Table */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[660px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 text-stone-500">
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Account</th>
                      <th className="py-2 pr-3 font-medium">Payee / Description</th>
                      <th className="py-2 pr-3 font-medium">Category</th>
                      <th className="py-2 pr-3 text-right font-medium">Amount</th>
                      <th className="py-2 text-right font-medium">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {(() => {
                      const rows = ledger?.items || [];
                      const rendered: ReactNode[] = [];
                      let lastMonth = '';
                      for (const r of rows) {
                        const monthLabel =
                          r.tx_month >= 1 && r.tx_month <= 12
                            ? `${MONTH_NAMES[r.tx_month - 1]} ${r.tx_year}`
                            : String(r.tx_year);
                        if (monthLabel !== lastMonth) {
                          lastMonth = monthLabel;
                          rendered.push(
                            <tr key={`hdr-${monthLabel}-${r.id}`} className="bg-stone-50">
                              <td colSpan={6} className="px-2 py-1.5 font-semibold text-stone-500">
                                {monthLabel}
                              </td>
                            </tr>,
                          );
                        }
                        rendered.push(
                          <tr key={r.id} className="hover:bg-stone-50/80">
                            <td className="py-2.5 pr-3 whitespace-nowrap font-mono text-stone-600">{r.tx_date}</td>
                            <td className="py-2.5 pr-3 whitespace-nowrap text-stone-700">{r.account_name}</td>
                            <td className="py-2.5 pr-3 font-medium text-stone-900">
                              {r.payee || r.security_name || '—'}
                              {r.memo && <span className="ml-1.5 font-normal text-stone-400">· {r.memo}</span>}
                            </td>
                            <td className="py-2.5 pr-3 text-stone-500">{r.category || 'Uncategorized'}</td>
                            <td
                              className={`py-2.5 pr-3 text-right font-mono tabular-nums ${
                                r.amount >= 0 ? 'font-medium text-emerald-700' : 'text-stone-900'
                              }`}
                            >
                              {fmtUsd(r.amount)}
                            </td>
                            <td className="py-2.5 text-right">
                              <button
                                onClick={() => setInspectItemId(String(r.item_id))}
                                className="rounded-md border border-stone-200 bg-white px-2 py-0.5 text-stone-600 hover:border-teal-600 hover:text-teal-800"
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>,
                        );
                      }
                      if (!rendered.length) {
                        return (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-stone-400">
                              No transactions match your current filter.
                            </td>
                          </tr>
                        );
                      }
                      return rendered;
                    })()}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {ledger && ledger.total > 100 && (
                <div className="flex items-center justify-between border-t border-stone-200 pt-3 text-xs text-stone-500">
                  <span>
                    Showing {ledger.offset + 1}–{Math.min(ledger.offset + ledger.items.length, ledger.total)} of{' '}
                    {fmtInt(ledger.total)}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={ledgerPage === 0}
                      onClick={() => setLedgerPage((p) => Math.max(0, p - 1))}
                      className="rounded-md border border-stone-200 px-3 py-1 disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <button
                      disabled={(ledgerPage + 1) * 100 >= ledger.total}
                      onClick={() => setLedgerPage((p) => p + 1)}
                      className="rounded-md border border-stone-200 px-3 py-1 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Multi-Facet Category Filter Modal */}
      {filterModalOpen && spending && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
              <span className="text-sm font-semibold text-stone-900">Filter Spending Categories</span>
              <button
                onClick={() => setFilterModalOpen(false)}
                className="rounded-md p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-4">
              <div className="mb-2 flex items-center justify-between text-xs text-stone-500">
                <span>Uncheck categories to exclude from charts</span>
                <button
                  onClick={() => setDraftExcluded(new Set())}
                  className="font-medium text-teal-700 hover:underline"
                >
                  Select All
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-xs">
                {spending.all_categories.map((cat) => {
                  const checked = !draftExcluded.has(cat);
                  return (
                    <label
                      key={cat}
                      className="flex cursor-pointer items-center gap-2 rounded-md p-1.5 hover:bg-stone-50"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const next = new Set(draftExcluded);
                          if (checked) next.add(cat);
                          else next.delete(cat);
                          setDraftExcluded(next);
                        }}
                        className="accent-teal-700"
                      />
                      <span className="truncate text-stone-800">{cat}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-stone-200 bg-stone-50 px-4 py-3 text-xs">
              <button
                onClick={() => setFilterModalOpen(false)}
                className="rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-stone-700"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setExcludedCategories(Array.from(draftExcluded));
                  setFilterModalOpen(false);
                }}
                className="rounded-lg bg-teal-700 px-3.5 py-1.5 font-medium text-white hover:bg-teal-800"
              >
                Apply Filters
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slide-out Trade History Drawer for Investing Journey */}
      {activeSecurity && (
        <>
          <div className="fixed inset-0 z-40 bg-black/30" onClick={() => setActiveSecurity(null)} />
          <aside className="fixed top-0 right-0 z-50 flex h-full w-full max-w-md flex-col border-l border-stone-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
              <div>
                <div className="text-xs text-stone-500">Investing Journey · Trade Log</div>
                <h3 className="mt-0.5 text-sm font-semibold text-stone-900">
                  {activeSecurity.symbol} — {activeSecurity.name}
                </h3>
              </div>
              <button
                onClick={() => setActiveSecurity(null)}
                className="rounded-md border border-stone-200 px-2.5 py-1 text-xs text-stone-600 hover:bg-stone-50"
              >
                Close
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
              <div className="flex flex-wrap gap-1.5">
                <span className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-stone-700">
                  {activeSecurity.first_date} – {activeSecurity.last_date}
                </span>
                {activeSecurity.accounts.map((a) => (
                  <span key={a} className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-stone-600">
                    {a}
                  </span>
                ))}
              </div>
              <div className="space-y-2">
                {activeSecurity.trades.map((t) => (
                  <div
                    key={t.id}
                    className="space-y-1 rounded-lg border border-stone-200 bg-stone-50/70 p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-stone-900">
                        {t.date} · {t.action}
                      </span>
                      <span className="font-mono font-semibold text-stone-900">{fmtUsd(t.amount)}</span>
                    </div>
                    <div className="flex items-center justify-between text-stone-500">
                      <span>{t.account}</span>
                      {t.quantity != null && t.price != null && (
                        <span className="font-mono">
                          {t.quantity} sh @ {fmtUsd(t.price)}
                        </span>
                      )}
                    </div>
                    <div className="pt-1">
                      <button
                        onClick={() => {
                          setActiveSecurity(null);
                          setInspectItemId(String(t.item_id));
                        }}
                        className="font-medium text-teal-700 hover:underline"
                      >
                        Inspect source file →
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </>
      )}

      {/* Standard On-Page ItemInspectorDrawer */}
      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={facets?.canonical_domains || []}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </div>
  );
}
