import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, Tag, User, X } from 'lucide-react';
import { api } from '../api/client';

export interface PickedConcept {
  id: string;
  pref_label: string;
  concept_kind?: string;
}

export interface PickedPerson {
  id: string;
  display_name: string;
  relationship?: string;
}

export function ConceptMultiPicker({
  selected,
  onChange,
  placeholder = 'Search canonical tags...',
  single = false,
}: {
  selected: PickedConcept[];
  onChange: (next: PickedConcept[]) => void;
  placeholder?: string;
  single?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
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

  const { data } = useQuery({
    queryKey: ['rule-picker-concepts', query],
    queryFn: () =>
      api.getConcepts({
        q: query.trim() || undefined,
        status: 'active',
        sort: 'count_desc',
        limit: 25,
      }),
    enabled: open,
  });

  const selectedIds = new Set(selected.map((s) => s.id));
  const options = (data?.concepts || []).filter((c) => !selectedIds.has(c.id));

  const addConcept = (c: PickedConcept) => {
    if (single) {
      onChange([c]);
      setOpen(false);
    } else {
      onChange([...selected, c]);
    }
    setQuery('');
  };

  return (
    <div ref={wrapRef} className="relative">
      {selected.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {selected.map((c) => (
            <span
              key={c.id}
              className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-900"
            >
              <Tag className="h-2.5 w-2.5 text-teal-700" />
              {c.pref_label}
              <button
                type="button"
                onClick={() => onChange(selected.filter((x) => x.id !== c.id))}
                className="ml-0.5 rounded-full p-0.5 text-teal-600 hover:bg-teal-100 hover:text-teal-900"
                title="Remove tag"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full rounded-lg border border-stone-300 bg-white py-1.5 pl-8 pr-2.5 text-xs focus:border-teal-600 focus:outline-none"
        />
      </div>

      {open && (
        <div className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-stone-200 bg-white py-1 shadow-lg">
          {options.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-stone-400">
              {query.trim() ? 'No matching active tags.' : 'No active tags available.'}
            </div>
          ) : (
            options.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => addConcept({ id: c.id, pref_label: c.pref_label, concept_kind: c.concept_kind })}
                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-teal-50"
              >
                <span className="flex items-center gap-1.5 truncate font-medium text-stone-800">
                  <Tag className="h-3 w-3 shrink-0 text-teal-600" />
                  <span className="truncate">{c.pref_label}</span>
                  {c.parent_label && (
                    <span className="truncate text-[10px] font-normal text-stone-400">
                      in {c.parent_label}
                    </span>
                  )}
                </span>
                <span className="ml-2 shrink-0 font-mono text-[10px] text-stone-400">
                  {c.item_count}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function PersonMultiPicker({
  selected,
  onChange,
  placeholder = 'Search people directory...',
  single = false,
}: {
  selected: PickedPerson[];
  onChange: (next: PickedPerson[]) => void;
  placeholder?: string;
  single?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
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

  const { data } = useQuery({
    queryKey: ['rule-picker-people', query],
    queryFn: () =>
      api.getPeopleDirectory({
        q: query.trim() || undefined,
        status: 'active',
        sort: 'count_desc',
        limit: 25,
      }),
    enabled: open,
  });

  const selectedIds = new Set(selected.map((s) => s.id));
  const options = (data?.people || []).filter((p) => !selectedIds.has(p.id));

  const addPerson = (p: PickedPerson) => {
    if (single) {
      onChange([p]);
      setOpen(false);
    } else {
      onChange([...selected, p]);
    }
    setQuery('');
  };

  return (
    <div ref={wrapRef} className="relative">
      {selected.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {selected.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-900"
            >
              <User className="h-2.5 w-2.5 text-indigo-700" />
              {p.display_name}
              {p.relationship && (
                <span className="text-[10px] font-normal text-indigo-600">({p.relationship})</span>
              )}
              <button
                type="button"
                onClick={() => onChange(selected.filter((x) => x.id !== p.id))}
                className="ml-0.5 rounded-full p-0.5 text-indigo-600 hover:bg-indigo-100 hover:text-indigo-900"
                title="Remove person"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full rounded-lg border border-stone-300 bg-white py-1.5 pl-8 pr-2.5 text-xs focus:border-teal-600 focus:outline-none"
        />
      </div>

      {open && (
        <div className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-stone-200 bg-white py-1 shadow-lg">
          {options.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-stone-400">
              {query.trim() ? 'No matching people.' : 'No active people available.'}
            </div>
          ) : (
            options.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  addPerson({
                    id: p.id,
                    display_name: p.display_name,
                    relationship: p.relationship || '',
                  })
                }
                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-indigo-50"
              >
                <span className="flex items-center gap-1.5 truncate font-medium text-stone-800">
                  <User className="h-3 w-3 shrink-0 text-indigo-600" />
                  <span className="truncate">{p.display_name}</span>
                  {p.relationship && (
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-normal text-stone-600">
                      {p.relationship}
                    </span>
                  )}
                </span>
                <span className="ml-2 shrink-0 font-mono text-[10px] text-stone-400">
                  {p.item_count}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
