import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ExternalLink, Search, X } from 'lucide-react';
import { api, buildExplorerUrl, formatBytes } from '../api/client';
import { AvailabilityBadge, DomainBadge, ExtractionStatusBadge } from './Badges';
import { ItemInspectorDrawer } from './ItemInspectorDrawer';
import { formatContentType, formatSourcePlatform } from '../lib/labels';

export interface FilteredItemsDrawerRequest {
  title: string;
  subtitle?: string;
  filters: Record<string, string | number | boolean | undefined | null>;
}

interface Props {
  request: FilteredItemsDrawerRequest | null;
  canonicalDomains?: string[];
  onClose: () => void;
}

const PAGE_SIZE = 30;

export function FilteredItemsDrawer({ request, canonicalDomains, onClose }: Props) {
  const navigate = useNavigate();
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('date_desc');
  const [offset, setOffset] = useState(0);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  const requestKey = request ? JSON.stringify(request.filters) : '';

  useEffect(() => {
    setSearchInput('');
    setQ('');
    setSort('date_desc');
    setOffset(0);
    setInspectItemId(null);
  }, [requestKey]);

  const { data: facets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
    staleTime: 30000,
    enabled: Boolean(request) && !canonicalDomains,
  });

  const resolvedDomains = canonicalDomains ?? facets?.canonical_domains ?? [];

  const { data: results, isLoading } = useQuery({
    queryKey: ['items-search', 'filtered-drawer', request?.filters, q, sort, offset],
    queryFn: () =>
      api.searchItems({
        ...request!.filters,
        q: q || undefined,
        sort,
        offset,
        limit: PAGE_SIZE,
      }),
    enabled: Boolean(request),
  });

  if (!request) return null;

  const items = results?.items || [];
  const total = results?.total || 0;
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + items.length, total);

  return (
    <>
      <div className="fixed inset-0 z-50 flex justify-end bg-stone-900/30 backdrop-blur-[1px]" onClick={onClose}>
        <div
          className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-5 py-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-base font-semibold text-stone-900">{request.title}</h2>
                {!isLoading && (
                  <span className="rounded-full bg-teal-50 px-2 py-0.5 font-mono text-[11px] font-medium text-teal-800">
                    {total.toLocaleString()} {total === 1 ? 'item' : 'items'}
                  </span>
                )}
              </div>
              {request.subtitle && <p className="mt-0.5 text-xs text-stone-500">{request.subtitle}</p>}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const url = buildExplorerUrl({ ...request.filters, q: q || undefined });
                  onClose();
                  navigate(url);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                title="Open this filtered view in Reader"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open in Reader
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                aria-label="Close items drawer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Search & Sort Bar */}
          <div className="flex flex-wrap items-center gap-2 border-b border-stone-100 bg-stone-50/70 px-5 py-2.5 text-xs">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setQ(searchInput.trim());
                setOffset(0);
              }}
              className="relative flex-1"
            >
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Filter within these items..."
                className="w-full rounded-lg border border-stone-200 bg-white py-1.5 pr-3 pl-8 text-xs text-stone-800 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none"
              />
            </form>
            {q && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setQ('');
                  setOffset(0);
                }}
                className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-stone-600 hover:bg-stone-100"
              >
                Clear
              </button>
            )}
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setOffset(0);
              }}
              className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700"
              aria-label="Sort items"
            >
              <option value="date_desc">Newest first</option>
              <option value="date_asc">Oldest first</option>
              <option value="title_asc">Title A–Z</option>
              <option value="size_desc">Largest first</option>
            </select>
          </div>

          {/* Items List */}
          <div className="flex-1 overflow-y-auto px-5 py-3">
            {isLoading ? (
              <div className="flex h-48 items-center justify-center text-sm text-stone-500">Loading items...</div>
            ) : items.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center gap-1 text-center text-sm text-stone-500">
                <span>No matching items found.</span>
                {q && <span className="text-xs text-stone-400">Try clearing your search query.</span>}
              </div>
            ) : (
              <div className="divide-y divide-stone-100">
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setInspectItemId(item.id)}
                    className="flex w-full items-start justify-between gap-3 py-2.5 text-left transition hover:bg-stone-50/80"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-stone-900">{item.title}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <DomainBadge domain={item.domain} source={item.domain_source} />
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-600">
                          {formatContentType(item.content_type)}
                        </span>
                        {item.source_platform && (
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-500">
                            {formatSourcePlatform(item.source_platform)}
                          </span>
                        )}
                        {item.extraction_status !== 'ready' && (
                          <ExtractionStatusBadge status={item.extraction_status} />
                        )}
                        {item.availability !== 'available' && <AvailabilityBadge status={item.availability} />}
                      </div>
                      <div className="mt-1 truncate font-mono text-[10px] text-stone-400">{item.canonical_path}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                        {item.primary_date && <span className="font-mono">{item.primary_date.slice(0, 10)}</span>}
                        {item.word_count > 0 && <span>{item.word_count.toLocaleString()} words</span>}
                        {item.file_size > 0 && <span>{formatBytes(item.file_size)}</span>}
                      </div>
                    </div>
                    <span className="shrink-0 pt-0.5 text-xs font-medium text-teal-700">Inspect</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Footer Pagination */}
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-stone-200 bg-stone-50/70 px-5 py-2.5 text-xs text-stone-600">
              <span>
                Showing {pageStart.toLocaleString()}–{pageEnd.toLocaleString()} of {total.toLocaleString()}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={offset === 0}
                  onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Nested Item Inspector Drawer (stacks cleanly above the list drawer) */}
      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={resolvedDomains}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </>
  );
}
