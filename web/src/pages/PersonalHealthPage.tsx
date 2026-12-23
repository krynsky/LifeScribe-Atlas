import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Dna,
  Dumbbell,
  FileHeart,
  Footprints,
  HeartPulse,
  Moon,
  Scale,
  Search,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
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
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { formatContentType, formatSourcePlatform } from '../lib/labels';

type HealthTab = 'overview' | 'workouts' | 'labs' | 'genetics';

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

function flagBadgeClass(flag: string): string {
  if (flag === 'high' || flag === 'low' || flag === 'abnormal') {
    return 'bg-amber-100 text-amber-800';
  }
  if (flag === 'normal') {
    return 'bg-emerald-100 text-emerald-800';
  }
  return 'bg-stone-100 text-stone-600';
}

function flagLabel(flag: string): string {
  if (flag === 'high') return 'High';
  if (flag === 'low') return 'Low';
  if (flag === 'abnormal') return 'Abnormal';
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

export function PersonalHealthPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<HealthTab>('overview');
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [selectedRegionId, setSelectedRegionId] = useState<string>('l_knee');
  const [regionModalOpen, setRegionModalOpen] = useState(false);
  const [selectedLabName, setSelectedLabName] = useState<string>('');
  const [clinicalType, setClinicalType] = useState<string>('');
  const [clinicalQuery, setClinicalQuery] = useState<string>('');
  const [workoutActivity, setWorkoutActivity] = useState<string>('');
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  const { data: status } = useQuery({
    queryKey: ['system-status'],
    queryFn: api.getSystemStatus,
    staleTime: 60000,
  });

  const { data: overview, isLoading } = useQuery({
    queryKey: ['health-overview', selectedYear],
    queryFn: () => api.getHealthOverview(selectedYear),
  });

  const { data: workoutsData } = useQuery({
    queryKey: ['health-workouts', selectedYear, workoutActivity],
    queryFn: () => api.getHealthWorkouts({ year: selectedYear, activity_type: workoutActivity, limit: 150 }),
    enabled: tab === 'overview' || tab === 'workouts',
  });

  const { data: clinicalData } = useQuery({
    queryKey: ['health-clinical', clinicalType, clinicalQuery, selectedYear],
    queryFn: () =>
      api.getHealthClinical({
        record_type: clinicalType,
        q: clinicalQuery,
        year: selectedYear,
        limit: 250,
      }),
    enabled: tab === 'overview' || tab === 'labs' || tab === 'genetics',
  });

  const canonicalDomains = status?.taxonomy.domains || [];
  const kpis = overview?.kpis;
  const regions = overview?.anatomy_regions || [];
  const activeRegion = useMemo(
    () => regions.find((r) => r.id === selectedRegionId) || regions[0] || null,
    [regions, selectedRegionId],
  );

  const labSeries = clinicalData?.lab_series || [];
  const activeLab: HealthLabSeries | null = useMemo(() => {
    if (!labSeries.length) return null;
    if (selectedLabName) {
      const found = labSeries.find((s) => s.name === selectedLabName);
      if (found) return found;
    }
    return (
      labSeries.find((s) => s.name === 'Triglycerides') ||
      labSeries.find((s) => s.name === 'Total Cholesterol') ||
      labSeries[0]
    );
  }, [labSeries, selectedLabName]);

  const spanLabel =
    overview?.archive_min_year && overview?.archive_max_year
      ? `${overview.archive_min_year} – ${overview.archive_max_year}`
      : 'All Years';

  const platformNames = useMemo(() => {
    const set = new Set<string>();
    for (const item of overview?.source_items || []) {
      set.add(formatSourcePlatform(item.source_platform));
    }
    return Array.from(set).sort();
  }, [overview?.source_items]);

  const clinCounts = kpis?.clinical_counts || {};
  const clinSummarySub = [
    clinCounts.lab ? `${clinCounts.lab} labs` : '',
    clinCounts.encounter ? `${clinCounts.encounter} visits` : '',
    clinCounts.medication ? `${clinCounts.medication} Rx` : '',
    clinCounts.genetic_report ? `${clinCounts.genetic_report} DNA` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="space-y-5">
      {/* 1. TOP HEADER + SUB-NAVIGATION TABS RIGHT AT THE TOP */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-stone-900">Health</h1>
              <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200/80">
                Archive Span: {spanLabel}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-stone-500">
              Longitudinal health archive by year and month across biometrics, workouts, clinical labs, and genetics.
            </p>
          </div>
        </div>

        {/* Year Scope Selector */}
        <div className="flex items-center gap-2">
          <select
            value={selectedYear === null ? 'all' : String(selectedYear)}
            onChange={(e) => setSelectedYear(e.target.value === 'all' ? null : Number(e.target.value))}
            className="rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-800 shadow-2xs focus:border-teal-600 focus:outline-none"
          >
            <option value="all">All Years ({spanLabel})</option>
            {(overview?.available_years || []).map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Primary Sub-Navigation Tabs right at the top */}
      <div className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-stone-200 bg-white p-1 text-xs font-medium shadow-2xs">
        {(
          [
            ['overview', 'Overview & Anatomy'],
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
          </button>
        ))}
      </div>

      {/* 2. TOP CONTEXTUAL EXPANDABLE BANNER: IMPORTED HEALTH SOURCES (Expands In-Place!) */}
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
                {overview?.source_items.length ?? 0} Items · {platformNames.length} Platforms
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
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 text-[11px] uppercase text-stone-500">
                  <tr>
                    <th className="px-2 py-2">Source Title</th>
                    <th className="px-2 py-2">Platform</th>
                    <th className="px-2 py-2">Type</th>
                    <th className="px-2 py-2">Date</th>
                    <th className="px-2 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {(overview?.source_items || []).map((item) => (
                    <tr key={item.id} className="hover:bg-white">
                      <td className="px-2 py-2 font-medium text-stone-900">{item.title}</td>
                      <td className="px-2 py-2 text-stone-600">{formatSourcePlatform(item.source_platform)}</td>
                      <td className="px-2 py-2 text-stone-500">{formatContentType(item.content_type)}</td>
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

      {/* 3. 5 LONGITUDINAL AGGREGATE SUMMARY KPI CARDS */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          label={selectedYear ? `Weight (${selectedYear} Avg)` : 'Weight (All-Years Avg)'}
          value={kpis?.avg_weight_lb != null ? `${kpis.avg_weight_lb} lb` : '—'}
          sub={
            kpis?.weight_days
              ? `${kpis.weight_days.toLocaleString()} weigh-in days · ${kpis.weight_min_lb}–${kpis.weight_max_lb} lb`
              : 'No weigh-in records'
          }
          icon={Scale}
        />
        <KpiCard
          label={selectedYear ? `Steps (${selectedYear} Avg)` : 'Steps (All-Years Avg)'}
          value={kpis?.avg_steps != null ? `${Math.round(kpis.avg_steps).toLocaleString()} / day` : '—'}
          sub={kpis?.step_days ? `Across ${kpis.step_days.toLocaleString()} tracked days` : 'No step records'}
          icon={Footprints}
        />
        <KpiCard
          label={selectedYear ? `Sleep (${selectedYear} Avg)` : 'Sleep (All-Years Avg)'}
          value={kpis?.avg_sleep_hr != null ? `${kpis.avg_sleep_hr.toFixed(2)} hrs / night` : '—'}
          sub={kpis?.sleep_nights ? `Across ${kpis.sleep_nights.toLocaleString()} tracked nights` : 'No sleep records'}
          icon={Moon}
        />
        <KpiCard
          label="Logged Workout Sessions"
          value={`${(kpis?.total_workouts ?? 0).toLocaleString()} sessions`}
          sub="Walks, Sport, Racquetball & Bike"
          icon={Dumbbell}
          active={tab === 'workouts'}
          onClick={() => setTab('workouts')}
        />
        <KpiCard
          label="Medical Records Indexed"
          value={`${(kpis?.total_clinical_records ?? 0).toLocaleString()} entries`}
          sub={clinSummarySub || 'Labs, visits, medications & genetics'}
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
            <div className="grid gap-5 lg:grid-cols-12">
              {/* Left 5 Cols: Deep-Teal Interactive Anatomy & Surgical History Hero Card */}
              <div className="flex flex-col justify-between rounded-2xl bg-[#113034] p-5 text-white shadow-sm lg:col-span-5">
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

                  {/* Interactive 3D Translucent Body Artwork + Real Clickable HTML Pins (generous side margins, zero clipping!) */}
                  <div className="relative mx-auto mt-3 h-[430px] w-full select-none overflow-visible rounded-xl bg-[#113034]">
                    <img
                      src="/anatomy-body.jpg"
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
                                  : 'bg-[#091e21]/90 text-teal-50 ring-1 ring-teal-300/35 group-hover:bg-white group-hover:text-stone-900'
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
                                  : 'bg-[#091e21]/90 text-teal-50 ring-1 ring-teal-300/35 group-hover:bg-white group-hover:text-stone-900'
                              }`}
                            >
                              {r.short}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Quick Region Selector Pills */}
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

                {/* Selected Region Summary + Plain-English Definition */}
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
                        onClick={() => setRegionModalOpen(true)}
                        className="font-semibold text-teal-300 hover:text-white hover:underline"
                      >
                        View Full Clinical Details →
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right 7 Cols: Weight Over Time + Key Labs + Workout Mix */}
              <div className="space-y-5 lg:col-span-7">
                {/* Weight Over Time */}
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                  <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-stone-900">
                        Weight Over Time ({selectedYear ? `${selectedYear} Daily` : `Monthly Averages · ${spanLabel}`})
                      </h2>
                      <p className="text-xs text-stone-500">
                        {selectedYear ? `${selectedYear} Average` : 'All-Years Average'}:{' '}
                        <strong>{kpis?.avg_weight_lb ?? '—'} lb</strong> across{' '}
                        {(kpis?.weight_days ?? 0).toLocaleString()} weigh-in days · Range: {kpis?.weight_min_lb ?? '—'}–
                        {kpis?.weight_max_lb ?? '—'} lb
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[11px] font-medium text-stone-600">
                      <span className="rounded-full bg-stone-100 px-2.5 py-0.5">Fitbit Aria</span>
                      <span className="rounded-full bg-stone-100 px-2.5 py-0.5">Withings</span>
                      <span className="rounded-full bg-stone-100 px-2.5 py-0.5">Wyze Scale</span>
                    </div>
                  </div>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={(overview?.series || []).filter((p) => p.weight_lb != null)}
                        margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="wtFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#0f766e" stopOpacity={0.25} />
                            <stop offset="95%" stopColor="#0f766e" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#78716c' }} minTickGap={28} />
                        <YAxis domain={['dataMin - 4', 'dataMax + 4']} tick={{ fontSize: 11, fill: '#78716c' }} width={42} />
                        <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e7e5e4', fontSize: 12 }} />
                        {kpis?.avg_weight_lb != null && (
                          <ReferenceLine
                            y={kpis.avg_weight_lb}
                            stroke="#78716c"
                            strokeDasharray="4 4"
                            label={{ value: `Avg ${kpis.avg_weight_lb} lb`, position: 'insideTopRight', fontSize: 11, fill: '#57534e' }}
                          />
                        )}
                        <Area
                          type="monotone"
                          dataKey="weight_lb"
                          name="Weight (lb)"
                          stroke="#0f766e"
                          strokeWidth={2.4}
                          fill="url(#wtFill)"
                          connectNulls
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Bottom 2 Bento Cards: Key Labs Over Time + Workout Mix */}
                <div className="grid gap-5 md:grid-cols-2">
                  <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-stone-900">Key Labs Over Time</h3>
                      <button
                        type="button"
                        onClick={() => setTab('labs')}
                        className="text-xs font-semibold text-teal-700 hover:underline"
                      >
                        All Labs →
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
                    <div className="space-y-2.5">
                      {(workoutsData?.by_activity || []).slice(0, 5).map((act) => {
                        const maxCnt = workoutsData?.by_activity[0]?.count || 1;
                        const pct = Math.max(4, Math.round((act.count / maxCnt) * 100));
                        return (
                          <div key={act.activity_type} className="space-y-1 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-medium text-stone-800">{act.activity_type}</span>
                              <span className="font-mono text-stone-600">{act.count.toLocaleString()}</span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                              <div className="h-full rounded-full bg-teal-600" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Full-Width Biometrics Row: Steps + Sleep Side by Side */}
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                <h2 className="text-sm font-bold text-stone-900">
                  Average Daily Steps ({selectedYear ? `${selectedYear}` : 'By Year'})
                </h2>
                <p className="mb-3 text-xs text-stone-500">
                  {selectedYear ? `${selectedYear} Avg` : 'All-Years Avg'}:{' '}
                  <strong>{kpis?.avg_steps ? Math.round(kpis.avg_steps).toLocaleString() : '—'} steps/day</strong>{' '}
                  across {(kpis?.step_days ?? 0).toLocaleString()} tracked days
                </p>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={
                        selectedYear
                          ? (overview?.series || [])
                              .filter((p) => p.steps != null)
                              .map((p) => ({ label: p.label, value: p.steps }))
                          : (overview?.yearly_summary || []).map((y) => ({ label: String(y.year), value: y.avg_steps }))
                      }
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#78716c' }} minTickGap={20} />
                      <YAxis tick={{ fontSize: 11, fill: '#78716c' }} width={48} />
                      <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e7e5e4', fontSize: 12 }} />
                      <Bar dataKey="value" name="Daily Steps" fill="#0f766e" radius={[5, 5, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                <h2 className="text-sm font-bold text-stone-900">
                  Nightly Sleep Duration ({selectedYear ? `${selectedYear}` : 'By Year'})
                </h2>
                <p className="mb-3 text-xs text-stone-500">
                  {selectedYear ? `${selectedYear} Avg` : 'All-Years Avg'}:{' '}
                  <strong>{kpis?.avg_sleep_hr?.toFixed(2) ?? '—'} hrs/night</strong> across{' '}
                  {(kpis?.sleep_nights ?? 0).toLocaleString()} tracked nights
                </p>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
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
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#78716c' }} minTickGap={20} />
                      <YAxis domain={[4.5, 8.5]} tick={{ fontSize: 11, fill: '#78716c' }} width={40} />
                      <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e7e5e4', fontSize: 12 }} />
                      {kpis?.avg_sleep_hr != null && (
                        <ReferenceLine
                          y={kpis.avg_sleep_hr}
                          stroke="#78716c"
                          strokeDasharray="4 4"
                          label={{ value: `Avg ${kpis.avg_sleep_hr.toFixed(1)} hrs`, position: 'insideTopRight', fontSize: 11, fill: '#57534e' }}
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
          )}

          {/* ==================== TAB 2: WORKOUTS ==================== */}
          {tab === 'workouts' && (
            <div className="space-y-5">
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
                          onClick={() => setWorkoutActivity(active ? '' : act.activity_type)}
                          className={`block w-full rounded-xl border p-2.5 text-left text-xs transition-colors ${
                            active ? 'border-teal-500 bg-teal-50/70' : 'border-stone-100 hover:border-stone-300'
                          }`}
                        >
                          <div className="flex items-center justify-between font-medium">
                            <span className="text-stone-900">{act.activity_type}</span>
                            <span className="font-mono text-stone-600">
                              {act.count.toLocaleString()} sessions · {act.total_hours} hrs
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
                  <h2 className="text-sm font-bold text-stone-900">Logged Workout Sessions by Year</h2>
                  <p className="mb-3 text-xs text-stone-500">Annual exercise cadence across your archive</p>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview?.yearly_summary || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                        <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716c' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#78716c' }} width={40} />
                        <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e7e5e4', fontSize: 12 }} />
                        <Bar dataKey="workouts" name="Workout Sessions" fill="#0f766e" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-stone-900">
                    Session Log {workoutActivity ? `· ${workoutActivity}` : ''} ({workoutsData?.workouts.length ?? 0} shown)
                  </h3>
                  {workoutActivity && (
                    <button
                      type="button"
                      onClick={() => setWorkoutActivity('')}
                      className="text-xs font-medium text-teal-700 hover:underline"
                    >
                      Clear filter
                    </button>
                  )}
                </div>
                <div className="max-h-96 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Activity</th>
                        <th className="px-3 py-2">Duration</th>
                        <th className="px-3 py-2">Distance</th>
                        <th className="px-3 py-2">Avg HR</th>
                        <th className="px-3 py-2 text-right">Source</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {(workoutsData?.workouts || []).map((w) => (
                        <tr key={w.id} className="hover:bg-stone-50">
                          <td className="px-3 py-2 font-mono text-stone-600">{w.date_day}</td>
                          <td className="px-3 py-2 font-medium text-stone-900">{w.activity_type}</td>
                          <td className="px-3 py-2 text-stone-600">
                            {w.duration_sec ? `${Math.round(w.duration_sec / 60)} min` : '—'}
                          </td>
                          <td className="px-3 py-2 text-stone-600">
                            {w.distance_m ? `${(w.distance_m / 1609.344).toFixed(2)} mi` : '—'}
                          </td>
                          <td className="px-3 py-2 text-stone-600">{w.avg_hr ? `${Math.round(w.avg_hr)} bpm` : '—'}</td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => setInspectItemId(w.item_id)}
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
            </div>
          )}

          {/* ==================== TAB 5: LABS & CLINICAL ==================== */}
          {tab === 'labs' && (
            <div className="space-y-5">
              {/* Lab Sparkline Wall + Expanded Over-Time Chart */}
              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-stone-900">Labs Over Time ({spanLabel})</h2>
                  <p className="text-xs text-stone-500">
                    Click any lab card to view its dated values over time with plain-English context.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {labSeries.slice(0, 12).map((lab) => {
                    const first = lab.points[0];
                    const last = lab.points[lab.points.length - 1];
                    const avgVal =
                      lab.points.reduce((acc, p) => acc + p.value, 0) / Math.max(1, lab.points.length);
                    const isSel = activeLab?.name === lab.name;
                    return (
                      <button
                        key={lab.name}
                        type="button"
                        onClick={() => setSelectedLabName(lab.name)}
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
                        {lab.ref_label && (
                          <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-stone-200/70 pt-1.5 text-[10px]">
                            <span className="truncate text-stone-600">
                              Normal: <strong className="font-medium text-stone-800">{lab.ref_label}</strong>
                            </span>
                            {flagLabel(lab.abnormal_flag) && (
                              <span
                                className={`shrink-0 rounded-full px-1.5 py-0.5 font-semibold ${flagBadgeClass(lab.abnormal_flag)}`}
                              >
                                {flagLabel(lab.abnormal_flag)}
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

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
                            <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                            <XAxis dataKey="date_day" tick={{ fontSize: 11, fill: '#78716c' }} />
                            <YAxis domain={[yMin, yMax]} tick={{ fontSize: 11, fill: '#78716c' }} width={48} />
                            <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e7e5e4', fontSize: 12 }} />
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
                              stroke="#0f766e"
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

              {/* Searchable Clinical Records Table */}
              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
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
                        onClick={() => setClinicalType(k)}
                        className={`rounded-lg px-2.5 py-1 font-medium ${
                          clinicalType === k ? 'bg-teal-700 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                        }`}
                      >
                        {lbl} {k && clinicalData?.type_counts[k] ? `(${clinicalData.type_counts[k]})` : ''}
                      </button>
                    ))}
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
                    <input
                      type="text"
                      value={clinicalQuery}
                      onChange={(e) => setClinicalQuery(e.target.value)}
                      placeholder="Filter labs, diagnoses, meds..."
                      className="rounded-lg border border-stone-300 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="max-h-96 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2">Record</th>
                        <th className="px-3 py-2">Value / Detail</th>
                        <th className="px-3 py-2">Normal Value</th>
                        <th className="px-3 py-2">Source</th>
                        <th className="px-3 py-2 text-right">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {(clinicalData?.records || []).map((r) => (
                        <tr key={r.id} className="hover:bg-stone-50">
                          <td className="px-3 py-2 font-mono text-stone-500">{r.date_day || '—'}</td>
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
                          <td className="px-3 py-2 text-stone-500">{formatSourcePlatform(r.source_platform)}</td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => setInspectItemId(r.item_id)}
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
            </div>
          )}

          {/* ==================== TAB 6: 23ANDME GENETICS ==================== */}
          {tab === 'genetics' && (
            <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Dna className="h-4 w-4 text-teal-700" />
                  <h2 className="text-sm font-bold text-stone-900">
                    23andMe Health Genetics ({clinicalData?.genetics.length ?? 0} Reports)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/family')}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  View Ancestry in Family → DNA Heritage →
                </button>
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
                    {(clinicalData?.genetics || []).map((g) => (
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

      {/* Full Clinical Details Modal for Selected Anatomy Region */}
      {regionModalOpen && activeRegion && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-end bg-stone-900/40 p-4"
          onClick={() => setRegionModalOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-stone-200 bg-white p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-stone-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-stone-900">{activeRegion.title}</h3>
                {activeRegion.year_span && <div className="text-xs text-stone-500">{activeRegion.year_span}</div>}
              </div>
              <button
                type="button"
                onClick={() => setRegionModalOpen(false)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3 text-xs leading-relaxed text-teal-950">
              <strong>In plain terms: </strong>
              {activeRegion.plain_term}
            </div>
            <div className="space-y-2">
              {activeRegion.events.map((ev, idx) => (
                <div
                  key={`${ev.date_day}-${idx}`}
                  className="flex items-start justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50/60 p-3 text-xs"
                >
                  <div>
                    <div className="font-mono font-semibold text-teal-800">{ev.date_day || 'Summary'}</div>
                    <div className="mt-0.5 font-medium text-stone-900">{ev.name}</div>
                    <div className="mt-0.5 text-[11px] text-stone-500">
                      {ev.institution || formatSourcePlatform(ev.source_platform)}
                    </div>
                  </div>
                  {ev.item_id && (
                    <button
                      type="button"
                      onClick={() => {
                        setRegionModalOpen(false);
                        setInspectItemId(ev.item_id);
                      }}
                      className="shrink-0 font-semibold text-teal-700 hover:underline"
                    >
                      Inspect
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Always On-Page Item Inspector Drawer */}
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
