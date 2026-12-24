import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart3,
  GitFork,
  Globe2,
  Link2,
  MapPin,
  Search,
  Users,
} from 'lucide-react';
import type { GenealogyIndividual } from '../api/client';
import type { FilteredItemsDrawerRequest } from './FilteredItemsDrawer';
import { genealogyPhotoUrl } from '../lib/mediaUrls';

type DirectoryFilter = 'all' | 'immediate' | 'ancestors' | 'extended' | 'linked' | 'living' | 'deceased';
type DirectorySort = 'items_desc' | 'birth_asc' | 'birth_desc' | 'name_asc';

const IMMEDIATE_KINS = new Set([
  'Self',
  'Spouse',
  'Father',
  'Mother',
  'Stepmother',
  'Stepfather',
  'Son',
  'Daughter',
  'Child',
  'Brother',
  'Sister',
  'Half-Brother',
  'Half-Sister',
  'Sister-in-Law',
  'Brother-in-Law',
  'Niece',
  'Nephew',
]);

function displayCardName(ind: GenealogyIndividual): string {
  if (ind.given_name && ind.married_surname && ind.married_surname.toLowerCase() !== ind.surname.toLowerCase()) {
    return `${ind.given_name} ${ind.married_surname}`.trim();
  }
  return ind.display_name;
}

