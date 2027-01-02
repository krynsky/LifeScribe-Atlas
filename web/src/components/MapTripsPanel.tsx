import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarRange,
  Camera,
  Compass,
  FileText,
  Globe2,
  Home,
  MapPin,
  MessageSquare,
  Plane,
  Search,
} from 'lucide-react';
import { api, type AnalyticsMapTripsResponse, type MapFlightArc, type MapTrip } from '../api/client';
import { formatDateShort, formatDwellDuration } from '../lib/mapLayers';
import { itemThumbnailUrl } from '../lib/mediaUrls';
import { MapTripDossierPanel } from './MapTripDossierPanel';

interface Props {
  tripsData?: AnalyticsMapTripsResponse;
  isLoading: boolean;
  flights: MapFlightArc[];
  onOpenTripOnMap: (trip: MapTrip) => void;
  onOpenFlightDay: (dateDay: string) => void;
  onInspectItem: (itemId: string) => void;
}

const CATEGORY_META: Record<MapTrip['category'], { label: string; cls: string }> = {
  international: { label: 'International', cls: 'bg-sky-100 text-sky-900' },
  domestic: { label: 'Domestic', cls: 'bg-teal-100 text-teal-900' },
  day_trip: { label: 'Day Trip', cls: 'bg-amber-100 text-amber-900' },
};

