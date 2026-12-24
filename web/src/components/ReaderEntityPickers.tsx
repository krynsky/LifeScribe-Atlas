import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, Tag, User, X } from 'lucide-react';
import { api } from '../api/client';

export function ReaderPersonPicker({
  personId,
  personLabel,
  onSelect,
}: {
  personId: string;
  personLabel: string;
  onSelect: (id: string, label: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const { data, isLoading } = useQuery({
    queryKey: ['reader-picker-people', q],
    queryFn: () =>
      api.getPeopleDirectory({
        q: q.trim() || undefined,
        status: 'active',
        sort: 'count_desc',
        limit: 30,
      }),
    enabled: open,
    staleTime: 15000,
  });

  return (
    <div ref={wrapRef} className="relative">
      {personId ? (
        <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-950">
          <User className="h-3.5 w-3.5 text-amber-600" />
          <span className="max-w-[140px] truncate">{personLabel || 'Person'}</span>
          <button
            type="button"
            onClick={() => onSelect('', '')}
            className="ml-0.5 rounded p-0.5 text-amber-700 hover:bg-amber-200/70"
            aria-label="Clear person filter"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700 transition hover:border-amber-300 hover:bg-amber-50/40"
        >
          <User className="h-3.5 w-3.5 text-amber-600" />
          Person
        </button>
      )}

      {open && (
        <div className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-xl border border-stone-200 bg-white p-2 shadow-lg">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-stone-400" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search canonical people..."
              autoFocus
              className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-7 pr-2 text-xs text-stone-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="mt-1.5 max-h-56 overflow-y-auto">
            {isLoading ? (
              <div className="px-2 py-2 text-[11px] text-stone-400">Searching…</div>
            ) : (data?.people || []).length === 0 ? (
              <div className="px-2 py-2 text-[11px] text-stone-400">No matching people.</div>
            ) : (
              (data?.people || []).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelect(p.id, p.display_name);
                    setOpen(false);
                    setQ('');
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-amber-50"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-medium text-stone-800">{p.display_name}</span>
                    {p.relationship && (
                      <span className="shrink-0 rounded bg-stone-100 px-1 py-0.2 text-[10px] capitalize text-stone-500">
                        {p.relationship}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-stone-400">
                    {(p.item_count ?? 0).toLocaleString()}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function ReaderConceptPicker({
  conceptId,
  conceptLabel,
  onSelect,
}: {
  conceptId: string;
  conceptLabel: string;
  onSelect: (id: string, label: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const { data, isLoading } = useQuery({
    queryKey: ['reader-picker-concepts', q],
    queryFn: () =>
      api.getConcepts({
        q: q.trim() || undefined,
        status: 'active',
        sort: 'count_desc',
        limit: 30,
      }),
    enabled: open,
    staleTime: 15000,
  });

  return (
    <div ref={wrapRef} className="relative">
      {conceptId ? (
        <span className="inline-flex items-center gap-1 rounded-lg border border-violet-300 bg-violet-50 px-2.5 py-1.5 text-xs font-medium text-violet-950">
          <Tag className="h-3.5 w-3.5 text-violet-600" />
          <span className="max-w-[140px] truncate">{conceptLabel || 'Tag'}</span>
          <button
            type="button"
            onClick={() => onSelect('', '')}
            className="ml-0.5 rounded p-0.5 text-violet-700 hover:bg-violet-200/70"
            aria-label="Clear tag filter"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700 transition hover:border-violet-300 hover:bg-violet-50/40"
        >
          <Tag className="h-3.5 w-3.5 text-violet-600" />
          Tag
        </button>
      )}

      {open && (
        <div className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-xl border border-stone-200 bg-white p-2 shadow-lg">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-stone-400" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search tags, topics, orgs..."
              autoFocus
              className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-7 pr-2 text-xs text-stone-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="mt-1.5 max-h-56 overflow-y-auto">
            {isLoading ? (
              <div className="px-2 py-2 text-[11px] text-stone-400">Searching…</div>
            ) : (data?.concepts || []).length === 0 ? (
              <div className="px-2 py-2 text-[11px] text-stone-400">No matching tags.</div>
            ) : (
              (data?.concepts || []).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onSelect(c.id, c.pref_label);
                    setOpen(false);
                    setQ('');
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-violet-50"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-medium text-stone-800">{c.pref_label}</span>
                    {c.concept_kind && (
                      <span className="shrink-0 rounded bg-stone-100 px-1 py-0.2 text-[10px] capitalize text-stone-500">
                        {c.concept_kind}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-stone-400">
                    {(c.item_count ?? 0).toLocaleString()}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
