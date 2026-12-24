import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HealthMajorMilestone, HealthSeriesPoint } from '../api/client';

type BodyMetric = 'weight_lb' | 'body_fat_pct' | 'muscle_pct' | 'bmi';
type CardioMetric = 'rhr_bpm' | 'hrv_rmssd' | 'vo2max' | 'readiness_score' | 'spo2_avg';
type SleepMode = 'stages' | 'duration' | 'score';
type ActivityMode = 'active_min' | 'steps' | 'distance_mi' | 'floors';

export function HealthBiometricsTab({
  series,
  selectedYear,
  spanLabel,
  milestones,
  showMilestones,
  onSelectDay,
}: {
  series: HealthSeriesPoint[];
  selectedYear: number | null;
  spanLabel: string;
  milestones: HealthMajorMilestone[];
  showMilestones: boolean;
  onSelectDay: (dateDay: string) => void;
}) {
  const [bodyMetric, setBodyMetric] = useState<BodyMetric>('weight_lb');
  const [cardioMetric, setCardioMetric] = useState<CardioMetric>('rhr_bpm');
  const [sleepMode, setSleepMode] = useState<SleepMode>('stages');
  const [activityMode, setActivityMode] = useState<ActivityMode>('active_min');

  const bodyData = useMemo(
    () => series.filter((p) => p[bodyMetric] != null),
    [series, bodyMetric],
  );
  const cardioData = useMemo(
    () => series.filter((p) => p[cardioMetric] != null),
    [series, cardioMetric],
  );
  const sleepStagesData = useMemo(
    () =>
      series
        .filter((p) => p.sleep_deep_min != null || p.sleep_rem_min != null || p.sleep_light_min != null)
        .map((p) => ({
          label: p.label,
          date_day: p.date_day,
          deep_hr: p.sleep_deep_min != null ? Number((p.sleep_deep_min / 60).toFixed(2)) : 0,
          rem_hr: p.sleep_rem_min != null ? Number((p.sleep_rem_min / 60).toFixed(2)) : 0,
          light_hr: p.sleep_light_min != null ? Number((p.sleep_light_min / 60).toFixed(2)) : 0,
          awake_hr: p.sleep_awake_min != null ? Number((p.sleep_awake_min / 60).toFixed(2)) : 0,
        })),
    [series],
  );
  const sleepDurationData = useMemo(
    () => series.filter((p) => p.sleep_hr != null),
    [series],
  );
  const sleepScoreData = useMemo(
    () => series.filter((p) => p.sleep_score != null),
    [series],
  );
  const activeMinData = useMemo(
    () =>
      series.filter(
        (p) => p.active_min_light != null || p.active_min_moderate != null || p.active_min_vigorous != null,
      ),
    [series],
  );
  const activitySingleData = useMemo(() => {
    if (activityMode === 'steps') return series.filter((p) => p.steps != null);
    if (activityMode === 'distance_mi') return series.filter((p) => p.distance_mi != null);
    if (activityMode === 'floors') return series.filter((p) => p.floors != null);
    return [];
  }, [series, activityMode]);

  const handleChartClick = (state: { activeLabel?: string | number } | null | undefined) => {
    if (!selectedYear || !state?.activeLabel) return;
    const lbl = String(state.activeLabel);
    if (/^\d{4}-\d{2}-\d{2}$/.test(lbl)) {
      onSelectDay(lbl);
    }
  };

  const renderMilestoneLines = (dataLabels: Set<string>) => {
    if (!showMilestones) return null;
    return milestones.map((m) => {
      const targetX = selectedYear ? m.date_day : m.year_month;
      if (!dataLabels.has(targetX)) return null;
      return (
        <ReferenceLine
          key={`${m.date_day}-${m.short_label}`}
          x={targetX}
          stroke="#e11d48"
          strokeDasharray="3 3"
          label={{
            value: m.short_label,
            position: 'insideTopRight',
            fontSize: 10,
            fill: '#be123c',
          }}
        />
      );
    });
  };

  const bodyMeta: Record<BodyMetric, { label: string; unit: string; color: string }> = {
    weight_lb: { label: 'Weight', unit: 'lb', color: '#4054b2' },
    body_fat_pct: { label: 'Body Fat', unit: '%', color: '#d97706' },
    muscle_pct: { label: 'Muscle Mass', unit: '%', color: '#0284c7' },
    bmi: { label: 'BMI', unit: '', color: '#7c3aed' },
  };

  const cardioMeta: Record<CardioMetric, { label: string; unit: string; color: string }> = {
    rhr_bpm: { label: 'Resting Heart Rate', unit: 'bpm', color: '#e11d48' },
    hrv_rmssd: { label: 'HRV (RMSSD)', unit: 'ms', color: '#4054b2' },
    vo2max: { label: 'VO2max', unit: 'mL/kg/min', color: '#2563eb' },
    readiness_score: { label: 'Readiness Score', unit: '', color: '#059669' },
    spo2_avg: { label: 'Blood Oxygen (SpO2)', unit: '%', color: '#0284c7' },
  };

  const bodyLabelSet = useMemo(() => new Set(bodyData.map((d) => d.label)), [bodyData]);
  const cardioLabelSet = useMemo(() => new Set(cardioData.map((d) => d.label)), [cardioData]);

  return (
    <div className="space-y-5">
      {/* 1. BODY COMPOSITION */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-stone-900">
              Body Composition ({selectedYear ? `${selectedYear} Daily` : `Monthly Averages · ${spanLabel}`})
            </h2>
            <p className="text-xs text-stone-500">
              Merged across Fitbit Aria, Withings, and Wyze Scale
              {selectedYear ? ' · click any day to open Day Snapshot' : ''}
            </p>
          </div>
          <div className="inline-flex flex-wrap rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
            {(
              [
                ['weight_lb', 'Weight (lb)'],
                ['body_fat_pct', 'Body Fat %'],
                ['muscle_pct', 'Muscle %'],
                ['bmi', 'BMI'],
              ] as [BodyMetric, string][]
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setBodyMetric(k)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  bodyMetric === k ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {bodyData.length === 0 ? (
          <EmptyChart msg={`No ${bodyMeta[bodyMetric].label} records in this scope.`} />
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={bodyData} onClick={handleChartClick} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="bioBodyFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={bodyMeta[bodyMetric].color} stopOpacity={0.25} />
                    <stop offset="95%" stopColor={bodyMeta[bodyMetric].color} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={24} />
                <YAxis domain={['dataMin - 2', 'dataMax + 2']} tick={{ fontSize: 11, fill: '#626f91' }} width={44} />
                <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                {renderMilestoneLines(bodyLabelSet)}
                <Area
                  type="monotone"
                  dataKey={bodyMetric}
                  name={`${bodyMeta[bodyMetric].label}${bodyMeta[bodyMetric].unit ? ` (${bodyMeta[bodyMetric].unit})` : ''}`}
                  stroke={bodyMeta[bodyMetric].color}
                  strokeWidth={2.3}
                  fill="url(#bioBodyFill)"
                  connectNulls
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* 2. CARDIOVASCULAR & RECOVERY */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-stone-900">Cardiovascular Fitness &amp; Recovery</h2>
            <p className="text-xs text-stone-500">
              Resting heart rate, HRV, VO2max, readiness, and SpO2 across Google Health &amp; Oura Ring
            </p>
          </div>
          <div className="inline-flex flex-wrap rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
            {(
              [
                ['rhr_bpm', 'Resting HR'],
                ['hrv_rmssd', 'HRV (ms)'],
                ['vo2max', 'VO2max'],
                ['readiness_score', 'Readiness'],
                ['spo2_avg', 'SpO2'],
              ] as [CardioMetric, string][]
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setCardioMetric(k)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  cardioMetric === k ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {cardioData.length === 0 ? (
          <EmptyChart msg={`No ${cardioMeta[cardioMetric].label} data recorded in this scope.`} />
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={cardioData} onClick={handleChartClick} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={24} />
                <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11, fill: '#626f91' }} width={44} />
                <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                {renderMilestoneLines(cardioLabelSet)}
                <Line
                  type="monotone"
                  dataKey={cardioMetric}
                  name={`${cardioMeta[cardioMetric].label}${cardioMeta[cardioMetric].unit ? ` (${cardioMeta[cardioMetric].unit})` : ''}`}
                  stroke={cardioMeta[cardioMetric].color}
                  strokeWidth={2.3}
                  dot={selectedYear ? false : { r: 3 }}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* 3. SLEEP ARCHITECTURE + 4. ACTIVITY INTENSITY SIDE BY SIDE */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Sleep Architecture */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-stone-900">Sleep Architecture &amp; Quality</h2>
              <p className="text-xs text-stone-500">Deep, REM, Light, and Awake hours + Sleep Score</p>
            </div>
            <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
              {(
                [
                  ['stages', 'Stages'],
                  ['duration', 'Duration'],
                  ['score', 'Score'],
                ] as [SleepMode, string][]
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSleepMode(k)}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    sleepMode === k ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {sleepMode === 'stages' ? (
            sleepStagesData.length === 0 ? (
              <EmptyChart msg="No sleep stage breakdown in this scope." />
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={sleepStagesData} onClick={handleChartClick}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={24} />
                    <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={36} unit="h" />
                    <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="deep_hr" name="Deep (hrs)" stackId="s" fill="#4c1d95" />
                    <Bar dataKey="rem_hr" name="REM (hrs)" stackId="s" fill="#7c3aed" />
                    <Bar dataKey="light_hr" name="Light (hrs)" stackId="s" fill="#a78bfa" />
                    <Bar dataKey="awake_hr" name="Awake (hrs)" stackId="s" fill="#fbbf24" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )
          ) : sleepMode === 'duration' ? (
            sleepDurationData.length === 0 ? (
              <EmptyChart msg="No sleep duration data in this scope." />
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={sleepDurationData} onClick={handleChartClick}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={24} />
                    <YAxis domain={[3, 10]} tick={{ fontSize: 11, fill: '#626f91' }} width={36} />
                    <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                    <Line type="monotone" dataKey="sleep_hr" name="Sleep (hrs)" stroke="#7c3aed" strokeWidth={2.2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )
          ) : sleepScoreData.length === 0 ? (
            <EmptyChart msg="No Sleep Score records in this scope (tracked in 2024 & 2026)." />
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={sleepScoreData} onClick={handleChartClick}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={24} />
                  <YAxis domain={[40, 100]} tick={{ fontSize: 11, fill: '#626f91' }} width={36} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                  <Line type="monotone" dataKey="sleep_score" name="Sleep Score" stroke="#6d28d9" strokeWidth={2.2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Daily Activity Intensity */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-stone-900">Daily Activity Intensity</h2>
              <p className="text-xs text-stone-500">Light, moderate, and vigorous active minutes + distance &amp; floors</p>
            </div>
            <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
              {(
                [
                  ['active_min', 'Active Min'],
                  ['steps', 'Steps'],
                  ['distance_mi', 'Miles'],
                  ['floors', 'Floors'],
                ] as [ActivityMode, string][]
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setActivityMode(k)}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    activityMode === k ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {activityMode === 'active_min' ? (
            activeMinData.length === 0 ? (
              <EmptyChart msg="No active minutes data in this scope." />
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={activeMinData} onClick={handleChartClick}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={24} />
                    <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={40} />
                    <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="active_min_vigorous" name="Vigorous (min)" stackId="a" fill="#4054b2" />
                    <Bar dataKey="active_min_moderate" name="Moderate (min)" stackId="a" fill="#7185e4" />
                    <Bar dataKey="active_min_light" name="Light (min)" stackId="a" fill="#c8d1ff" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )
          ) : activitySingleData.length === 0 ? (
            <EmptyChart msg="No activity data for this metric in this scope." />
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activitySingleData} onClick={handleChartClick}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#dce2f3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#626f91' }} minTickGap={24} />
                  <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={44} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #dce2f3', fontSize: 12 }} />
                  <Bar
                    dataKey={activityMode}
                    name={activityMode === 'steps' ? 'Steps' : activityMode === 'distance_mi' ? 'Distance (mi)' : 'Floors'}
                    fill="#4054b2"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function EmptyChart({ msg }: { msg: string }) {
  return (
    <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-stone-200 text-xs text-stone-400">
      {msg}
    </div>
  );
}
