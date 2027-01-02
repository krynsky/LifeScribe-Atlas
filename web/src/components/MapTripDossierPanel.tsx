import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarCheck2,
  CalendarRange,
  Camera,
  FileText,
  MapPin,
  MessageSquare,
  Navigation,
  Receipt,
  Route,
  Users,
  X,
} from 'lucide-react';
import type { MapTrip, MapTripDossierResponse } from '../api/client';
import { formatContentType, formatSourcePlatform } from '../lib/labels';
import { formatDateShort } from '../lib/mapLayers';
import { itemThumbnailUrl } from '../lib/mediaUrls';

type DossierPillar = 'planned' | 'recorded' | 'related';

interface Props {
  trip: MapTrip;
  data?: MapTripDossierResponse;
  isLoading: boolean;
  onClose: () => void;
  onOpenTripOnMap: (trip: MapTrip) => void;
  onInspectItem: (itemId: string) => void;
}

function formatMoney(val: number): string {
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return val < 0 ? `-$${formatted}` : `$${formatted}`;
}

export function MapTripDossierPanel({
  trip,
  data,
  isLoading,
  onClose,
  onOpenTripOnMap,
  onInspectItem,
}: Props) {
  const [pillar, setPillar] = useState<DossierPillar>('recorded');

  const dateRange =
    trip.date_from === trip.date_to
      ? formatDateShort(trip.date_from)
      : `${formatDateShort(trip.date_from)} – ${formatDateShort(trip.date_to)}`;

  const plannedTotal =
    (data?.summary.planned_bookings_count ?? 0) + (data?.summary.planned_transactions_count ?? 0);
  const recordedTotal =
    (data?.summary.recorded_visits_count ?? 0) +
    (data?.summary.recorded_tracks_count ?? 0) +
    (data?.summary.recorded_media_count ?? 0);
  const relatedTotal =
    (data?.summary.related_items_count ?? 0) + (data?.summary.companions_count ?? 0);

  return (
    <section className="space-y-4 rounded-2xl border-2 border-teal-200 bg-white p-5 shadow-2xs">
      {/* Dossier Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <FileText className="h-4 w-4 text-teal-700" />
            <h2 className="text-base font-bold text-stone-900">{trip.title} — Trip Paper Trail</h2>
            <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200">
              {trip.days_count} {trip.days_count === 1 ? 'day' : 'days'}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
            <span className="inline-flex items-center gap-1">
              <CalendarRange className="h-3.5 w-3.5 text-stone-400" />
              {dateRange}
            </span>
            {trip.cities.length > 0 && (
              <span>· {trip.cities.slice(0, 5).join(', ')}</span>
            )}
            {data && data.summary.planned_total_spent > 0 && (
              <span className="font-mono font-semibold text-stone-700">
                · ${data.summary.planned_total_spent.toLocaleString(undefined, { maximumFractionDigits: 0 })} tracked spend
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
          <button
            type="button"
            onClick={() => onOpenTripOnMap(trip)}
            className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-white hover:bg-teal-800"
          >
            <Navigation className="h-3.5 w-3.5" />
            View Route on Map
          </button>
          <Link
            to={`/timeline?date_from=${encodeURIComponent(trip.date_from)}&date_to=${encodeURIComponent(trip.date_to)}`}
            className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-1.5 text-stone-700 hover:bg-stone-100"
          >
            Open in Timeline
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
            title="Close Trip Dossier"
            aria-label="Close Trip Dossier"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 3-Pillar Evidence Switcher: Planned / Recorded / Related */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap gap-1 rounded-xl border border-stone-200 bg-stone-50 p-1 text-xs font-medium">
          {(
            [
              {
                key: 'planned' as const,
                label: 'Planned',
                sub: 'Bookings & Receipts',
                count: plannedTotal,
              },
              {
                key: 'recorded' as const,
                label: 'Recorded',
                sub: 'GPS, Visits & Photos',
                count: recordedTotal,
              },
              {
                key: 'related' as const,
                label: 'Related',
                sub: 'Messages, Notes & People',
                count: relatedTotal,
              },
            ] as const
          ).map((tab) => {
            const active = pillar === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setPillar(tab.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  active
                    ? 'bg-teal-700 text-white shadow-2xs'
                    : 'text-stone-600 hover:bg-white hover:text-stone-900'
                }`}
              >
                <span className="font-semibold">{tab.label}</span>
                <span className={`hidden sm:inline text-[11px] ${active ? 'text-teal-100' : 'text-stone-400'}`}>
                  {tab.sub}
                </span>
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] tabular-nums ${
                    active ? 'bg-teal-800 text-white' : 'bg-stone-200/80 text-stone-700'
                  }`}
                >
                  {tab.count.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>

        <span className="text-[11px] text-stone-400">
          Zero-AI cross-domain assembly · Click any item to inspect on-page
        </span>
      </div>

      {isLoading || !data ? (
        <div className="flex h-36 items-center justify-center text-xs text-stone-500">
          Gathering planned bookings, GPS tracks, photos, messages, and receipts for {trip.title}...
        </div>
      ) : (
        <>
          {/* PILLAR 1: PLANNED (Bookings, ICS Itineraries & Financial Trail) */}
          {pillar === 'planned' && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                    <CalendarCheck2 className="h-3.5 w-3.5 text-teal-700" />
                    Itineraries, Bookings &amp; Confirmations ({data.planned.bookings.length})
                  </div>
                </div>
                {data.planned.bookings.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/70 p-4 text-xs text-stone-500">
                    No calendar itineraries or booking confirmation emails/documents matched this trip window.
                  </div>
                ) : (
                  <div className="max-h-72 divide-y divide-stone-100 overflow-auto rounded-xl border border-stone-200">
                    {data.planned.bookings.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => onInspectItem(b.id)}
                        className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-stone-50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-stone-900">{b.title}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                            <span className="font-mono">{b.primary_date?.slice(0, 10) || 'Undated'}</span>
                            <span>·</span>
                            <span>{formatSourcePlatform(b.source_platform) || formatContentType(b.content_type)}</span>
                            <span className="rounded-full bg-teal-50 px-1.5 py-0.2 text-[10px] font-medium text-teal-800">
                              {b.match_reason}
                            </span>
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] font-medium text-teal-700">Inspect</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                    <Receipt className="h-3.5 w-3.5 text-amber-600" />
                    Financial Trail ({data.planned.transactions.length})
                  </div>
                  {data.planned.total_spent > 0 && (
                    <span className="font-mono text-xs font-semibold tabular-nums text-stone-800">
                      Total Spent: ${data.planned.total_spent.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  )}
                </div>
                {data.planned.transactions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/70 p-4 text-xs text-stone-500">
                    No financial transactions recorded during this trip window.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-auto rounded-xl border border-stone-200">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[10px] uppercase tracking-wider text-stone-500">
                        <tr>
                          <th className="px-3 py-1.5">Date</th>
                          <th className="px-2 py-1.5">Payee</th>
                          <th className="px-2 py-1.5">Category</th>
                          <th className="px-3 py-1.5 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {data.planned.transactions.map((tx) => (
                          <tr
                            key={tx.id}
                            onClick={() => onInspectItem(tx.item_id)}
                            className="cursor-pointer hover:bg-stone-50/80"
                            title="Inspect source financial ledger"
                          >
                            <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-stone-500">
                              {tx.tx_date}
                              {tx.is_pre_trip && (
                                <span className="ml-1 rounded bg-amber-50 px-1 text-[9px] text-amber-800">pre</span>
                              )}
                            </td>
                            <td className="max-w-[160px] truncate px-2 py-1.5 font-medium text-stone-800">
                              {tx.payee || 'Transaction'}
                            </td>
                            <td className="max-w-[110px] truncate px-2 py-1.5 text-stone-500">
                              {tx.category || '—'}
                            </td>
                            <td
                              className={`whitespace-nowrap px-3 py-1.5 text-right font-mono tabular-nums ${
                                tx.amount < 0 ? 'text-stone-900' : 'text-emerald-700'
                              }`}
                            >
                              {formatMoney(tx.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PILLAR 2: RECORDED (GPS/GPX Tracks, Local-Time Visits & Media) */}
          {pillar === 'recorded' && (
            <div className="space-y-4">
              {data.recorded.media.length > 0 && (
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                    <Camera className="h-3.5 w-3.5 text-amber-600" />
                    Photos &amp; Videos ({data.recorded.total_media.toLocaleString()})
                  </div>
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10">
                    {data.recorded.media.slice(0, 20).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onInspectItem(m.id)}
                        title={`${m.title}${m.primary_date ? ` (${m.primary_date.slice(0, 10)})` : ''}`}
                        className="group relative aspect-square overflow-hidden rounded-lg border border-stone-200 bg-stone-100 hover:ring-2 hover:ring-teal-500"
                      >
                        <img
                          src={itemThumbnailUrl(m.id)}
                          alt={m.title}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                    <MapPin className="h-3.5 w-3.5 text-teal-700" />
                    Recorded Places &amp; Movements ({data.recorded.visits.length})
                  </div>
                  {data.recorded.visits.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/70 p-4 text-xs text-stone-500">
                      No timestamped place visits recorded in this date window.
                    </div>
                  ) : (
                    <div className="max-h-64 divide-y divide-stone-100 overflow-auto rounded-xl border border-stone-200">
                      {data.recorded.visits.slice(0, 80).map((v, idx) => (
                        <button
                          key={`${v.item_id}-${idx}`}
                          type="button"
                          onClick={() => onInspectItem(v.item_id)}
                          className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-stone-50"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium text-stone-800">{v.place_label}</div>
                            <div className="text-[11px] text-stone-500">
                              <span className="font-mono">{v.visited_at?.slice(0, 10) || '—'}</span>
                              {v.activity_type ? ` · ${v.activity_type}` : ''}
                              {v.distance_meters && v.distance_meters > 100
                                ? ` · ${(v.distance_meters / 1000).toFixed(1)} km`
                                : ''}
                              {v.country ? ` · ${v.country}` : ''}
                            </div>
                          </div>
                          <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-600">
                            {formatSourcePlatform(v.source)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                    <Route className="h-3.5 w-3.5 text-sky-600" />
                    GPS / GPX / Timeline Source Tracks ({data.recorded.tracks.length})
                  </div>
                  {data.recorded.tracks.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/70 p-4 text-xs text-stone-500">
                      No GPX, KML, or Google Timeline track files linked directly to this window.
                    </div>
                  ) : (
                    <div className="max-h-64 divide-y divide-stone-100 overflow-auto rounded-xl border border-stone-200">
                      {data.recorded.tracks.map((tr) => (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => onInspectItem(tr.id)}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-stone-50"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium text-stone-800">{tr.title}</div>
                            <div className="text-[11px] text-stone-500">
                              <span className="font-mono">{tr.primary_date?.slice(0, 10) || '—'}</span> ·{' '}
                              {formatSourcePlatform(tr.source_platform)}
                            </div>
                          </div>
                          <span className="shrink-0 text-[11px] font-medium text-teal-700">Inspect</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* PILLAR 3: RELATED (Messages, Social Posts, Notes & Companions) */}
          {pillar === 'related' && (
            <div className="space-y-4">
              {data.related.companions.length > 0 && (
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                    <Users className="h-3.5 w-3.5 text-teal-700" />
                    People Mentioned During Trip ({data.related.companions.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {data.related.companions.map((c) => (
                      <Link
                        key={c.person_id}
                        to={`/reader?mode=person&person_id=${encodeURIComponent(c.person_id)}&date_from=${encodeURIComponent(trip.date_from)}&date_to=${encodeURIComponent(trip.date_to)}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                      >
                        <span>{c.display_name}</span>
                        <span className="font-mono text-[10px] text-stone-400">({c.item_count})</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                  <MessageSquare className="h-3.5 w-3.5 text-indigo-600" />
                  Messages, Social Posts &amp; Notes ({data.related.items.length})
                </div>
                {data.related.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/70 p-4 text-xs text-stone-500">
                    No messages, social posts, or notes found in this trip date range.
                  </div>
                ) : (
                  <div className="max-h-72 divide-y divide-stone-100 overflow-auto rounded-xl border border-stone-200">
                    {data.related.items.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => onInspectItem(it.id)}
                        className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-stone-50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-stone-900">{it.title}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                            <span className="font-mono">{it.primary_date?.slice(0, 10) || '—'}</span>
                            <span>·</span>
                            <span>{formatContentType(it.content_type)}</span>
                            {it.source_platform && it.source_platform !== 'local_file' && (
                              <>
                                <span>·</span>
                                <span>{formatSourcePlatform(it.source_platform)}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] font-medium text-teal-700">Inspect</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
