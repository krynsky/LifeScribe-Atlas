import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Compass, Globe2, MapPin, Navigation } from 'lucide-react';
import type { AnalyticsMapResponse } from '../api/client';
import { formatPlaceTitle } from '../lib/mapLayers';

interface Props {
  mapData?: AnalyticsMapResponse;
  onSelectYear: (year: number) => void;
  onFlyTo: (lat: number | null | undefined, lon: number | null | undefined, zoom?: number) => void;
  onInspectLocation: (req: { title: string; subtitle: string; country?: string; city?: string }) => void;
}

type YearMetric = 'distance_km' | 'days' | 'cities' | 'flights' | 'media_items';
type PlaceTableTab = 'countries' | 'regions' | 'cities';

const YEAR_METRIC_META: Record<YearMetric, { label: string; color: string; unit: string }> = {
  distance_km: { label: 'Distance (km)', color: '#0284c7', unit: 'km' },
  days: { label: 'Tracked Days', color: '#4054b2', unit: 'days' },
  cities: { label: 'Cities Visited', color: '#7c3aed', unit: 'cities' },
  flights: { label: 'Flights', color: '#d97706', unit: 'flights' },
  media_items: { label: 'Geotagged Media', color: '#db2777', unit: 'items' },
};

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  return Math.round(n).toLocaleString();
}

