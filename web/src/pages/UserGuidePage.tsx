import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUp,
  BookMarked,
  FileText,
  List,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { extractToc, MarkdownRenderer } from '../components/MarkdownRenderer';

export function UserGuidePage() {
  const [searchInput, setSearchInput] = useState('');
  const [activeHeadingId, setActiveHeadingId] = useState<string>('');
  const [mobileTocOpen, setMobileTocOpen] = useState(false);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['docs-user-guide'],
    queryFn: api.getUserGuide,
    staleTime: 0,
  });

  const markdown = data?.content || '';
  const toc = useMemo(() => extractToc(markdown), [markdown]);

  const query = searchInput.trim().toLowerCase();

  const filteredToc = useMemo(() => {
    if (!query) return toc;
    return toc.filter((h) => h.text.toLowerCase().includes(query));
  }, [toc, query]);

  const matchCount = useMemo(() => {
    if (query.length < 2 || !markdown) return 0;
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (markdown.match(new RegExp(escaped, 'gi')) || []).length;
  }, [markdown, query]);

  // Track active section heading as user scrolls
  useEffect(() => {
    if (!toc.length) return;
    const elements = toc
      .map((h) => document.getElementById(h.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (!elements.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActiveHeadingId(visible[0].target.id);
        }
      },
      { rootMargin: '-80px 0px -70% 0px', threshold: 0 },
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [toc]);

  const updatedLabel = useMemo(() => {
    if (!data?.updated_at) return '';
    try {
      return new Date(data.updated_at).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
    } catch {
      return data.updated_at;
    }
  }, [data?.updated_at]);

  const scrollToHeading = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActiveHeadingId(id);
      setMobileTocOpen(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200/70">
            <BookMarked className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-stone-900">User Guide</h1>
            <p className="mt-0.5 text-sm text-stone-600">
              Complete guide to importing data, keeping exports in sync, and navigating every page of LifeScribe Atlas.
            </p>
            {data && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500">
                <span className="inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 font-mono text-[11px] text-stone-700">
                  <FileText className="h-3 w-3 text-teal-700" />
                  {data.path}
                </span>
                {updatedLabel && <span>Last modified: {updatedLabel}</span>}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-64 sm:flex-initial">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search guide..."
              className="w-full rounded-xl border border-stone-200 bg-stone-50 py-2 pl-9 pr-8 text-sm text-stone-800 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-stone-400 hover:bg-stone-200 hover:text-stone-700"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
            title="Reload docs/USER_GUIDE.md from disk"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin text-teal-700' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => setMobileTocOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50 xl:hidden"
          >
            <List className="h-4 w-4" />
            Contents
          </button>
        </div>
      </div>

      {query.length >= 2 && (
        <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-900">
          <span>
            Highlighting <strong>{matchCount}</strong> {matchCount === 1 ? 'match' : 'matches'} for{' '}
            <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">&ldquo;{searchInput.trim()}&rdquo;</code>
          </span>
          <button
            type="button"
            onClick={() => setSearchInput('')}
            className="font-medium text-amber-800 underline hover:text-amber-950"
          >
            Clear filter
          </button>
        </div>
      )}

      {/* Mobile collapsible TOC */}
      {mobileTocOpen && toc.length > 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs xl:hidden">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
            On This Page
          </div>
          <nav className="max-h-72 space-y-1 overflow-y-auto pr-1 text-sm">
            {filteredToc.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => scrollToHeading(h.id)}
                className={`block w-full rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                  h.level === 3 ? 'pl-5 text-xs' : 'text-[13px] font-medium'
                } ${
                  activeHeadingId === h.id
                    ? 'bg-teal-50 text-teal-900'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                }`}
              >
                {h.text}
              </button>
            ))}
          </nav>
        </div>
      )}

      {/* Main Content + Sticky TOC */}
      {isLoading ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center text-sm text-stone-500">
          Loading User Guide…
        </div>
      ) : isError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          <div className="font-semibold">Unable to load User Guide</div>
          <p className="mt-1">{(error as Error)?.message || 'Failed to read docs/USER_GUIDE.md.'}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[270px_minmax(0,1fr)]">
          {/* Desktop Sticky TOC */}
          <aside className="hidden xl:block">
            <div className="sticky top-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  Contents
                </span>
                <button
                  type="button"
                  onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-stone-500 hover:text-teal-700"
                >
                  <ArrowUp className="h-3 w-3" />
                  Top
                </button>
              </div>
              <nav className="max-h-[calc(100vh-11rem)] space-y-0.5 overflow-y-auto pr-1">
                {filteredToc.length === 0 ? (
                  <div className="px-2 py-2 text-xs text-stone-400">No matching headings</div>
                ) : (
                  filteredToc.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => scrollToHeading(h.id)}
                      className={`block w-full rounded-lg px-2.5 py-1.5 text-left leading-snug transition-colors ${
                        h.level === 3 ? 'pl-5 text-xs' : 'text-[13px] font-medium'
                      } ${
                        activeHeadingId === h.id
                          ? 'bg-teal-50 font-semibold text-teal-900'
                          : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                      }`}
                    >
                      {h.text}
                    </button>
                  ))
                )}
              </nav>
            </div>
          </aside>

          {/* Rendered Markdown Article */}
          <article className="min-w-0 rounded-2xl border border-stone-200 bg-white px-6 py-7 shadow-2xs sm:px-9 sm:py-9">
            <div className="mx-auto max-w-4xl">
              <MarkdownRenderer content={markdown} highlightQuery={searchInput} />
            </div>
          </article>
        </div>
      )}
    </div>
  );
}