function birthYearOf(ind: GenealogyIndividual): number | null {
  const m = (ind.birth_date || ind.birth_date_raw || '').match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

function lifespanText(ind: GenealogyIndividual): string {
  const b = (ind.birth_date || ind.birth_date_raw || '').match(/\d{4}/)?.[0] || '';
  const d = (ind.death_date || ind.death_date_raw || '').match(/\d{4}/)?.[0] || '';
  if (b && d) return `${b} – ${d}`;
  if (b && ind.is_deceased) return `${b} – Deceased`;
  if (b) return `${b} – Living`;
  if (ind.is_deceased) return 'Deceased';
  return '—';
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function isAncestorKinship(kin: string): boolean {
  const low = kin.toLowerCase();
  return low.includes('grand') || low.includes('father') || low.includes('mother');
}

interface Props {
  individuals: GenealogyIndividual[];
  isLoading: boolean;
  onJumpToTree: (individualId: string) => void;
  onOpenDrawer: (req: FilteredItemsDrawerRequest) => void;
}

export function FamilyDirectoryTab({
  individuals,
  isLoading,
  onJumpToTree,
  onOpenDrawer,
}: Props) {
  const [filter, setFilter] = useState<DirectoryFilter>('all');
  const [sort, setSort] = useState<DirectorySort>('items_desc');
  const [search, setSearch] = useState('');

  const counts = useMemo(() => {
    let immediate = 0;
    let ancestors = 0;
    let extended = 0;
    let linked = 0;
    let living = 0;
    let deceased = 0;
    for (const ind of individuals) {
      if (IMMEDIATE_KINS.has(ind.kinship_label)) immediate += 1;
      if (isAncestorKinship(ind.kinship_label)) ancestors += 1;
      if (ind.kinship_label === 'Extended Family') extended += 1;
      if (ind.person_id) linked += 1;
      if (ind.is_deceased) deceased += 1;
      else living += 1;
    }
    return { all: individuals.length, immediate, ancestors, extended, linked, living, deceased };
  }, [individuals]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = individuals.filter((ind) => {
      if (filter === 'immediate' && !IMMEDIATE_KINS.has(ind.kinship_label)) return false;
      if (filter === 'ancestors' && !isAncestorKinship(ind.kinship_label)) return false;
      if (filter === 'extended' && ind.kinship_label !== 'Extended Family') return false;
      if (filter === 'linked' && !ind.person_id) return false;
      if (filter === 'living' && ind.is_deceased) return false;
      if (filter === 'deceased' && !ind.is_deceased) return false;
      if (!q) return true;
      return (
        ind.display_name.toLowerCase().includes(q) ||
        displayCardName(ind).toLowerCase().includes(q) ||
        ind.kinship_label.toLowerCase().includes(q) ||
        ind.birth_place.toLowerCase().includes(q) ||
        ind.death_place.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sort === 'items_desc') {
        return b.archive_item_count - a.archive_item_count || displayCardName(a).localeCompare(displayCardName(b));
      }
      if (sort === 'birth_asc') {
        const ya = birthYearOf(a) ?? 9999;
        const yb = birthYearOf(b) ?? 9999;
        return ya - yb || displayCardName(a).localeCompare(displayCardName(b));
      }
      if (sort === 'birth_desc') {
        const ya = birthYearOf(a) ?? -1;
        const yb = birthYearOf(b) ?? -1;
        return yb - ya || displayCardName(a).localeCompare(displayCardName(b));
      }
      return displayCardName(a).localeCompare(displayCardName(b));
    });
  }, [individuals, filter, sort, search]);

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
        Loading relatives directory…
      </div>
    );
  }

  if (individuals.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center">
        <Users className="mx-auto h-8 w-8 text-stone-400" />
        <p className="mt-2 text-sm font-semibold text-stone-800">No relatives imported yet</p>
        <p className="mt-1 text-xs text-stone-500">
          Import a GEDCOM (.ged) family tree in the Import tab to browse all relatives here.
        </p>
      </div>
    );
  }

  const filterOptions: Array<{ key: DirectoryFilter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'immediate', label: 'Immediate', count: counts.immediate },
    { key: 'ancestors', label: 'Ancestors', count: counts.ancestors },
    { key: 'extended', label: 'Extended', count: counts.extended },
    { key: 'linked', label: 'Linked to Archive', count: counts.linked },
    { key: 'living', label: 'Living', count: counts.living },
    { key: 'deceased', label: 'Deceased', count: counts.deceased },
  ];

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {filterOptions.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setFilter(opt.key)}
              className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                filter === opt.key
                  ? 'border-teal-700 bg-teal-700 text-white'
                  : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
              }`}
            >
              {opt.label} <span className="opacity-75">({opt.count})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, kinship, place..."
              className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-8 pr-2.5 text-xs text-stone-800 focus:border-teal-500 focus:bg-white focus:outline-none"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as DirectorySort)}
            className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 focus:border-teal-500 focus:outline-none"
            aria-label="Sort relatives"
          >
            <option value="items_desc">Sort: Archive Items</option>
            <option value="birth_asc">Sort: Birth Year (Oldest)</option>
            <option value="birth_desc">Sort: Birth Year (Newest)</option>
            <option value="name_asc">Sort: Name (A–Z)</option>
          </select>
        </div>
      </div>

      {/* Full-Width Directory Table */}
      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-stone-200 bg-stone-50/80 text-[11px] uppercase tracking-wide text-stone-500">
              <tr>
                <th className="px-4 py-2.5">Relative</th>
                <th className="px-3 py-2.5">Kinship</th>
                <th className="px-3 py-2.5">Lifespan</th>
                <th className="px-3 py-2.5">Birth Place</th>
                <th className="px-3 py-2.5 text-right">Archive Items</th>
                <th className="px-3 py-2.5">People Link</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-stone-500">
                    No relatives match your current search or filter.
                  </td>
                </tr>
              ) : (
                filtered.map((ind) => {
                  const label = displayCardName(ind);
                  const birthDiff = label !== ind.display_name ? ind.display_name : '';
                  return (
                    <tr key={ind.id} className="transition hover:bg-stone-50/70">
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => onJumpToTree(ind.id)}
                          className="flex items-center gap-2.5 text-left"
                        >
                          {ind.has_local_photo ? (
                            <img
                              src={genealogyPhotoUrl(ind.id)}
                              alt={label}
                              className="h-8 w-8 shrink-0 rounded-full border border-stone-200 object-cover"
                              loading="lazy"
                            />
                          ) : (
                            <div
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                                ind.sex === 'M'
                                  ? 'bg-sky-50 text-sky-700'
                                  : ind.sex === 'F'
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-stone-100 text-stone-600'
                              }`}
                            >
                              {initialsOf(label)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-stone-900 hover:text-teal-800">{label}</div>
                            {birthDiff && (
                              <div className="text-[10px] text-stone-400">Birth name: {birthDiff}</div>
                            )}
                          </div>
                        </button>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-block rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-700">
                          {ind.kinship_label || 'Relative'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-stone-600">
                        {lifespanText(ind)}
                      </td>
                      <td className="max-w-[220px] truncate px-3 py-2.5 text-stone-600" title={ind.birth_place}>
                        {ind.birth_place ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3 shrink-0 text-stone-400" />
                            <span className="truncate">{ind.birth_place}</span>
                          </span>
                        ) : (
                          <span className="text-stone-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {ind.person_id && ind.archive_item_count > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenDrawer({
                                title: label,
                                subtitle: `${ind.kinship_label} · Linked archive items`,
                                filters: { person_id: ind.person_id! },
                              })
                            }
                            className="rounded-full bg-teal-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                          >
                            {ind.archive_item_count.toLocaleString()}
                          </button>
                        ) : (
                          <span className="font-mono text-stone-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {ind.person_id ? (
                          <Link
                            to={`/people?person=${encodeURIComponent(ind.person_id)}`}
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800 hover:bg-emerald-100"
                          >
                            <Link2 className="h-3 w-3" /> Linked
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onJumpToTree(ind.id)}
                            className="text-[11px] font-medium text-stone-400 hover:text-teal-700"
                          >
                            Unlinked
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onJumpToTree(ind.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50/60 px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100"
                          >
                            <GitFork className="h-3 w-3" />
                            Tree
                          </button>
                          {ind.person_id && (
                            <>
                              <Link
                                to={`/timeline?person_id=${encodeURIComponent(ind.person_id)}`}
                                className="rounded-lg border border-stone-200 bg-white p-1 text-stone-500 hover:border-teal-300 hover:text-teal-800"
                                title="Open on Timeline"
                              >
                                <BarChart3 className="h-3.5 w-3.5" />
                              </Link>
                              <Link
                                to={`/map?person_id=${encodeURIComponent(ind.person_id)}`}
                                className="rounded-lg border border-stone-200 bg-white p-1 text-stone-500 hover:border-sky-300 hover:text-sky-700"
                                title="Open on Map"
                              >
                                <Globe2 className="h-3.5 w-3.5" />
                              </Link>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-stone-100 bg-stone-50/60 px-4 py-2 text-[11px] text-stone-500">
          Showing {filtered.length} of {individuals.length} relatives
        </div>
      </div>
    </div>
  );
}
