import { useQuery } from '@tanstack/react-query';
import { Filter, X } from 'lucide-react';
import { api, type AnalyticsFilterParams, type FacetCount } from '../api/client';
import { formatContentType, formatSourcePlatform } from '../lib/labels';

interface Props {
  filters: AnalyticsFilterParams;
  onChange: (next: AnalyticsFilterParams) => void;
  hideYearInputs?: boolean;
  geotaggedOnly?: boolean;
}

export function AnalyticsFilterBar({
  filters,
  onChange,
  hideYearInputs = false,
  geotaggedOnly = false,
}: Props) {
  const { data: facets } = useQuery({
    queryKey: [geotaggedOnly ? 'analytics-map-facets' : 'items-facets'],
    queryFn: geotaggedOnly ? api.getAnalyticsMapFacets : api.getFacets,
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
          onClick={() => onChange({})}
          className="ml-auto inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-600 hover:bg-stone-200 hover:text-stone-900"
        >
          <X className="h-3 w-3" />
          Clear
        </button>
      )}
    </div>
  );
}
