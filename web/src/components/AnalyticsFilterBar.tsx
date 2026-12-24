import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Filter, Search, Tag, User, X } from 'lucide-react';
import {
  api,
  type AnalyticsFilterParams,
  type AnalyticsMapFacetsResponse,
  type FacetCount,
  type FacetsResponse,
} from '../api/client';
import { formatContentType, formatSourcePlatform } from '../lib/labels';

interface Props {
  filters: AnalyticsFilterParams;
  onChange: (next: AnalyticsFilterParams) => void;
  hideYearInputs?: boolean;
  geotaggedOnly?: boolean;
  showEntityPickers?: boolean;
}

export function AnalyticsFilterBar({
  filters,
  onChange,
  hideYearInputs = false,
  geotaggedOnly = false,
  showEntityPickers = false,
}: Props) {
  const [personOpen, setPersonOpen] = useState(false);
  const [personQuery, setPersonQuery] = useState('');
  const [selectedPersonLabel, setSelectedPersonLabel] = useState('');
  const [tagOpen, setTagOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const [selectedTagLabel, setSelectedTagLabel] = useState('');
  const personWrapRef = useRef<HTMLDivElement>(null);
  const tagWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (personWrapRef.current && !personWrapRef.current.contains(e.target as Node)) {
        setPersonOpen(false);
      }
      if (tagWrapRef.current && !tagWrapRef.current.contains(e.target as Node)) {
        setTagOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const { data: facets } = useQuery<FacetsResponse | AnalyticsMapFacetsResponse>({
    queryKey: [geotaggedOnly ? 'analytics-map-facets' : 'items-facets'],
    queryFn: () => (geotaggedOnly ? api.getAnalyticsMapFacets() : api.getFacets()),
  });

  const { data: peopleData } = useQuery({
    queryKey: ['filter-bar-people', personQuery],
    queryFn: () =>
      api.getPeopleDirectory({
        q: personQuery.trim() || undefined,
        status: 'active',
        limit: 25,
      }),
    enabled: showEntityPickers && personOpen,
  });

  const { data: conceptsData } = useQuery({
    queryKey: ['filter-bar-concepts', tagQuery],
    queryFn: () =>
      api.getConcepts({
        q: tagQuery.trim() || undefined,
        status: 'active',
        sort: 'count_desc',
        limit: 25,
      }),
    enabled: showEntityPickers && tagOpen,
  });

  const platformFacets: FacetCount[] =
    facets && 'source_platforms' in facets && Array.isArray(facets.source_platforms)
      ? facets.source_platforms
      : [];

  const hasFilters = Boolean(
    filters.domain ||
      filters.content_type ||
      filters.source_platform ||
      filters.country ||
      filters.tag ||
      filters.person_id ||
      filters.concept_id ||
      filters.year_from != null ||
      filters.year_to != null,
  );

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 text-xs shadow-2xs">
      <span className="inline-flex items-center gap-1.5 font-medium text-stone-500">
        <Filter className="h-3.5 w-3.5 text-teal-700" />
        Filters
      </span>

      <select
        value={filters.domain || ''}
        onChange={(e) => onChange({ ...filters, domain: e.target.value || undefined })}
        className="rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1 text-xs text-stone-800"
        aria-label="Filter by Life Domain"
      >
        <option value="">All Domains</option>
        {[...(facets?.domains || [])]
          .sort((a, b) => String(a.value).localeCompare(String(b.value), undefined, { sensitivity: 'base' }))
          .map((d) => (
            <option key={String(d.value)} value={String(d.value)}>
              {String(d.value)} ({d.count.toLocaleString()})
            </option>
          ))}
      </select>

      <select
        value={filters.content_type || ''}
        onChange={(e) => onChange({ ...filters, content_type: e.target.value || undefined })}
        className="rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1 text-xs text-stone-800"
        aria-label="Filter by Content Type"
      >
        <option value="">All Types</option>
        {[...(facets?.content_types || [])]
          .sort((a, b) =>
            formatContentType(String(a.value)).localeCompare(formatContentType(String(b.value)), undefined, {
              sensitivity: 'base',
            }),
          )
          .map((c) => (
            <option key={String(c.value)} value={String(c.value)}>
              {formatContentType(String(c.value))} ({c.count.toLocaleString()})
            </option>
          ))}
      </select>

      {platformFacets.length > 0 && (
        <select
          value={filters.source_platform || ''}
          onChange={(e) => onChange({ ...filters, source_platform: e.target.value || undefined })}
          className="rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1 text-xs text-stone-800"
          aria-label="Filter by Platform"
        >
          <option value="">All Platforms</option>
          {[...platformFacets]
            .sort((a, b) =>
              formatSourcePlatform(String(a.value)).localeCompare(formatSourcePlatform(String(b.value)), undefined, {
                sensitivity: 'base',
              }),
            )
            .map((p) => (
              <option key={String(p.value)} value={String(p.value)}>
                {formatSourcePlatform(String(p.value))} ({p.count.toLocaleString()})
              </option>
            ))}
        </select>
      )}

      {(facets?.countries?.length || 0) > 0 && (
        <select
          value={filters.country || ''}
          onChange={(e) => onChange({ ...filters, country: e.target.value || undefined })}
          className="rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1 text-xs text-stone-800"
          aria-label="Filter by Country"
        >
          <option value="">All Countries</option>
          {[...facets!.countries]
            .sort((a, b) => String(a.value).localeCompare(String(b.value), undefined, { sensitivity: 'base' }))
            .map((c) => (
              <option key={String(c.value)} value={String(c.value)}>
                {String(c.value)} ({c.count.toLocaleString()})
              </option>
            ))}
        </select>
      )}

      {showEntityPickers && (
        <>
          {/* Person Filter Picker */}
          <div ref={personWrapRef} className="relative">
            {filters.person_id ? (
              <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-950">
                <User className="h-3 w-3 text-amber-600" />
                {selectedPersonLabel || 'Person'}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPersonLabel('');
                    onChange({ ...filters, person_id: undefined });
                  }}
                  className="ml-0.5 rounded p-0.5 text-amber-700 hover:bg-amber-200/70"
                  title="Clear person filter"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setPersonOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1 text-xs text-stone-700 hover:border-amber-300 hover:bg-amber-50/50"
              >
                <User className="h-3 w-3 text-amber-600" />
                Person
              </button>
            )}
            {personOpen && (
              <div className="absolute left-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-stone-200 bg-white p-2 shadow-lg">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-stone-400" />
                  <input
                    type="text"
                    value={personQuery}
                    onChange={(e) => setPersonQuery(e.target.value)}
                    placeholder="Search people..."
                    autoFocus
                    className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-7 pr-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="mt-1.5 max-h-48 overflow-y-auto">
                  {(peopleData?.people || []).length === 0 ? (
                    <div className="px-2 py-2 text-[11px] text-stone-400">No matching people.</div>
                  ) : (
                    (peopleData?.people || []).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPersonLabel(p.display_name);
                          onChange({ ...filters, person_id: p.id });
                          setPersonOpen(false);
                          setPersonQuery('');
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs hover:bg-amber-50"
                      >
                        <span className="truncate font-medium text-stone-800">{p.display_name}</span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] text-stone-400">
                          {(p.item_count ?? 0).toLocaleString()}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Tag / Concept Filter Picker */}
          <div ref={tagWrapRef} className="relative">
            {filters.concept_id ? (
              <span className="inline-flex items-center gap-1 rounded-lg border border-violet-300 bg-violet-50 px-2 py-1 text-xs font-medium text-violet-950">
                <Tag className="h-3 w-3 text-violet-600" />
                {selectedTagLabel || 'Tag'}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTagLabel('');
                    onChange({ ...filters, concept_id: undefined });
                  }}
                  className="ml-0.5 rounded p-0.5 text-violet-700 hover:bg-violet-200/70"
                  title="Clear tag filter"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setTagOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1 text-xs text-stone-700 hover:border-violet-300 hover:bg-violet-50/50"
              >
                <Tag className="h-3 w-3 text-violet-600" />
                Tag
              </button>
            )}
            {tagOpen && (
              <div className="absolute left-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-stone-200 bg-white p-2 shadow-lg">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-stone-400" />
                  <input
                    type="text"
                    value={tagQuery}
                    onChange={(e) => setTagQuery(e.target.value)}
                    placeholder="Search tags..."
                    autoFocus
                    className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-7 pr-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="mt-1.5 max-h-48 overflow-y-auto">
                  {(conceptsData?.concepts || []).length === 0 ? (
                    <div className="px-2 py-2 text-[11px] text-stone-400">No matching tags.</div>
                  ) : (
                    (conceptsData?.concepts || []).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedTagLabel(c.pref_label);
                          onChange({ ...filters, concept_id: c.id });
                          setTagOpen(false);
                          setTagQuery('');
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs hover:bg-violet-50"
                      >
                        <span className="truncate font-medium text-stone-800">{c.pref_label}</span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] text-stone-400">
                          {(c.item_count ?? 0).toLocaleString()}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {!hideYearInputs && (
        <div className="inline-flex items-center gap-1">
          <input
            type="number"
            value={filters.year_from ?? ''}
            onChange={(e) =>
              onChange({ ...filters, year_from: e.target.value ? Number(e.target.value) : undefined })
            }
            placeholder="From yr"
            className="w-20 rounded-lg border border-stone-200 bg-stone-50/70 px-2 py-1 font-mono text-xs"
            aria-label="Year from"
          />
          <span className="text-stone-400">–</span>
          <input
            type="number"
            value={filters.year_to ?? ''}
            onChange={(e) =>
              onChange({ ...filters, year_to: e.target.value ? Number(e.target.value) : undefined })
            }
            placeholder="To yr"
            className="w-20 rounded-lg border border-stone-200 bg-stone-50/70 px-2 py-1 font-mono text-xs"
            aria-label="Year to"
          />
        </div>
      )}

      {hasFilters && (
        <button
          type="button"
          onClick={() => {
            setSelectedPersonLabel('');
            setSelectedTagLabel('');
            onChange({});
          }}
          className="ml-auto inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-600 hover:bg-stone-200 hover:text-stone-900"
        >
          <X className="h-3 w-3" />
          Clear
        </button>
      )}
    </div>
  );
}
