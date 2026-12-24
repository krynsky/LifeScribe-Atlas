import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  ArrowUpDown,
  BookOpen,
  Bot,
  Calendar,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Coins,
  FileSpreadsheet,
  FileText,
  Filter,
  Landmark,
  Layers,
  PiggyBank,
  Repeat,
  Search,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  api,
  type FinanceSecurityRecord,
} from '../api/client';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { formatContentType, formatSourcePlatform } from '../lib/labels';

type FinanceTab = 'overview' | 'spending' | 'investing' | 'ledger';
type OverviewChartMode = 'scope' | 'platform' | 'cashflow';
type SecuritySortKey = 'volume' | 'buys' | 'sells' | 'dividends' | 'recent';

const CHART_PALETTE = [
  '#4054b2', // atlas cobalt
  '#059669', // emerald-600
  '#d97706', // amber-600
  '#7c3aed', // violet-600
  '#dc2626', // red-600
  '#0284c7', // sky-600
  '#db2777', // pink-600
  '#0d9488', // teal-600
  '#ea580c', // orange-600
  '#2563eb', // blue-600
  '#ca8a04', // yellow-600
  '#4b5574', // atlas slate-600
];

const PLATFORM_COLORS: Record<string, string> = {
  quicken: '#d97706',
  mint: '#059669',
  simplifi: '#2563eb',
  schwab: '#7c3aed',
  vanguard: '#dc2626',
};

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');
const fmtUsd = (n: number) =>
  `${n < 0 ? '-$' : '$'}${Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
const fmtUsdShort = (n: number) =>
  `${n < 0 ? '-$' : '$'}${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const fmtCompactUsd = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${sign}$${Math.round(abs / 1_000)}k`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  return `${sign}$${Math.round(abs)}`;
};

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const VALID_TABS = new Set<FinanceTab>(['overview', 'spending', 'investing', 'ledger']);

export function FinancePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const taxVaultRef = useRef<HTMLDivElement | null>(null);
  const accountsRef = useRef<HTMLDivElement | null>(null);

  // Initialize state from URL params for deep linking & browser navigation continuity
  const initialTab = VALID_TABS.has(searchParams.get('tab') as FinanceTab)
    ? (searchParams.get('tab') as FinanceTab)
    : 'overview';
  const initialScope = searchParams.get('scope') || 'personal';
  const initialYear = searchParams.get('year') || 'all';
  const initialDate = searchParams.get('date') || '';
  const initialCategory = searchParams.get('category') || '';
  const initialAccount = searchParams.get('account') || '';
  const initialQuery = searchParams.get('q') || '';

  const [scope, setScope] = useState<string>(initialScope);
  const [tab, setTab] = useState<FinanceTab>(initialTab);
  const [quickSearch, setQuickSearch] = useState<string>(initialQuery);

  // Overview state
  const [sourcesExpanded, setSourcesExpanded] = useState<boolean>(false);
  const [sourcePlatformFilter, setSourcePlatformFilter] = useState<string>('all');
  const [overviewChartMode, setOverviewChartMode] = useState<OverviewChartMode>('scope');
  const [selectedYear, setSelectedYear] = useState<number | null>(
    initialYear !== 'all' && /^\d{4}$/.test(initialYear) ? Number(initialYear) : null,
  );
  const [expandedGroup, setExpandedGroup] = useState<string>('');

  // Spending & Cash Flow state
  const [spendYear, setSpendYear] = useState<string>(initialYear);
  const [spendAcctType, setSpendAcctType] = useState<string>('all');
  const [excludeTransfers, setExcludeTransfers] = useState(true);
  const [excludedCategories, setExcludedCategories] = useState<string[]>([]);
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [draftExcluded, setDraftExcluded] = useState<Set<string>>(new Set());
  const [donutMode, setDonutMode] = useState<'expenses' | 'income'>('expenses');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [trendFocusCat, setTrendFocusCat] = useState<string>('all');
  const [merchantSort, setMerchantSort] = useState<'visits' | 'spend'>('spend');

  // Investing Journey state
  const [stockSearch, setStockSearch] = useState('');
  const [stockKind, setStockKind] = useState<'all' | 'company' | 'etf'>('all');
  const [stockAccount, setStockAccount] = useState<string>('');
  const [stockYear, setStockYear] = useState<string>('all');
  const [stockSort, setStockSort] = useState<SecuritySortKey>('volume');
  const [activeSecurity, setActiveSecurity] = useState<FinanceSecurityRecord | null>(null);

  // Ledger Explorer state
  const [ledgerFlow, setLedgerFlow] = useState<'all' | 'spending' | 'income'>('all');
  const [ledgerAcctType, setLedgerAcctType] = useState<string>('all');
  const [ledgerAccountName, setLedgerAccountName] = useState<string>(initialAccount);
  const [ledgerCategory, setLedgerCategory] = useState<string>(initialCategory);
  const [ledgerYear, setLedgerYear] = useState<string>(initialDate ? 'all' : initialYear);
  const [ledgerDateFrom, setLedgerDateFrom] = useState<string>(initialDate);
  const [ledgerDateTo, setLedgerDateTo] = useState<string>(initialDate);
  const [ledgerSearch, setLedgerSearch] = useState<string>(initialQuery);
  const [ledgerHideTransfers, setLedgerHideTransfers] = useState<boolean>(!initialDate);
  const [ledgerSort, setLedgerSort] = useState<string>('date_desc');
  const [ledgerPage, setLedgerPage] = useState(0);

  // On-page ItemInspectorDrawer
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  // Sync key navigation state back to URL query params (replace so typing doesn't spam history)
  useEffect(() => {
    const next = new URLSearchParams();
    if (tab !== 'overview') next.set('tab', tab);
    if (scope !== 'personal') next.set('scope', scope);
    if (tab === 'spending' && spendYear !== 'all') next.set('year', spendYear);
    if (tab === 'ledger') {
      if (ledgerYear !== 'all') next.set('year', ledgerYear);
      if (ledgerDateFrom && ledgerDateFrom === ledgerDateTo) next.set('date', ledgerDateFrom);
      if (ledgerCategory) next.set('category', ledgerCategory);
      if (ledgerAccountName) next.set('account', ledgerAccountName);
      if (ledgerSearch.trim()) next.set('q', ledgerSearch.trim());
    }
    const curStr = searchParams.toString();
    const nextStr = next.toString();
    if (curStr !== nextStr) {
      setSearchParams(next, { replace: true });
    }
  }, [
    tab,
    scope,
    spendYear,
    ledgerYear,
    ledgerDateFrom,
    ledgerDateTo,
    ledgerCategory,
    ledgerAccountName,
    ledgerSearch,
    searchParams,
    setSearchParams,
  ]);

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
    queryKey: [
      'finance-spending',
      scope,
      parsedSpendYear,
      spendAcctType,
      excludeTransfers,
      excludedCategories.join(','),
    ],
    queryFn: () =>
      api.getFinanceSpending({
        scope,
        year: parsedSpendYear,
        account_type: spendAcctType,
        exclude_transfers: excludeTransfers,
        excluded_categories: excludedCategories.join(','),
      }),
    enabled: tab === 'spending',
  });

  const parsedStockYear = stockYear === 'all' ? null : Number(stockYear);
  const { data: investing } = useQuery({
    queryKey: ['finance-investing', stockSearch, stockKind, stockAccount, parsedStockYear],
    queryFn: () =>
      api.getFinanceInvesting({
        q: stockSearch,
        kind: stockKind,
        account: stockAccount,
        year: parsedStockYear,
      }),
    enabled: tab === 'investing',
  });

  const parsedLedgerYear = ledgerYear === 'all' ? null : Number(ledgerYear);
  const { data: ledger } = useQuery({
    queryKey: [
      'finance-ledger',
      scope,
      ledgerFlow,
      ledgerAcctType,
      ledgerAccountName,
      ledgerCategory,
      parsedLedgerYear,
      ledgerDateFrom,
      ledgerDateTo,
      ledgerSearch,
      ledgerHideTransfers,
      ledgerSort,
      ledgerPage,
    ],
    queryFn: () =>
      api.getFinanceLedger({
        scope,
        flow: ledgerFlow,
        account_type: ledgerAcctType,
        account_name: ledgerAccountName,
        category: ledgerCategory,
        year: parsedLedgerYear,
        date_from: ledgerDateFrom,
        date_to: ledgerDateTo,
        q: ledgerSearch,
        hide_transfers: ledgerHideTransfers,
        sort: ledgerSort,
        limit: 100,
        offset: ledgerPage * 100,
      }),
    enabled: tab === 'ledger',
  });

  // Continuous year range (including gap years) for the multi-decade Recharts timeline
  const continuousYears = useMemo(() => {
    const rows = overview?.yearly || [];
    if (!rows.length) return [];
    const byYr = new Map(rows.map((r) => [r.year, r]));
    const minY = rows[0].year;
    const maxY = rows[rows.length - 1].year;
    const out = [];
    for (let y = minY; y <= maxY; y++) {
      const existing = byYr.get(y);
      out.push(
        existing
          ? {
              ...existing,
              personal_count: existing.personal_count ?? Math.max(0, existing.tx_count - existing.biz_count),
              quicken_count: existing.quicken_count ?? 0,
              mint_count: existing.mint_count ?? 0,
              simplifi_count: existing.simplifi_count ?? 0,
              schwab_count: existing.schwab_count ?? 0,
              net: existing.net ?? existing.inflow - existing.outflow,
            }
          : {
              year: y,
              tx_count: 0,
              biz_count: 0,
              personal_count: 0,
              inv_count: 0,
              quicken_count: 0,
              mint_count: 0,
              simplifi_count: 0,
              schwab_count: 0,
              inflow: 0,
              outflow: 0,
              net: 0,
            },
      );
    }
    return out;
  }, [overview]);

  const gapYears = useMemo(
    () => continuousYears.filter((r) => r.tx_count === 0).map((r) => r.year),
    [continuousYears],
  );

  const activeYearRow = useMemo(() => {
    if (!continuousYears.length) return null;
    if (selectedYear !== null) {
      return continuousYears.find((r) => r.year === selectedYear) || continuousYears[continuousYears.length - 1];
    }
    return continuousYears.reduce((best, cur) => (cur.tx_count > best.tx_count ? cur : best), continuousYears[0]);
  }, [continuousYears, selectedYear]);

  const displayedMerchants = useMemo(() => {
    if (merchantSort === 'spend' && spending?.merchants_by_spend?.length) {
      return spending.merchants_by_spend;
    }
    return spending?.merchants || [];
  }, [spending, merchantSort]);

  const topCategoriesForDonut = useMemo(() => {
    if (donutMode === 'income') {
      return (spending?.income_categories || []).map((c) => ({
        ...c,
        subcategories: [] as { name: string; amount: number; tx_count: number }[],
      }));
    }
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
  }, [spending, donutMode]);

  const donutTotal = useMemo(
    () => (donutMode === 'income' ? spending?.total_income || 0 : spending?.total_expenses || 0),
    [donutMode, spending],
  );

  const activeCatObj = useMemo(() => {
    if (!topCategoriesForDonut.length) return null;
    return topCategoriesForDonut.find((c) => c.name === selectedCategory) || topCategoriesForDonut[0];
  }, [topCategoriesForDonut, selectedCategory]);

  const sortedSecurities = useMemo(() => {
    const list = [...(investing?.securities || [])];
    list.sort((a, b) => {
      switch (stockSort) {
        case 'buys':
          return b.buy_total - a.buy_total;
        case 'sells':
          return b.sell_total - a.sell_total;
        case 'dividends':
          return b.div_total - a.div_total;
        case 'recent':
          return b.last_date.localeCompare(a.last_date);
        case 'volume':
        default:
          return b.buy_total + b.sell_total - (a.buy_total + a.sell_total);
      }
    });
    return list;
  }, [investing, stockSort]);

  const avgAnnualDividend = useMemo(() => {
    const yrs = investing?.dividends_yearly || [];
    if (!yrs.length) return null;
    return Math.round(yrs.reduce((s, d) => s + d.total, 0) / yrs.length);
  }, [investing]);

  const trendFocusAvg = useMemo(() => {
    if (trendFocusCat === 'all' || !spending?.category_trends?.length) return null;
    const vals = spending.category_trends.map((r) => Number(r[trendFocusCat] || 0)).filter((v) => v > 0);
    if (!vals.length) return null;
    return Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
  }, [trendFocusCat, spending]);

  const taxDocsByYear = useMemo(() => {
    const docs = overview?.tax_documents || [];
    const grouped = new Map<string, typeof docs>();
    for (const d of docs) {
      const k = d.tax_year ? String(d.tax_year) : 'Other';
      const arr = grouped.get(k) || [];
      arr.push(d);
      grouped.set(k, arr);
    }
    return Array.from(grouped.entries());
  }, [overview]);

  const spanLabel =
    overview?.kpis.min_date && overview?.kpis.max_date
      ? `${overview.kpis.min_date.slice(0, 4)}–${overview.kpis.max_date.slice(0, 4)}`
      : 'All Years';

  const hasData = (overview?.totals.all || 0) > 0;

  // Helper to jump cleanly to Ledger with exact filters
  const openLedgerWith = (opts: {
    q?: string;
    year?: string;
    category?: string;
    accountName?: string;
    accountType?: string;
    flow?: 'all' | 'spending' | 'income';
    date?: string;
    hideTransfers?: boolean;
  }) => {
    setLedgerSearch(opts.q ?? '');
    setLedgerYear(opts.year ?? 'all');
    setLedgerCategory(opts.category ?? '');
    setLedgerAccountName(opts.accountName ?? '');
    setLedgerAcctType(opts.accountType ?? 'all');
    setLedgerFlow(opts.flow ?? 'all');
    setLedgerDateFrom(opts.date ?? '');
    setLedgerDateTo(opts.date ?? '');
    if (opts.hideTransfers !== undefined) setLedgerHideTransfers(opts.hideTransfers);
    setLedgerPage(0);
    setTab('ledger');
  };

  const handleQuickSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickSearch.trim();
    if (!q) {
      setTab('ledger');
      return;
    }
    openLedgerWith({ q, year: spendYear !== 'all' ? spendYear : 'all' });
  };

  const handleAskFinanceChat = (customPrompt?: string) => {
    const q = (customPrompt || quickSearch).trim();
    const fallback =
      spendYear !== 'all'
        ? `Summarize my ${spendYear} financial spending, income, and notable transactions`
        : 'Summarize my financial history, top spending categories, and dividend growth';
    const params = new URLSearchParams({
      q: q || fallback,
      domain: 'Finance',
      from: 'finance',
    });
    if (spendYear !== 'all') {
      params.set('year_from', String(spendYear));
      params.set('year_to', String(spendYear));
    }
    navigate(`/chat?${params.toString()}`);
  };

  const hasActiveLedgerFilters = Boolean(
    ledgerSearch.trim() ||
      ledgerCategory ||
      ledgerAccountName ||
      ledgerAcctType !== 'all' ||
      ledgerYear !== 'all' ||
      ledgerDateFrom ||
      ledgerDateTo ||
      ledgerFlow !== 'all',
  );

  return (
    <div className="space-y-5">
      {/* 1. HEADER + SCOPE SWITCHER + UNIFIED SEARCH / ASK AI BAR (Dashboard & Health Parity) */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-stone-900">Finance</h1>
              <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200/80">
                Archive Span: {spanLabel}
              </span>
              {scope === 'personal' && (overview?.totals.business_entities?.length || 0) > 0 && (
                <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
                  Personal View
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Multi-decade financial archive across banking, credit cards, investments, dividends, tax documents, and business accounts.
            </p>
          </div>

          {/* Scope Switcher */}
          <div className="inline-flex flex-wrap rounded-xl border border-stone-200 bg-stone-50 p-1 text-xs shadow-2xs">
            <button
              type="button"
              onClick={() => {
                setScope('personal');
                setLedgerPage(0);
              }}
              className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                scope === 'personal' ? 'bg-teal-700 text-white shadow-2xs' : 'text-stone-600 hover:bg-white hover:text-stone-900'
              }`}
            >
              Personal ({fmtInt(overview?.totals.personal || 0)})
            </button>
            <button
              type="button"
              onClick={() => {
                setScope('all');
                setLedgerPage(0);
              }}
              className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                scope === 'all' ? 'bg-teal-700 text-white shadow-2xs' : 'text-stone-600 hover:bg-white hover:text-stone-900'
              }`}
            >
              All ({fmtInt(overview?.totals.all || 0)})
            </button>
            {(overview?.totals.business_entities || []).map((be) => (
              <button
                key={be.name}
                type="button"
                onClick={() => {
                  setScope(be.name);
                  setLedgerPage(0);
                }}
                className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  scope === be.name ? 'bg-teal-700 text-white shadow-2xs' : 'text-stone-600 hover:bg-white hover:text-stone-900'
                }`}
              >
                Business: {be.name.replace('The Computer Network (TCN)', 'TCN')} ({fmtInt(be.count)})
              </button>
            ))}
          </div>
        </div>

        {/* Unified Ledger Search + Ask AI Chat Bar (matches Dashboard pattern) */}
        {hasData && (
          <form onSubmit={handleQuickSearchSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
                placeholder="Search payees, accounts, categories, tickers, memos, or ask AI about your finances..."
                className="w-full rounded-xl border border-stone-300 bg-stone-50/70 py-2 pr-4 pl-10 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none sm:text-sm"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-stone-800 sm:flex-none"
              >
                <Search className="h-3.5 w-3.5" />
                Search Ledger
              </button>
              <button
                type="button"
                onClick={() => handleAskFinanceChat()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100 sm:flex-none"
              >
                <Bot className="h-3.5 w-3.5 text-teal-700" />
                Ask AI Chat
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Empty State before first import */}
      {!overviewLoading && !hasData ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-10 text-center">
          <Landmark className="mx-auto h-10 w-10 text-stone-300" />
          <h2 className="mt-3 text-base font-semibold text-stone-900">No structured financial transactions indexed yet</h2>
          <p className="mx-auto mt-1 max-w-lg text-xs text-stone-500">
            Import your Quicken (.qif), Mint (.csv), Simplifi (.csv), or Charles Schwab (.csv) exports on the{' '}
            <Link to="/sources" className="font-medium text-teal-700 underline">Import</Link> page and this hub will populate automatically.
          </p>
        </div>
      ) : (
        <>
          {/* 2. SEGMENTED PILL TAB BAR (matches Health, Timeline & Domains) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-stone-200 bg-white p-1 text-xs font-medium shadow-2xs">
              {(
                [
                  ['overview', 'Overview & Accounts'],
                  ['spending', 'Spending & Cash Flow'],
                  ['investing', 'Investing & Dividends'],
                  ['ledger', 'Ledger Explorer'],
                ] as [FinanceTab, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`rounded-lg px-3.5 py-1.5 transition-colors ${
                    tab === key
                      ? 'bg-teal-700 text-white shadow-2xs'
                      : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 text-xs">
              <Link
                to="/timeline"
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 font-medium text-stone-600 hover:border-teal-300 hover:text-teal-800"
              >
                <CalendarRange className="h-3.5 w-3.5 text-teal-700" />
                Life Timeline
              </Link>
              <Link
                to="/sources"
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 font-medium text-stone-600 hover:border-teal-300 hover:text-teal-800"
              >
                Import Updates
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          {/* 3. CONTEXTUAL EXPANDABLE BANNER: IMPORTED FINANCIAL SOURCES */}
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
              {/* 5 Clickable KPI Cards (matches Health & Dashboard) */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <FinanceKpiCard
                  label="Transactions"
                  value={fmtInt(overview.kpis.tx_count)}
                  sub={
                    scope === 'all'
                      ? 'All personal & business'
                      : scope === 'personal'
                        ? 'Personal accounts'
                        : scope
                  }
                  icon={Layers}
                  onClick={() => setTab('ledger')}
                />
                <FinanceKpiCard
                  label="Archive Span"
                  value={spanLabel}
                  sub={`${overview.available_years.length} active years${gapYears.length ? ` · ${gapYears.length} yr gap` : ''}`}
                  icon={CalendarRange}
                  onClick={() => setTab('spending')}
                />
                <FinanceKpiCard
                  label="Distinct Accounts"
                  value={fmtInt(overview.kpis.account_count)}
                  sub={`Across ${overview.account_groups.length} account types`}
                  icon={Wallet}
                  onClick={() => accountsRef.current?.scrollIntoView({ behavior: 'smooth' })}
                />
                <FinanceKpiCard
                  label="Securities / Tickers"
                  value={fmtInt(overview.kpis.symbol_count)}
                  sub="Tracked in Investing & Dividends"
                  icon={TrendingUp}
                  onClick={() => setTab('investing')}
                />
                <FinanceKpiCard
                  label="Tax & Statement PDFs"
                  value={fmtInt(overview.kpis.tax_doc_count ?? (overview.tax_documents?.length || 0))}
                  sub="1099 Composites & Gain/Loss"
                  icon={FileText}
                  accent="emerald"
                  onClick={() => taxVaultRef.current?.scrollIntoView({ behavior: 'smooth' })}
                />
              </div>

              {/* Multi-Decade Interactive Recharts Timeline */}
              <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-stone-900">Financial Activity Across Years</h2>
                    <p className="text-xs text-stone-500">
                      Click any year bar to inspect totals and jump directly to Spending, Ledger, or your Life Timeline.
                    </p>
                  </div>
                  <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
                    {(
                      [
                        ['scope', 'Personal / Business'],
                        ['platform', 'By Platform'],
                        ['cashflow', 'Inflow vs. Outflow'],
                      ] as [OverviewChartMode, string][]
                    ).map(([mode, lbl]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setOverviewChartMode(mode)}
                        className={`rounded-md px-2.5 py-1 transition-colors ${
                          overviewChartMode === mode
                            ? 'bg-white text-stone-900 shadow-2xs'
                            : 'text-stone-500 hover:text-stone-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {overviewChartMode === 'scope' ? (
                      <BarChart
                        data={continuousYears}
                        onClick={(e) => {
                          const yr = Number(e?.activeLabel);
                          if (yr) setSelectedYear(yr);
                        }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                        <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={44} />
                        <Tooltip
                          contentStyle={{ borderRadius: 12, borderColor: '#dce2f3', fontSize: 12 }}
                          formatter={(val: unknown, name: unknown) => [fmtInt(Number(val || 0)), String(name)]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                        <Bar
                          dataKey="personal_count"
                          name="Personal"
                          stackId="a"
                          fill="#4054b2"
                          radius={[3, 3, 0, 0]}
                          className="cursor-pointer"
                        />
                        <Bar
                          dataKey="biz_count"
                          name="Business (TCN)"
                          stackId="a"
                          fill="#d97706"
                          radius={[3, 3, 0, 0]}
                          className="cursor-pointer"
                        />
                      </BarChart>
                    ) : overviewChartMode === 'platform' ? (
                      <BarChart
                        data={continuousYears}
                        onClick={(e) => {
                          const yr = Number(e?.activeLabel);
                          if (yr) setSelectedYear(yr);
                        }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                        <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={44} />
                        <Tooltip
                          contentStyle={{ borderRadius: 12, borderColor: '#dce2f3', fontSize: 12 }}
                          formatter={(val: unknown, name: unknown) => [fmtInt(Number(val || 0)), String(name)]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                        <Bar dataKey="quicken_count" name="Quicken" stackId="p" fill={PLATFORM_COLORS.quicken} className="cursor-pointer" />
                        <Bar dataKey="mint_count" name="Mint" stackId="p" fill={PLATFORM_COLORS.mint} className="cursor-pointer" />
                        <Bar dataKey="simplifi_count" name="Simplifi" stackId="p" fill={PLATFORM_COLORS.simplifi} className="cursor-pointer" />
                        <Bar dataKey="schwab_count" name="Charles Schwab" stackId="p" fill={PLATFORM_COLORS.schwab} className="cursor-pointer" />
                      </BarChart>
                    ) : (
                      <ComposedChart
                        data={continuousYears}
                        onClick={(e) => {
                          const yr = Number(e?.activeLabel);
                          if (yr) setSelectedYear(yr);
                        }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                        <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={52} tickFormatter={fmtCompactUsd} />
                        <Tooltip
                          contentStyle={{ borderRadius: 12, borderColor: '#dce2f3', fontSize: 12 }}
                          formatter={(val: unknown, name: unknown) => [fmtUsdShort(Number(val || 0)), String(name)]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                        <Bar dataKey="inflow" name="Inflow" fill="#059669" radius={[3, 3, 0, 0]} className="cursor-pointer" />
                        <Bar dataKey="outflow" name="Outflow" fill="#4f46e5" radius={[3, 3, 0, 0]} className="cursor-pointer" />
                        <Line type="monotone" dataKey="net" name="Net Cash Flow" stroke="#d97706" strokeWidth={2} dot={false} />
                      </ComposedChart>
                    )}
                  </ResponsiveContainer>
                </div>

                {activeYearRow && (
                  <div className="flex flex-col justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50/80 px-4 py-3 text-xs sm:flex-row sm:items-center">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="rounded-md bg-stone-900 px-2 py-0.5 font-mono text-xs font-semibold text-white">
                        {activeYearRow.year}
                      </span>
                      <span className="text-stone-700">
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
                      {activeYearRow.tx_count === 0 && (
                        <span className="text-amber-700">No financial records exported for this year</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      {activeYearRow.tx_count > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setSpendYear(String(activeYearRow.year));
                              setTab('spending');
                            }}
                            className="font-semibold text-teal-700 hover:underline"
                          >
                            {activeYearRow.year} Spending →
                          </button>
                          <button
                            type="button"
                            onClick={() => openLedgerWith({ year: String(activeYearRow.year) })}
                            className="font-medium text-stone-600 hover:text-stone-900 hover:underline"
                          >
                            Ledger →
                          </button>
                        </>
                      )}
                      <Link
                        to={`/timeline?date=${activeYearRow.year}-01-01`}
                        className="inline-flex items-center gap-1 font-medium text-stone-600 hover:text-teal-800"
                      >
                        <Calendar className="h-3 w-3" />
                        Timeline →
                      </Link>
                    </div>
                  </div>
                )}
              </section>

              {/* Platform Coverage Lifelines (DomainsPage-inspired) */}
              {(overview.platform_lifelines?.length || 0) > 0 && (
                <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-stone-900">Platform Coverage &amp; Source Lifelines</h2>
                      <p className="text-xs text-stone-500">
                        How your financial exports stitch together across {spanLabel}
                        {gapYears.length > 0
                          ? ` · Coverage gap: ${gapYears[0]}${gapYears.length > 1 ? `–${gapYears[gapYears.length - 1]}` : ''}`
                          : ''}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] text-stone-400">{spanLabel}</span>
                  </div>
                  {(() => {
                    const lifelines = overview.platform_lifelines || [];
                    const minY = Math.min(...lifelines.map((l) => l.min_year), 1990);
                    const maxY = Math.max(...lifelines.map((l) => l.max_year), minY + 1);
                    const span = Math.max(1, maxY - minY + 1);
                    return (
                      <div className="space-y-2.5">
                        {lifelines.map((pl) => {
                          const leftPct = ((pl.min_year - minY) / span) * 100;
                          const widthPct = Math.max(3, ((pl.max_year - pl.min_year + 1) / span) * 100);
                          const color = PLATFORM_COLORS[pl.platform.toLowerCase()] || '#4054b2';
                          return (
                            <div key={pl.platform} className="grid grid-cols-12 items-center gap-3 text-xs">
                              <div className="col-span-4 flex items-center justify-between gap-2 sm:col-span-3">
                                <span className="truncate font-semibold text-stone-800">
                                  {formatSourcePlatform(pl.platform)}
                                </span>
                                <span className="shrink-0 font-mono text-[11px] text-stone-500">
                                  {fmtInt(pl.tx_count)}
                                </span>
                              </div>
                              <div className="relative col-span-8 h-5 overflow-hidden rounded-full bg-stone-100 sm:col-span-9">
                                <div
                                  className="absolute top-0.5 bottom-0.5 flex items-center rounded-full px-2 text-[10px] font-medium text-white shadow-2xs"
                                  style={{
                                    left: `${leftPct}%`,
                                    width: `${Math.min(100 - leftPct, widthPct)}%`,
                                    backgroundColor: color,
                                  }}
                                  title={`${formatSourcePlatform(pl.platform)}: ${pl.min_date} to ${pl.max_date} (${fmtInt(pl.tx_count)} tx)`}
                                >
                                  <span className="truncate">
                                    {pl.min_year === pl.max_year ? pl.min_year : `${pl.min_year}–${pl.max_year}`}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </section>
              )}

              {/* Bottom 2-Column Row: Accounts by Type + Tax & Year-End Statements Vault */}
              <div className="grid gap-5 lg:grid-cols-12">
                {/* Accounts by Type */}
                <section
                  ref={accountsRef}
                  className={`rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs ${
                    taxDocsByYear.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'
                  }`}
                >
                  <div className="mb-3">
                    <h2 className="text-sm font-semibold text-stone-900">Accounts by Type</h2>
                    <p className="text-xs text-stone-500">
                      Click any category to expand accounts, then click an account to filter the Ledger directly.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {(() => {
                      const maxGroup = Math.max(...overview.account_groups.map((g) => g.tx_count), 1);
                      return overview.account_groups.map((g, idx) => {
                        const isOpen = expandedGroup === g.account_type;
                        return (
                          <div
                            key={g.account_type}
                            className="overflow-hidden rounded-xl border border-stone-200 bg-stone-50/70"
                          >
                            <button
                              type="button"
                              onClick={() => setExpandedGroup(isOpen ? '' : g.account_type)}
                              className="w-full space-y-1.5 px-3.5 py-2.5 text-left hover:bg-stone-100/70"
                            >
                              <div className="flex items-center justify-between text-xs">
                                <span className="flex items-center gap-1.5 font-semibold text-stone-800">
                                  {isOpen ? (
                                    <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
                                  )}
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
                                    type="button"
                                    onClick={() =>
                                      openLedgerWith({
                                        accountType: g.account_type,
                                        accountName: a.name,
                                      })
                                    }
                                    className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-700 hover:border-teal-600 hover:bg-teal-50/40 hover:text-teal-800"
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
                </section>

                {/* Tax & Year-End Statements Vault */}
                {taxDocsByYear.length > 0 && (
                  <section
                    ref={taxVaultRef}
                    className="flex flex-col rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs lg:col-span-5"
                  >
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <div>
                        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                          <FileText className="h-4 w-4 text-teal-700" />
                          Tax &amp; Year-End Statements
                        </h2>
                        <p className="text-xs text-stone-500">
                          {overview.tax_documents?.length || 0} indexed 1099s &amp; annual brokerage statements
                        </p>
                      </div>
                    </div>
                    <div className="max-h-[380px] space-y-3 overflow-y-auto pr-1">
                      {taxDocsByYear.map(([yr, docs]) => (
                        <div key={yr} className="space-y-1.5">
                          <div className="sticky top-0 bg-white py-0.5 text-[11px] font-semibold uppercase tracking-wide text-stone-400">
                            Tax Year {yr}
                          </div>
                          {docs.map((doc) => (
                            <div
                              key={doc.id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-stone-100 bg-stone-50/70 px-3 py-2 text-xs hover:border-teal-200 hover:bg-teal-50/30"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                    {doc.doc_kind}
                                  </span>
                                  <span className="text-[10px] text-stone-400">
                                    {formatSourcePlatform(doc.source_platform)}
                                  </span>
                                </div>
                                <div className="mt-0.5 truncate font-medium text-stone-800" title={doc.title}>
                                  {doc.title}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setInspectItemId(doc.id)}
                                  className="font-medium text-teal-700 hover:underline"
                                >
                                  Inspect
                                </button>
                                <button
                                  type="button"
                                  onClick={() => navigate(`/reader?item=${encodeURIComponent(doc.id)}`)}
                                  className="text-stone-500 hover:text-stone-900"
                                  title="Open in Reader"
                                >
                                  <BookOpen className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}

          {/* ===================================================== */}
          {/* TAB 2: SPENDING & CASH FLOW                           */}
          {/* ===================================================== */}
          {tab === 'spending' && (
            <div className="space-y-5">
              {/* Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-2xs">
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
                  <select
                    value={spendAcctType}
                    onChange={(e) => setSpendAcctType(e.target.value)}
                    className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-medium text-stone-800"
                  >
                    <option value="all">All Account Types</option>
                    {(overview?.account_groups || []).map((g) => (
                      <option key={g.account_type} value={g.account_type}>
                        {g.account_type}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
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
                {spendYear !== 'all' && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => openLedgerWith({ year: spendYear })}
                      className="font-medium text-teal-700 hover:underline"
                    >
                      Open {spendYear} Ledger →
                    </button>
                    <Link
                      to={`/timeline?date=${spendYear}-01-01`}
                      className="font-medium text-stone-500 hover:text-teal-800"
                    >
                      Timeline →
                    </Link>
                  </div>
                )}
              </div>

              {/* Blank TCN category hint when viewing All */}
              {scope === 'all' && (overview?.kpis.blank_category_count || 0) > 500 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900">
                  <span>
                    <strong>Note:</strong> Legacy 1990–1995 Quicken business (TCN) records have blank categories and roll into <em>Uncategorized</em>. Switch to <strong>Personal</strong> for cleaner living-expense breakdowns.
                  </span>
                  <button
                    type="button"
                    onClick={() => setScope('personal')}
                    className="rounded-lg bg-amber-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-800"
                  >
                    Switch to Personal
                  </button>
                </div>
              )}

              {/* 4 Summary Metric Cards: Income, Expenses, Net, Savings Rate */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="text-[11px] font-medium text-stone-500">Total Income</div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-emerald-700">
                    {fmtUsdShort(spending?.total_income || 0)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-stone-500">
                    Avg {fmtUsdShort(spending?.avg_monthly_income || 0)} / mo
                  </div>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="text-[11px] font-medium text-stone-500">Total Expenses</div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-stone-900">
                    {fmtUsdShort(spending?.total_expenses || 0)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-stone-500">
                    Avg {fmtUsdShort(spending?.avg_monthly_spend || 0)} / mo
                  </div>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="text-[11px] font-medium text-stone-500">Net Cash Flow</div>
                  <div
                    className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                      (spending?.net_income || 0) >= 0 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {fmtUsdShort(spending?.net_income || 0)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-stone-500">
                    {spendYear === 'all' ? 'Cumulative net' : `${spendYear} net`}
                  </div>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
                    <span>Savings Rate</span>
                    <PiggyBank className="h-3.5 w-3.5 text-teal-700" />
                  </div>
                  <div
                    className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                      (spending?.savings_rate ?? 0) >= 0 ? 'text-teal-700' : 'text-amber-700'
                    }`}
                  >
                    {spending?.savings_rate != null ? `${spending.savings_rate.toFixed(1)}%` : '—'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-stone-500">
                    (Income − Expenses) ÷ Income
                  </div>
                </div>
              </div>

              {/* Spending / Income Breakdown Donut (Recharts PieChart) */}
              <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-stone-900">
                      {donutMode === 'expenses' ? 'Spending Summary by Category' : 'Income Sources by Category'}{' '}
                      {spendYear === 'all' ? '(All Time)' : `(${spendYear})`}
                    </h2>
                    <p className="text-xs text-stone-500">
                      Click any slice or category card to inspect subcategories and open matching ledger rows.
                    </p>
                  </div>
                  <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => {
                        setDonutMode('expenses');
                        setSelectedCategory('');
                      }}
                      className={`rounded-md px-2.5 py-1 transition-colors ${
                        donutMode === 'expenses' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                      }`}
                    >
                      Expenses
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDonutMode('income');
                        setSelectedCategory('');
                      }}
                      className={`rounded-md px-2.5 py-1 transition-colors ${
                        donutMode === 'income' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                      }`}
                    >
                      Income Sources
                    </button>
                  </div>
                </div>

                {topCategoriesForDonut.length > 0 ? (
                  <>
                    <div className="grid grid-cols-1 items-center gap-5 md:grid-cols-12">
                      <div className="h-56 md:col-span-4">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={topCategoriesForDonut}
                              dataKey="amount"
                              nameKey="name"
                              cx="50%"
                              cy="50%"
                              innerRadius={56}
                              outerRadius={88}
                              paddingAngle={1.5}
                              onClick={(entry) => {
                                if (entry?.name) setSelectedCategory(String(entry.name));
                              }}
                              className="cursor-pointer focus:outline-none"
                            >
                              {topCategoriesForDonut.map((c, idx) => (
                                <Cell
                                  key={c.name}
                                  fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                                  stroke={activeCatObj?.name === c.name ? '#171f43' : '#ffffff'}
                                  strokeWidth={activeCatObj?.name === c.name ? 2.5 : 1}
                                />
                              ))}
                            </Pie>
                            <Tooltip
                              contentStyle={{ borderRadius: 12, borderColor: '#dce2f3', fontSize: 12 }}
                              formatter={(val: unknown) => [fmtUsd(Number(val || 0)), donutMode === 'expenses' ? 'Spent' : 'Income']}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 md:col-span-8">
                        {topCategoriesForDonut.map((c, idx) => {
                          const isSel = activeCatObj?.name === c.name;
                          const pct = ((c.amount / Math.max(donutTotal, 1)) * 100).toFixed(1);
                          return (
                            <button
                              key={c.name}
                              type="button"
                              onClick={() => setSelectedCategory(c.name)}
                              className={`rounded-xl border p-2.5 text-left transition-colors ${
                                isSel
                                  ? 'border-teal-600 bg-teal-50/50'
                                  : 'border-stone-100 hover:border-stone-200 hover:bg-stone-50'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span
                                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                                  />
                                  <span className="truncate font-medium text-stone-900">{c.name}</span>
                                </span>
                                <span className="shrink-0 font-mono text-[10px] text-stone-400">{pct}%</span>
                              </div>
                              <div className="mt-0.5 pl-4 font-mono tabular-nums text-stone-600">{fmtUsdShort(c.amount)}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {activeCatObj && (
                      <div className="space-y-2.5 rounded-xl border border-stone-200 bg-stone-50/80 p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-stone-900">
                            {activeCatObj.name} ({fmtInt(activeCatObj.tx_count)} transactions ·{' '}
                            {fmtUsd(activeCatObj.amount)})
                          </span>
                          {activeCatObj.name !== 'Everything Else' && (
                            <button
                              type="button"
                              onClick={() =>
                                openLedgerWith({
                                  category: activeCatObj.name,
                                  year: spendYear,
                                  flow: donutMode === 'expenses' ? 'spending' : 'income',
                                  hideTransfers: excludeTransfers,
                                })
                              }
                              className="font-semibold text-teal-700 hover:underline"
                            >
                              View {fmtInt(activeCatObj.tx_count)} transactions in Ledger →
                            </button>
                          )}
                        </div>
                        {activeCatObj.subcategories.length > 0 && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            {activeCatObj.subcategories.map((sub) => (
                              <button
                                key={sub.name}
                                type="button"
                                onClick={() =>
                                  openLedgerWith({
                                    category: sub.name,
                                    year: spendYear,
                                    flow: 'spending',
                                    hideTransfers: excludeTransfers,
                                  })
                                }
                                className="flex items-center justify-between rounded-lg border border-stone-200 bg-white px-3 py-2 text-left transition-colors hover:border-teal-400"
                              >
                                <span className="mr-2 truncate text-stone-700">{sub.name}</span>
                                <span className="font-mono font-medium text-stone-900">{fmtUsdShort(sub.amount)}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="py-6 text-center text-xs text-stone-500">No categories in this view.</p>
                )}
              </section>

              {/* Income vs. Expenses Recharts ComposedChart */}
              {spending && spending.cashflow.length > 0 && (
                <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-stone-900">
                        Income vs. Expenses ({spendYear === 'all' ? 'By Year' : `${spendYear} Monthly`})
                      </h2>
                      <p className="text-xs text-stone-500">
                        {spendYear === 'all'
                          ? 'Click any year bar to drill down into that year’s monthly cash flow.'
                          : 'Monthly inflow, outflow, and net cash flow.'}
                      </p>
                    </div>
                    <div className="font-mono text-xs text-stone-600">
                      Net:{' '}
                      <strong className={spending.net_income >= 0 ? 'text-emerald-700' : 'text-amber-700'}>
                        {fmtUsdShort(spending.net_income)}
                      </strong>
                    </div>
                  </div>

                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={spending.cashflow}
                        onClick={(e) => {
                          if (spendYear === 'all' && e?.activeLabel && /^\d{4}$/.test(String(e.activeLabel))) {
                            setSpendYear(String(e.activeLabel));
                          }
                        }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={52} tickFormatter={fmtCompactUsd} />
                        <Tooltip
                          contentStyle={{ borderRadius: 12, borderColor: '#dce2f3', fontSize: 12 }}
                          formatter={(val: unknown, name: unknown) => [fmtUsd(Number(val || 0)), String(name)]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                        <ReferenceLine y={0} stroke="#c0cbe5" />
                        <Bar
                          dataKey="income"
                          name="Income"
                          fill="#059669"
                          radius={[4, 4, 0, 0]}
                          className={spendYear === 'all' ? 'cursor-pointer' : ''}
                        />
                        <Bar
                          dataKey="expenses"
                          name="Expenses"
                          fill="#4f46e5"
                          radius={[4, 4, 0, 0]}
                          className={spendYear === 'all' ? 'cursor-pointer' : ''}
                        />
                        <Line
                          type="monotone"
                          dataKey="net"
                          name="Net Cash Flow"
                          stroke="#d97706"
                          strokeWidth={2}
                          strokeDasharray="4 3"
                          dot={{ r: 3, fill: '#ffffff', stroke: '#d97706', strokeWidth: 2 }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              )}

              {/* Category Trends Across Years (Longitudinal Recharts AreaChart) */}
              {spending && (spending.category_trends?.length || 0) > 1 && (spending.trend_categories?.length || 0) > 0 && (
                <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-stone-900">Category Spending Trends Across Years</h2>
                      <p className="text-xs text-stone-500">
                        Select a single category to isolate its multi-year trajectory and average line, or view top categories stacked.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setTrendFocusCat('all')}
                      className={`rounded-full border px-2.5 py-0.5 font-medium transition-colors ${
                        trendFocusCat === 'all'
                          ? 'border-teal-700 bg-teal-700 text-white'
                          : 'border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100'
                      }`}
                    >
                      All Top Categories
                    </button>
                    {(spending.trend_categories || []).map((cat, idx) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setTrendFocusCat(trendFocusCat === cat ? 'all' : cat)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium transition-colors ${
                          trendFocusCat === cat
                            ? 'border-stone-900 bg-stone-900 text-white'
                            : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                        />
                        {cat}
                      </button>
                    ))}
                  </div>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={spending.category_trends}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                        <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={52} tickFormatter={fmtCompactUsd} />
                        <Tooltip
                          contentStyle={{ borderRadius: 12, borderColor: '#dce2f3', fontSize: 12 }}
                          formatter={(val: unknown, name: unknown) => [fmtUsdShort(Number(val || 0)), String(name)]}
                        />
                        {trendFocusCat === 'all' ? (
                          (spending.trend_categories || []).map((cat, idx) => (
                            <Area
                              key={cat}
                              type="monotone"
                              dataKey={cat}
                              stackId="1"
                              stroke={CHART_PALETTE[idx % CHART_PALETTE.length]}
                              fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                              fillOpacity={0.35}
                            />
                          ))
                        ) : (
                          <>
                            {trendFocusAvg != null && (
                              <ReferenceLine
                                y={trendFocusAvg}
                                stroke="#626f91"
                                strokeDasharray="4 4"
                                label={{
                                  value: `Avg ${fmtUsdShort(trendFocusAvg)}/yr`,
                                  position: 'insideTopRight',
                                  fontSize: 11,
                                  fill: '#4b5574',
                                }}
                              />
                            )}
                            <Area
                              type="monotone"
                              dataKey={trendFocusCat}
                              stroke="#4054b2"
                              strokeWidth={2.2}
                              fill="#4054b2"
                              fillOpacity={0.2}
                            />
                          </>
                        )}
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              )}

              {/* Bottom 2-Column Row: Top Merchants (fixed!) + Recurring Bills & Subscriptions */}
              <div className="grid gap-5 lg:grid-cols-2">
                {/* Top Merchants */}
                <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-stone-900">Top Merchants &amp; Places</h2>
                      <p className="text-xs text-stone-500">
                        Case-normalized payees · click to filter the Ledger{spendYear !== 'all' ? ` (${spendYear})` : ''}.
                      </p>
                    </div>
                    <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setMerchantSort('spend')}
                        className={`rounded-md px-2.5 py-1 font-medium ${
                          merchantSort === 'spend' ? 'bg-teal-700 text-white' : 'text-stone-600'
                        }`}
                      >
                        Most Spent
                      </button>
                      <button
                        type="button"
                        onClick={() => setMerchantSort('visits')}
                        className={`rounded-md px-2.5 py-1 font-medium ${
                          merchantSort === 'visits' ? 'bg-teal-700 text-white' : 'text-stone-600'
                        }`}
                      >
                        Most Visited
                      </button>
                    </div>
                  </div>
                  <div className="divide-y divide-stone-100 text-xs">
                    {displayedMerchants.slice(0, 15).map((m, i) => (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() =>
                          openLedgerWith({
                            q: m.name,
                            year: spendYear,
                            flow: 'spending',
                            hideTransfers: excludeTransfers,
                          })
                        }
                        className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-stone-50"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="w-5 font-mono text-stone-400">{i + 1}.</span>
                          <span className="truncate font-medium text-stone-900">{m.name}</span>
                          <span className="hidden truncate text-[11px] text-stone-400 sm:inline">{m.category}</span>
                        </div>
                        <div className="flex items-center gap-3 whitespace-nowrap font-mono tabular-nums">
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
                </section>

                {/* Recurring Bills & Subscriptions */}
                <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                  <div>
                    <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                      <Repeat className="h-4 w-4 text-teal-700" />
                      Recurring Bills &amp; Subscriptions
                    </h2>
                    <p className="text-xs text-stone-500">
                      {spendYear === 'all'
                        ? 'Payees recurring across 6+ months in recent years'
                        : `Payees appearing in 4+ months of ${spendYear}`}
                    </p>
                  </div>
                  {(spending?.recurring?.length || 0) === 0 ? (
                    <p className="py-8 text-center text-xs text-stone-400">
                      No recurring bills detected for this window.
                    </p>
                  ) : (
                    <div className="divide-y divide-stone-100 text-xs">
                      {(spending?.recurring || []).slice(0, 15).map((r) => (
                        <button
                          key={r.name}
                          type="button"
                          onClick={() =>
                            openLedgerWith({
                              q: r.name,
                              year: spendYear,
                              flow: 'spending',
                              hideTransfers: excludeTransfers,
                            })
                          }
                          className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-stone-50"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-stone-900">{r.name}</div>
                            <div className="text-[11px] text-stone-400">
                              {r.category} · {r.months_count} mos ({r.first_date.slice(0, 7)} – {r.last_date.slice(0, 7)})
                            </div>
                          </div>
                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <div className="font-semibold text-stone-900">{fmtUsd(r.avg_amount)}/tx</div>
                            <div className="text-[11px] text-stone-500">{fmtUsdShort(r.total_spend)} total</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Notable / Largest Purchases */}
              {(spending?.largest_expenses?.length || 0) > 0 && (
                <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                  <div>
                    <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                      <Sparkles className="h-4 w-4 text-amber-500" />
                      Notable &amp; Largest Purchases {spendYear === 'all' ? '(All Time)' : `(${spendYear})`}
                    </h2>
                    <p className="text-xs text-stone-500">
                      Jump to the day on your Life Timeline to see photos, trips, and messages around major milestones.
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[620px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-stone-200 text-stone-500">
                          <th className="py-2 pr-3 font-medium">Date</th>
                          <th className="py-2 pr-3 font-medium">Payee</th>
                          <th className="py-2 pr-3 font-medium">Category</th>
                          <th className="py-2 pr-3 font-medium">Account</th>
                          <th className="py-2 pr-3 text-right font-medium">Amount</th>
                          <th className="py-2 text-right font-medium">Context</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {(spending?.largest_expenses || []).map((tx) => (
                          <tr key={tx.id} className="hover:bg-stone-50">
                            <td className="py-2 pr-3 whitespace-nowrap font-mono text-stone-600">{tx.tx_date}</td>
                            <td className="py-2 pr-3 font-medium text-stone-900">{tx.payee}</td>
                            <td className="py-2 pr-3 text-stone-500">{tx.category}</td>
                            <td className="py-2 pr-3 text-stone-600">{tx.account_name}</td>
                            <td className="py-2 pr-3 text-right font-mono font-semibold tabular-nums text-stone-900">
                              {fmtUsd(tx.amount)}
                            </td>
                            <td className="py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2.5">
                                <Link
                                  to={`/timeline?date=${encodeURIComponent(tx.tx_date)}`}
                                  className="font-medium text-stone-600 hover:text-teal-800 hover:underline"
                                >
                                  Day →
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => setInspectItemId(tx.item_id)}
                                  className="font-medium text-teal-700 hover:underline"
                                >
                                  Inspect
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>
          )}

          {/* ===================================================== */}
          {/* TAB 3: INVESTING & DIVIDENDS                          */}
          {/* ===================================================== */}
          {tab === 'investing' && (
            <div className="space-y-5">
              {/* 4 Investing KPI Cards */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="text-[11px] font-medium text-stone-500">Total Securities Traded</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
                    {fmtInt(investing?.total_securities || 0)}
                  </div>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="text-[11px] font-medium text-stone-500">Individual Companies</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-teal-700">
                    {fmtInt(investing?.company_count || 0)}
                  </div>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="text-[11px] font-medium text-stone-500">ETFs &amp; Index Funds</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
                    {fmtInt(investing?.etf_count || 0)}
                  </div>
                </div>
                <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-4 shadow-2xs">
                  <div className="flex items-center justify-between text-[11px] font-medium text-emerald-900">
                    <span>Total Dividends &amp; Interest</span>
                    <Coins className="h-3.5 w-3.5 text-emerald-700" />
                  </div>
                  <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-800">
                    {fmtUsdShort(investing?.total_dividends || 0)}
                  </div>
                </div>
              </div>

              {/* 2-Column Recharts Row: Dividend Growth + Annual Buy/Sell Activity */}
              {((investing?.dividends_yearly?.length || 0) > 0 || (investing?.activity_yearly?.length || 0) > 0) && (
                <div className="grid gap-5 lg:grid-cols-2">
                  {/* Dividend Income Over Time */}
                  <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                    <div>
                      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                        <Coins className="h-4 w-4 text-emerald-600" />
                        Annual Dividend &amp; Interest Income
                      </h2>
                      <p className="text-xs text-stone-500">
                        Passive income growth across tracked brokerage &amp; retirement accounts
                      </p>
                    </div>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={investing?.dividends_yearly || []}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                          <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={48} tickFormatter={fmtCompactUsd} />
                          <Tooltip
                            contentStyle={{ borderRadius: 12, borderColor: '#dce2f3', fontSize: 12 }}
                            formatter={(val: unknown) => [fmtUsd(Number(val || 0)), 'Dividends']}
                          />
                          {avgAnnualDividend != null && (
                            <ReferenceLine
                              y={avgAnnualDividend}
                              stroke="#626f91"
                              strokeDasharray="4 4"
                              label={{
                                value: `Avg ${fmtUsdShort(avgAnnualDividend)}`,
                                position: 'insideTopLeft',
                                fontSize: 11,
                                fill: '#4b5574',
                              }}
                            />
                          )}
                          <Bar dataKey="total" name="Dividends" fill="#059669" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    {(investing?.top_dividend_payers?.length || 0) > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(investing?.top_dividend_payers || []).map((p) => (
                          <button
                            key={p.symbol + p.name}
                            type="button"
                            onClick={() => setStockSearch(p.symbol !== '—' ? p.symbol : p.name)}
                            className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50/60 px-2.5 py-0.5 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                          >
                            <span className="font-mono font-semibold">{p.symbol !== '—' ? p.symbol : p.name}</span>
                            <span className="font-mono text-emerald-700">{fmtUsdShort(p.div_total)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Annual Buy vs Sell Volume */}
                  <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                    <div>
                      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                        <TrendingUp className="h-4 w-4 text-teal-700" />
                        Trading Activity by Year (Buys vs. Sells)
                      </h2>
                      <p className="text-xs text-stone-500">
                        Total dollar volume bought and sold per year
                      </p>
                    </div>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={investing?.activity_yearly || []}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                          <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={52} tickFormatter={fmtCompactUsd} />
                          <Tooltip
                            contentStyle={{ borderRadius: 12, borderColor: '#dce2f3', fontSize: 12 }}
                            formatter={(val: unknown, name: unknown) => [fmtUsdShort(Number(val || 0)), String(name)]}
                          />
                          <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                          <Bar dataKey="buy_total" name="Buys" fill="#4054b2" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="sell_total" name="Sells" fill="#d97706" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </section>
                </div>
              )}

              {/* Securities Table */}
              <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
                      <TrendingUp className="h-4 w-4 text-teal-700" />
                      Companies &amp; Funds Invested In
                    </h2>
                    <p className="text-xs text-stone-500">
                      Click Trades on any row to view exact buy/sell dates, share counts, prices, and source files.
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
                        className="w-44 rounded-lg border border-stone-200 bg-stone-50 py-1.5 pr-7 pl-8 text-stone-800 placeholder:text-stone-400"
                      />
                      {stockSearch && (
                        <button
                          type="button"
                          onClick={() => setStockSearch('')}
                          className="absolute top-2 right-2 text-stone-400 hover:text-stone-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {(investing?.accounts_list?.length || 0) > 1 && (
                      <select
                        value={stockAccount}
                        onChange={(e) => setStockAccount(e.target.value)}
                        className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-stone-800"
                      >
                        <option value="">All Accounts</option>
                        {(investing?.accounts_list || []).map((a) => (
                          <option key={a} value={a}>
                            {a}
                          </option>
                        ))}
                      </select>
                    )}
                    <select
                      value={stockYear}
                      onChange={(e) => setStockYear(e.target.value)}
                      className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-stone-800"
                    >
                      <option value="all">All Years</option>
                      {(investing?.available_years || []).map((y) => (
                        <option key={y} value={String(y)}>
                          {y}
                        </option>
                      ))}
                    </select>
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
                          type="button"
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
                  <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 text-stone-500">
                        <th className="py-2 pr-3 font-medium">Ticker</th>
                        <th className="py-2 pr-3 font-medium">Company / Security</th>
                        <th className="py-2 pr-3 font-medium">
                          <button
                            type="button"
                            onClick={() => setStockSort('recent')}
                            className={`inline-flex items-center gap-1 hover:text-stone-900 ${stockSort === 'recent' ? 'font-semibold text-teal-800' : ''}`}
                          >
                            Active Window <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th className="py-2 pr-3 font-medium">
                          <button
                            type="button"
                            onClick={() => setStockSort('buys')}
                            className={`inline-flex items-center gap-1 hover:text-stone-900 ${stockSort === 'buys' ? 'font-semibold text-teal-800' : ''}`}
                          >
                            Buys <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th className="py-2 pr-3 font-medium">
                          <button
                            type="button"
                            onClick={() => setStockSort('sells')}
                            className={`inline-flex items-center gap-1 hover:text-stone-900 ${stockSort === 'sells' ? 'font-semibold text-teal-800' : ''}`}
                          >
                            Sells <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th className="py-2 pr-3 font-medium">
                          <button
                            type="button"
                            onClick={() => setStockSort('dividends')}
                            className={`inline-flex items-center gap-1 hover:text-stone-900 ${stockSort === 'dividends' ? 'font-semibold text-teal-800' : ''}`}
                          >
                            Dividends <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th className="py-2 text-right font-medium">Trade Log</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {sortedSecurities.map((s) => (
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
                          <td className="py-2.5 pr-3 font-mono text-emerald-700">
                            {s.div_count > 0 ? `${s.div_count} (${fmtUsdShort(s.div_total)})` : '—'}
                          </td>
                          <td className="py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => setActiveSecurity(s)}
                              className="rounded-md border border-stone-200 bg-white px-2.5 py-1 font-medium text-stone-700 hover:border-teal-600 hover:text-teal-800"
                            >
                              Trades ({s.trade_count ?? s.trades.length})
                            </button>
                          </td>
                        </tr>
                      ))}
                      {sortedSecurities.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-stone-400">
                            No investment transactions match your current filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* ===================================================== */}
          {/* TAB 4: LEDGER EXPLORER                                */}
          {/* ===================================================== */}
          {tab === 'ledger' && (
            <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
              {/* Top Controls */}
              <div className="flex flex-col gap-3 border-b border-stone-200 pb-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                        type="button"
                        onClick={() => {
                          setLedgerFlow(k);
                          setLedgerPage(0);
                        }}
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
                        onChange={(e) => {
                          setLedgerSearch(e.target.value);
                          setLedgerPage(0);
                        }}
                        placeholder="Search payee, memo, ticker..."
                        className="w-52 rounded-lg border border-stone-200 bg-stone-50 py-1.5 pr-7 pl-8 text-stone-800 placeholder:text-stone-400"
                      />
                      {ledgerSearch && (
                        <button
                          type="button"
                          onClick={() => {
                            setLedgerSearch('');
                            setLedgerPage(0);
                          }}
                          className="absolute top-2 right-2 text-stone-400 hover:text-stone-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <select
                      value={ledgerYear}
                      onChange={(e) => {
                        setLedgerYear(e.target.value);
                        if (e.target.value !== 'all') {
                          setLedgerDateFrom('');
                          setLedgerDateTo('');
                        }
                        setLedgerPage(0);
                      }}
                      className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-stone-800"
                    >
                      <option value="all">All Years</option>
                      {[...(overview?.available_years || [])].reverse().map((y) => (
                        <option key={y} value={String(y)}>
                          {y}
                        </option>
                      ))}
                    </select>

                    <select
                      value={ledgerCategory}
                      onChange={(e) => {
                        setLedgerCategory(e.target.value);
                        setLedgerPage(0);
                      }}
                      className="max-w-[170px] rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-stone-800"
                    >
                      <option value="">All Categories</option>
                      {(ledger?.available_categories || []).map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>

                    <select
                      value={ledgerAcctType}
                      onChange={(e) => {
                        setLedgerAcctType(e.target.value);
                        setLedgerPage(0);
                      }}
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

                    <select
                      value={ledgerSort}
                      onChange={(e) => {
                        setLedgerSort(e.target.value);
                        setLedgerPage(0);
                      }}
                      className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-stone-800"
                    >
                      <option value="date_desc">Sort: Newest</option>
                      <option value="date_asc">Sort: Oldest</option>
                      <option value="amount_asc">Sort: Largest Expense</option>
                      <option value="amount_desc">Sort: Largest Income</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => {
                        setLedgerHideTransfers((v) => !v);
                        setLedgerPage(0);
                      }}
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

                {/* Active Filter Chips + Matching Summary Totals */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ledgerAccountName && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 font-medium text-teal-800 ring-1 ring-teal-200">
                        Account: {ledgerAccountName}
                        <button type="button" onClick={() => setLedgerAccountName('')}>
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )}
                    {ledgerCategory && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 font-medium text-teal-800 ring-1 ring-teal-200">
                        Category: {ledgerCategory}
                        <button type="button" onClick={() => setLedgerCategory('')}>
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )}
                    {(ledgerDateFrom || ledgerDateTo) && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 font-mono font-medium text-teal-800 ring-1 ring-teal-200">
                        Date: {ledgerDateFrom === ledgerDateTo ? ledgerDateFrom : `${ledgerDateFrom || '…'} → ${ledgerDateTo || '…'}`}
                        <button
                          type="button"
                          onClick={() => {
                            setLedgerDateFrom('');
                            setLedgerDateTo('');
                          }}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )}
                    {hasActiveLedgerFilters && (
                      <button
                        type="button"
                        onClick={() =>
                          openLedgerWith({
                            q: '',
                            year: 'all',
                            category: '',
                            accountName: '',
                            accountType: 'all',
                            flow: 'all',
                            date: '',
                          })
                        }
                        className="text-[11px] font-medium text-stone-500 hover:text-stone-900 hover:underline"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  {ledger?.summary && (
                    <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-stone-600">
                      <span>
                        <strong className="text-stone-900">{fmtInt(ledger.total)}</strong> matching
                      </span>
                      <span className="text-emerald-700">+{fmtUsdShort(ledger.summary.total_inflow)}</span>
                      <span className="text-stone-800">-{fmtUsdShort(ledger.summary.total_outflow)}</span>
                      <span
                        className={
                          ledger.summary.net >= 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-700'
                        }
                      >
                        Net {fmtUsdShort(ledger.summary.net)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Month-Grouped Table */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 text-stone-500">
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Account</th>
                      <th className="py-2 pr-3 font-medium">Payee / Description</th>
                      <th className="py-2 pr-3 font-medium">Category</th>
                      <th className="py-2 pr-3 text-right font-medium">Amount</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {(() => {
                      const rows = ledger?.items || [];
                      const rendered: ReactNode[] = [];
                      const groupByMonth = ledgerSort === 'date_desc' || ledgerSort === 'date_asc';
                      let lastMonth = '';
                      for (const r of rows) {
                        if (groupByMonth) {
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
                            <td className="py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <Link
                                  to={`/timeline?date=${encodeURIComponent(r.tx_date)}`}
                                  className="text-stone-500 hover:text-teal-800 hover:underline"
                                  title={`Open ${r.tx_date} on Timeline`}
                                >
                                  Day →
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => setInspectItemId(String(r.item_id))}
                                  className="rounded-md border border-stone-200 bg-white px-2 py-0.5 text-stone-600 hover:border-teal-600 hover:text-teal-800"
                                >
                                  Inspect
                                </button>
                              </div>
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
                      type="button"
                      disabled={ledgerPage === 0}
                      onClick={() => setLedgerPage((p) => Math.max(0, p - 1))}
                      className="rounded-md border border-stone-200 px-3 py-1 disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={(ledgerPage + 1) * 100 >= ledger.total}
                      onClick={() => setLedgerPage((p) => p + 1)}
                      className="rounded-md border border-stone-200 px-3 py-1 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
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
                type="button"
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
                  type="button"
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
                type="button"
                onClick={() => setFilterModalOpen(false)}
                className="rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-stone-700"
              >
                Cancel
              </button>
              <button
                type="button"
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
                <div className="text-xs text-stone-500">Investing &amp; Dividends · Trade Log</div>
                <h3 className="mt-0.5 text-sm font-semibold text-stone-900">
                  {activeSecurity.symbol} — {activeSecurity.name}
                </h3>
              </div>
              <button
                type="button"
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
              {(activeSecurity.trade_count ?? 0) > activeSecurity.trades.length && (
                <div className="flex items-center justify-between rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-[11px] text-stone-600">
                  <span>
                    Showing latest {activeSecurity.trades.length} of {fmtInt(activeSecurity.trade_count!)} trades
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const q = activeSecurity.symbol !== '—' ? activeSecurity.symbol : activeSecurity.name;
                      setActiveSecurity(null);
                      openLedgerWith({ q, hideTransfers: true });
                    }}
                    className="font-semibold text-teal-700 hover:underline"
                  >
                    View all in Ledger →
                  </button>
                </div>
              )}
              <div className="space-y-2">
                {activeSecurity.trades.map((t) => (
                  <div
                    key={t.id}
                    className="space-y-1 rounded-xl border border-stone-200 bg-stone-50/70 p-3"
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
                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSecurity(null);
                          setInspectItemId(String(t.item_id));
                        }}
                        className="font-medium text-teal-700 hover:underline"
                      >
                        Inspect source file →
                      </button>
                      <Link
                        to={`/timeline?date=${encodeURIComponent(t.date)}`}
                        className="font-medium text-stone-500 hover:text-teal-800"
                      >
                        Day on Timeline →
                      </Link>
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

function FinanceKpiCard({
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
  accent?: 'emerald';
  onClick?: () => void;
}) {
  const iconCls = accent === 'emerald' ? 'bg-emerald-50 text-emerald-700' : 'bg-teal-50 text-teal-700';
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 text-left shadow-2xs transition-all hover:border-teal-300 hover:shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-stone-500">{label}</span>
        <span className={`rounded-lg p-1.5 ${iconCls}`}>
          <Icon className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="mt-2 truncate text-lg font-semibold tracking-tight tabular-nums text-stone-900">{value}</div>
      <div className="mt-0.5 truncate text-[11px] text-stone-500">{sub}</div>
    </button>
  );
}
