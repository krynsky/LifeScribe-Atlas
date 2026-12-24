import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Cake, GitFork, Globe2, Users } from 'lucide-react';
import { api } from '../api/client';
import { ReaderTimelineStrip } from './ReaderTimelineStrip';

interface Props {
  personId: string;
  personName: string;
  onSelectYear?: (year: number) => void;
}

export function ReaderPersonHeader({ personId, personName, onSelectYear }: Props) {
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
