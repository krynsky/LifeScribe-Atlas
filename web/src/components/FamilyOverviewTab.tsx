import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  Bot,
  Cake,
  Calendar,
  Camera,
  Dna,
  FileText,
  Flower2,
  GitFork,
  Globe2,
  Heart,
  Link2,
  MapPin,
  Shuffle,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildExplorerUrl,
  type GenealogyOverviewResponse,
} from '../api/client';
import type { FilteredItemsDrawerRequest } from './FilteredItemsDrawer';
import { formatContentType } from '../lib/labels';
import { genealogyPhotoUrl, itemThumbnailUrl } from '../lib/mediaUrls';

const ACTIVITY_SERIES = [
  { key: 'photos_videos', label: 'Photos & Videos', color: '#d97706' },
  { key: 'calls_voicemails', label: 'Calls & Voicemails', color: '#4054b2' },
  { key: 'sms_chats', label: 'SMS & Chats', color: '#0284c7' },
  { key: 'emails', label: 'Emails', color: '#7c3aed' },
  { key: 'social_docs', label: 'Social & Docs', color: '#ea580c' },
  { key: 'other', label: 'Other', color: '#626f91' },
] as const;

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  return n.toLocaleString();
}

function formatMonthDay(mmDd: string): string {
  const [m, d] = mmDd.split('-').map(Number);
  if (!m || !d) return mmDd;
  const dt = new Date(Date.UTC(2024, m - 1, d));
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

interface Props {
  data?: GenealogyOverviewResponse;
  isLoading: boolean;
  photoMode: 'recent' | 'random';
  onPhotoModeChange: (mode: 'recent' | 'random') => void;
  onShufflePhotos: () => void;
  onSwitchTab: (tab: 'overview' | 'tree' | 'directory' | 'milestones' | 'roots' | 'heritage') => void;
  onJumpToTree: (individualId: string) => void;
  onOpenDrawer: (req: FilteredItemsDrawerRequest) => void;
  onInspectItem: (itemId: string) => void;
}

export function FamilyOverviewTab({
  data,
  isLoading,
  photoMode,
  onPhotoModeChange,
  onShufflePhotos,
  onSwitchTab,
  onJumpToTree,
  onOpenDrawer,
  onInspectItem,
}: Props) {
  const navigate = useNavigate();
  const [chartMode, setChartMode] = useState<'stacked' | 'total'>('stacked');

  if (isLoading && !data) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
        Loading family overview…
      </div>
    );
  }

  const kpis = data?.kpis;
  const hasAny =
    (kpis?.individual_count ?? 0) > 0 ||
    Boolean(kpis?.has_dna) ||
    (kpis?.archive_item_count ?? 0) > 0;

  if (!hasAny) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center">
        <GitFork className="mx-auto h-8 w-8 text-stone-400" />
        <p className="mt-2 text-sm font-semibold text-stone-800">Your Family Hub is ready for its first import</p>
        <p className="mx-auto mt-1 max-w-md text-xs text-stone-500">
          Import a GEDCOM (.ged) family tree or 23andMe heritage reports in <strong>Import</strong> to populate your family tree, milestones, ancestral roots map, and archive connections.
        </p>
        <Link
          to="/sources"
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
        >
          Go to Import <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    );
  }

  const birthSpan =
    kpis?.min_birth_year && kpis?.max_birth_year
      ? `${kpis.min_birth_year}–${kpis.max_birth_year}`
      : '—';
  const archiveSpan =
    kpis?.archive_min_year && kpis?.archive_max_year
      ? `${kpis.archive_min_year}–${kpis.archive_max_year}`
      : 'No dated items';

  const yearly = data?.yearly_activity || [];
  const photos = data?.photo_highlights?.items || [];
  const upcoming = data?.upcoming_events || [];
  const connections = data?.top_connections || [];
  const curation = data?.curation;

  return (
    <div className="space-y-5">
      {/* KPI Strip (6 clickable cards matching Dashboard) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <KpiCard
          label="Relatives"
          value={(kpis?.individual_count ?? 0).toLocaleString()}
          sub={`${kpis?.family_count ?? 0} families · ${kpis?.linked_count ?? 0} linked`}
          icon={Users}
          onClick={() => onSwitchTab('directory')}
        />
        <KpiCard
          label="Lineage Span"
          value={birthSpan}
          sub={
            kpis?.max_generations
              ? `${kpis.max_generations} generations · ${kpis.milestones_count} milestones`
              : `${kpis?.milestones_count ?? 0} milestones`
          }
          icon={GitFork}
          onClick={() => onSwitchTab('tree')}
        />
        <KpiCard
          label="Family Archive"
          value={(kpis?.archive_item_count ?? 0).toLocaleString()}
          sub={archiveSpan}
          icon={FileText}
          onClick={() => onSwitchTab('directory')}
        />
        <KpiCard
          label="Family Photos"
          value={(kpis?.photo_count ?? 0).toLocaleString()}
          sub={`${kpis?.geotagged_count ?? 0} geotagged items`}
          icon={Camera}
          onClick={() =>
            onOpenDrawer({
              title: 'Archive Photos',
              subtitle: 'Browse indexed photos (filter by person in Reader for family-specific subsets)',
              filters: { content_type: 'photo' },
            })
          }
        />
        <KpiCard
          label="Ancestral Roots"
          value={`${kpis?.places_count ?? 0} places`}
          sub={`${kpis?.migration_arcs_count ?? 0} migration paths`}
          icon={Globe2}
          onClick={() => onSwitchTab('roots')}
        />
        <KpiCard
          label="DNA & Heritage"
          value={kpis?.has_dna ? '23andMe' : 'Not imported'}
          sub={
            kpis?.health_genetics_count
              ? `${kpis.health_genetics_count} health genetic reports`
              : 'Ancestry & chromosomes'
          }
          icon={Dna}
          onClick={() => onSwitchTab('heritage')}
        />
      </div>

      {/* Family Archive Activity Across Years */}
      {yearly.length > 0 && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">Family Archive Activity Across Years</h2>
              <p className="text-xs text-stone-500">
                {(kpis?.archive_item_count ?? 0).toLocaleString()} items featuring linked family members ({archiveSpan}) · click any year to inspect on-page
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => setChartMode('stacked')}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    chartMode === 'stacked' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  By Category
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode('total')}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    chartMode === 'total' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  Total
                </button>
              </div>
              <button
                type="button"
                onClick={() => onSwitchTab('milestones')}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900"
              >
                Milestones <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'stacked' ? (
                <BarChart
                  data={yearly}
                  onClick={(e) => {
                    const yr = Number(e?.activeLabel);
                    if (yr) {
                      onOpenDrawer({
                        title: `Archive Items from ${yr}`,
                        subtitle: 'All dated items from this year',
                        filters: { year_from: yr, year_to: yr },
                      });
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                  <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={38} tickFormatter={formatCompact} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '12px',
                      borderColor: '#dce2f3',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                  {ACTIVITY_SERIES.map((s) => (
                    <Bar
                      key={s.key}
                      dataKey={s.key}
                      name={s.label}
                      stackId="a"
                      fill={s.color}
                      className="cursor-pointer"
                    />
                  ))}
                </BarChart>
              ) : (
                <AreaChart
                  data={yearly}
                  onClick={(e) => {
                    const yr = Number(e?.activeLabel);
                    if (yr) {
                      onOpenDrawer({
                        title: `Archive Items from ${yr}`,
                        subtitle: 'All dated items from this year',
                        filters: { year_from: yr, year_to: yr },
                      });
                    }
                  }}
                >
                  <defs>
                    <linearGradient id="familyActivityArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4054b2" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#4054b2" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eef1fa" vertical={false} />
                  <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#626f91' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#626f91' }} width={38} tickFormatter={formatCompact} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '12px',
                      borderColor: '#dce2f3',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Family Items"
                    stroke="#4054b2"
                    strokeWidth={2}
                    fill="url(#familyActivityArea)"
                    className="cursor-pointer"
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* 2-Column Visual Band: Family Photo Highlights + Upcoming Birthdays & Anniversaries */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Family Photo Highlights */}
        <section className="flex flex-col rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                <Camera className="h-4 w-4 text-amber-600" />
                Family Photo Highlights
              </h2>
              <p className="text-xs text-stone-500">
                {(data?.photo_highlights?.total_photos ?? 0).toLocaleString()} photos featuring linked relatives · click to inspect
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => onPhotoModeChange('recent')}
                className={`rounded-md px-2 py-1 transition-colors ${
                  photoMode === 'recent' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                Recent
              </button>
              <button
                type="button"
                onClick={() => {
                  onPhotoModeChange('random');
                  onShufflePhotos();
                }}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors ${
                  photoMode === 'random' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                <Shuffle className="h-3 w-3" />
                Shuffle
              </button>
            </div>
          </div>

          {photos.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-stone-200 py-12 text-xs text-stone-400">
              <Camera className="mb-2 h-5 w-5 text-stone-300" />
              No photos linked to family members yet.
            </div>
          ) : (
            <div className="grid flex-1 grid-cols-2 gap-2.5 sm:grid-cols-3">
              {photos.map((photo) => {
                const caption =
                  photo.people_names.length > 0
                    ? photo.people_names.join(', ')
                    : photo.place || photo.title;
                return (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => onInspectItem(photo.id)}
                    className="group relative h-28 overflow-hidden rounded-xl border border-stone-200 bg-stone-100 text-left"
                    title={`${photo.title}${photo.people_names.length ? ` — ${photo.people_names.join(', ')}` : ''}`}
                  >
                    <img
                      src={itemThumbnailUrl(photo.id)}
                      alt={photo.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-2 py-1.5 text-[11px] text-white">
                      <span className="truncate font-medium">{caption}</span>
                      {photo.year && (
                        <span className="shrink-0 font-mono text-[10px] opacity-90">{photo.year}</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Upcoming Birthdays, Anniversaries & Remembrances */}
        <section className="flex flex-col rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                <Sparkles className="h-4 w-4 text-rose-500" />
                Upcoming Family Dates
              </h2>
              <p className="text-xs text-stone-500">Birthdays, anniversaries, and remembrances in the next 60 days</p>
            </div>
            <button
              type="button"
              onClick={() => onSwitchTab('milestones')}
              className="text-xs font-medium text-teal-700 hover:text-teal-900"
            >
              All Milestones →
            </button>
          </div>

          {upcoming.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-stone-200 py-10 text-xs text-stone-400">
              <Calendar className="mb-2 h-5 w-5 text-stone-300" />
              No dated family milestones in the next 60 days.
            </div>
          ) : (
            <div className="space-y-2">
              {upcoming.slice(0, 6).map((ev) => {
                const isBirth = ev.event_type === 'birth';
                const isMarriage = ev.event_type === 'marriage';
                const countdown =
                  ev.days_until === 0 ? 'Today' : ev.days_until === 1 ? 'Tomorrow' : `In ${ev.days_until}d`;
                const subLabel = isBirth
                  ? ev.is_deceased
                    ? ev.year
                      ? `Born ${ev.year}`
                      : 'Birth anniversary'
                    : ev.years_since != null
                      ? `Turns ${ev.years_since}`
                      : 'Birthday'
                  : isMarriage
                    ? ev.years_since != null
                      ? `${ev.years_since}th anniversary`
                      : 'Anniversary'
                    : ev.year
                      ? `Passed ${ev.year}`
                      : 'In Memoriam';

                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => ev.individual_id && onJumpToTree(ev.individual_id)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-stone-200/80 bg-stone-50/50 px-3 py-2 text-left transition hover:border-teal-300 hover:bg-white"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                          isBirth
                            ? 'bg-rose-100 text-rose-700'
                            : isMarriage
                              ? 'bg-violet-100 text-violet-700'
                              : 'bg-stone-200 text-stone-600'
                        }`}
                      >
                        {isBirth ? (
                          <Cake className="h-3.5 w-3.5" />
                        ) : isMarriage ? (
                          <Heart className="h-3.5 w-3.5" />
                        ) : (
                          <Flower2 className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-stone-900">{ev.display_name}</div>
                        <div className="truncate text-[11px] text-stone-500">
                          {[ev.kinship_label, subLabel].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-[11px] font-semibold text-stone-800">
                        {formatMonthDay(ev.month_day)}
                      </div>
                      <span
                        className={`inline-block rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                          ev.days_until <= 7
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-stone-100 text-stone-600'
                        }`}
                      >
                        {countdown}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Top Linked Family Connections */}
      {connections.length > 0 && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                <Users className="h-4 w-4 text-teal-700" />
                Top Family Connections in Your Archive
              </h2>
              <p className="text-xs text-stone-500">
                Click any content pill to browse items on-page, or jump straight to Tree, Reader, Timeline, or Map
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSwitchTab('directory')}
              className="text-xs font-medium text-teal-700 hover:text-teal-900"
            >
              Full Directory ({kpis?.individual_count ?? 0}) →
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {connections.map((c) => (
              <div
                key={c.individual_id}
                className="flex flex-col justify-between gap-2.5 rounded-xl border border-stone-200 bg-stone-50/40 p-3.5 transition hover:border-teal-300 hover:bg-white"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onJumpToTree(c.individual_id)}
                    className="flex min-w-0 items-center gap-2.5 text-left"
                  >
                    {c.has_local_photo ? (
                      <img
                        src={genealogyPhotoUrl(c.individual_id)}
                        alt={c.display_name}
                        className="h-9 w-9 shrink-0 rounded-full border border-stone-200 object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 text-[11px] font-semibold text-teal-800">
                        {initialsOf(c.display_name)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-stone-900 hover:text-teal-800">
                        {c.display_name}
                      </div>
                      <div className="text-[11px] text-stone-500">{c.kinship_label}</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenDrawer({
                        title: c.display_name,
                        subtitle: `${c.kinship_label} · All linked archive items`,
                        filters: { person_id: c.person_id },
                      })
                    }
                    className="shrink-0 rounded-full bg-teal-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                  >
                    {c.archive_item_count.toLocaleString()} items
                  </button>
                </div>

                {c.content_types.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {c.content_types.slice(0, 4).map((ct) => (
                      <button
                        key={ct.content_type}
                        type="button"
                        onClick={() =>
                          onOpenDrawer({
                            title: `${c.display_name} — ${formatContentType(ct.content_type)}`,
                            subtitle: `${c.kinship_label}`,
                            filters: { person_id: c.person_id, content_type: ct.content_type },
                          })
                        }
                        className="rounded-md border border-stone-200 bg-white px-2 py-0.5 text-[10px] font-medium text-stone-600 hover:border-teal-300 hover:text-teal-900"
                      >
                        {formatContentType(ct.content_type)} · {ct.count.toLocaleString()}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 border-t border-stone-100 pt-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => onJumpToTree(c.individual_id)}
                    className="inline-flex items-center gap-1 font-medium text-stone-600 hover:text-teal-800"
                  >
                    <GitFork className="h-3 w-3" /> Tree
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(buildExplorerUrl({ person_id: c.person_id, person_name: c.display_name }))
                    }
                    className="inline-flex items-center gap-1 font-medium text-stone-600 hover:text-teal-800"
                  >
                    Reader
                  </button>
                  <Link
                    to={`/timeline?person_id=${encodeURIComponent(c.person_id)}`}
                    className="inline-flex items-center gap-1 font-medium text-stone-600 hover:text-teal-800"
                  >
                    <BarChart3 className="h-3 w-3" /> Timeline
                  </Link>
                  <Link
                    to={`/map?person_id=${encodeURIComponent(c.person_id)}`}
                    className="inline-flex items-center gap-1 font-medium text-stone-600 hover:text-sky-700"
                  >
                    <Globe2 className="h-3 w-3" /> Map
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Family Curation Pulse & Ask AI Chat Prompts */}
      {curation && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">Family Curation &amp; AI Exploration</h2>
              <p className="text-xs text-stone-500">
                Keep genealogy links sharp or ask your local AI Chat about your family history
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => onSwitchTab('directory')}
              className="flex items-center gap-3 rounded-xl border border-stone-200 bg-stone-50/60 p-3 text-left transition hover:border-teal-300 hover:bg-white"
            >
              <span className="rounded-lg bg-teal-50 p-2 text-teal-700">
                <Link2 className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-stone-500">Unlinked Relatives</div>
                <div className="text-sm font-semibold text-stone-900">
                  {curation.unlinked_count} of {kpis?.individual_count ?? 0}
                </div>
                <div className="truncate text-[11px] text-stone-500">Review in Directory</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSwitchTab('roots')}
              className="flex items-center gap-3 rounded-xl border border-stone-200 bg-stone-50/60 p-3 text-left transition hover:border-teal-300 hover:bg-white"
            >
              <span
                className={`rounded-lg p-2 ${
                  curation.unmapped_places_count > 0
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                <MapPin className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-stone-500">Unmapped GEDCOM Places</div>
                <div className="text-sm font-semibold text-stone-900">
                  {curation.unmapped_places_count}
                </div>
                <div className="truncate text-[11px] text-stone-500">
                  {curation.unmapped_places_count === 0 ? '100% geocoded on Roots Map' : 'Inspect on Family Roots'}
                </div>
              </div>
            </button>

            <Link
              to={`/chat?q=${encodeURIComponent('Summarize my family history, ancestral migration paths, and key memories with family members from my archive.')}&from=family`}
              className="flex items-center gap-3 rounded-xl border border-teal-200/80 bg-teal-50/40 p-3 text-left transition hover:border-teal-400 hover:bg-teal-50"
            >
              <span className="rounded-lg bg-teal-700 p-2 text-white">
                <Bot className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-teal-800">Ask AI Chat</div>
                <div className="text-sm font-semibold text-teal-950">Explore Family Story</div>
                <div className="truncate text-[11px] text-teal-800/80">Query genealogy + archive</div>
              </div>
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  onClick,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 text-left shadow-xs transition-all hover:border-teal-300 hover:shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-stone-500">{label}</span>
        <span className="rounded-lg bg-teal-50 p-1.5 text-teal-700">
          <Icon className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="mt-2 truncate text-lg font-semibold tracking-tight text-stone-900">{value}</div>
      <div className="mt-0.5 truncate text-[11px] text-stone-500">{sub}</div>
    </button>
  );
}
