import type { AnalyticsFilterParams } from '../api/client';

/**
 * Parse supported cross-page analytics/reader filter parameters from URL search params.
 * Preserves backward compatibility with existing date-only URLs.
 */
export function parseAnalyticsFiltersFromParams(sp: URLSearchParams): AnalyticsFilterParams {
  const filters: AnalyticsFilterParams = {};
  const domain = sp.get('domain');
  const contentType = sp.get('content_type');
  const sourcePlatform = sp.get('source_platform');
  const country = sp.get('country');
  const tag = sp.get('tag');
  const personId = sp.get('person_id');
  const conceptId = sp.get('concept_id');
  const yearFromRaw = sp.get('year_from');
  const yearToRaw = sp.get('year_to');

  if (domain) filters.domain = domain;
  if (contentType) filters.content_type = contentType;
  if (sourcePlatform) filters.source_platform = sourcePlatform;
  if (country) filters.country = country;
  if (tag) filters.tag = tag;
  if (personId) filters.person_id = personId;
  if (conceptId) filters.concept_id = conceptId;
  if (yearFromRaw && /^\d{4}$/.test(yearFromRaw)) filters.year_from = Number(yearFromRaw);
  if (yearToRaw && /^\d{4}$/.test(yearToRaw)) filters.year_to = Number(yearToRaw);

  return filters;
}

/**
 * Build a cross-page URL (/map, /timeline, /reader) that preserves active date scope
 * and all supported filters rather than silently dropping person/tag/domain scope.
 */
export function buildScopedUrl(
  basePath: string,
  opts: {
    date?: string | null;
    date_from?: string | null;
    date_to?: string | null;
    filters?: AnalyticsFilterParams | null;
    extra?: Record<string, string | number | boolean | null | undefined>;
  } = {},
): string {
  const qs = new URLSearchParams();
  if (opts.date) {
    qs.set('date', opts.date);
  } else if (opts.date_from) {
    qs.set('date_from', opts.date_from);
    qs.set('date_to', opts.date_to || opts.date_from);
  }

  const f = opts.filters;
  if (f) {
    if (f.domain) qs.set('domain', f.domain);
    if (f.content_type) qs.set('content_type', f.content_type);
    if (f.source_platform) qs.set('source_platform', f.source_platform);
    if (f.country) qs.set('country', f.country);
    if (f.tag) qs.set('tag', f.tag);
    if (f.person_id) qs.set('person_id', f.person_id);
    if (f.concept_id) qs.set('concept_id', f.concept_id);
    if (!opts.date && !opts.date_from) {
      if (f.year_from) qs.set('year_from', String(f.year_from));
      if (f.year_to) qs.set('year_to', String(f.year_to));
    }
  }

  if (opts.extra) {
    Object.entries(opts.extra).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        qs.set(k, String(v));
      }
    });
  }

  const query = qs.toString();
  return query ? `${basePath}?${query}` : basePath;
}
