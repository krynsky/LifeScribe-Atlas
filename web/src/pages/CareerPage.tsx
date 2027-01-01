import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Award,
  BadgeCheck,
  Bot,
  Briefcase,
  Building2,
  CalendarRange,
  Camera,
  CreditCard,
  Eye,
  EyeOff,
  FolderSync,
  GraduationCap,
  Handshake,
  Landmark,
  MapPin,
  Newspaper,
  Pencil,
  Presentation,
  Quote,
  Search,
  Sparkles,
  Tag,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  api,
  type CareerCompanyChapter,
  type CareerEarningYear,
} from '../api/client';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { formatSourcePlatform } from '../lib/labels';
import { itemThumbnailUrl } from '../lib/mediaUrls';

type CareerTab = 'overview' | 'roles' | 'compensation' | 'ventures' | 'artifacts';
const VALID_TABS = new Set<CareerTab>(['overview', 'roles', 'compensation', 'ventures', 'artifacts']);

const LIFELINE_PALETTE = [
  '#0f766e', // teal-700
  '#4054b2', // atlas cobalt
  '#d97706', // amber-600
  '#7c3aed', // violet-600
  '#0284c7', // sky-600
  '#059669', // emerald-600
  '#db2777', // pink-600
  '#ea580c', // orange-600
  '#2563eb', // blue-600
  '#4f46e5', // indigo-600
];

