import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BarChart3, Cake, ChevronDown, ChevronUp, GitFork, Globe2, History, Users } from 'lucide-react';
import { api, type PersonFormatArcLane } from '../api/client';
import { formatContentType, formatSourcePlatform } from '../lib/labels';
import { ReaderTimelineStrip } from './ReaderTimelineStrip';

interface Props {
  personId: string;
  personName: string;
  onSelectYear?: (year: number) => void;
  onOpenItem?: (itemId: string) => void;
}

const LANE_COLORS = [
  'bg-teal-600',
  'bg-[#4054b2]',
  'bg-amber-600',
  'bg-violet-600',
  'bg-sky-600',
  'bg-emerald-600',
  'bg-pink-600',
  'bg-orange-600',
];

function laneDisplayLabel(lane: PersonFormatArcLane): string {
  if (lane.kind === 'platform' && lane.source_platform) {
    return formatSourcePlatform(lane.source_platform);
  }
  return formatContentType(lane.content_type);
}

function exchangeFormatLabel(platform: string, contentType: string): string {
  const p = (platform || '').trim().toLowerCase();
  if (p && p !== 'local_file' && p !== 'local' && p !== 'unknown') {
    return formatSourcePlatform(platform);
  }
  return formatContentType(contentType);
}

export function ReaderPersonHeader({ personId, personName, onSelectYear, onOpenItem }: Props) {
  const [showFormatLanes, setShowFormatLanes] = useState(false);

  const { data: detail } = useQuery({
    queryKey: ['person-detail', personId],
    queryFn: () => api.getPersonDetail(personId),
    enabled: Boolean(personId),
    staleTime: 30000,
  });

  const { data: hist } = useQuery({
    queryKey: ['reader-person-histogram', personId],
    queryFn: () => api.getItemsHistogram({ person_id: personId, exclude_containers: true }),
    enabled: Boolean(personId),
    staleTime: 30000,
  });

  const aliases = (detail?.identities || [])
    .map((id) => id.value)
    .filter((v) => v && v.toLowerCase() !== personName.toLowerCase())
    .slice(0, 6);

  const relationBadge = detail?.kinship_label || detail?.relationship || '';
  const isFamilyRelation =
    Boolean(detail?.kinship_label) ||
    ['family', 'parent', 'child', 'sibling', 'spouse', 'partner'].includes((detail?.relationship || '').toLowerCase());

  const arc = detail?.format_arc;
  const arcLanes = arc?.lanes || [];
  const hasFormatArc = Boolean(arc && (arc.earliest_exchange || arcLanes.length > 0));
  const datedLanes = arcLanes.filter((l) => l.first_year != null && l.last_year != null);
  const canShowSwimlanes =
    datedLanes.length >= 2 &&
    arc?.min_year != null &&
    arc?.max_year != null &&
    arc.max_year >= arc.min_year;
  const spanMin = arc?.min_year ?? 2000;
  const spanMax = arc?.max_year ?? spanMin;
  const totalSpan = Math.max(1, spanMax - spanMin + 1);

  return (
    <div className="space-y-2.5 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {relationBadge && (
            <span className="rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 font-semibold capitalize text-teal-800">
              {relationBadge}
            </span>
          )}
          {detail?.birth_date && (
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-800">
              <Cake className="h-3 w-3" />
              Born {detail.birth_date}
            </span>
          )}
          {aliases.length > 0 && (
            <span className="text-stone-500">
              aka{' '}
              <span className="font-medium text-stone-700">
                {aliases.join(', ')}
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <Link
            to={`/people?person=${encodeURIComponent(personId)}`}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
          >
            <Users className="h-3 w-3 text-amber-600" />
            Profile
          </Link>
          {isFamilyRelation && (
            <Link
              to={`/family?tab=tree&person=${encodeURIComponent(personId)}`}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-stone-700 hover:border-violet-300 hover:bg-violet-50 hover:text-violet-900"
            >
              <GitFork className="h-3 w-3 text-violet-600" />
              Family Tree
            </Link>
          )}
          <Link
            to={`/timeline?person_id=${encodeURIComponent(personId)}`}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
          >
            <BarChart3 className="h-3 w-3 text-teal-700" />
            Timeline
          </Link>
          <Link
            to={`/map?person_id=${encodeURIComponent(personId)}`}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-stone-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-900"
          >
            <Globe2 className="h-3 w-3 text-sky-600" />
            Map
          </Link>
        </div>
      </div>

      {/* Follow a Relationship Through Formats strip */}
      {hasFormatArc && (
        <div className="rounded-xl border border-stone-200 bg-stone-50/80 px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider text-stone-500 text-[10px]">
                <History className="h-3 w-3 text-teal-700" />
                Formats
              </span>
              {arcLanes.slice(0, 7).map((lane, idx) => (
                <span key={lane.lane_key} className="inline-flex items-center gap-1">
                  {idx > 0 && <ArrowRight className="h-2.5 w-2.5 text-stone-400" />}
                  <button
                    type="button"
                    onClick={() => {
                      if (lane.first_year && onSelectYear) onSelectYear(lane.first_year);
                    }}
                    title={
                      lane.first_year && lane.last_year
                        ? `${laneDisplayLabel(lane)}: ${lane.first_year === lane.last_year ? lane.first_year : `${lane.first_year}–${lane.last_year}`} (${lane.item_count.toLocaleString()} items)`
                        : `${laneDisplayLabel(lane)} (${lane.item_count.toLocaleString()} items)`
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white px-2 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                  >
                    <span>{laneDisplayLabel(lane)}</span>
                    {lane.first_year && (
                      <span className="font-mono text-[10px] text-stone-400">
                        {lane.first_year === lane.last_year
                          ? lane.first_year
                          : `${lane.first_year}–${String(lane.last_year).slice(-2)}`}
                      </span>
                    )}
                  </button>
                </span>
              ))}
              {arcLanes.length > 7 && (
                <span className="text-[10px] text-stone-500">+{arcLanes.length - 7} more</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              {arc?.earliest_exchange && (
                <button
                  type="button"
                  onClick={() => onOpenItem?.(arc.earliest_exchange!.item_id)}
                  title={`Open earliest archived exchange: ${arc.earliest_exchange.title}`}
                  className="text-stone-600 hover:text-teal-800 hover:underline"
                >
                  First:{' '}
                  <span className="font-mono font-semibold text-stone-800">
                    {arc.earliest_exchange.date.slice(0, 10)}
                  </span>{' '}
                  <span className="text-stone-400">
                    ({exchangeFormatLabel(arc.earliest_exchange.source_platform, arc.earliest_exchange.content_type)})
                  </span>
                </button>
              )}
              {arc?.latest_exchange &&
                arc.latest_exchange.item_id !== arc.earliest_exchange?.item_id && (
                  <button
                    type="button"
                    onClick={() => onOpenItem?.(arc.latest_exchange!.item_id)}
                    title={`Open latest archived exchange: ${arc.latest_exchange.title}`}
                    className="text-stone-600 hover:text-teal-800 hover:underline"
                  >
                    Latest:{' '}
                    <span className="font-mono font-semibold text-stone-800">
                      {arc.latest_exchange.date.slice(0, 10)}
                    </span>{' '}
                    <span className="text-stone-400">
                      ({exchangeFormatLabel(arc.latest_exchange.source_platform, arc.latest_exchange.content_type)})
                    </span>
                  </button>
                )}
              {canShowSwimlanes && (
                <button
                  type="button"
                  onClick={() => setShowFormatLanes((v) => !v)}
                  className="inline-flex items-center gap-0.5 rounded-md border border-stone-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-stone-600 hover:border-teal-300 hover:text-teal-800"
                >
                  {showFormatLanes ? 'Hide lanes' : 'Show lanes'}
                  {showFormatLanes ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              )}
            </div>
          </div>

          {/* HTML/CSS percentage-positioned format swimlanes (per STYLE_GUIDE.md §4) */}
          {showFormatLanes && canShowSwimlanes && (
            <div className="mt-2.5 max-h-52 space-y-1.5 overflow-y-auto border-t border-stone-200/80 pt-2">
              <div className="flex items-center text-[10px] font-mono text-stone-400">
                <div className="w-32 shrink-0">Channel</div>
                <div className="flex flex-1 justify-between">
                  <span>{spanMin}</span>
                  {spanMax - spanMin >= 4 && <span>{Math.round((spanMin + spanMax) / 2)}</span>}
                  {spanMax !== spanMin && <span>{spanMax}</span>}
                </div>
                <div className="w-16 shrink-0 text-right">Items</div>
              </div>
              {datedLanes.map((lane, idx) => {
                const start = lane.first_year ?? spanMin;
                const end = lane.last_year ?? start;
                const leftPct = ((start - spanMin) / totalSpan) * 100;
                const widthPct = Math.max(2.5, ((end - start + 1) / totalSpan) * 100);
                const barCls = LANE_COLORS[idx % LANE_COLORS.length];
                return (
                  <div key={lane.lane_key} className="flex items-center gap-2 text-[11px]">
                    <div className="w-32 shrink-0 truncate font-medium text-stone-700" title={laneDisplayLabel(lane)}>
                      {laneDisplayLabel(lane)}
                    </div>
                    <div className="relative h-4 flex-1 rounded-full bg-stone-200/70">
                      <button
                        type="button"
                        onClick={() => onSelectYear?.(start)}
                        style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                        title={`${laneDisplayLabel(lane)}: ${start === end ? start : `${start}–${end}`} (${lane.item_count.toLocaleString()} items) — Click to filter ${start}`}
                        className={`absolute top-0.5 bottom-0.5 rounded-full ${barCls} opacity-85 transition hover:opacity-100`}
                      />
                    </div>
                    <div className="w-16 shrink-0 text-right font-mono text-[10px] tabular-nums text-stone-600">
                      {lane.item_count.toLocaleString()}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {(hist?.years?.length || 0) > 1 && (
        <ReaderTimelineStrip
          years={hist!.years}
          title={`History with ${personName} Over Time`}
          onSelectYear={onSelectYear}
          compact
        />
      )}
    </div>
  );
}