export function MapAnalyticsPanel({
  mapData,
  onSelectYear,
  onFlyTo,
  onInspectLocation,
}: Props) {
  const [yearMetric, setYearMetric] = useState<YearMetric>('distance_km');
  const [hideHomeWork, setHideHomeWork] = useState<boolean>(true);
  const [placeTab, setPlaceTab] = useState<PlaceTableTab>('countries');

  const yearlyStats = mapData?.yearly_stats || [];
  const mobilityModes = mapData?.mobility_modes || [];
  const topPlaces = useMemo(() => {
    const raw = mapData?.top_places || [];
    return hideHomeWork ? raw.filter((p) => !p.is_home_or_work) : raw;
  }, [mapData?.top_places, hideHomeWork]);

  const metricMeta = YEAR_METRIC_META[yearMetric];

  return (
    <div className="space-y-5">
      {/* Travel Across Years Chart */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">Travel Across Years</h2>
            <p className="text-xs text-stone-500">
              Click any year bar to filter the Explore Map to that year
            </p>
          </div>
          <div className="inline-flex flex-wrap rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
            {(Object.keys(YEAR_METRIC_META) as YearMetric[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setYearMetric(k)}
                className={`rounded-md px-2 py-1 transition-colors ${
                  yearMetric === k
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                {YEAR_METRIC_META[k].label}
              </button>
            ))}
          </div>
        </div>

        {yearlyStats.length === 0 ? (
          <div className="flex h-56 items-center justify-center text-xs text-stone-400">
            No yearly travel data available for the current filters.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={yearlyStats}
                onClick={(e) => {
                  const yr = Number(e?.activeLabel);
                  if (yr) onSelectYear(yr);
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={46} tickFormatter={formatCompact} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '12px',
                    borderColor: '#dce2f3',
                    fontSize: '12px',
                  }}
                  formatter={(value) => [
                    `${Number(value ?? 0).toLocaleString()} ${metricMeta.unit}`,
                    metricMeta.label,
                  ]}
                />
                <Bar
                  dataKey={yearMetric}
                  name={metricMeta.label}
                  fill={metricMeta.color}
                  radius={[4, 4, 0, 0]}
                  className="cursor-pointer"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Mobility Mode Breakdown + Top Visited Places */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Mobility Modes */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                <Navigation className="h-4 w-4 text-sky-600" />
                Mobility Breakdown
              </h2>
              <p className="text-xs text-stone-500">Logged distance and trips by travel mode</p>
            </div>
          </div>

          {mobilityModes.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-400">
              No movement activity segments recorded for the current filters.
            </div>
          ) : (
            <div className="space-y-2.5">
              {mobilityModes.map((m) => {
                const maxKm = Math.max(1, mobilityModes[0]?.distance_km || 1);
                const pct = Math.max(3, Math.round((m.distance_km / maxKm) * 100));
                return (
                  <div key={m.mode} className="text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-stone-800">{m.mode}</span>
                      <span className="font-mono text-[11px] text-stone-600">
                        {Math.round(m.distance_km).toLocaleString()} km · {m.trips.toLocaleString()} trips
                        {m.duration_hours > 0 ? ` · ${m.duration_hours.toLocaleString()}h` : ''}
                      </span>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-stone-100">
                      <div
                        className="h-full rounded-full bg-sky-600"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Top Visited Venues / Places */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                <MapPin className="h-4 w-4 text-fuchsia-600" />
                Most Visited Places
              </h2>
              <p className="text-xs text-stone-500">Frequent stops ranked by visit count &amp; dwell time</p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] text-stone-700 hover:bg-stone-100">
              <input
                type="checkbox"
                checked={hideHomeWork}
                onChange={(e) => setHideHomeWork(e.target.checked)}
                className="accent-teal-700"
              />
              Hide Home &amp; Work
            </label>
          </div>

          {topPlaces.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-400">
              No named visits found for the current filters.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-stone-100">
              {topPlaces.slice(0, 25).map((p, idx) => {
                const title = formatPlaceTitle({
                  place_label: p.place_label,
                  city: p.city,
                  region: p.region,
                  country: p.country,
                });
                const sub = [p.city, p.region, p.country].filter(Boolean).join(', ');
                return (
                  <button
                    key={`${p.place_label}-${p.city}-${idx}`}
                    type="button"
                    onClick={() => onFlyTo(p.latitude, p.longitude, 14)}
                    className="flex w-full items-center justify-between gap-2 py-2 text-left text-xs hover:bg-stone-50"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-stone-900">{title}</div>
                      {sub && <div className="truncate text-[11px] text-stone-500">{sub}</div>}
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] text-stone-600">
                      <div>{p.visits.toLocaleString()} visits</div>
                      {p.hours > 0 && <div className="text-[10px] text-stone-400">{p.hours.toLocaleString()}h</div>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Unified Places Explorer: Countries | States & Regions | Cities */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe2 className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-stone-900">Geographic Breakdown</h2>
          </div>
          <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setPlaceTab('countries')}
              className={`rounded-md px-2.5 py-1 transition ${
                placeTab === 'countries' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              Countries ({mapData?.countries.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setPlaceTab('regions')}
              className={`rounded-md px-2.5 py-1 transition ${
                placeTab === 'regions' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              States &amp; Regions ({mapData?.regions?.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setPlaceTab('cities')}
              className={`rounded-md px-2.5 py-1 transition ${
                placeTab === 'cities' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              Cities ({mapData?.cities.length ?? 0})
            </button>
          </div>
        </div>

        <div className="max-h-80 overflow-y-auto">
          {placeTab === 'countries' && (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                <tr>
                  <th className="px-2.5 py-2">Country</th>
                  <th className="px-2.5 py-2">Days</th>
                  <th className="px-2.5 py-2">Points</th>
                  <th className="px-2.5 py-2">Items</th>
                  <th className="px-2.5 py-2">Years</th>
                  <th className="px-2.5 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {(mapData?.countries || []).map((c) => (
                  <tr key={c.country} className="hover:bg-stone-50/70">
                    <td className="px-2.5 py-2 font-medium text-stone-900">
                      <button
                        type="button"
                        onClick={() => onFlyTo(c.latitude, c.longitude, 5)}
                        className="text-left hover:text-teal-700 hover:underline"
                      >
                        {c.country}
                      </button>
                    </td>
                    <td className="px-2.5 py-2 font-mono text-stone-700">
                      {(c.days_count ?? 0).toLocaleString()}
                    </td>
                    <td className="px-2.5 py-2 font-mono text-stone-600">{c.point_count.toLocaleString()}</td>
                    <td className="px-2.5 py-2 font-mono text-stone-500">{c.item_count.toLocaleString()}</td>
                    <td className="px-2.5 py-2 font-mono text-stone-500">
                      {c.min_year ? (c.min_year === c.max_year ? c.min_year : `${c.min_year}–${c.max_year}`) : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          onInspectLocation({
                            title: c.country,
                            subtitle: `${(c.days_count ?? 0).toLocaleString()} days · ${c.item_count.toLocaleString()} items`,
                            country: c.country,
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
          )}

          {placeTab === 'regions' && (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                <tr>
                  <th className="px-2.5 py-2">State / Region</th>
                  <th className="px-2.5 py-2">Country</th>
                  <th className="px-2.5 py-2">Days</th>
                  <th className="px-2.5 py-2">Points</th>
                  <th className="px-2.5 py-2">Years</th>
                  <th className="px-2.5 py-2 text-right">Map</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {(mapData?.regions || []).map((rg) => (
                  <tr key={`${rg.region}-${rg.country}`} className="hover:bg-stone-50/70">
                    <td className="px-2.5 py-2 font-medium text-stone-900">
                      <button
                        type="button"
                        onClick={() => onFlyTo(rg.latitude, rg.longitude, 7)}
                        className="text-left hover:text-teal-700 hover:underline"
                      >
                        {rg.region}
                      </button>
                    </td>
                    <td className="px-2.5 py-2 text-stone-600">{rg.country}</td>
                    <td className="px-2.5 py-2 font-mono text-stone-700">{rg.days_count.toLocaleString()}</td>
                    <td className="px-2.5 py-2 font-mono text-stone-600">{rg.point_count.toLocaleString()}</td>
                    <td className="px-2.5 py-2 font-mono text-stone-500">
                      {rg.min_year ? (rg.min_year === rg.max_year ? rg.min_year : `${rg.min_year}–${rg.max_year}`) : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => onFlyTo(rg.latitude, rg.longitude, 7)}
                        className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
                      >
                        <Compass className="h-3 w-3" /> Fly
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {placeTab === 'cities' && (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                <tr>
                  <th className="px-2.5 py-2">City</th>
                  <th className="px-2.5 py-2">Country</th>
                  <th className="px-2.5 py-2">Days</th>
                  <th className="px-2.5 py-2">Points</th>
                  <th className="px-2.5 py-2">Items</th>
                  <th className="px-2.5 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {(mapData?.cities || []).map((c) => (
                  <tr key={`${c.city}-${c.region}-${c.country}`} className="hover:bg-stone-50/70">
                    <td className="px-2.5 py-2 font-medium text-stone-900">
                      <button
                        type="button"
                        onClick={() => onFlyTo(c.latitude, c.longitude, 10)}
                        className="text-left hover:text-teal-700 hover:underline"
                      >
                        {c.city}
                        {c.region ? `, ${c.region}` : ''}
                      </button>
                    </td>
                    <td className="px-2.5 py-2 text-stone-600">{c.country || '—'}</td>
                    <td className="px-2.5 py-2 font-mono text-stone-700">
                      {(c.days_count ?? 0).toLocaleString()}
                    </td>
                    <td className="px-2.5 py-2 font-mono text-stone-600">
                      {(c.point_count ?? c.item_count).toLocaleString()}
                    </td>
                    <td className="px-2.5 py-2 font-mono text-stone-500">{c.item_count.toLocaleString()}</td>
                    <td className="px-2.5 py-2 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          onInspectLocation({
                            title: `${c.city}${c.region ? `, ${c.region}` : ''}`,
                            subtitle: c.country
                              ? `${c.country} · ${(c.days_count ?? 0).toLocaleString()} days · ${c.item_count.toLocaleString()} items`
                              : `${c.item_count.toLocaleString()} items`,
                            country: c.country || undefined,
                            city: c.city,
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
          )}
        </div>
      </section>
    </div>
  );
}
