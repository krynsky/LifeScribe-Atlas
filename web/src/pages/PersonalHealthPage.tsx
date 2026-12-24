import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  Calendar,
  ChevronDown,
  ChevronUp,
  Dna,
  Dumbbell,
  FileHeart,
  Footprints,
  HeartPulse,
  Moon,
  Pill,
  Scale,
  Search,
  ShieldCheck,
  Stethoscope,
  Syringe,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  api,
  type HealthAnatomyRegion,
  type HealthLabSeries,
} from '../api/client';
import { HealthBiometricsTab } from '../components/HealthBiometricsTab';
import {
  HealthAnatomyDrawer,
  HealthCalendarHeatmap,
  HealthCoverageStrip,
  HealthDayDrawer,
} from '../components/HealthWidgets';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { formatContentType, formatSourcePlatform } from '../lib/labels';
import { assetUrl } from '../lib/mediaUrls';

type HealthTab = 'overview' | 'biometrics' | 'workouts' | 'labs' | 'genetics';
type ClinicalSubView = 'records' | 'providers' | 'medications' | 'immunizations';
type OverviewWeightMetric = 'weight_lb' | 'body_fat_pct' | 'muscle_pct' | 'bmi';

const VALID_TABS: HealthTab[] = ['overview', 'biometrics', 'workouts', 'labs', 'genetics'];

const LAB_PLAIN_TERMS: Record<string, string> = {
  Triglycerides: 'A type of fat (lipid) circulating in your blood; lower levels support cardiovascular health.',
  'Total Cholesterol': 'Combined measure of LDL, HDL, and other cholesterol fractions in your bloodstream.',
  'Non-HDL Cholesterol': 'Total cholesterol minus HDL; captures all plaque-forming cholesterol particles (target is 30 mg/dL above LDL target).',
  'Chol / HDL Ratio': 'Total cholesterol divided by HDL ("good") cholesterol; lower ratios indicate lower cardiovascular risk.',
  'Hemoglobin A1c': 'Your average blood sugar level over the preceding 2–3 months.',
  'HDL Cholesterol': '"Good" cholesterol that helps clear other forms of cholesterol from your bloodstream.',
  'LDL Cholesterol': '"Bad" cholesterol that can build up in arterial walls when elevated.',
  Creatinine: 'A normal muscle waste product filtered by your kidneys; used to monitor kidney function.',
  Potassium: 'An essential electrolyte supporting heart rhythm, nerve signaling, and muscle function.',
  Sodium: 'An electrolyte that regulates fluid balance and blood pressure.',
  Chloride: 'An electrolyte that works with sodium and potassium to maintain fluid and acid-base balance.',
  CO2: 'Bicarbonate level in blood; helps evaluate kidney and respiratory acid-base balance.',
  Glucose: 'Blood sugar level at the time of the lab draw.',
  'Glucose, Fasting': 'Blood sugar measured after fasting overnight; screens for prediabetes and diabetes.',
  'ALT (Liver)': 'An enzyme found primarily in liver cells; used to check liver health.',
  'AST (Liver)': 'An enzyme found in liver and muscle tissue; evaluated alongside ALT for liver health.',
  'Alkaline Phosphatase': 'An enzyme linked to liver, bile duct, and bone health.',
  Albumin: 'A major blood protein made by the liver that helps maintain fluid balance and carry nutrients.',
  'Total Protein': 'Combined albumin and globulin proteins in blood; reflects nutrition, liver, and immune health.',
  Calcium: 'Essential mineral for bone strength, nerve signaling, and muscle contraction.',
  'TSH (Thyroid)': 'Thyroid-stimulating hormone; regulates metabolism and thyroid gland activity.',
  Hemoglobin: 'Iron-rich protein in red blood cells that carries oxygen throughout your body.',
  Hematocrit: 'Percentage of your blood volume made up of red blood cells.',
  Platelets: 'Cell fragments that help your blood clot and stop bleeding.',
  MCV: 'Average size (volume) of your red blood cells.',
  MCH: 'Average amount of hemoglobin inside each red blood cell.',
  MCHC: 'Average concentration of hemoglobin in your red blood cells.',
  RDW: 'Variation in red blood cell size; helps identify iron or vitamin deficiencies.',
  WBC: 'White blood cell count; reflects immune system activity.',
  RBC: 'Red blood cell count; carries oxygen from lungs to tissues.',
  PSA: 'Prostate-specific antigen; protein produced by the prostate gland used for routine screening.',
};

const LAB_CATEGORIES = [
  'All',
  'Lipids',
  'Metabolic & Kidney',
  'Liver',
  'Blood Count (CBC)',
  'Thyroid & Screening',
  'Other',
] as const;

function flagBadgeClass(flag: string): string {
  if (flag === 'high' || flag === 'low' || flag === 'abnormal' || flag === 'detected') {
    return 'bg-amber-100 text-amber-800';
  }
  if (flag === 'normal' || flag === 'not_detected') {
    return 'bg-emerald-100 text-emerald-800';
  }
  return 'bg-stone-100 text-stone-600';
}

function flagLabel(flag: string): string {
  if (flag === 'high') return 'High';
  if (flag === 'low') return 'Low';
  if (flag === 'abnormal') return 'Abnormal';
  if (flag === 'detected') return 'Detected';
  if (flag === 'normal') return 'Normal';
  return '';
}

