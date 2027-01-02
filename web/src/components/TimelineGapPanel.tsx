import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Compass,
  FolderSearch,
  HelpCircle,
  Info,
  Search,
  X,
} from 'lucide-react';
import type { TimelineGapExplainResponse } from '../api/client';
import { formatSourcePlatform } from '../lib/labels';

interface Props {
  year: number;
  data?: TimelineGapExplainResponse;
  isLoading: boolean;
  onClose: () => void;
  onClearFilters: () => void;
}

const PLATFORM_STATUS_META: Record<
  string,
  { label: string; badgeCls: string }
> = {
  mid_span_gap: {
    label: 'Mid-Span Gap',
    badgeCls: 'bg-amber-50 text-amber-800 ring-amber-200',
  },
  starts_after: {
    label: 'Starts After',
    badgeCls: 'bg-sky-50 text-sky-800 ring-sky-200',
  },
  ended_before: {
    label: 'Ended Before',
    badgeCls: 'bg-stone-100 text-stone-700 ring-stone-200',
  },
  active: {
    label: 'Active',
    badgeCls: 'bg-teal-50 text-teal-800 ring-teal-200',
  },
};

const SOURCE_STATUS_META: Record<
  string,
  { label: string; badgeCls: string }
> = {
  disabled: { label: 'Disabled', badgeCls: 'bg-rose-50 text-rose-800 ring-rose-200' },
  unscanned: { label: 'Never Scanned', badgeCls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  empty: { label: 'Empty', badgeCls: 'bg-stone-100 text-stone-600 ring-stone-200' },
  mid_span_gap: { label: 'Gap in Year', badgeCls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  starts_after: { label: 'Starts After', badgeCls: 'bg-sky-50 text-sky-800 ring-sky-200' },
  ended_before: { label: 'Ended Before', badgeCls: 'bg-stone-100 text-stone-700 ring-stone-200' },
  active: { label: 'Active', badgeCls: 'bg-teal-50 text-teal-800 ring-teal-200' },
};

export function TimelineGapPanel({
  year,
  data,
  isLoading,
  onClose,
  onClearFilters,
}: Props) {
  return (
    <section className="space-y-4 rounded-2xl border-2 border-amber-200 bg-white p-5 shadow-2xs">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <HelpCircle className="h-4 w-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-stone-900">
              Coverage &amp; Gap Analysis — {year}
            </h2>
            {data && (
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                {data.filtered_count.toLocaleString()} items in {year}
              </span>
            )}
          </div>
          {data && (
            <p className="mt-1 text-xs text-stone-500">
              Archive median:{' '}
              <strong className="font-mono tabular-nums text-stone-800">
                {data.archive_median_per_year.toLocaleString()}/yr
              </strong>{' '}
              · Neighbors:{' '}
              <span className="font-mono tabular-nums text-stone-700">
                {data.prev_year.year}: {data.prev_year.count.toLocaleString()}
              </span>
              ,{' '}
              <span className="font-mono tabular-nums text-stone-700">
                {data.next_year.year}: {data.next_year.count.toLocaleString()}
              </span>
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          title="Close gap analysis"
          aria-label="Close gap analysis"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {isLoading || !data ? (
        <div className="flex h-32 items-center justify-center text-xs text-stone-500">
          Inspecting source date boundaries, offline folders, and extraction logs for {year}...
        </div>
      ) : (
        <>
          {/* Actionable Leads & Reasons */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
              Likely Explanations &amp; Archive Leads
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {data.reasons.map((r) => {
                const isWarn = r.severity === 'warning';
                const isLead = r.severity === 'lead';
                const boxCls = isWarn
                  ? 'border-amber-200 bg-amber-50/50'
                  : isLead
                    ? 'border-teal-200 bg-teal-50/40'
                    : 'border-stone-200 bg-stone-50/70';
                return (
                  <div key={r.code} className={`rounded-xl border p-3 text-xs ${boxCls}`}>
                    <div className="flex items-start gap-2">
                      {isWarn ? (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      ) : isLead ? (
                        <Compass className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" />
                      ) : (
                        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-500" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-stone-900">{r.title}</div>
                        <p className="mt-0.5 text-stone-600">{r.detail}</p>
                        {r.action_kind === 'clear_filters' && (
                          <button
                            type="button"
                            onClick={onClearFilters}
                            className="mt-2 inline-flex items-center gap-1 rounded-lg bg-amber-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-800"
                          >
                            Clear Timeline Filters <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                        {r.action_kind === 'open_sources' && (
                          <Link
                            to="/sources"
                            className="mt-2 inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:border-teal-300 hover:text-teal-800"
                          >
                            <FolderSearch className="h-3 w-3" />
                            Review Sources &amp; Imports
                          </Link>
                        )}
                        {r.action_kind === 'search_year_text' && (
                          <Link
                            to={`/reader?q=${encodeURIComponent(String(year))}`}
                            className="mt-2 inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50"
                          >
                            <Search className="h-3 w-3" />
                            Search &ldquo;{year}&rdquo; in Reader
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Platform Boundaries + Sources & Extraction Diagnostics */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Platform Date Boundaries */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                Platform Date Boundaries
              </div>
              {data.platforms_summary.length === 0 ? (
                <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs text-stone-500">
                  No dated platform data indexed yet.
                </div>
              ) : (
                <div className="max-h-56 overflow-auto rounded-xl border border-stone-200">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[10px] uppercase tracking-wider text-stone-500">
                      <tr>
                        <th className="px-3 py-2">Platform</th>
                        <th className="px-2 py-2">Span</th>
                        <th className="px-2 py-2 text-right">{year}</th>
                        <th className="px-3 py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {data.platforms_summary.map((p) => {
                        const meta = PLATFORM_STATUS_META[p.status] || PLATFORM_STATUS_META.active;
                        return (
                          <tr key={p.source_platform} className="hover:bg-stone-50/70">
                            <td className="px-3 py-1.5 font-medium text-stone-800">
                              {formatSourcePlatform(p.source_platform)}
                            </td>
                            <td className="px-2 py-1.5 font-mono text-[11px] tabular-nums text-stone-500">
                              {p.min_year ?? '—'}–{p.max_year ?? '—'}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono tabular-nums text-stone-700">
                              {p.year_items.toLocaleString()}
                            </td>
                            <td className="px-3 py-1.5 text-right">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${meta.badgeCls}`}
                              >
                                {meta.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Sources & Extraction Diagnostics */}
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-stone-200 bg-stone-50 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                    Offline / Missing
                  </div>
                  <div className="mt-0.5 text-base font-bold tabular-nums text-stone-900">
                    {data.offline_or_missing.total_items.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-stone-500">
                    {data.offline_or_missing.disabled_sources} disabled · {data.offline_or_missing.unscanned_sources} unscanned
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 bg-stone-50 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                    Failed Extracts
                  </div>
                  <div className="mt-0.5 text-base font-bold tabular-nums text-stone-900">
                    {data.extraction_issues.total_failed_archive.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-stone-500">
                    {data.extraction_issues.failed_in_year.toLocaleString()} dated in {year}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 bg-stone-50 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                    Undated Leads
                  </div>
                  <div className="mt-0.5 text-base font-bold tabular-nums text-stone-900">
                    {data.extraction_issues.undated_or_failed_mentioning_year.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-stone-500">
                    mention &ldquo;{year}&rdquo; ({data.extraction_issues.total_undated_archive.toLocaleString()} total undated)
                  </div>
                </div>
              </div>

              {data.sources_summary.length > 0 && (
                <div className="max-h-36 overflow-auto rounded-xl border border-stone-200">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-stone-200 bg-stone-50 text-[10px] uppercase tracking-wider text-stone-500">
                      <tr>
                        <th className="px-3 py-1.5">Configured Source</th>
                        <th className="px-2 py-1.5">Span</th>
                        <th className="px-3 py-1.5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {data.sources_summary.map((s) => {
                        const meta = SOURCE_STATUS_META[s.status] || SOURCE_STATUS_META.active;
                        return (
                          <tr key={s.source_id} className="hover:bg-stone-50/70">
                            <td className="max-w-[180px] truncate px-3 py-1.5 font-medium text-stone-800" title={s.root_path}>
                              {s.name}
                            </td>
                            <td className="px-2 py-1.5 font-mono text-[11px] tabular-nums text-stone-500">
                              {s.min_year ?? '—'}–{s.max_year ?? '—'}
                            </td>
                            <td className="px-3 py-1.5 text-right">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${meta.badgeCls}`}
                              >
                                {meta.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