function fmtUsd(n: number | null | undefined, hidden = false): string {
  if (n == null) return '—';
  if (hidden) return '••••••';
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function fmtCompactUsd(n: number | null | undefined, hidden = false): string {
  if (n == null) return '—';
  if (hidden) return '••••';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `$${Math.round(abs / 1_000)}k`;
  if (abs >= 1_000) return `$${(abs / 1_000).toFixed(1)}k`;
  return `$${Math.round(abs)}`;
}

function employmentBadge(empType: string, isCurrent: boolean): { label: string; cls: string } {
  if (empType === 'founder') {
    return {
      label: isCurrent ? 'Founder · Current' : 'Founder / Owner',
      cls: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
    };
  }
  if (empType === 'partner') {
    return {
      label: isCurrent ? 'Partner · Current' : 'Partner / Owner',
      cls: 'bg-violet-50 text-violet-800 ring-1 ring-violet-200',
    };
  }
  if (empType === 'advisor') {
    return { label: 'Advisor', cls: 'bg-sky-50 text-sky-800 ring-1 ring-sky-200' };
  }
  if (empType === 'freelance') {
    return { label: 'Consultant', cls: 'bg-stone-100 text-stone-700 ring-1 ring-stone-200' };
  }
  return {
    label: isCurrent ? 'W-2 · Current' : 'W-2 Role',
    cls: isCurrent
      ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200'
      : 'bg-stone-100 text-stone-700 ring-1 ring-stone-200',
  };
}

export function CareerPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = VALID_TABS.has(searchParams.get('tab') as CareerTab)
    ? (searchParams.get('tab') as CareerTab)
    : 'overview';
  const initialScope = searchParams.get('scope') || 'all';

  const [tab, setTab] = useState<CareerTab>(initialTab);
  const [scope, setScope] = useState<string>(initialScope);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [hideAmounts, setHideAmounts] = useState<boolean>(false);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [activeCompany, setActiveCompany] = useState<CareerCompanyChapter | null>(null);
  const [editingCompany, setEditingCompany] = useState<CareerCompanyChapter | null>(null);
  const [editForm, setEditForm] = useState({
    employment_type: '',
    equity_pct: '',
    entity_type: '',
    finance_business_entity: '',
    notes: '',
  });

  useEffect(() => {
    const next = new URLSearchParams();
    if (tab !== 'overview') next.set('tab', tab);
    if (scope !== 'all') next.set('scope', scope);
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [tab, scope, searchParams, setSearchParams]);

  const { data: facets } = useQuery({
    queryKey: ['item-facets'],
    queryFn: () => api.getFacets(),
    staleTime: 60000,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['career-overview', scope],
    queryFn: () => api.getCareerOverview(scope),
  });

  const saveLinkMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.updateCareerCompanyLink>[0]) =>
      api.updateCareerCompanyLink(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['career-overview'] });
      setEditingCompany(null);
    },
  });

  const filteredCompanies = useMemo(() => {
    const list = data?.companies || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => {
      const hay = [
        c.company,
        c.location,
        c.entity_type,
        c.finance_business_entity,
        c.notes,
        ...c.roles.map((r) => `${r.title} ${r.description}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data, searchQuery]);

  const lifelineCompanies = useMemo(
    () =>
      filteredCompanies
        .filter((c) => c.start_year != null)
        .slice()
        .sort((a, b) => (a.start_year || 0) - (b.start_year || 0)),
    [filteredCompanies],
  );

  const earningsChartData = useMemo(() => {
    return (data?.earnings_yearly || []).map((e) => ({
      ...e,
      employerLabel: e.employers.length ? e.employers.join(' / ') : '—',
    }));
  }, [data]);

  const kpis = data?.kpis;
  const spanLabel =
    kpis?.min_year && kpis?.max_year
      ? `${kpis.min_year}–${kpis.max_year} (${kpis.career_span_years} yrs)`
      : 'No career dates indexed yet';

  const hasData =
    (data?.all_companies_count || 0) > 0 ||
    (data?.earnings_yearly?.length || 0) > 0 ||
    (data?.business_cards?.length || 0) > 0;

  const openEditCompany = (co: CareerCompanyChapter) => {
    setEditingCompany(co);
    setEditForm({
      employment_type: co.employment_type || '',
      equity_pct: co.equity_pct || '',
      entity_type: co.entity_type || '',
      finance_business_entity: co.finance_business_entity || '',
      notes: co.notes || '',
    });
  };

  const handleAskCareerChat = () => {
    const q =
      searchQuery.trim() ||
      'Summarize my career progression, salary growth, and key roles across my archive';
    const params = new URLSearchParams({ q, domain: 'Career', from: 'career' });
    navigate(`/chat?${params.toString()}`);
  };

  return (
    <div className="space-y-5">
      {/* 1. HERO HEADER + SCOPE SWITCHER + PRIVACY + SEARCH / ASK AI (Finance & Health Hub Parity) */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-stone-900">Career</h1>
              <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200/80">
                Archive Span: {spanLabel}
              </span>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Multi-decade career chronicle across LinkedIn, Resume, SSA earnings &amp; tax records, Partner/Owner business financials, scanned business cards, and work media.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Privacy Blur Toggle */}
            <button
              type="button"
              onClick={() => setHideAmounts((v) => !v)}
              title={hideAmounts ? 'Show dollar amounts' : 'Hide dollar amounts'}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
            >
              {hideAmounts ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {hideAmounts ? 'Show $' : 'Hide $'}
            </button>

            {/* Scope Switcher (matches Finance Hub) */}
            <div className="inline-flex flex-wrap rounded-xl border border-stone-200 bg-stone-50 p-1 text-xs shadow-2xs">
              {[
                { key: 'all', label: `All Career (${kpis?.total_companies ?? 0})` },
                { key: 'employee', label: `W-2 Roles (${kpis?.employee_companies ?? 0})` },
                { key: 'partner', label: `Partner / Owner (${kpis?.partner_companies ?? 0})` },
              ].map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setScope(s.key)}
                  className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                    scope === s.key
                      ? 'bg-teal-700 text-white shadow-2xs'
                      : 'text-stone-600 hover:bg-white hover:text-stone-900'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Unified Search + Ask AI Chat Bar */}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter companies, titles, locations, skills, or career notes..."
              className="w-full rounded-xl border border-stone-300 bg-stone-50/70 py-2 pr-8 pl-10 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none sm:text-sm"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-stone-400 hover:text-stone-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={handleAskCareerChat}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100"
          >
            <Bot className="h-3.5 w-3.5 text-teal-700" />
            Ask AI Chat
          </button>
        </div>
      </section>

      {/* 2. SEGMENTED PILL TAB BAR (matches Finance, Health & Domains) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-stone-200 bg-white p-1 text-xs font-medium shadow-2xs">
          {[
            { id: 'overview' as CareerTab, label: 'Overview', icon: Sparkles },
            { id: 'roles' as CareerTab, label: `Role History (${filteredCompanies.length})`, icon: Briefcase },
            { id: 'compensation' as CareerTab, label: `Compensation & Tax (${data?.earnings_yearly.length ?? 0} yrs)`, icon: TrendingUp },
            { id: 'ventures' as CareerTab, label: `Ventures & Partnerships (${data?.partner_ventures.length ?? 0})`, icon: Handshake },
            { id: 'artifacts' as CareerTab, label: `Business Cards & Media (${(data?.business_cards.length ?? 0) + (data?.work_photos.length ?? 0)})`, icon: CreditCard },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
                tab === id
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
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

      {/* Loading / Empty State */}
      {isLoading ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center text-sm text-stone-500">
          Loading career archive…
        </div>
      ) : !hasData ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-10 text-center space-y-3">
          <Briefcase className="mx-auto h-10 w-10 text-stone-300" />
          <h2 className="text-base font-semibold text-stone-900">No Career Sources Indexed Yet</h2>
          <p className="mx-auto max-w-lg text-xs text-stone-500">
            Add your LinkedIn Data Export ZIP, SSA Earnings Record (.xlsx), Resume (.docx), Business Cards folder, or Tax Returns folder in Import to populate your Career Hub automatically.
          </p>
          <Link
            to="/sources"
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <FolderSync className="h-4 w-4" />
            Go to Import
          </Link>
        </div>
      ) : (
        <>
          {/* 2. KPI STRIP */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">Companies &amp; Ventures</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-stone-900">{kpis?.company_count ?? 0}</div>
              <div className="mt-0.5 text-xs text-stone-500">
                {kpis?.partner_companies ?? 0} Partner/Founder · {kpis?.employee_companies ?? 0} W-2
              </div>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">Peak Annual Earnings</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-teal-800">
                {fmtUsd(kpis?.peak_earnings, hideAmounts)}
              </div>
              <div className="mt-0.5 text-xs text-stone-500">
                {kpis?.peak_earnings_year ? `Year ${kpis.peak_earnings_year} (SSA Medicare)` : 'Import SSA / Tax'}
              </div>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">Latest Earnings Year</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-stone-900">
                {fmtUsd(kpis?.latest_earnings, hideAmounts)}
              </div>
              <div className="mt-0.5 text-xs text-stone-500">
                {kpis?.latest_earnings_year ? `Tax Year ${kpis.latest_earnings_year}` : '—'}
              </div>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">Cumulative SSA Earnings</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-stone-900">
                {fmtCompactUsd(kpis?.cumulative_earnings, hideAmounts)}
              </div>
              <div className="mt-0.5 text-xs text-stone-500">
                Across {kpis?.earnings_years_count ?? 0} earning years
              </div>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">Cards &amp; Work Media</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-stone-900">
                {kpis?.business_cards_count ?? 0} cards
              </div>
              <div className="mt-0.5 text-xs text-stone-500">
                {kpis?.work_photos_count ?? 0} work photos · {kpis?.career_items_count ?? 0} career items
              </div>
            </div>
          </section>

          {/* TAB 1: OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-5">
              {/* Career Lifelines */}
              {lifelineCompanies.length > 0 && (
                <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-stone-900">Career Lifelines &amp; Tenure Map</h2>
                      <p className="text-xs text-stone-500">
                        Click any company bar to inspect roles, business cards, and earnings. Dashed outline indicates a Partner / Founder venture.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('roles')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900"
                    >
                      Full Role History <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <CareerLifelinesSVG
                    companies={lifelineCompanies}
                    onSelectCompany={setActiveCompany}
                  />
                </section>
              )}

              {/* Compensation Trajectory */}
              {earningsChartData.length > 0 && (
                <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-stone-900">Annual Earnings Progression (SSA Record)</h2>
                      <p className="text-xs text-stone-500">
                        Taxed Medicare earnings (uncapped since 1994) compared against Taxed Social Security earnings, cross-referenced to your employers.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('compensation')}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                    >
                      Compensation &amp; Tax Vault <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <EarningsChart data={earningsChartData} hideAmounts={hideAmounts} />
                </section>
              )}

              {/* Cross-Hub Synergies Strip */}
              <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {/* Business Cards Preview */}
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs flex flex-col justify-between space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4 text-teal-700" />
                      <h3 className="text-sm font-bold text-stone-900">Business Cards</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('artifacts')}
                      className="text-xs font-semibold text-teal-700 hover:underline"
                    >
                      View all ({data?.business_cards.length ?? 0})
                    </button>
                  </div>
                  {data?.business_cards.length ? (
                    <div className="grid grid-cols-2 gap-2">
                      {data.business_cards.slice(0, 4).map((card) => (
                        <button
                          key={card.item_id}
                          type="button"
                          onClick={() => setInspectItemId(card.item_id)}
                          className="group overflow-hidden rounded-xl border border-stone-200 bg-stone-50 p-1.5 text-left hover:border-teal-400"
                        >
                          <div className="h-20 w-full flex items-center justify-center bg-white rounded-lg overflow-hidden">
                            <img
                              src={itemThumbnailUrl(card.item_id)}
                              alt={card.matched_company}
                              className="max-h-full max-w-full object-contain"
                              loading="lazy"
                            />
                          </div>
                          <div className="mt-1 truncate text-[11px] font-semibold text-stone-700 group-hover:text-teal-800">
                            {card.matched_company}
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-stone-500">
                      Add your Business Cards folder in Import to display scanned cards alongside your roles.
                    </p>
                  )}
                </div>

                {/* Partner Ventures ↔ Finance Hub */}
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs flex flex-col justify-between space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Landmark className="h-4 w-4 text-amber-600" />
                      <h3 className="text-sm font-bold text-stone-900">Partner Ventures ↔ Finance</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('ventures')}
                      className="text-xs font-semibold text-teal-700 hover:underline"
                    >
                      Explore
                    </button>
                  </div>
                  <div className="space-y-2">
                    {(data?.partner_ventures || []).slice(0, 3).map((v) => (
                      <div
                        key={v.normalized_company}
                        className="rounded-xl border border-stone-200 bg-stone-50 p-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-stone-900">{v.company}</div>
                          <div className="text-[11px] text-stone-500">
                            {v.start_year || '—'}–{v.is_current ? 'Present' : v.end_year || '—'}
                            {v.finance_summary ? ` · ${v.finance_summary.tx_count.toLocaleString()} ledger txns` : ''}
                          </div>
                        </div>
                        {v.finance_summary && (
                          <Link
                            to={`/finance?scope=${encodeURIComponent(v.finance_summary.business_entity)}`}
                            className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-700 ring-1 ring-stone-200 hover:bg-teal-50"
                          >
                            {fmtCompactUsd(v.finance_summary.total_outflow, hideAmounts)} exp →
                          </Link>
                        )}
                      </div>
                    ))}
                    {!(data?.partner_ventures.length) && (
                      <p className="text-xs text-stone-500">
                        Mark any company as Partner/Owner or import a business ledger in Finance to connect it here.
                      </p>
                    )}
                  </div>
                </div>

                {/* Honors, Certifications & Colleagues */}
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Award className="h-4 w-4 text-violet-600" />
                      <h3 className="text-sm font-bold text-stone-900">Honors, Certs &amp; Network</h3>
                    </div>
                    <Link to="/people" className="text-xs font-semibold text-teal-700 hover:underline">
                      People
                    </Link>
                  </div>
                  <div className="space-y-2 text-xs">
                    {(data?.credentials.honor || []).slice(0, 2).map((h) => (
                      <div key={h.id} className="rounded-xl border border-amber-200/80 bg-amber-50/50 p-2.5">
                        <div className="font-semibold text-stone-900">{h.title}</div>
                        <div className="text-[11px] text-stone-500">{h.issued_date}</div>
                      </div>
                    ))}
                    {(data?.credentials.certification || []).slice(0, 2).map((c) => (
                      <div key={c.id} className="rounded-xl border border-stone-200 bg-stone-50 p-2.5">
                        <div className="font-semibold text-stone-900">{c.title}</div>
                        <div className="text-[11px] text-stone-500">{c.organization} · {c.issued_date}</div>
                      </div>
                    ))}
                    {(data?.credentials.recommendation.length || 0) > 0 && (
                      <div className="text-[11px] text-stone-600 pt-1">
                        <strong>{data?.credentials.recommendation.length}</strong> LinkedIn recommendations &amp;{' '}
                        <strong>{data?.credentials.skill.length}</strong> skills indexed.
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* TAB 2: ROLE HISTORY */}
          {tab === 'roles' && (
            <div className="space-y-3">
              {filteredCompanies.map((co) => {
                const badge = employmentBadge(co.employment_type, co.is_current);
                return (
                  <article
                    key={co.normalized_company}
                    className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3"
                  >
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Building2 className="h-4 w-4 text-teal-700" />
                          <h3 className="text-base font-bold text-stone-900">{co.company}</h3>
                          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {co.equity_pct && (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                              {co.equity_pct} Equity
                            </span>
                          )}
                          {co.age_at_start != null && (
                            <span className="text-xs text-stone-500">Age {co.age_at_start}</span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                          <span className="font-medium text-stone-700">
                            {co.start_year || '—'} – {co.is_current ? 'Present' : co.end_year || '—'}
                          </span>
                          {co.location && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3" /> {co.location}
                            </span>
                          )}
                          <span>· Sources: {co.sources.map(formatSourcePlatform).join(', ')}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {co.peak_annual_earnings != null && (
                          <div className="mr-1 text-right">
                            <div className="text-[10px] uppercase tracking-wider text-stone-400">Peak Yr (SSA)</div>
                            <div className="text-sm font-bold tabular-nums text-teal-800">
                              {fmtUsd(co.peak_annual_earnings, hideAmounts)}
                            </div>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditCompany(co)}
                          className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                        >
                          <Pencil className="h-3 w-3" /> Link / Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveCompany(co)}
                          className="rounded-xl bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200 hover:bg-teal-100"
                        >
                          Inspect
                        </button>
                      </div>
                    </div>

                    {/* Stacked Titles / Promotions */}
                    <div className="space-y-2 border-l-2 border-teal-200 pl-3.5">
                      {co.roles.map((r, i) => (
                        <div key={`${r.id}-${i}`} className="space-y-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="text-sm font-semibold text-stone-900">{r.title}</div>
                            <div className="text-xs text-stone-500">
                              {r.start_date || r.start_year || ''} – {r.is_current ? 'Present' : r.end_date || r.end_year || ''}
                            </div>
                          </div>
                          {r.description && (
                            <p className="whitespace-pre-line text-xs text-stone-600 leading-relaxed">
                              {r.description.slice(0, 420)}
                              {r.description.length > 420 ? '…' : ''}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Linked Business Cards + Finance Entity footer */}
                    {(co.business_cards.length > 0 || co.finance_summary || co.notes) && (
                      <div className="flex flex-wrap items-center gap-3 border-t border-stone-100 pt-3">
                        {co.business_cards.map((card) => (
                          <button
                            key={card.item_id}
                            type="button"
                            onClick={() => setInspectItemId(card.item_id)}
                            className="inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:border-teal-400"
                          >
                            <img
                              src={itemThumbnailUrl(card.item_id)}
                              alt={card.title}
                              className="h-6 w-9 rounded object-contain bg-white"
                            />
                            Business Card
                          </button>
                        ))}
                        {co.finance_summary && (
                          <Link
                            to={`/finance?scope=${encodeURIComponent(co.finance_summary.business_entity)}`}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100"
                          >
                            <Landmark className="h-3.5 w-3.5" />
                            Finance Ledger: {co.finance_summary.business_entity} ({co.finance_summary.tx_count.toLocaleString()} txns)
                          </Link>
                        )}
                        {co.notes && (
                          <span className="text-xs italic text-stone-500">{co.notes}</span>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {/* TAB 3: COMPENSATION & TAX */}
          {tab === 'compensation' && (
            <div className="space-y-5">
              <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-stone-900">Salary &amp; Earnings History (SSA Earnings Record)</h2>
                    <p className="text-xs text-stone-500">
                      Cumulative indexed earnings:{' '}
                      <strong className="text-stone-900">{fmtUsd(kpis?.cumulative_earnings, hideAmounts)}</strong> across{' '}
                      {kpis?.earnings_years_count ?? 0} years. Medicare earnings are uncapped since 1994 and provide the cleanest multi-decade baseline.
                    </p>
                  </div>
                </div>
                {earningsChartData.length > 0 ? (
                  <EarningsChart data={earningsChartData} hideAmounts={hideAmounts} />
                ) : (
                  <div className="py-8 text-center text-xs text-stone-500">
                    Import your SSA Earnings Record (.xlsx) to visualize your multi-decade salary history.
                  </div>
                )}

                {/* Year-by-year table */}
                {earningsChartData.length > 0 && (
                  <div className="max-h-96 overflow-auto rounded-xl border border-stone-200">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-stone-50 text-stone-600 border-b border-stone-200">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Year</th>
                          <th className="px-3 py-2 font-semibold">Employer(s)</th>
                          <th className="px-3 py-2 font-semibold text-right">Taxed Medicare</th>
                          <th className="px-3 py-2 font-semibold text-right">Taxed Social Security</th>
                          <th className="px-3 py-2 font-semibold">Source</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {earningsChartData.slice().reverse().map((row) => (
                          <tr key={row.year} className="hover:bg-stone-50/70">
                            <td className="px-3 py-2 font-mono font-semibold text-stone-900">{row.year}</td>
                            <td className="px-3 py-2 text-stone-700">{row.employerLabel}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-teal-800">
                              {fmtUsd(row.medicare_earnings, hideAmounts)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-stone-600">
                              {fmtUsd(row.ss_earnings, hideAmounts)}
                            </td>
                            <td className="px-3 py-2 text-stone-500">{row.primary_source || 'SSA'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Tax & Compensation Evidence Vault */}
              <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-stone-900">Compensation &amp; Tax Evidence Vault</h2>
                    <p className="text-xs text-stone-500">
                      SSA spreadsheets, Tax Returns, W-2s, K-1s, and Resumes indexed in your archive. Click Inspect to view on-page.
                    </p>
                  </div>
                  <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-semibold text-stone-700">
                    {data?.tax_documents.length ?? 0} docs
                  </span>
                </div>
                {data?.tax_documents.length ? (
                  <div className="max-h-96 overflow-auto rounded-xl border border-stone-200">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-stone-50 text-stone-600 border-b border-stone-200">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Year</th>
                          <th className="px-3 py-2 font-semibold">Document</th>
                          <th className="px-3 py-2 font-semibold">Type</th>
                          <th className="px-3 py-2 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {data.tax_documents.map((d) => (
                          <tr key={d.item_id} className="hover:bg-stone-50/70">
                            <td className="px-3 py-2 font-mono font-semibold text-stone-900">{d.tax_year || '—'}</td>
                            <td className="px-3 py-2 font-medium text-stone-800">{d.title}</td>
                            <td className="px-3 py-2 text-stone-500">{d.doc_type}</td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => setInspectItemId(d.item_id)}
                                className="rounded-lg border border-stone-200 px-2.5 py-1 font-medium text-teal-800 hover:bg-teal-50"
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-stone-500">No tax returns or compensation PDFs indexed yet.</p>
                )}
              </section>
            </div>
          )}

          {/* TAB 4: VENTURES & PARTNERSHIPS */}
          {tab === 'ventures' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {(data?.partner_ventures || []).map((v) => (
                  <div
                    key={v.normalized_company}
                    className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                            {v.entity_type || (v.employment_type === 'founder' ? 'Founder / Owner' : 'Partner / Owner')}
                            {v.equity_pct ? ` · ${v.equity_pct} Equity` : ''}
                          </span>
                        </div>
                        <h3 className="mt-2 text-base font-bold text-stone-900">{v.company}</h3>
                        <div className="text-xs text-stone-500">
                          {v.start_year || '—'}–{v.is_current ? 'Present' : v.end_year || '—'}
                          {v.roles[0]?.title ? ` · ${v.roles[0].title}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openEditCompany(v)}
                        className="rounded-xl border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                      >
                        Edit Link
                      </button>
                    </div>

                    {v.finance_summary ? (
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
                          <div className="text-[11px] text-stone-500">Gross Inflow</div>
                          <div className="mt-0.5 text-sm font-bold tabular-nums text-emerald-700">
                            {fmtCompactUsd(v.finance_summary.total_inflow, hideAmounts)}
                          </div>
                        </div>
                        <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
                          <div className="text-[11px] text-stone-500">Biz Expenses</div>
                          <div className="mt-0.5 text-sm font-bold tabular-nums text-stone-900">
                            {fmtCompactUsd(v.finance_summary.total_outflow, hideAmounts)}
                          </div>
                        </div>
                        <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
                          <div className="text-[11px] text-stone-500">Ledger Txns</div>
                          <div className="mt-0.5 text-sm font-bold tabular-nums text-stone-900">
                            {v.finance_summary.tx_count.toLocaleString()}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/70 p-3 text-xs text-stone-500">
                        No Finance business entity linked yet. Click <strong>Edit Link</strong> to connect a Quicken/Mint/Simplifi business ledger.
                      </div>
                    )}

                    {v.roles[0]?.description && (
                      <p className="text-xs text-stone-600">{v.roles[0].description}</p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-3 text-xs">
                      <span className="text-stone-500">
                        {v.finance_summary
                          ? `Finance Entity: ${v.finance_summary.business_entity} (${v.finance_summary.account_count} accounts)`
                          : 'Manual / LinkedIn Venture'}
                      </span>
                      {v.finance_summary && (
                        <Link
                          to={`/finance?scope=${encodeURIComponent(v.finance_summary.business_entity)}`}
                          className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline"
                        >
                          Open in Finance Hub <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="rounded-2xl border border-stone-200 bg-stone-50 p-4 text-xs text-stone-600">
                <strong>Tip:</strong> Were you a partner at another company listed in your Role History? Open the <strong>Role History</strong> tab, click <strong>Link / Edit</strong> on that company, set Role Type to <strong>Partner / Owner</strong>, and optionally link its Finance business entity.
              </div>
            </div>
          )}

          {/* TAB 5: BUSINESS CARDS, WORK PHOTOS, ARTIFACTS & CREDENTIALS */}
          {tab === 'artifacts' && (
            <div className="space-y-5">
              {/* Business Card Wall */}
              <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-stone-900">Business Card Wall</h2>
                    <p className="text-xs text-stone-500">
                      Scanned business cards from your archive (auto-detected by folder name or <code className="rounded bg-stone-100 px-1">business card</code> tag—safe to move folders later). Click any card to inspect full-size &amp; OCR text.
                    </p>
                  </div>
                  <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800">
                    {data?.business_cards.length ?? 0} cards
                  </span>
                </div>
                {data?.business_cards.length ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {data.business_cards.map((card) => (
                      <button
                        key={card.item_id}
                        type="button"
                        onClick={() => setInspectItemId(card.item_id)}
                        className="group flex flex-col overflow-hidden rounded-2xl border border-stone-200 bg-stone-50 p-3 text-left transition hover:border-teal-400 hover:shadow-sm"
                      >
                        <div className="flex h-44 w-full items-center justify-center overflow-hidden rounded-xl bg-white p-2 ring-1 ring-stone-200/70">
                          <img
                            src={itemThumbnailUrl(card.item_id)}
                            alt={card.matched_company}
                            className="max-h-full max-w-full object-contain transition-transform group-hover:scale-[1.02]"
                            loading="lazy"
                          />
                        </div>
                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <div className="truncate text-xs font-bold text-stone-900">{card.matched_company}</div>
                          <span className="shrink-0 text-[11px] text-stone-400">{card.title}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-stone-300 p-6 text-center text-xs text-stone-500">
                    No business cards indexed yet. Add your Business Cards folder in <Link to="/sources" className="font-semibold text-teal-700 underline">Import</Link> or tag any photo with <code>business card</code>.
                  </div>
                )}
              </section>

              {/* Work Photos */}
              <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Camera className="h-4 w-4 text-teal-700" />
                    <div>
                      <h2 className="text-sm font-bold text-stone-900">Work &amp; Career Photos</h2>
                      <p className="text-xs text-stone-500">
                        Photos in the <strong>Career</strong> domain or tagged <code className="rounded bg-stone-100 px-1">Work</code>, <code className="rounded bg-stone-100 px-1">Career</code>, or a company name.
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-semibold text-stone-700">
                    {data?.work_photos.length ?? 0} photos
                  </span>
                </div>
                {data?.work_photos.length ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                    {data.work_photos.slice(0, 24).map((p) => (
                      <button
                        key={p.item_id}
                        type="button"
                        onClick={() => setInspectItemId(p.item_id)}
                        className="group overflow-hidden rounded-xl border border-stone-200 bg-stone-50 text-left hover:border-teal-400"
                      >
                        <div className="aspect-square w-full overflow-hidden bg-stone-100">
                          <img
                            src={itemThumbnailUrl(p.item_id)}
                            alt={p.title}
                            className="h-full w-full object-cover transition-transform group-hover:scale-105"
                            loading="lazy"
                          />
                        </div>
                        <div className="p-2">
                          <div className="truncate text-[11px] font-medium text-stone-800">{p.title}</div>
                          <div className="text-[10px] text-stone-400">{p.year || '—'}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-stone-300 p-6 text-center text-xs text-stone-500">
                    Tag any archive photo with <strong>Work</strong> or assign it to the <strong>Career</strong> domain to see it appear here automatically.
                  </div>
                )}
              </section>

              {/* Future / Ready Artifact Placeholders: Conference Badges, Press Clippings, Slide Decks */}
              <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <ArtifactShelfCard
                  icon={BadgeCheck}
                  title="Conference Badges"
                  count={data?.conference_badges.length ?? 0}
                  items={data?.conference_badges || []}
                  emptyHint="Drop scanned conference badges into Career or tag them 'conference badge' to build a visual badge wall."
                  onInspect={setInspectItemId}
                />
                <ArtifactShelfCard
                  icon={Newspaper}
                  title="Press Clippings & Media"
                  count={data?.press_clippings.length ?? 0}
                  items={data?.press_clippings || []}
                  emptyHint="Tag articles, interviews, or PDFs with 'press' or 'press clipping' to showcase media appearances."
                  onInspect={setInspectItemId}
                />
                <ArtifactShelfCard
                  icon={Presentation}
                  title="Slide Decks & Talks"
                  count={data?.slide_decks.length ?? 0}
                  items={data?.slide_decks || []}
                  emptyHint="Add .pptx/.pdf presentations in Career or tag them 'slides' or 'talk' to index your speaking archive."
                  onInspect={setInspectItemId}
                />
              </section>

              {/* LinkedIn Credentials, Education, Skills & Recommendations */}
              {((data?.credentials.recommendation.length || 0) > 0 ||
                (data?.credentials.skill.length || 0) > 0 ||
                (data?.credentials.education.length || 0) > 0) && (
                <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
                  <h2 className="text-sm font-bold text-stone-900">Education, Skills &amp; Recommendations (LinkedIn)</h2>
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="space-y-3">
                      {(data?.credentials.education || []).map((ed) => (
                        <div key={ed.id} className="flex items-start gap-2.5 rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs">
                          <GraduationCap className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
                          <div>
                            <div className="font-bold text-stone-900">{ed.organization || ed.title}</div>
                            {ed.description && <p className="mt-0.5 text-stone-600">{ed.description}</p>}
                          </div>
                        </div>
                      ))}
                      {(data?.credentials.skill.length || 0) > 0 && (
                        <div>
                          <div className="mb-2 text-xs font-semibold text-stone-700">
                            Skills ({data?.credentials.skill.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(data?.credentials.skill || []).map((sk) => (
                              <span
                                key={sk.id}
                                className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-[11px] font-medium text-stone-700"
                              >
                                <Tag className="h-2.5 w-2.5 text-stone-400" /> {sk.title}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="space-y-2.5">
                      <div className="text-xs font-semibold text-stone-700">
                        Colleague Recommendations ({data?.credentials.recommendation.length ?? 0})
                      </div>
                      <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
                        {(data?.credentials.recommendation || []).map((rec) => (
                          <div key={rec.id} className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1 font-bold text-stone-900">
                                <Quote className="h-3 w-3 text-teal-700" /> {rec.person_name}
                              </span>
                              <span className="text-[11px] text-stone-400">{rec.organization}</span>
                            </div>
                            <p className="text-stone-600 leading-relaxed">{rec.description}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>
              )}
            </div>
          )}
        </>
      )}

      {/* ON-PAGE ROLE INSPECTOR DRAWER */}
      {activeCompany && (
        <>
          <div
            className="fixed inset-0 z-40 bg-stone-900/30 backdrop-blur-[1px]"
            onClick={() => setActiveCompany(null)}
          />
          <aside className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-stone-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">Company Chapter</div>
                <h2 className="text-base font-bold text-stone-900">{activeCompany.company}</h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveCompany(null)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="rounded-xl border border-stone-200 bg-stone-50 p-3.5 space-y-1">
                <div className="font-semibold text-stone-900">
                  {activeCompany.start_year || '—'} – {activeCompany.is_current ? 'Present' : activeCompany.end_year || '—'}
                  {activeCompany.age_at_start != null ? ` · Started Age ${activeCompany.age_at_start}` : ''}
                </div>
                {activeCompany.location && <div className="text-stone-500">{activeCompany.location}</div>}
                {activeCompany.peak_annual_earnings != null && (
                  <div className="pt-1 font-semibold text-teal-800">
                    Peak Year (SSA): {fmtUsd(activeCompany.peak_annual_earnings, hideAmounts)} · Avg:{' '}
                    {fmtUsd(activeCompany.avg_annual_earnings, hideAmounts)}
                  </div>
                )}
              </div>

              {activeCompany.business_cards.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold text-stone-700">Business Cards</div>
                  <div className="grid grid-cols-2 gap-2">
                    {activeCompany.business_cards.map((c) => (
                      <button
                        key={c.item_id}
                        type="button"
                        onClick={() => setInspectItemId(c.item_id)}
                        className="rounded-xl border border-stone-200 bg-stone-50 p-2 hover:border-teal-400"
                      >
                        <img
                          src={itemThumbnailUrl(c.item_id)}
                          alt={c.title}
                          className="h-24 w-full object-contain"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="font-semibold text-stone-700">Roles ({activeCompany.roles.length})</div>
                {activeCompany.roles.map((r, i) => (
                  <div key={`${r.id}-${i}`} className="rounded-xl border border-stone-200 p-3 space-y-1">
                    <div className="font-bold text-stone-900">{r.title}</div>
                    <div className="text-stone-500">
                      {r.start_date || r.start_year || ''} – {r.is_current ? 'Present' : r.end_date || r.end_year || ''}
                    </div>
                    {r.description && <p className="whitespace-pre-line text-stone-600">{r.description}</p>}
                  </div>
                ))}
              </div>

              {activeCompany.finance_summary && (
                <Link
                  to={`/finance?scope=${encodeURIComponent(activeCompany.finance_summary.business_entity)}`}
                  className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 p-3 font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <span>Open Finance Ledger ({activeCompany.finance_summary.business_entity})</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}

              <button
                type="button"
                onClick={() => {
                  const target = activeCompany;
                  setActiveCompany(null);
                  openEditCompany(target);
                }}
                className="w-full rounded-xl border border-stone-200 py-2 font-semibold text-stone-700 hover:bg-stone-50"
              >
                Edit Partner / Finance Link
              </button>
            </div>
          </aside>
        </>
      )}

      {/* EDIT COMPANY LINK MODAL (Partner / Equity / Finance Entity Glue) */}
      {editingCompany && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900">Link &amp; Metadata — {editingCompany.company}</h3>
              <button
                type="button"
                onClick={() => setEditingCompany(null)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-stone-700">Role Type</label>
                <select
                  value={editForm.employment_type}
                  onChange={(e) => setEditForm((f) => ({ ...f, employment_type: e.target.value }))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Auto-detect</option>
                  <option value="employee">W-2 Employee</option>
                  <option value="partner">Partner / Owner</option>
                  <option value="founder">Founder / Co-Founder</option>
                  <option value="advisor">Advisor / Board</option>
                  <option value="freelance">Consultant / Freelance</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block font-semibold text-stone-700">Equity % (optional)</label>
                  <input
                    type="text"
                    value={editForm.equity_pct}
                    onChange={(e) => setEditForm((f) => ({ ...f, equity_pct: e.target.value }))}
                    placeholder="e.g. 50%"
                    className="w-full rounded-xl border border-stone-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-stone-700">Entity Type</label>
                  <input
                    type="text"
                    value={editForm.entity_type}
                    onChange={(e) => setEditForm((f) => ({ ...f, entity_type: e.target.value }))}
                    placeholder="e.g. LLC / S-Corp"
                    className="w-full rounded-xl border border-stone-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-stone-700">Linked Finance Business Entity</label>
                <select
                  value={editForm.finance_business_entity}
                  onChange={(e) => setEditForm((f) => ({ ...f, finance_business_entity: e.target.value }))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">None</option>
                  {(data?.finance_entities || []).map((fe) => (
                    <option key={fe.business_entity} value={fe.business_entity}>
                      {fe.business_entity} ({fe.tx_count.toLocaleString()} txns)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-stone-700">Personal Notes</label>
                <textarea
                  rows={2}
                  value={editForm.notes}
                  onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Optional context about this role or partnership..."
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingCompany(null)}
                className="rounded-xl border border-stone-200 px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saveLinkMutation.isPending}
                onClick={() =>
                  saveLinkMutation.mutate({
                    normalized_company: editingCompany.normalized_company,
                    display_company: editingCompany.company,
                    ...editForm,
                  })
                }
                className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {saveLinkMutation.isPending ? 'Saving…' : 'Save Link'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STANDARD ON-PAGE ITEM INSPECTOR DRAWER */}
      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={facets?.canonical_domains || []}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </div>
  );
}

function CareerLifelinesSVG({
  companies,
  onSelectCompany,
}: {
  companies: CareerCompanyChapter[];
  onSelectCompany: (c: CareerCompanyChapter) => void;
}) {
  const currentYear = new Date().getFullYear();
  const minY = Math.min(...companies.map((c) => c.start_year || currentYear));
  const maxY = Math.max(
    ...companies.map((c) => (c.is_current ? currentYear : c.end_year || c.start_year || currentYear)),
  );
  const totalYears = Math.max(1, maxY - minY + 1);
  const span = Math.max(1, maxY - minY);
  const step = span > 24 ? 5 : span > 12 ? 3 : span > 6 ? 2 : 1;

  const ticks: number[] = [];
  for (let y = minY; y <= maxY; y += step) {
    ticks.push(y);
  }
  if (ticks[ticks.length - 1] !== maxY && maxY - ticks[ticks.length - 1] >= Math.max(2, Math.floor(step / 2))) {
    ticks.push(maxY);
  }

  return (
    <div className="space-y-2">
      {/* Compact HTML/CSS swimlanes matching Domains PlatformLifelinesChart (no SVG text scaling) */}
      <div className="max-h-[400px] overflow-y-auto pr-1">
        {/* Sticky Year Axis Header */}
        <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-stone-200 bg-white pb-1.5 text-[10px] font-mono text-stone-500">
          <div className="w-44 shrink-0 font-sans font-semibold uppercase tracking-wide text-stone-400">
            Company / Venture
          </div>
          <div className="relative h-4 flex-1">
            {ticks.map((yr) => {
              const leftPct = totalYears === 1 ? 0 : ((yr - minY) / (totalYears - 1)) * 100;
              return (
                <span
                  key={yr}
                  className="absolute -translate-x-1/2"
                  style={{ left: `${Math.min(97, Math.max(3, leftPct))}%` }}
                >
                  {yr}
                </span>
              );
            })}
          </div>
          <div className="w-24 shrink-0 text-right font-sans font-semibold uppercase tracking-wide text-stone-400">
            Tenure
          </div>
        </div>

        {/* Rows */}
        <div className="divide-y divide-stone-100">
          {companies.map((c, idx) => {
            const sy = c.start_year || minY;
            const ey = c.is_current ? currentYear : c.end_year || sy;
            const leftPct = ((sy - minY) / totalYears) * 100;
            const widthPct = Math.max(
              100 / totalYears,
              ((Math.max(ey, sy) - sy + 1) / totalYears) * 100,
            );
            const color = LIFELINE_PALETTE[idx % LIFELINE_PALETTE.length];
            const isPartner =
              c.employment_type === 'partner' ||
              c.employment_type === 'founder' ||
              Boolean(c.finance_business_entity);
            const spanText = `${sy}–${c.is_current ? 'Now' : ey}`;
            const yrsLen = Math.max(1, ey - sy);

            return (
              <button
                key={c.normalized_company}
                type="button"
                onClick={() => onSelectCompany(c)}
                className="group flex w-full items-center gap-3 py-1.5 text-left transition-colors hover:bg-stone-50"
              >
                <div className="flex w-44 shrink-0 items-center gap-1.5 pr-1">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  <span className="truncate text-xs font-medium text-stone-800 group-hover:text-teal-800">
                    {c.company}
                  </span>
                </div>

                <div className="relative h-5 flex-1 rounded-md bg-stone-50/70">
                  {ticks.map((yr) => {
                    const tickPct = totalYears === 1 ? 0 : ((yr - minY) / (totalYears - 1)) * 100;
                    return (
                      <span
                        key={yr}
                        className="pointer-events-none absolute inset-y-0 w-px bg-stone-200/50"
                        style={{ left: `${Math.min(99, Math.max(1, tickPct))}%` }}
                      />
                    );
                  })}
                  <div
                    className={`absolute top-0.5 bottom-0.5 flex items-center overflow-hidden rounded-md px-2 text-[10px] font-semibold text-white transition-opacity group-hover:opacity-100 ${
                      isPartner ? 'ring-1 ring-stone-900/70 ring-offset-1' : ''
                    }`}
                    style={{
                      left: `${leftPct}%`,
                      width: `${Math.min(100 - leftPct, widthPct)}%`,
                      backgroundColor: color,
                      opacity: 0.9,
                    }}
                  >
                    {widthPct >= 14 && <span className="truncate">{spanText}</span>}
                  </div>
                </div>

                <div className="w-24 shrink-0 text-right font-mono text-[11px] text-stone-500">
                  {spanText}
                  <span className="ml-1 text-[10px] text-stone-400">({yrsLen}y)</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function EarningsChart({
  data,
  hideAmounts,
}: {
  data: (CareerEarningYear & { employerLabel: string })[];
  hideAmounts: boolean;
}) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
          <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716c' }} />
          <YAxis
            tick={{ fontSize: 11, fill: '#78716c' }}
            tickFormatter={(v: number) => (hideAmounts ? '••' : fmtCompactUsd(v))}
          />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as CareerEarningYear & { employerLabel: string };
              return (
                <div className="rounded-xl border border-stone-200 bg-white p-3 text-xs shadow-lg space-y-1">
                  <div className="font-bold text-stone-900">
                    {row.year} {row.employerLabel !== '—' ? `· ${row.employerLabel}` : ''}
                  </div>
                  <div className="text-teal-800 font-semibold">
                    Medicare (Uncapped): {fmtUsd(row.medicare_earnings, hideAmounts)}
                  </div>
                  <div className="text-stone-600">
                    Social Security: {fmtUsd(row.ss_earnings, hideAmounts)}
                  </div>
                </div>
              );
            }}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Bar
            dataKey="medicare_earnings"
            name="Taxed Medicare Earnings"
            fill="#0f766e"
            radius={[4, 4, 0, 0]}
          />
          <Line
            type="monotone"
            dataKey="ss_earnings"
            name="Taxed Social Security (Capped)"
            stroke="#d97706"
            strokeWidth={2}
            dot={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function ArtifactShelfCard({
  icon: Icon,
  title,
  count,
  items,
  emptyHint,
  onInspect,
}: {
  icon: typeof BadgeCheck;
  title: string;
  count: number;
  items: { item_id?: string; id?: string; title: string; primary_date: string | null }[];
  emptyHint: string;
  onInspect: (id: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-teal-700" />
          <h3 className="text-sm font-bold text-stone-900">{title}</h3>
        </div>
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-600">
          {count}
        </span>
      </div>
      {items.length > 0 ? (
        <div className="space-y-1.5">
          {items.slice(0, 6).map((it) => {
            const id = it.item_id || it.id || '';
            return (
              <button
                key={id}
                type="button"
                onClick={() => id && onInspect(id)}
                className="flex w-full items-center justify-between rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-left text-xs hover:border-teal-400"
              >
                <span className="truncate font-medium text-stone-800">{it.title}</span>
                <span className="ml-2 shrink-0 text-[11px] text-stone-400">
                  {it.primary_date?.slice(0, 4) || '—'}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/50 p-4 text-xs text-stone-500">
          {emptyHint}
        </div>
      )}
    </div>
  );
}