const PIN_COLORS: Record<HealthAnatomyRegion['tone'], { bg: string; badge: string }> = {
  rose: { bg: 'bg-rose-500', badge: 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/40' },
  sky: { bg: 'bg-sky-400', badge: 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40' },
  amber: { bg: 'bg-amber-400', badge: 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40' },
  violet: { bg: 'bg-violet-400', badge: 'bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/40' },
  teal: { bg: 'bg-emerald-400', badge: 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40' },
  stone: { bg: 'bg-stone-300', badge: 'bg-stone-500/30 text-stone-200 ring-1 ring-stone-400/40' },
};

function formatTimeFromIso(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = iso.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : '—';
}

export function PersonalHealthPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // URL-synced primary state
  const rawTab = searchParams.get('tab') as HealthTab | null;
  const tab: HealthTab = rawTab && VALID_TABS.includes(rawTab) ? rawTab : 'overview';
  const rawYear = searchParams.get('year');
  const selectedYear = rawYear && /^\d{4}$/.test(rawYear) ? Number(rawYear) : null;
  const initialDateParam = searchParams.get('date');

  const [commandInput, setCommandInput] = useState('');
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [sourcePlatformFilter, setSourcePlatformFilter] = useState<string>('all');
  const [selectedRegionId, setSelectedRegionId] = useState<string>('l_knee');
  const [anatomyDrawerOpen, setAnatomyDrawerOpen] = useState(false);
  const [dayDrawerDate, setDayDrawerDate] = useState<string | null>(
    initialDateParam && /^\d{4}-\d{2}-\d{2}$/.test(initialDateParam) ? initialDateParam : null,
  );
  const [showMilestones, setShowMilestones] = useState(true);
  const [overviewWeightMetric, setOverviewWeightMetric] = useState<OverviewWeightMetric>('weight_lb');

  // Workouts state
  const [workoutActivity, setWorkoutActivity] = useState<string>('');
  const [workoutQuery, setWorkoutQuery] = useState<string>('');
  const [workoutCadence, setWorkoutCadence] = useState<'yearly' | 'monthly'>('yearly');
  const [workoutPage, setWorkoutPage] = useState(0);

  // Labs & Clinical state
  const [selectedLabName, setSelectedLabName] = useState<string>(searchParams.get('lab') || '');
  const [labCategory, setLabCategory] = useState<string>('All');
  const [labSearch, setLabSearch] = useState<string>('');
  const [labsAbnormalOnly, setLabsAbnormalOnly] = useState(false);
  const [showAllLabCards, setShowAllLabCards] = useState(false);
  const [clinicalSubView, setClinicalSubView] = useState<ClinicalSubView>('records');
  const [clinicalType, setClinicalType] = useState<string>(searchParams.get('type') || '');
  const [clinicalProvider, setClinicalProvider] = useState<string>('');
  const [clinicalAbnormalOnly, setClinicalAbnormalOnly] = useState(false);
  const [clinicalQuery, setClinicalQuery] = useState<string>(searchParams.get('q') || '');
  const [clinicalPage, setClinicalPage] = useState(0);

  // Genetics state
  const [geneticsCategory, setGeneticsCategory] = useState<string>('All');
  const [geneticsQuery, setGeneticsQuery] = useState<string>('');

  // Standard on-page ItemInspectorDrawer
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  // Sync URL query param helper
  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (v == null || v === '') next.delete(k);
      else next.set(k, v);
    }
    setSearchParams(next, { replace: true });
  };

  const setTab = (nextTab: HealthTab) => {
    updateParams({ tab: nextTab === 'overview' ? null : nextTab });
  };

  const setSelectedYear = (yr: number | null) => {
    setWorkoutPage(0);
    setClinicalPage(0);
    updateParams({ year: yr != null ? String(yr) : null });
  };

  useEffect(() => {
    const d = searchParams.get('date');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
      setDayDrawerDate(d);
    }
  }, [searchParams]);

  const { data: status } = useQuery({
    queryKey: ['system-status'],
    queryFn: api.getSystemStatus,
    staleTime: 60000,
  });

  const { data: overview, isLoading } = useQuery({
    queryKey: ['health-overview', selectedYear],
    queryFn: () => api.getHealthOverview(selectedYear),
  });

  const WORKOUT_PAGE_SIZE = 100;
  const { data: workoutsData } = useQuery({
    queryKey: ['health-workouts', selectedYear, workoutActivity, workoutQuery, workoutPage],
    queryFn: () =>
      api.getHealthWorkouts({
        year: selectedYear,
        activity_type: workoutActivity,
        q: workoutQuery,
        limit: WORKOUT_PAGE_SIZE,
        offset: workoutPage * WORKOUT_PAGE_SIZE,
      }),
    enabled: tab === 'overview' || tab === 'workouts',
  });

  const CLINICAL_PAGE_SIZE = 150;
  const { data: clinicalData } = useQuery({
    queryKey: [
      'health-clinical',
      clinicalType,
      clinicalQuery,
      clinicalProvider,
      clinicalAbnormalOnly,
      selectedYear,
      clinicalPage,
    ],
    queryFn: () =>
      api.getHealthClinical({
        record_type: clinicalType,
        q: clinicalQuery,
        provider: clinicalProvider,
        abnormal_only: clinicalAbnormalOnly,
        year: selectedYear,
        limit: CLINICAL_PAGE_SIZE,
        offset: clinicalPage * CLINICAL_PAGE_SIZE,
      }),
    enabled: tab === 'overview' || tab === 'labs' || tab === 'genetics',
  });

  const canonicalDomains = status?.taxonomy.domains || [];
  const kpis = overview?.kpis;
  const regions = overview?.anatomy_regions || [];
  const milestones = overview?.major_milestones || [];
  const activeRegion = useMemo(
    () => regions.find((r) => r.id === selectedRegionId) || regions[0] || null,
    [regions, selectedRegionId],
  );

  // Filtered lab series (unlocks all 73+ normalized series)
  const labSeries = clinicalData?.lab_series || [];
  const filteredLabSeries = useMemo(() => {
    const q = labSearch.trim().toLowerCase();
    return labSeries.filter((s) => {
      if (labCategory !== 'All' && s.category !== labCategory) return false;
      if (labsAbnormalOnly && !['high', 'low', 'abnormal'].includes(s.abnormal_flag)) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.category.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [labSeries, labCategory, labsAbnormalOnly, labSearch]);

  const activeLab: HealthLabSeries | null = useMemo(() => {
    const pool = filteredLabSeries.length ? filteredLabSeries : labSeries;
    if (!pool.length) return null;
    if (selectedLabName) {
      const found = pool.find((s) => s.name === selectedLabName);
      if (found) return found;
    }
    return (
      pool.find((s) => s.name === 'Triglycerides') ||
      pool.find((s) => s.name === 'Total Cholesterol') ||
      pool[0]
    );
  }, [filteredLabSeries, labSeries, selectedLabName]);

  const flaggedLabsCount = useMemo(
    () => labSeries.filter((s) => ['high', 'low', 'abnormal'].includes(s.abnormal_flag)).length,
    [labSeries],
  );

  const spanLabel =
    overview?.archive_min_year && overview?.archive_max_year
      ? `${overview.archive_min_year} – ${overview.archive_max_year}`
      : 'All Years';

  const sourceItems = overview?.source_items || [];
  const platformNames = useMemo(() => {
    const set = new Set<string>();
    for (const item of sourceItems) {
      set.add(formatSourcePlatform(item.source_platform));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [sourceItems]);

  const filteredSources = useMemo(
    () =>
      sourcePlatformFilter === 'all'
        ? sourceItems
        : sourceItems.filter((it) => formatSourcePlatform(it.source_platform) === sourcePlatformFilter),
    [sourceItems, sourcePlatformFilter],
  );

  // Genetics filtering & counts
  const geneticsList = clinicalData?.genetics || [];
  const geneticsCategories = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const g of geneticsList) {
      const k = g.status || 'Other';
      counts[k] = (counts[k] || 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [geneticsList]);

  const filteredGenetics = useMemo(() => {
    const q = geneticsQuery.trim().toLowerCase();
    return geneticsList.filter((g) => {
      if (geneticsCategory !== 'All' && (g.status || 'Other') !== geneticsCategory) return false;
      if (q && !g.name.toLowerCase().includes(q) && !g.value_text.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [geneticsList, geneticsCategory, geneticsQuery]);

  // Overview weight/body-comp chart data
  const overviewWeightData = useMemo(
    () => (overview?.series || []).filter((p) => p[overviewWeightMetric] != null),
    [overview?.series, overviewWeightMetric],
  );
  const overviewWeightLabels = useMemo(
    () => new Set(overviewWeightData.map((d) => d.label)),
    [overviewWeightData],
  );

  // Overview steps data
  const overviewStepsData = useMemo(
    () =>
      selectedYear
        ? (overview?.series || [])
            .filter((p) => p.steps != null)
            .map((p) => ({ label: p.label, value: p.steps }))
        : (overview?.yearly_summary || [])
            .filter((y) => y.avg_steps != null)
            .map((y) => ({ label: String(y.year), value: y.avg_steps })),
    [overview?.series, overview?.yearly_summary, selectedYear],
  );
  const overviewStepsLabels = useMemo(
    () => new Set(overviewStepsData.map((d) => d.label)),
    [overviewStepsData],
  );

  const clinCounts = kpis?.clinical_counts || {};
  const clinSummarySub = [
    clinCounts.lab ? `${clinCounts.lab} labs` : '',
    clinCounts.encounter ? `${clinCounts.encounter} visits` : '',
    clinCounts.medication ? `${clinCounts.medication} Rx` : '',
    clinCounts.genetic_report ? `${clinCounts.genetic_report} DNA` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const handleCommandSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = commandInput.trim();
    if (!q) {
      setTab('labs');
      return;
    }
    setClinicalQuery(q);
    setClinicalSubView('records');
    setClinicalPage(0);
    setTab('labs');
  };

  const handleAskHealthAI = () => {
    const q = commandInput.trim() || 'Summarize my health trends, key lab changes, and surgical history.';
    const params = new URLSearchParams({
      q,
      domain: 'Health',
      from: 'health',
    });
    if (selectedYear != null) {
      params.set('year_from', String(selectedYear));
      params.set('year_to', String(selectedYear));
    }
    navigate(`/chat?${params.toString()}`);
  };

  const weightMetricMeta: Record<OverviewWeightMetric, { label: string; unit: string; color: string }> = {
    weight_lb: { label: 'Weight', unit: 'lb', color: '#4054b2' },
    body_fat_pct: { label: 'Body Fat', unit: '%', color: '#d97706' },
    muscle_pct: { label: 'Muscle', unit: '%', color: '#0284c7' },
    bmi: { label: 'BMI', unit: '', color: '#7c3aed' },
  };

  return (
    <div className="space-y-5">
      {/* 1. DASHBOARD-INSPIRED HERO HEADER + HEALTH COMMAND BAR */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-stone-900">Personal Health Hub</h1>
              <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200/80">
                Archive Span: {spanLabel}
              </span>
              {selectedYear != null && (
                <button
                  type="button"
                  onClick={() => setSelectedYear(null)}
                  className="inline-flex items-center gap-1 rounded-full bg-stone-900 px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-stone-700"
                >
                  Year: {selectedYear}
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Longitudinal health archive across biometrics, sleep, workouts, clinical labs, care team visits, and genetics.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedYear === null ? 'all' : String(selectedYear)}
              onChange={(e) => setSelectedYear(e.target.value === 'all' ? null : Number(e.target.value))}
              className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-800 shadow-2xs focus:border-teal-600 focus:outline-none"
            >
              <option value="all">All Years ({spanLabel})</option>
              {(overview?.available_years || []).map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
            <Link
              to="/reader?domain=Health"
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
            >
              <BookOpen className="h-3.5 w-3.5 text-teal-700" />
              Health in Reader
            </Link>
          </div>
        </div>

        {/* Health Search + Ask AI Bar */}
        <form onSubmit={handleCommandSearch} className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder="Search labs, diagnoses, medications, doctors, or ask AI about your health history..."
              className="w-full rounded-xl border border-stone-300 bg-stone-50/70 py-2 pr-4 pl-10 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-stone-800 sm:flex-none"
            >
              <Search className="h-3.5 w-3.5" />
              Search Records
            </button>
            <button
              type="button"
              onClick={handleAskHealthAI}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100 sm:flex-none"
            >
              <Bot className="h-3.5 w-3.5 text-teal-700" />
              Ask AI Chat
            </button>
          </div>
        </form>
      </section>

      {/* 2. FIVE-TAB PRIMARY NAVIGATION */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-stone-200 bg-white p-1 text-xs font-medium shadow-2xs">
          {(
            [
              ['overview', 'Overview & Anatomy'],
              ['biometrics', 'Biometrics & Sleep'],
              ['workouts', 'Workouts'],
              ['labs', 'Labs & Clinical'],
              ['genetics', '23andMe Genetics'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-lg px-3.5 py-1.5 transition-colors ${
                tab === key ? 'bg-teal-700 text-white shadow-2xs' : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
              }`}
            >
              {label}
              {key === 'labs' && flaggedLabsCount > 0 && (
                <span
                  className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    tab === key ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {flaggedLabsCount}
                </span>
              )}
            </button>
          ))}
        </div>

        {(tab === 'overview' || tab === 'biometrics') && milestones.length > 0 && (
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 shadow-2xs">
            <input
              type="checkbox"
              checked={showMilestones}
              onChange={(e) => setShowMilestones(e.target.checked)}
              className="rounded border-stone-300 text-rose-600 focus:ring-rose-500"
            />
            <span>Overlay Surgical Milestones</span>
          </label>
        )}
      </div>

      {/* 3. UPGRADED EXPANDABLE BANNER: IMPORTED HEALTH SOURCES (with Platform Filters & Record Counts) */}
      <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs">
        <button
          type="button"
          onClick={() => setSourcesExpanded((v) => !v)}
          className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-stone-50/70"
        >
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <FileHeart className="h-4 w-4 text-teal-700" />
              <span className="text-sm font-semibold text-stone-900">Imported Health Sources</span>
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
          <div className="border-t border-stone-200 bg-stone-50/50 px-4 py-3 space-y-3">
            {platformNames.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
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

            <div className="max-h-96 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                  <tr>
                    <th className="px-2 py-2">Source Title</th>
                    <th className="px-2 py-2">Platform</th>
                    <th className="px-2 py-2">Type</th>
                    <th className="px-2 py-2 text-right">Indexed Records</th>
                    <th className="px-2 py-2">Date</th>
                    <th className="px-2 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {filteredSources.map((item) => {
                    const recParts = [
                      item.daily_count ? `${item.daily_count.toLocaleString()}d` : '',
                      item.workout_count ? `${item.workout_count.toLocaleString()} wk` : '',
                      item.clinical_count ? `${item.clinical_count.toLocaleString()} clin` : '',
                    ].filter(Boolean);
                    return (
                      <tr key={item.id} className="hover:bg-white">
                        <td className="px-2 py-2 font-medium text-stone-900">{item.title}</td>
                        <td className="px-2 py-2 text-stone-600">{formatSourcePlatform(item.source_platform)}</td>
                        <td className="px-2 py-2 text-stone-500">{formatContentType(item.content_type)}</td>
                        <td className="px-2 py-2 text-right font-mono text-[11px] text-stone-500">
                          {recParts.length ? recParts.join(' · ') : '—'}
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
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* 4. 6 CLICKABLE LONGITUDINAL KPI CARDS */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <KpiCard
          label={selectedYear ? `Weight (${selectedYear})` : 'Weight (Avg)'}
          value={kpis?.avg_weight_lb != null ? `${kpis.avg_weight_lb} lb` : '—'}
          sub={
            kpis?.weight_days
              ? `${kpis.weight_min_lb}–${kpis.weight_max_lb} lb${kpis.avg_body_fat_pct != null ? ` · ${kpis.avg_body_fat_pct}% BF` : ''}`
              : 'No weigh-in records'
          }
          icon={Scale}
          active={tab === 'biometrics'}
          onClick={() => setTab('biometrics')}
        />
        <KpiCard
          label={selectedYear ? `Steps (${selectedYear})` : 'Steps (Avg)'}
          value={kpis?.avg_steps != null ? `${Math.round(kpis.avg_steps).toLocaleString()} / d` : '—'}
          sub={kpis?.step_days ? `${kpis.step_days.toLocaleString()} tracked days` : 'No step records'}
          icon={Footprints}
          active={tab === 'biometrics'}
          onClick={() => setTab('biometrics')}
        />
        <KpiCard
          label={selectedYear ? `Sleep (${selectedYear})` : 'Sleep (Avg)'}
          value={kpis?.avg_sleep_hr != null ? `${kpis.avg_sleep_hr.toFixed(2)} hrs` : '—'}
          sub={kpis?.sleep_nights ? `${kpis.sleep_nights.toLocaleString()} tracked nights` : 'No sleep records'}
          icon={Moon}
          active={tab === 'biometrics'}
          onClick={() => setTab('biometrics')}
        />
        <KpiCard
          label={selectedYear ? `Resting HR (${selectedYear})` : 'Resting HR'}
          value={kpis?.avg_rhr != null ? `${kpis.avg_rhr} bpm` : '—'}
          sub={
            [
              kpis?.avg_vo2max != null ? `VO2 ${kpis.avg_vo2max}` : '',
              kpis?.avg_hrv != null ? `HRV ${kpis.avg_hrv} ms` : '',
              !kpis?.avg_vo2max && !kpis?.avg_hrv && kpis?.rhr_days ? `${kpis.rhr_days.toLocaleString()} days` : '',
            ]
              .filter(Boolean)
              .join(' · ') || 'No cardio records'
          }
          icon={Activity}
          active={tab === 'biometrics'}
          onClick={() => setTab('biometrics')}
        />
        <KpiCard
          label="Workouts"
          value={`${(kpis?.total_workouts ?? 0).toLocaleString()}`}
          sub="Walks, Sport, Racquetball & Bike"
          icon={Dumbbell}
          active={tab === 'workouts'}
          onClick={() => setTab('workouts')}
        />
        <KpiCard
          label="Clinical Records"
          value={`${(kpis?.total_clinical_records ?? 0).toLocaleString()}`}
          sub={clinSummarySub || 'Labs, visits, meds & DNA'}
          icon={HeartPulse}
          active={tab === 'labs'}
          onClick={() => setTab('labs')}
        />
      </div>

      {isLoading ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
          Loading longitudinal health data...
        </div>
      ) : (
        <>
          {/* ==================== TAB 1: OVERVIEW & ANATOMY ==================== */}
          {tab === 'overview' && (
            <div className="space-y-5">
              {/* Interactive Multi-Year Health Coverage Strip */}
              <HealthCoverageStrip
                yearly={overview?.yearly_summary || []}
                selectedYear={selectedYear}
                onSelectYear={setSelectedYear}
              />

              {/* 1. INTERACTIVE ANATOMY (LEFT) + STEPS & SLEEP STACKED (RIGHT) */}
              <div className="grid gap-5 lg:grid-cols-12">
                {/* Left 6 Cols: Deep-Atlas-Navy Interactive Anatomy & Surgical History */}
                <div className="flex flex-col justify-between rounded-2xl bg-teal-950 p-5 text-white shadow-sm lg:col-span-6">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold tracking-tight text-white">Interactive Anatomy &amp; Surgical History</h2>
                        <p className="mt-0.5 text-xs text-teal-200/80">
                          Click any glowing marker for plain-English context &amp; surgical records
                        </p>
                      </div>
                      <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-teal-100">
                        {regions.length} Regions
                      </span>
                    </div>

                    <div className="relative mx-auto mt-3 h-[430px] w-full select-none overflow-visible rounded-xl bg-teal-950">
                      <img
                        src={assetUrl('anatomy-body.jpg')}
                        alt="3D Translucent Human Anatomy"
                        className="pointer-events-none mx-auto h-full w-auto object-contain"
                      />

                      {regions.map((r) => {
                        const isSel = activeRegion?.id === r.id;
                        const pinCls = PIN_COLORS[r.tone] || PIN_COLORS.teal;
                        const alignLeft = r.side === 'left';
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => setSelectedRegionId(r.id)}
                            style={{ left: `${r.pin_x}%`, top: `${r.pin_y}%` }}
                            className={`group absolute -translate-y-1/2 flex items-center gap-1.5 ${
                              alignLeft ? '-translate-x-full flex-row' : 'flex-row'
                            }`}
                          >
                            {alignLeft && (
                              <span
                                className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold backdrop-blur-xs transition-all ${
                                  isSel
                                    ? 'bg-white text-stone-900 shadow-sm'
                                    : 'bg-stone-950/90 text-teal-50 ring-1 ring-teal-300/35 group-hover:bg-white group-hover:text-stone-900'
                                }`}
                              >
                                {r.short}
                              </span>
                            )}
                            <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                              {isSel && <span className={`absolute inline-flex h-6 w-6 animate-ping rounded-full opacity-60 ${pinCls.bg}`} />}
                              <span className={`relative inline-flex h-3.5 w-3.5 rounded-full border-2 border-white shadow-sm ${pinCls.bg}`} />
                            </span>
                            {!alignLeft && (
                              <span
                                className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold backdrop-blur-xs transition-all ${
                                  isSel
                                    ? 'bg-white text-stone-900 shadow-sm'
                                    : 'bg-stone-950/90 text-teal-50 ring-1 ring-teal-300/35 group-hover:bg-white group-hover:text-stone-900'
                                }`}
                              >
                                {r.short}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {regions.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setSelectedRegionId(r.id)}
                          className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                            activeRegion?.id === r.id
                              ? 'bg-teal-400 text-stone-950 font-semibold'
                              : 'bg-white/10 text-teal-100 hover:bg-white/20'
                          }`}
                        >
                          {r.short}
                        </button>
                      ))}
                    </div>
                  </div>

                  {activeRegion && (
                    <div className="mt-4 rounded-xl border border-teal-400/20 bg-white/10 p-3.5 backdrop-blur-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-white">{activeRegion.title}</h3>
                        {activeRegion.year_span && (
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PIN_COLORS[activeRegion.tone].badge}`}>
                            {activeRegion.year_span}
                          </span>
                        )}
                      </div>
                      <p className="mt-2 rounded-lg bg-black/20 px-2.5 py-2 text-xs leading-relaxed text-teal-50">
                        <span className="font-semibold text-teal-300">In plain terms: </span>
                        {activeRegion.plain_term}
                      </p>
                      <div className="mt-2.5 flex items-center justify-between text-xs">
                        <span className="text-teal-200/80">{activeRegion.events.length} linked clinical record(s)</span>
                        <button
                          type="button"
                          onClick={() => setAnatomyDrawerOpen(true)}
                          className="font-semibold text-teal-300 hover:text-white hover:underline"
                        >
                          View Full Clinical Details →
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right 6 Cols: Average Daily Steps + Nightly Sleep Duration Stacked */}
                <div className="flex flex-col gap-5 lg:col-span-6">
                  <div className="flex flex-1 flex-col rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-stone-900">
                          Average Daily Steps ({selectedYear ? `${selectedYear}` : 'By Year'})
                        </h2>
                        <p className="mb-3 text-xs text-stone-500">
                          {selectedYear ? `${selectedYear} Avg` : 'All-Years Avg'}:{' '}
                          <strong>{kpis?.avg_steps ? Math.round(kpis.avg_steps).toLocaleString() : '—'} steps/day</strong>{' '}
                          across {(kpis?.step_days ?? 0).toLocaleString()} tracked days
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('biometrics')}
                        className="text-xs font-semibold text-teal-700 hover:underline"
                      >
                        Activity Details →
                      </button>
                    </div>
                    <div className="min-h-64 w-full flex-1">
                      <ResponsiveContainer width="100%" height="100%" minHeight={256}>
                        <BarChart
                          data={overviewStepsData}
                          onClick={(state) => {
                            const lbl = state?.activeLabel ? String(state.activeLabel) : '';
                            if (!selectedYear && /^\d{4}$/.test(lbl)) {
                              setSelectedYear(Number(lbl));
                            } else if (selectedYear && /^\d{4}-\d{2}-\d{2}$/.test(lbl)) {
                              setDayDrawerDate(lbl);
                            }
                          }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                          <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={20} />
                          <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={48} />
                          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                          {kpis?.avg_steps != null && (
                            <ReferenceLine
                              y={Math.round(kpis.avg_steps)}
                              stroke="#626f91"
                              strokeDasharray="4 4"
                              label={{
                                value: `Avg ${Math.round(kpis.avg_steps).toLocaleString()}`,
                                position: 'insideTopRight',
                                fontSize: 11,
                                fill: '#4b5574',
                              }}
                            />
                          )}
                          {showMilestones &&
                            milestones.map((m) => {
                              const xKey = selectedYear ? m.date_day : m.date_day.slice(0, 4);
                              if (!overviewStepsLabels.has(xKey)) return null;
                              return (
                                <ReferenceLine
                                  key={`step-${m.date_day}`}
                                  x={xKey}
                                  stroke="#e11d48"
                                  strokeDasharray="3 3"
                                  label={{ value: m.short_label, position: 'insideTopLeft', fontSize: 10, fill: '#be123c' }}
                                />
                              );
                            })}
                          <Bar dataKey="value" name="Daily Steps" fill="#4054b2" radius={[5, 5, 0, 0]} className="cursor-pointer" />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="flex flex-1 flex-col rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-stone-900">
                          Nightly Sleep Duration ({selectedYear ? `${selectedYear}` : 'By Year'})
                        </h2>
                        <p className="mb-3 text-xs text-stone-500">
                          {selectedYear ? `${selectedYear} Avg` : 'All-Years Avg'}:{' '}
                          <strong>{kpis?.avg_sleep_hr?.toFixed(2) ?? '—'} hrs/night</strong> across{' '}
                          {(kpis?.sleep_nights ?? 0).toLocaleString()} tracked nights
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('biometrics')}
                        className="text-xs font-semibold text-teal-700 hover:underline"
                      >
                        Sleep Stages →
                      </button>
                    </div>
                    <div className="min-h-64 w-full flex-1">
                      <ResponsiveContainer width="100%" height="100%" minHeight={256}>
                        <LineChart
                          data={
                            selectedYear
                              ? (overview?.series || [])
                                  .filter((p) => p.sleep_hr != null)
                                  .map((p) => ({ label: p.label, value: p.sleep_hr }))
                              : (overview?.yearly_summary || [])
                                  .filter((y) => y.avg_sleep_hr != null && y.avg_sleep_hr > 3)
                                  .map((y) => ({ label: String(y.year), value: y.avg_sleep_hr }))
                          }
                          onClick={(state) => {
                            const lbl = state?.activeLabel ? String(state.activeLabel) : '';
                            if (selectedYear && /^\d{4}-\d{2}-\d{2}$/.test(lbl)) {
                              setDayDrawerDate(lbl);
                            }
                          }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                          <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={20} />
                          <YAxis domain={[4.5, 8.5]} tick={{ fontSize: 11, fill: '#626f91' }} width={40} />
                          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                          {kpis?.avg_sleep_hr != null && (
                            <ReferenceLine
                              y={kpis.avg_sleep_hr}
                              stroke="#626f91"
                              strokeDasharray="4 4"
                              label={{ value: `Avg ${kpis.avg_sleep_hr.toFixed(1)} hrs`, position: 'insideTopRight', fontSize: 11, fill: '#4b5574' }}
                            />
                          )}
                          <Line
                            type="monotone"
                            dataKey="value"
                            name="Sleep (hrs)"
                            stroke="#7c3aed"
                            strokeWidth={2.5}
                            dot={{ r: 3.5 }}
                            connectNulls={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. FULL-WIDTH WEIGHT & BODY COMPOSITION OVER TIME */}
              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-stone-900">
                      {weightMetricMeta[overviewWeightMetric].label} Over Time (
                      {selectedYear ? `${selectedYear} Daily` : `Monthly Averages · ${spanLabel}`})
                    </h2>
                    <p className="text-xs text-stone-500">
                      {selectedYear ? `${selectedYear} Avg` : 'All-Years Avg'}:{' '}
                      <strong>{kpis?.avg_weight_lb ?? '—'} lb</strong> across{' '}
                      {(kpis?.weight_days ?? 0).toLocaleString()} weigh-in days · Range: {kpis?.weight_min_lb ?? '—'}–
                      {kpis?.weight_max_lb ?? '—'} lb
                    </p>
                  </div>
                  <div className="inline-flex flex-wrap rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
                    {(
                      [
                        ['weight_lb', 'Weight (lb)'],
                        ['body_fat_pct', 'Body Fat %'],
                        ['muscle_pct', 'Muscle %'],
                        ['bmi', 'BMI'],
                      ] as [OverviewWeightMetric, string][]
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setOverviewWeightMetric(k)}
                        className={`rounded-md px-2.5 py-1 transition-colors ${
                          overviewWeightMetric === k ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={overviewWeightData}
                      margin={{ top: 10, right: 20, left: 0, bottom: 0 }}
                      onClick={(state) => {
                        const lbl = state?.activeLabel ? String(state.activeLabel) : '';
                        if (selectedYear && /^\d{4}-\d{2}-\d{2}$/.test(lbl)) {
                          setDayDrawerDate(lbl);
                        }
                      }}
                    >
                      <defs>
                        <linearGradient id="wtFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={weightMetricMeta[overviewWeightMetric].color} stopOpacity={0.25} />
                          <stop offset="95%" stopColor={weightMetricMeta[overviewWeightMetric].color} stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={28} />
                      <YAxis domain={['dataMin - 3', 'dataMax + 3']} tick={{ fontSize: 11, fill: '#626f91' }} width={44} />
                      <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                      {overviewWeightMetric === 'weight_lb' && kpis?.avg_weight_lb != null && (
                        <ReferenceLine
                          y={kpis.avg_weight_lb}
                          stroke="#626f91"
                          strokeDasharray="4 4"
                          label={{ value: `Avg ${kpis.avg_weight_lb} lb`, position: 'insideTopRight', fontSize: 11, fill: '#4b5574' }}
                        />
                      )}
                      {showMilestones &&
                        milestones.map((m) => {
                          const targetX = selectedYear ? m.date_day : m.year_month;
                          if (!overviewWeightLabels.has(targetX)) return null;
                          return (
                            <ReferenceLine
                              key={`wt-${m.date_day}`}
                              x={targetX}
                              stroke="#e11d48"
                              strokeDasharray="3 3"
                              label={{ value: m.short_label, position: 'insideTopLeft', fontSize: 10, fill: '#be123c' }}
                            />
                          );
                        })}
                      <Area
                        type="monotone"
                        dataKey={overviewWeightMetric}
                        name={`${weightMetricMeta[overviewWeightMetric].label}${weightMetricMeta[overviewWeightMetric].unit ? ` (${weightMetricMeta[overviewWeightMetric].unit})` : ''}`}
                        stroke={weightMetricMeta[overviewWeightMetric].color}
                        strokeWidth={2.4}
                        fill="url(#wtFill)"
                        connectNulls
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* 3. 365-DAY BIOMETRIC CALENDAR HEATMAP */}
              <HealthCalendarHeatmap
                year={overview?.heatmap_year ?? null}
                days={overview?.heatmap_days || []}
                onSelectDay={(d) => setDayDrawerDate(d)}
              />

              {/* 4. KEY LABS + WORKOUT SESSIONS SIDE BY SIDE */}
              <div className="grid gap-5 lg:grid-cols-2">
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-stone-900">Key &amp; Flagged Labs</h3>
                      {flaggedLabsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setLabsAbnormalOnly(true);
                            setTab('labs');
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-200"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          {flaggedLabsCount} Flagged
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('labs')}
                      className="text-xs font-semibold text-teal-700 hover:underline"
                    >
                      All {labSeries.length} Labs →
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {labSeries
                      .filter((s) => ['Triglycerides', 'Total Cholesterol', 'Hemoglobin A1c', 'HDL Cholesterol'].includes(s.name))
                      .slice(0, 4)
                      .map((lab) => {
                        const first = lab.points[0];
                        const last = lab.points[lab.points.length - 1];
                        return (
                          <button
                            key={lab.name}
                            type="button"
                            onClick={() => {
                              setSelectedLabName(lab.name);
                              setTab('labs');
                            }}
                            className="flex w-full items-center justify-between rounded-xl border border-stone-100 bg-stone-50/70 px-3 py-2 text-left transition-colors hover:border-teal-300 hover:bg-teal-50/40"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-stone-900">{lab.name}</div>
                              <div className="text-[11px] text-stone-500">
                                {first.date_day.slice(0, 4)}–{last.date_day.slice(0, 4)} · {lab.count} results
                                {lab.ref_label ? ` · Normal: ${lab.ref_label}` : ''}
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <div className="font-mono text-xs font-semibold text-teal-800">
                                {first.value} → {last.value}{' '}
                                <span className="font-sans font-normal text-stone-500">{lab.unit}</span>
                              </div>
                              {flagLabel(lab.abnormal_flag) && (
                                <span
                                  className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${flagBadgeClass(lab.abnormal_flag)}`}
                                >
                                  {flagLabel(lab.abnormal_flag)}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                </div>

                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-stone-900">
                      Workout Sessions ({(kpis?.total_workouts ?? 0).toLocaleString()})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setTab('workouts')}
                      className="text-xs font-semibold text-teal-700 hover:underline"
                    >
                      Details →
                    </button>
                  </div>
                  <div className="space-y-3">
                    {(workoutsData?.by_activity || []).slice(0, 6).map((act) => {
                      const maxCnt = workoutsData?.by_activity[0]?.count || 1;
                      const pct = Math.max(4, Math.round((act.count / maxCnt) * 100));
                      return (
                        <button
                          key={act.activity_type}
                          type="button"
                          onClick={() => {
                            setWorkoutActivity(act.activity_type);
                            setWorkoutPage(0);
                            setTab('workouts');
                          }}
                          className="block w-full space-y-1 text-left text-xs hover:opacity-85"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-stone-800">{act.activity_type}</span>
                            <span className="font-mono text-stone-600">
                              {act.count.toLocaleString()} · {act.total_hours} hrs
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                            <div className="h-full rounded-full bg-teal-600" style={{ width: `${pct}%` }} />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 2: BIOMETRICS & SLEEP ==================== */}
          {tab === 'biometrics' && (
            <HealthBiometricsTab
              series={overview?.series || []}
              selectedYear={selectedYear}
              spanLabel={spanLabel}
              milestones={milestones}
              showMilestones={showMilestones}
              onSelectDay={(d) => setDayDrawerDate(d)}
            />
          )}

          {/* ==================== TAB 3: WORKOUTS ==================== */}
          {tab === 'workouts' && (
            <div className="space-y-5">
              {/* Workout Summary Strip */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="text-[11px] font-medium text-stone-500">Matching Sessions</div>
                  <div className="mt-1 font-mono text-lg font-bold text-stone-900">
                    {(workoutsData?.summary?.total_sessions ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="text-[11px] font-medium text-stone-500">Total Logged Time</div>
                  <div className="mt-1 font-mono text-lg font-bold text-stone-900">
                    {(workoutsData?.summary?.total_hours ?? 0).toLocaleString()} hrs
                  </div>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
                  <div className="text-[11px] font-medium text-stone-500">Average Session</div>
                  <div className="mt-1 font-mono text-lg font-bold text-stone-900">
                    {workoutsData?.summary?.avg_duration_min != null
                      ? `${Math.round(workoutsData.summary.avg_duration_min)} min`
                      : '—'}
                  </div>
                </div>
              </div>

              <div className="grid gap-5 lg:grid-cols-12">
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs lg:col-span-5">
                  <h2 className="text-sm font-bold text-stone-900">Workout Sessions by Activity</h2>
                  <p className="mb-3 text-xs text-stone-500">Click any activity to filter the session log below</p>
                  <div className="space-y-2.5">
                    {(workoutsData?.by_activity || []).slice(0, 10).map((act) => {
                      const maxCnt = workoutsData?.by_activity[0]?.count || 1;
                      const pct = Math.max(4, Math.round((act.count / maxCnt) * 100));
                      const active = workoutActivity === act.activity_type;
                      return (
                        <button
                          key={act.activity_type}
                          type="button"
                          onClick={() => {
                            setWorkoutActivity(active ? '' : act.activity_type);
                            setWorkoutPage(0);
                          }}
                          className={`block w-full rounded-xl border p-2.5 text-left text-xs transition-colors ${
                            active ? 'border-teal-500 bg-teal-50/70' : 'border-stone-100 hover:border-stone-300'
                          }`}
                        >
                          <div className="flex items-center justify-between font-medium">
                            <span className="text-stone-900">{act.activity_type}</span>
                            <span className="font-mono text-stone-600">
                              {act.count.toLocaleString()} · {act.total_hours} hrs
                            </span>
                          </div>
                          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-stone-100">
                            <div className="h-full rounded-full bg-teal-600" style={{ width: `${pct}%` }} />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs lg:col-span-7">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-stone-900">
                        Workout Cadence ({workoutCadence === 'yearly' ? 'By Year' : 'By Month'})
                      </h2>
                      <p className="text-xs text-stone-500">Exercise frequency across your archive</p>
                    </div>
                    <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
                      <button
                        type="button"
                        onClick={() => setWorkoutCadence('yearly')}
                        className={`rounded-md px-2.5 py-1 ${
                          workoutCadence === 'yearly' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500'
                        }`}
                      >
                        Yearly
                      </button>
                      <button
                        type="button"
                        onClick={() => setWorkoutCadence('monthly')}
                        className={`rounded-md px-2.5 py-1 ${
                          workoutCadence === 'monthly' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500'
                        }`}
                      >
                        Monthly
                      </button>
                    </div>
                  </div>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      {workoutCadence === 'yearly' ? (
                        <BarChart
                          data={(overview?.yearly_summary || []).filter((y) => y.workouts > 0)}
                          onClick={(state) => {
                            const yr = Number(state?.activeLabel);
                            if (yr) setSelectedYear(selectedYear === yr ? null : yr);
                          }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                          <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={40} />
                          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                          <Bar dataKey="workouts" name="Workout Sessions" fill="#4054b2" radius={[5, 5, 0, 0]} className="cursor-pointer" />
                        </BarChart>
                      ) : (
                        <BarChart data={workoutsData?.monthly || []}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                          <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={24} />
                          <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={40} />
                          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                          <Bar dataKey="count" name="Sessions" fill="#4054b2" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      )}
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-stone-900">
                      Session Log {workoutActivity ? `· ${workoutActivity}` : ''} (
                      {(workoutsData?.total_count ?? 0).toLocaleString()} total)
                    </h3>
                    {workoutActivity && (
                      <button
                        type="button"
                        onClick={() => {
                          setWorkoutActivity('');
                          setWorkoutPage(0);
                        }}
                        className="text-xs font-medium text-teal-700 hover:underline"
                      >
                        Clear filter
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-stone-400" />
                    <input
                      type="text"
                      value={workoutQuery}
                      onChange={(e) => {
                        setWorkoutQuery(e.target.value);
                        setWorkoutPage(0);
                      }}
                      placeholder="Filter activity or date..."
                      className="rounded-lg border border-stone-300 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="max-h-[420px] overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Start</th>
                        <th className="px-3 py-2">Activity</th>
                        <th className="px-3 py-2">Duration</th>
                        <th className="px-3 py-2">Source</th>
                        <th className="px-3 py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {(workoutsData?.workouts || []).map((w) => (
                        <tr key={w.id} className="hover:bg-stone-50">
                          <td className="px-3 py-2 font-mono text-stone-600">
                            <button
                              type="button"
                              onClick={() => setDayDrawerDate(w.date_day)}
                              className="hover:text-teal-700 hover:underline"
                            >
                              {w.date_day}
                            </button>
                          </td>
                          <td className="px-3 py-2 font-mono text-stone-500">{formatTimeFromIso(w.started_at)}</td>
                          <td className="px-3 py-2 font-medium text-stone-900">{w.activity_type}</td>
                          <td className="px-3 py-2 text-stone-600">
                            {w.duration_sec ? `${Math.round(w.duration_sec / 60)} min` : '—'}
                          </td>
                          <td className="px-3 py-2 text-stone-500">{formatSourcePlatform(w.source_platform)}</td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-3">
                              <Link
                                to={`/timeline?date=${encodeURIComponent(w.date_day)}`}
                                className="inline-flex items-center gap-1 text-stone-600 hover:text-teal-700"
                              >
                                <Calendar className="h-3 w-3" />
                                Timeline
                              </Link>
                              <button
                                type="button"
                                onClick={() => setInspectItemId(w.item_id)}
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

                {/* Pagination */}
                {(workoutsData?.total_count ?? 0) > WORKOUT_PAGE_SIZE && (
                  <div className="flex items-center justify-between border-t border-stone-100 pt-3 text-xs text-stone-600">
                    <span>
                      Showing {workoutPage * WORKOUT_PAGE_SIZE + 1}–
                      {Math.min((workoutPage + 1) * WORKOUT_PAGE_SIZE, workoutsData!.total_count)} of{' '}
                      {workoutsData!.total_count.toLocaleString()}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={workoutPage === 0}
                        onClick={() => setWorkoutPage((p) => Math.max(0, p - 1))}
                        className="rounded-lg border border-stone-300 px-3 py-1 font-medium hover:bg-stone-50 disabled:opacity-40"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={(workoutPage + 1) * WORKOUT_PAGE_SIZE >= workoutsData!.total_count}
                        onClick={() => setWorkoutPage((p) => p + 1)}
                        className="rounded-lg border border-stone-300 px-3 py-1 font-medium hover:bg-stone-50 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 4: LABS & CLINICAL ==================== */}
          {tab === 'labs' && (
            <div className="space-y-5">
              {/* 1. ALL LAB SERIES EXPLORER (Unlocks all 73+ normalized labs) */}
              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-stone-900">
                      Labs Over Time ({filteredLabSeries.length} of {labSeries.length} Tracked Biomarkers)
                    </h2>
                    <p className="text-xs text-stone-500">
                      Filter by clinical panel, search any biomarker, or isolate flagged results.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setLabsAbnormalOnly((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        labsAbnormalOnly
                          ? 'border-amber-500 bg-amber-100 text-amber-900'
                          : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
                      }`}
                    >
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                      Flagged Only ({flaggedLabsCount})
                    </button>
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-stone-400" />
                      <input
                        type="text"
                        value={labSearch}
                        onChange={(e) => setLabSearch(e.target.value)}
                        placeholder="Search biomarkers..."
                        className="rounded-lg border border-stone-300 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Lab Panel Category Pills */}
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {LAB_CATEGORIES.map((cat) => {
                    const cnt =
                      cat === 'All'
                        ? labSeries.length
                        : labSeries.filter((s) => s.category === cat).length;
                    if (cat !== 'All' && cnt === 0) return null;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setLabCategory(cat)}
                        className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                          labCategory === cat
                            ? 'bg-teal-700 text-white'
                            : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                        }`}
                      >
                        {cat} ({cnt})
                      </button>
                    );
                  })}
                </div>

                {/* Lab Cards Grid */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {(showAllLabCards ? filteredLabSeries : filteredLabSeries.slice(0, 12)).map((lab) => {
                    const first = lab.points[0];
                    const last = lab.points[lab.points.length - 1];
                    const avgVal =
                      lab.points.reduce((acc, p) => acc + p.value, 0) / Math.max(1, lab.points.length);
                    const isSel = activeLab?.name === lab.name;
                    return (
                      <button
                        key={lab.name}
                        type="button"
                        onClick={() => {
                          setSelectedLabName(lab.name);
                          updateParams({ lab: lab.name });
                        }}
                        className={`rounded-xl border p-3 text-left transition-all ${
                          isSel
                            ? 'border-teal-600 bg-teal-50/50 ring-1 ring-teal-200'
                            : 'border-stone-200 bg-stone-50/60 hover:border-teal-400'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-bold text-stone-900">{lab.name}</div>
                            <div className="text-[11px] text-stone-500">
                              Avg: {avgVal.toFixed(avgVal < 10 ? 2 : 0)} {lab.unit}
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="font-mono text-xs font-bold text-teal-800">
                              {first.value} → {last.value}
                            </div>
                            <div className="text-[10px] text-stone-500">
                              {first.date_day.slice(0, 4)}–{last.date_day.slice(0, 4)}
                            </div>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-stone-200/70 pt-1.5 text-[10px]">
                          <span className="truncate text-stone-500">
                            {lab.ref_label ? `Normal: ${lab.ref_label}` : lab.category}
                          </span>
                          {flagLabel(lab.abnormal_flag) && (
                            <span
                              className={`shrink-0 rounded-full px-1.5 py-0.5 font-semibold ${flagBadgeClass(lab.abnormal_flag)}`}
                            >
                              {flagLabel(lab.abnormal_flag)}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {filteredLabSeries.length > 12 && (
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllLabCards((v) => !v)}
                      className="rounded-lg border border-stone-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50"
                    >
                      {showAllLabCards
                        ? 'Show Fewer Lab Cards'
                        : `Show All ${filteredLabSeries.length} Biomarkers`}
                    </button>
                  </div>
                )}

                {activeLab && (() => {
                  const vals = activeLab.points.map((p) => p.value);
                  const allNums = [
                    ...vals,
                    ...(activeLab.ref_low != null ? [activeLab.ref_low] : []),
                    ...(activeLab.ref_high != null ? [activeLab.ref_high] : []),
                  ];
                  const rawMin = Math.min(...allNums);
                  const rawMax = Math.max(...allNums);
                  const pad = Math.max((rawMax - rawMin) * 0.15, rawMax === 0 ? 1 : Math.abs(rawMax) * 0.08);
                  const yMin = Math.max(0, Number((rawMin - pad).toFixed(2)));
                  const yMax = Number((rawMax + pad).toFixed(2));
                  const bandY1 = activeLab.ref_low != null ? activeLab.ref_low : yMin;
                  const bandY2 = activeLab.ref_high != null ? activeLab.ref_high : yMax;
                  const hasBand = activeLab.ref_low != null || activeLab.ref_high != null;

                  return (
                    <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-4">
                      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-stone-900">
                            {activeLab.name} — Change Over Time ({activeLab.min_day.slice(0, 4)} to {activeLab.latest_day.slice(0, 4)})
                          </h3>
                          {LAB_PLAIN_TERMS[activeLab.name] && (
                            <p className="mt-0.5 text-xs text-stone-600">
                              <strong className="text-teal-800">In plain terms: </strong>
                              {LAB_PLAIN_TERMS[activeLab.name]}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {activeLab.ref_label && (
                            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-900">
                              Normal value: {activeLab.ref_label}
                              {activeLab.ref_source === 'standard' ? ' (standard)' : ''}
                            </span>
                          )}
                          <span className="text-stone-500">{activeLab.count} dated results</span>
                        </div>
                      </div>
                      <div className="h-56 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={activeLab.points} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                            <XAxis dataKey="date_day" tick={{ fontSize: 11, fill: '#626f91' }} />
                            <YAxis domain={[yMin, yMax]} tick={{ fontSize: 11, fill: '#626f91' }} width={48} />
                            <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                            {hasBand && (
                              <ReferenceArea
                                y1={bandY1}
                                y2={bandY2}
                                fill="#10b981"
                                fillOpacity={0.1}
                                ifOverflow="extendDomain"
                              />
                            )}
                            {activeLab.ref_high != null && (
                              <ReferenceLine
                                y={activeLab.ref_high}
                                stroke="#059669"
                                strokeDasharray="4 4"
                                label={{
                                  value: `Normal <= ${activeLab.ref_high}`,
                                  position: 'insideTopRight',
                                  fontSize: 10,
                                  fill: '#047857',
                                }}
                              />
                            )}
                            {activeLab.ref_low != null && (
                              <ReferenceLine
                                y={activeLab.ref_low}
                                stroke="#059669"
                                strokeDasharray="4 4"
                                label={{
                                  value: `Normal >= ${activeLab.ref_low}`,
                                  position: 'insideBottomRight',
                                  fontSize: 10,
                                  fill: '#047857',
                                }}
                              />
                            )}
                            <Line
                              type="monotone"
                              dataKey="value"
                              name={`${activeLab.name}${activeLab.unit ? ` (${activeLab.unit})` : ''}`}
                              stroke="#4054b2"
                              strokeWidth={2.5}
                              dot={{ r: 4 }}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* 2. CLINICAL VITALS: BLOOD PRESSURE TREND (2006–2026) */}
              {(clinicalData?.blood_pressure_series?.length ?? 0) > 0 && (
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-stone-900">Clinical Blood Pressure Trend</h2>
                      <p className="text-xs text-stone-500">
                        Systolic &amp; diastolic readings from Kaiser Permanente and FollowMyHealth ({clinicalData!.blood_pressure_series.length} readings)
                      </p>
                    </div>
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-900">
                      Normal target: &lt; 120 / 80 mmHg
                    </span>
                  </div>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={clinicalData!.blood_pressure_series} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                        <XAxis dataKey="date_day" tick={{ fontSize: 11, fill: '#626f91' }} />
                        <YAxis domain={[50, 160]} tick={{ fontSize: 11, fill: '#626f91' }} width={40} />
                        <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <ReferenceLine y={120} stroke="#059669" strokeDasharray="4 4" />
                        <ReferenceLine y={80} stroke="#059669" strokeDasharray="4 4" />
                        <Line type="monotone" dataKey="systolic" name="Systolic (mmHg)" stroke="#e11d48" strokeWidth={2.2} dot={{ r: 3.5 }} />
                        <Line type="monotone" dataKey="diastolic" name="Diastolic (mmHg)" stroke="#0284c7" strokeWidth={2.2} dot={{ r: 3.5 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* 3. STRUCTURED CLINICAL SUB-VIEWS (All Records / Care Team / Medications / Immunizations) */}
              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
                  <div className="inline-flex flex-wrap gap-1 rounded-xl border border-stone-200 bg-stone-50 p-1 text-xs font-medium">
                    {(
                      [
                        ['records', 'All Clinical Records', FileHeart],
                        ['providers', `Care Team (${clinicalData?.providers?.length ?? 0})`, Stethoscope],
                        ['medications', `Medications (${clinicalData?.medications_summary?.length ?? 0})`, Pill],
                        ['immunizations', `Immunizations (${clinicalData?.immunizations?.length ?? 0})`, Syringe],
                      ] as [ClinicalSubView, string, React.ComponentType<{ className?: string }>][]
                    ).map(([k, lbl, Icon]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setClinicalSubView(k)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
                          clinicalSubView === k
                            ? 'bg-white text-stone-900 shadow-2xs font-semibold'
                            : 'text-stone-600 hover:text-stone-900'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 text-teal-700" />
                        {lbl}
                      </button>
                    ))}
                  </div>
                  {clinicalProvider && (
                    <button
                      type="button"
                      onClick={() => {
                        setClinicalProvider('');
                        setClinicalPage(0);
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 ring-1 ring-teal-200"
                    >
                      Provider: {clinicalProvider}
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {/* Sub-view A: All Clinical Records Table */}
                {clinicalSubView === 'records' && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5 text-xs">
                        {(
                          [
                            ['', 'All Types'],
                            ['encounter', 'Visits'],
                            ['condition', 'Conditions'],
                            ['medication', 'Medications'],
                            ['lab', 'Labs'],
                            ['vital', 'Vitals'],
                            ['procedure', 'Procedures'],
                            ['immunization', 'Immunizations'],
                            ['allergy', 'Allergies'],
                          ] as const
                        ).map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => {
                              setClinicalType(k);
                              setClinicalPage(0);
                            }}
                            className={`rounded-lg px-2.5 py-1 font-medium ${
                              clinicalType === k ? 'bg-teal-700 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                            }`}
                          >
                            {lbl} {k && clinicalData?.type_counts[k] ? `(${clinicalData.type_counts[k]})` : ''}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setClinicalAbnormalOnly((v) => !v);
                            setClinicalPage(0);
                          }}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                            clinicalAbnormalOnly
                              ? 'border-amber-500 bg-amber-100 text-amber-900'
                              : 'border-stone-300 bg-white text-stone-600 hover:bg-stone-50'
                          }`}
                        >
                          Flagged Only
                        </button>
                        <div className="relative">
                          <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-stone-400" />
                          <input
                            type="text"
                            value={clinicalQuery}
                            onChange={(e) => {
                              setClinicalQuery(e.target.value);
                              setClinicalPage(0);
                            }}
                            placeholder="Filter labs, diagnoses, doctors..."
                            className="rounded-lg border border-stone-300 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-teal-600 focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="max-h-[440px] overflow-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                          <tr>
                            <th className="px-3 py-2">Date</th>
                            <th className="px-3 py-2">Type</th>
                            <th className="px-3 py-2">Record</th>
                            <th className="px-3 py-2">Value / Detail</th>
                            <th className="px-3 py-2">Normal</th>
                            <th className="px-3 py-2">Provider / Source</th>
                            <th className="px-3 py-2 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {(clinicalData?.records || []).map((r) => (
                            <tr key={r.id} className="hover:bg-stone-50">
                              <td className="px-3 py-2 font-mono text-stone-500">
                                {r.date_day ? (
                                  <button
                                    type="button"
                                    onClick={() => setDayDrawerDate(r.date_day)}
                                    className="hover:text-teal-700 hover:underline"
                                  >
                                    {r.date_day}
                                  </button>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="px-3 py-2 capitalize text-stone-600">{r.record_type.replace('_', ' ')}</td>
                              <td className="px-3 py-2 font-medium text-stone-900">{r.name}</td>
                              <td className="px-3 py-2 text-stone-700">
                                <span className="inline-flex items-center gap-1.5">
                                  <span>{r.value_text || r.status || '—'}</span>
                                  {r.record_type === 'lab' && flagLabel(r.abnormal_flag) && (
                                    <span
                                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${flagBadgeClass(r.abnormal_flag)}`}
                                    >
                                      {flagLabel(r.abnormal_flag)}
                                    </span>
                                  )}
                                </span>
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-stone-500">
                                {r.ref_label || '—'}
                              </td>
                              <td className="px-3 py-2 text-stone-500">
                                <div className="truncate max-w-[180px]" title={r.provider || formatSourcePlatform(r.source_platform)}>
                                  {r.provider || formatSourcePlatform(r.source_platform)}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-right">
                                <div className="inline-flex items-center gap-2.5">
                                  {r.date_day && r.date_day.length === 10 && (
                                    <Link
                                      to={`/timeline?date=${encodeURIComponent(r.date_day)}`}
                                      className="text-stone-500 hover:text-teal-700"
                                      title="View day on Timeline"
                                    >
                                      <Calendar className="h-3.5 w-3.5" />
                                    </Link>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setInspectItemId(r.item_id)}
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

                    {(clinicalData?.total_count ?? 0) > CLINICAL_PAGE_SIZE && (
                      <div className="flex items-center justify-between border-t border-stone-100 pt-3 text-xs text-stone-600">
                        <span>
                          Showing {clinicalPage * CLINICAL_PAGE_SIZE + 1}–
                          {Math.min((clinicalPage + 1) * CLINICAL_PAGE_SIZE, clinicalData!.total_count)} of{' '}
                          {clinicalData!.total_count.toLocaleString()}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={clinicalPage === 0}
                            onClick={() => setClinicalPage((p) => Math.max(0, p - 1))}
                            className="rounded-lg border border-stone-300 px-3 py-1 font-medium hover:bg-stone-50 disabled:opacity-40"
                          >
                            Prev
                          </button>
                          <button
                            type="button"
                            disabled={(clinicalPage + 1) * CLINICAL_PAGE_SIZE >= clinicalData!.total_count}
                            onClick={() => setClinicalPage((p) => p + 1)}
                            className="rounded-lg border border-stone-300 px-3 py-1 font-medium hover:bg-stone-50 disabled:opacity-40"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Sub-view B: Care Team & Providers */}
                {clinicalSubView === 'providers' && (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {(clinicalData?.providers || []).map((p) => (
                      <button
                        key={p.provider}
                        type="button"
                        onClick={() => {
                          setClinicalProvider(p.provider);
                          setClinicalSubView('records');
                          setClinicalPage(0);
                        }}
                        className="rounded-xl border border-stone-200 bg-stone-50/60 p-3.5 text-left transition-colors hover:border-teal-400 hover:bg-teal-50/40"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-semibold text-xs text-stone-900">{p.provider}</div>
                          <span className="shrink-0 rounded-full bg-teal-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-teal-800">
                            {p.count} rec
                          </span>
                        </div>
                        <div className="mt-1 truncate text-[11px] text-stone-500">{p.institution || 'Clinical Provider'}</div>
                        {(p.first_day || p.last_day) && (
                          <div className="mt-1.5 font-mono text-[10px] text-stone-400">
                            {p.first_day?.slice(0, 4) || '—'} – {p.last_day?.slice(0, 4) || '—'}
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {/* Sub-view C: Medications Summary */}
                {clinicalSubView === 'medications' && (
                  <div className="max-h-[420px] overflow-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                        <tr>
                          <th className="px-3 py-2">Medication</th>
                          <th className="px-3 py-2">Date Span</th>
                          <th className="px-3 py-2">Entries</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2 text-right">Inspect</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {(clinicalData?.medications_summary || []).map((m, idx) => (
                          <tr key={`${m.name}-${idx}`} className="hover:bg-stone-50">
                            <td className="px-3 py-2 font-medium text-stone-900">{m.name}</td>
                            <td className="px-3 py-2 font-mono text-stone-500">
                              {m.first_day === m.last_day ? m.last_day || '—' : `${m.first_day} → ${m.last_day}`}
                            </td>
                            <td className="px-3 py-2 font-mono text-stone-600">{m.count}</td>
                            <td className="px-3 py-2 capitalize text-stone-500">{m.status || '—'}</td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => setInspectItemId(m.item_id)}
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
                )}

                {/* Sub-view D: Immunizations Chronological Card */}
                {clinicalSubView === 'immunizations' && (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {(clinicalData?.immunizations || []).map((imm) => (
                      <div
                        key={imm.id}
                        className="flex items-start justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50/60 px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <div className="font-mono text-[11px] font-semibold text-teal-800">{imm.date_day || 'Undated'}</div>
                          <div className="mt-0.5 font-medium text-stone-900">{imm.name}</div>
                          <div className="mt-0.5 text-[11px] text-stone-500">{imm.institution}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setInspectItemId(imm.item_id)}
                          className="shrink-0 font-medium text-teal-700 hover:underline"
                        >
                          Inspect
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 5: 23ANDME GENETICS ==================== */}
          {tab === 'genetics' && (
            <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Dna className="h-4 w-4 text-teal-700" />
                  <h2 className="text-sm font-bold text-stone-900">
                    23andMe Health Genetics ({filteredGenetics.length} of {geneticsList.length} Reports)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/family?tab=heritage')}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  View Ancestry in Family → DNA Heritage →
                </button>
              </div>

              {/* Summary KPI Chips + Search */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setGeneticsCategory('All')}
                    className={`rounded-lg px-2.5 py-1 font-medium ${
                      geneticsCategory === 'All' ? 'bg-teal-700 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    All ({geneticsList.length})
                  </button>
                  {geneticsCategories.map(([cat, cnt]) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setGeneticsCategory(cat)}
                      className={`rounded-lg px-2.5 py-1 font-medium ${
                        geneticsCategory === cat ? 'bg-teal-700 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                      }`}
                    >
                      {cat} ({cnt})
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-stone-400" />
                  <input
                    type="text"
                    value={geneticsQuery}
                    onChange={(e) => setGeneticsQuery(e.target.value)}
                    placeholder="Search genetic traits or reports..."
                    className="rounded-lg border border-stone-300 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-900">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" />
                <span>
                  {geneticsList.filter((g) => g.abnormal_flag === 'not_detected').length} carrier/health variants not detected ·{' '}
                  {geneticsList.filter((g) => g.abnormal_flag === 'normal').length} wellness &amp; trait summaries indexed.
                </span>
              </div>

              <div className="max-h-[480px] overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                    <tr>
                      <th className="px-3 py-2">Category</th>
                      <th className="px-3 py-2">Condition / Trait</th>
                      <th className="px-3 py-2">Result</th>
                      <th className="px-3 py-2 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {filteredGenetics.map((g) => (
                      <tr key={g.id} className="hover:bg-stone-50">
                        <td className="px-3 py-2 text-stone-500">{g.status}</td>
                        <td className="px-3 py-2 font-medium text-stone-900">{g.name}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              g.abnormal_flag === 'not_detected' || g.abnormal_flag === 'normal'
                                ? 'bg-emerald-50 text-emerald-800'
                                : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {g.value_text}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setInspectItemId(g.item_id)}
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
        </>
      )}

      {/* Standardized Slide-Out Drawers */}
      <HealthAnatomyDrawer
        region={anatomyDrawerOpen ? activeRegion : null}
        onClose={() => setAnatomyDrawerOpen(false)}
        onInspectItem={(id) => setInspectItemId(id)}
      />

      <HealthDayDrawer
        dateDay={dayDrawerDate}
        onClose={() => {
          setDayDrawerDate(null);
          if (searchParams.get('date')) updateParams({ date: null });
        }}
        onInspectItem={(id) => setInspectItemId(id)}
      />

      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={canonicalDomains}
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
  active = false,
  onClick,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  active?: boolean;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-medium text-stone-500">{label}</span>
        <span className="rounded-lg bg-teal-50 p-1.5 text-teal-700">
          <Icon className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="mt-2 truncate text-base font-bold text-stone-900">{value}</div>
      <div className="mt-0.5 truncate text-[11px] text-stone-500">{sub}</div>
    </>
  );

  if (!onClick) {
    return (
      <div className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-3.5 text-left shadow-2xs">
        {inner}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col justify-between rounded-2xl border bg-white p-3.5 text-left shadow-2xs transition-all ${
        active ? 'border-teal-600 ring-1 ring-teal-200' : 'border-stone-200 hover:border-teal-400'
      }`}
    >
      {inner}
    </button>
  );
}