export function MapTripsPanel({
  tripsData,
  isLoading,
  flights,
  onOpenTripOnMap,
  onOpenFlightDay,
  onInspectItem,
}: Props) {
  const [category, setCategory] = useState<'all' | MapTrip['category']>('all');
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [query, setQuery] = useState<string>('');
  const [showFlightLog, setShowFlightLog] = useState<boolean>(false);
  const [dossierTrip, setDossierTrip] = useState<MapTrip | null>(null);

  const { data: dossierData, isLoading: isDossierLoading } = useQuery({
    queryKey: ['analytics-map-trip-dossier', dossierTrip?.id],
    queryFn: () =>
      api.getAnalyticsMapTripDossier({
        date_from: dossierTrip!.date_from,
        date_to: dossierTrip!.date_to,
        title: dossierTrip!.title,
        places: [...dossierTrip!.cities, ...dossierTrip!.regions, ...dossierTrip!.countries].join(','),
      }),
    enabled: dossierTrip !== null,
  });

  const trips = tripsData?.trips || [];
  const availableYears = tripsData?.available_years || [];
  const homeBase = tripsData?.home_base;

  const filteredTrips = useMemo(() => {
    const q = query.trim().toLowerCase();
    return trips.filter((t) => {
      if (category !== 'all' && t.category !== category) return false;
      if (selectedYear !== 'all' && String(t.year) !== selectedYear) return false;
      if (q) {
        const hay = [t.title, ...t.countries, ...t.regions, ...t.cities, t.date_from, t.date_to]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [trips, category, selectedYear, query]);

  const counts = useMemo(() => {
    let intl = 0;
    let dom = 0;
    let day = 0;
    for (const t of trips) {
      if (t.category === 'international') intl += 1;
      else if (t.category === 'domestic') dom += 1;
      else day += 1;
    }
    return { all: trips.length, international: intl, domestic: dom, day_trip: day };
  }, [trips]);

  if (isLoading && !tripsData) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
        Detecting trips and journeys from your location history...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 font-medium">
            {(
              [
                ['all', `All (${counts.all})`],
                ['international', `International (${counts.international})`],
                ['domestic', `Domestic (${counts.domestic})`],
                ['day_trip', `Day Trips (${counts.day_trip})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategory(key)}
                className={`rounded-lg px-2.5 py-1.5 transition ${
                  category === key ? 'bg-teal-700 text-white shadow-2xs' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {availableYears.length > 0 && (
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-mono text-xs text-stone-800"
              aria-label="Filter trips by year"
            >
              <option value="all">All Years</option>
              {availableYears.map((yr) => (
                <option key={yr} value={String(yr)}>
                  {yr}
                </option>
              ))}
            </select>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search destination..."
              className="w-44 rounded-lg border border-stone-200 bg-stone-50 py-1.5 pr-2.5 pl-8 text-xs text-stone-800 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {homeBase && (homeBase.city || homeBase.country) && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-3 py-1 text-[11px] font-medium text-stone-600">
            <Home className="h-3 w-3 text-teal-700" />
            Home base: {[homeBase.city, homeBase.region].filter(Boolean).join(', ') || homeBase.country}
          </span>
        )}
      </div>

      {/* Trip Paper Trail Dossier */}
      {dossierTrip && (
        <MapTripDossierPanel
          trip={dossierTrip}
          data={dossierData}
          isLoading={isDossierLoading}
          onClose={() => setDossierTrip(null)}
          onOpenTripOnMap={onOpenTripOnMap}
          onInspectItem={onInspectItem}
        />
      )}

      {/* Trip Cards Grid */}
      {filteredTrips.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center">
          <Compass className="mx-auto h-8 w-8 text-stone-400" />
          <p className="mt-2 text-sm font-semibold text-stone-800">No trips match your current filter</p>
          <p className="mt-1 text-xs text-stone-500">
            Try switching to All trips or clearing the year/search filter.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredTrips.map((trip) => {
            const cat = CATEGORY_META[trip.category];
            const dateRange =
              trip.date_from === trip.date_to
                ? formatDateShort(trip.date_from)
                : `${formatDateShort(trip.date_from)} – ${formatDateShort(trip.date_to)}`;
            const placesLine = trip.cities.slice(0, 3).join(' · ') || trip.countries.join(', ');

            return (
              <div
                key={trip.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs transition hover:border-teal-300 hover:shadow-md"
              >
                {/* Cover Photo or Stylized Map Header */}
                <button
                  type="button"
                  onClick={() => onOpenTripOnMap(trip)}
                  className="relative h-36 w-full overflow-hidden bg-gradient-to-br from-slate-800 via-teal-900 to-slate-900 text-left"
                >
                  {trip.cover_photo_id ? (
                    <img
                      src={itemThumbnailUrl(trip.cover_photo_id)}
                      alt={trip.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      {trip.flights_count > 0 ? (
                        <Plane className="h-10 w-10 text-teal-300/40" />
                      ) : (
                        <Globe2 className="h-10 w-10 text-teal-300/40" />
                      )}
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />

                  <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${cat.cls}`}>
                      {cat.label}
                    </span>
                    <span className="rounded-full bg-black/60 px-2 py-0.5 font-mono text-[10px] font-medium text-white backdrop-blur-xs">
                      {trip.days_count} {trip.days_count === 1 ? 'day' : 'days'}
                    </span>
                  </div>

                  <div className="absolute inset-x-3 bottom-2.5">
                    <div className="truncate text-sm font-semibold text-white">{trip.title}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-stone-200">
                      <CalendarRange className="h-3 w-3 shrink-0 opacity-80" />
                      <span className="truncate">{dateRange}</span>
                    </div>
                  </div>
                </button>

                {/* Card Body */}
                <div className="flex flex-1 flex-col justify-between p-3.5 text-xs">
                  <div>
                    {placesLine && (
                      <div className="truncate text-[11px] text-stone-500" title={placesLine}>
                        <MapPin className="mr-1 inline h-3 w-3 text-stone-400" />
                        {placesLine}
                      </div>
                    )}

                    <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] text-stone-600">
                      {trip.flights_count > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 font-medium text-sky-900">
                          <Plane className="h-3 w-3 text-sky-600" />
                          {trip.flights_count} {trip.flights_count === 1 ? 'flight' : 'flights'}
                        </span>
                      )}
                      {trip.media_count > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-900">
                          <Camera className="h-3 w-3 text-amber-600" />
                          {trip.media_count}
                        </span>
                      )}
                      {trip.social_count > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 font-medium text-indigo-900">
                          <MessageSquare className="h-3 w-3 text-indigo-600" />
                          {trip.social_count}
                        </span>
                      )}
                      {trip.distance_km > 0 && (
                        <span className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-[10px] text-stone-600">
                          {Math.round(trip.distance_km).toLocaleString()} km
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-2.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenTripOnMap(trip)}
                        className="rounded-lg bg-teal-700 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-teal-800"
                      >
                        View Route
                      </button>
                      <button
                        type="button"
                        onClick={() => setDossierTrip(dossierTrip?.id === trip.id ? null : trip)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                          dossierTrip?.id === trip.id
                            ? 'border-teal-600 bg-teal-50 text-teal-900'
                            : 'border-stone-200 bg-stone-50 text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900'
                        }`}
                      >
                        <FileText className="h-3 w-3" />
                        Paper Trail
                      </button>
                    </div>
                    <Link
                      to={`/timeline?date_from=${encodeURIComponent(trip.date_from)}&date_to=${encodeURIComponent(trip.date_to)}`}
                      className="text-[11px] font-medium text-stone-600 hover:text-teal-800 hover:underline"
                    >
                      Timeline →
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Collapsible Flight Log */}
      {flights.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs">
          <button
            type="button"
            onClick={() => setShowFlightLog((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-stone-50"
          >
            <div className="flex items-center gap-2">
              <Plane className="h-4 w-4 text-sky-600" />
              <span className="text-sm font-semibold text-stone-900">
                Flight Log ({flights.length.toLocaleString()})
              </span>
              <span className="text-xs text-stone-500">
                {Math.round(flights.reduce((s, f) => s + f.distance_km, 0)).toLocaleString()} km logged
              </span>
            </div>
            <span className="text-xs font-medium text-teal-700">
              {showFlightLog ? 'Hide Log' : 'Show Log'}
            </span>
          </button>

          {showFlightLog && (
            <div className="max-h-72 overflow-y-auto border-t border-stone-100">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Origin Area</th>
                    <th className="px-3 py-2">Distance</th>
                    <th className="px-3 py-2">Duration</th>
                    <th className="px-3 py-2 text-right">Map</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {flights.map((f) => (
                    <tr key={f.id} className="hover:bg-stone-50/70">
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-stone-600">
                        {f.date_day ? formatDateShort(f.date_day) : '—'}
                      </td>
                      <td className="px-3 py-2 font-medium text-stone-900">
                        {[f.from_city, f.from_country].filter(Boolean).join(', ') ||
                          `${f.from_lat.toFixed(2)}, ${f.from_lon.toFixed(2)}`}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-stone-600">
                        {Math.round(f.distance_km).toLocaleString()} km
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-stone-500">
                        {formatDwellDuration(f.duration_seconds) || '—'}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {f.date_day && (
                          <button
                            type="button"
                            onClick={() => onOpenFlightDay(f.date_day!)}
                            className="font-medium text-teal-700 hover:underline"
                          >
                            View Day →
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
