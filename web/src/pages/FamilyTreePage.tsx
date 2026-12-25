import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownUp,
  BarChart3,
  BookOpen,
  Bot,
  Calendar,
  ChevronDown,
  ChevronUp,
  Compass,
  Dna,
  ExternalLink,
  FileText,
  GitFork,
  Globe2,
  LayoutDashboard,
  Link2,
  MapPin,
  Search,
  Unlink,
  Users,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from 'recharts';
import {
  api,
  buildExplorerUrl,
  IS_DEMO_MODE,
  type GenealogyFamily,
  type GenealogyIndividual,
  type GenealogyMilestone,
} from '../api/client';
import { FamilyDirectoryTab } from '../components/FamilyDirectoryTab';
import { FamilyHeritageTab } from '../components/FamilyHeritageTab';
import { FamilyOverviewTab } from '../components/FamilyOverviewTab';
import { FamilyRootsMap } from '../components/FamilyRootsMap';
import { FilteredItemsDrawer, type FilteredItemsDrawerRequest } from '../components/FilteredItemsDrawer';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { ReaderTimelineStrip } from '../components/ReaderTimelineStrip';
import { computeAgeAtDate, formatContentType, formatSourcePlatform } from '../lib/labels';
import { genealogyPhotoUrl, itemThumbnailUrl } from '../lib/mediaUrls';

type ViewMode = 'hourglass' | 'ancestors' | 'descendants';
type MainTab = 'overview' | 'tree' | 'directory' | 'milestones' | 'roots' | 'heritage';
type MilestoneEventFilter = 'all' | 'birth' | 'marriage' | 'death';

const VALID_TABS = new Set<MainTab>(['overview', 'tree', 'directory', 'milestones', 'roots', 'heritage']);

function resolveTabFromParams(params: URLSearchParams): MainTab {
  const raw = params.get('tab') as MainTab | null;
  if (raw && VALID_TABS.has(raw)) return raw;
  // Deep links targeting a specific person/individual default to the Tree tab
  if (params.get('individual') || params.get('person')) return 'tree';
  return 'overview';
}

function displayCardName(ind: GenealogyIndividual): string {
  if (ind.given_name && ind.married_surname && ind.married_surname.toLowerCase() !== ind.surname.toLowerCase()) {
    return `${ind.given_name} ${ind.married_surname}`.trim();
  }
  return ind.display_name;
}

function lifespanText(ind: GenealogyIndividual): string {
  const b = (ind.birth_date || ind.birth_date_raw || '').match(/\d{4}/)?.[0] || '';
  const d = (ind.death_date || ind.death_date_raw || '').match(/\d{4}/)?.[0] || '';
  if (b && d) return `${b} – ${d}`;
  if (b && ind.is_deceased) return `${b} – Deceased`;
  if (b) return b;
  if (ind.is_deceased) return 'Deceased';
  return '';
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function yearOf(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const m = dateStr.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

function ancestorRowLabel(depth: number): string {
  if (depth === 1) return 'Parents';
  if (depth === 2) return 'Grandparents';
  if (depth === 3) return 'Great-Grandparents';
  const n = depth - 2;
  const suffix = n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
  return `${n}${suffix} Great-Grandparents`;
}

interface LifeFact {
  year: string;
  age: string;
  label: string;
  detail: string;
  sortKey: string;
}

function buildLifeFacts(
  ind: GenealogyIndividual,
  byXref: Map<string, GenealogyIndividual>,
  families: GenealogyFamily[],
): LifeFact[] {
  const facts: LifeFact[] = [];
  const birthYr = yearOf(ind.birth_date || ind.birth_date_raw);

  const ageLabel = (evDate?: string | null) => {
    const yr = yearOf(evDate);
    if (birthYr && yr && yr >= birthYr) return `Age ${yr - birthYr}`;
    return '';
  };

  if (ind.birth_date || ind.birth_date_raw || ind.birth_place) {
    const yr = String(yearOf(ind.birth_date || ind.birth_date_raw) || '—');
    facts.push({
      year: yr,
      age: '',
      label: 'Birth',
      detail: [ind.birth_date || ind.birth_date_raw, ind.birth_place].filter(Boolean).join(' · '),
      sortKey: ind.birth_date || `${yr}-00-00`,
    });
  }

  for (const r of ind.residences || []) {
    if (r.place) {
      const yr = String(yearOf(r.date) || '—');
      facts.push({
        year: yr,
        age: ageLabel(r.date),
        label: 'Residence',
        detail: r.place,
        sortKey: yr !== '—' ? `${yr}-05-00` : '1990-00-00',
      });
    }
  }

  for (const fx of ind.fams || []) {
    const fam = families.find((f) => f.xref === fx);
    if (!fam) continue;
    const spouseXref = fam.husband_xref === ind.xref ? fam.wife_xref : fam.husband_xref;
    const spouse = spouseXref ? byXref.get(spouseXref) : undefined;
    if (fam.marriage_date || fam.marriage_date_raw || fam.marriage_place) {
      const yr = String(yearOf(fam.marriage_date || fam.marriage_date_raw) || '—');
      facts.push({
        year: yr,
        age: ageLabel(fam.marriage_date || fam.marriage_date_raw),
        label: spouse ? `Marriage to ${displayCardName(spouse)}` : 'Marriage',
        detail: [fam.marriage_date || fam.marriage_date_raw, fam.marriage_place].filter(Boolean).join(' · '),
        sortKey: fam.marriage_date || `${yr}-06-00`,
      });
    }
    for (const cx of fam.children_xrefs || []) {
      const child = byXref.get(cx);
      if (!child) continue;
      const cDate = child.birth_date || child.birth_date_raw;
      if (cDate) {
        const yr = String(yearOf(cDate) || '—');
        const role = child.sex === 'M' ? 'son' : child.sex === 'F' ? 'daughter' : 'child';
        facts.push({
          year: yr,
          age: ageLabel(cDate),
          label: `Birth of ${role}: ${displayCardName(child)}`,
          detail: [cDate, child.birth_place].filter(Boolean).join(' · '),
          sortKey: child.birth_date || `${yr}-07-00`,
        });
      }
    }
  }

  for (const o of ind.occupations || []) {
    const yr = String(yearOf(o.date) || '—');
    facts.push({
      year: yr,
      age: o.age ? `Age ${o.age}` : ageLabel(o.date),
      label: o.title || 'Occupation',
      detail: [o.place, o.date].filter(Boolean).join(' · '),
      sortKey: yr !== '—' ? `${yr}-08-00` : '2005-00-00',
    });
  }

  if (ind.is_deceased || ind.death_date || ind.death_date_raw || ind.death_place) {
    const yr = String(yearOf(ind.death_date || ind.death_date_raw) || '—');
    facts.push({
      year: yr,
      age: ageLabel(ind.death_date || ind.death_date_raw),
      label: 'Passing',
      detail: [ind.death_date || ind.death_date_raw || 'Deceased', ind.death_place].filter(Boolean).join(' · '),
      sortKey: ind.death_date || '9999-12-31',
    });
  }

  facts.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  return facts;
}

function PersonCard({
  ind,
  selected,
  showBadges,
  onSelect,
}: {
  ind: GenealogyIndividual;
  selected: boolean;
  showBadges: boolean;
  onSelect: (ind: GenealogyIndividual) => void;
}) {
  const borderClass = selected
    ? 'border-teal-600 ring-2 ring-teal-500/30 bg-teal-50/40'
    : ind.sex === 'M'
      ? 'border-sky-200 hover:border-sky-400 bg-white'
      : ind.sex === 'F'
        ? 'border-rose-200 hover:border-rose-400 bg-white'
        : 'border-stone-200 hover:border-stone-400 bg-white';

  const label = displayCardName(ind);
  const span = lifespanText(ind);

  return (
    <button
      type="button"
      onClick={() => onSelect(ind)}
      className={`group flex w-44 shrink-0 items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left shadow-xs transition ${borderClass}`}
    >
      {ind.has_local_photo ? (
        <img
          src={genealogyPhotoUrl(ind.id)}
          alt={label}
          className="h-9 w-9 shrink-0 rounded-full border border-stone-200 object-cover"
          loading="lazy"
        />
      ) : (
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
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
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] font-semibold leading-tight text-stone-900">{label}</div>
        {span && <div className="mt-0.5 truncate text-[10px] text-stone-500">{span}</div>}
        {showBadges && ind.archive_item_count > 0 && (
          <div className="mt-1 inline-flex items-center rounded-full bg-teal-50 px-1.5 py-0.5 text-[9px] font-medium text-teal-800">
            {ind.archive_item_count.toLocaleString()} items
          </div>
        )}
      </div>
    </button>
  );
}

export function FamilyTreePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  // Reactive URL-synced tab & selection
  const tab = resolveTabFromParams(searchParams);
  const urlIndividualId = searchParams.get('individual');
  const urlPersonId = searchParams.get('person');

  const [viewMode, setViewMode] = useState<ViewMode>('hourglass');
  const [ancestorDepth, setAncestorDepth] = useState<number>(6);
  const [zoom, setZoom] = useState(100);
  const [showBadges, setShowBadges] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [centerXref, setCenterXref] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(urlIndividualId);
  const [showAllFacts, setShowAllFacts] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkSearch, setLinkSearch] = useState('');

  // Overview photo highlights state
  const [photoMode, setPhotoMode] = useState<'recent' | 'random'>('recent');
  const [photoSeed, setPhotoSeed] = useState(0);

  // Imported Family Sources expandable strip + on-page drawers
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [sourcePlatformFilter, setSourcePlatformFilter] = useState<string>('all');
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [drawerReq, setDrawerReq] = useState<FilteredItemsDrawerRequest | null>(null);

  // Milestones subpage state
  const [milestoneScope, setMilestoneScope] = useState<'immediate' | 'all'>('all');
  const [milestoneEventFilter, setMilestoneEventFilter] = useState<MilestoneEventFilter>('all');
  const [milestoneDecadeFilter, setMilestoneDecadeFilter] = useState<string | null>(null);
  const [milestoneSearch, setMilestoneSearch] = useState('');
  const [milestoneSort, setMilestoneSort] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    if (urlIndividualId) setSelectedId(urlIndividualId);
  }, [urlIndividualId]);

  useEffect(() => {
    setShowAllFacts(false);
  }, [selectedId]);

  const { data: facets } = useQuery({
    queryKey: ['item-facets'],
    queryFn: () => api.getFacets(),
  });

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: api.getProfile,
    staleTime: 60000,
  });

  const { data: overviewData, isLoading: isOverviewLoading } = useQuery({
    queryKey: ['genealogy-overview', photoMode, photoSeed],
    queryFn: () => api.getGenealogyOverview({ photo_mode: photoMode, photo_seed: photoSeed }),
    placeholderData: (prev) => prev,
  });

  const { data: tree, isLoading } = useQuery({
    queryKey: ['genealogy-tree'],
    queryFn: () => api.getGenealogyTree(),
  });

  const { data: milestonesData, isLoading: isMilestonesLoading } = useQuery({
    queryKey: ['genealogy-milestones'],
    queryFn: api.getGenealogyMilestones,
  });

  const { data: familyPlacesData, isLoading: isPlacesLoading } = useQuery({
    queryKey: ['genealogy-places'],
    queryFn: api.getGenealogyPlaces,
  });

  const { data: heritage } = useQuery({
    queryKey: ['genealogy-heritage'],
    queryFn: api.getGenealogyHeritage,
  });

  const { data: peopleCandidates } = useQuery({
    queryKey: ['people-link-candidates', linkSearch],
    queryFn: () => api.getPeopleDirectory({ q: linkSearch || undefined, limit: 25 }),
    enabled: linkOpen,
  });

  const linkMutation = useMutation({
    mutationFn: ({ individualId, personId }: { individualId: string; personId: string | null }) =>
      api.linkGenealogyIndividual(individualId, personId),
    onSuccess: () => {
      setLinkOpen(false);
      qc.invalidateQueries({ queryKey: ['genealogy-tree'] });
      qc.invalidateQueries({ queryKey: ['genealogy-overview'] });
      qc.invalidateQueries({ queryKey: ['people'] });
    },
  });

  const byXref = useMemo(() => {
    const m = new Map<string, GenealogyIndividual>();
    for (const ind of tree?.individuals || []) m.set(ind.xref, ind);
    return m;
  }, [tree]);

  const activeCenterXref = useMemo(() => {
    if (centerXref && byXref.has(centerXref)) return centerXref;
    if (urlPersonId && tree?.individuals) {
      const hit = tree.individuals.find((i) => i.person_id === urlPersonId);
      if (hit) return hit.xref;
    }
    if (urlIndividualId && tree?.individuals) {
      const hit = tree.individuals.find((i) => i.id === urlIndividualId);
      if (hit) return hit.xref;
    }
    return tree?.root_xref || null;
  }, [centerXref, byXref, urlPersonId, urlIndividualId, tree]);

  const selectedInd = useMemo(() => {
    if (!tree?.individuals?.length) return null;
    if (selectedId) {
      const hit = tree.individuals.find((i) => i.id === selectedId);
      if (hit) return hit;
    }
    if (urlPersonId) {
      const hit = tree.individuals.find((i) => i.person_id === urlPersonId);
      if (hit) return hit;
    }
    return (activeCenterXref ? byXref.get(activeCenterXref) : null) || tree.individuals[0];
  }, [tree, selectedId, urlPersonId, activeCenterXref, byXref]);

  // Histogram sparkline for the currently selected linked relative
  const { data: selectedHist } = useQuery({
    queryKey: ['family-person-histogram', selectedInd?.person_id],
    queryFn: () =>
      api.getItemsHistogram({ person_id: selectedInd!.person_id!, exclude_containers: true }),
    enabled: tab === 'tree' && Boolean(selectedInd?.person_id),
    staleTime: 30000,
  });

  // Immediate family relations for quick traversal inside the right-hand drawer
  const selectedRelations = useMemo(() => {
    if (!selectedInd || !tree) return { parents: [], spouses: [], siblings: [], children: [] };
    const families = tree.families;
    const parents: GenealogyIndividual[] = [];
    const spouses: GenealogyIndividual[] = [];
    const siblings: GenealogyIndividual[] = [];
    const children: GenealogyIndividual[] = [];

    for (const fx of selectedInd.famc) {
      const f = families.find((fam) => fam.xref === fx);
      if (!f) continue;
      for (const px of [f.husband_xref, f.wife_xref]) {
        const p = px ? byXref.get(px) : undefined;
        if (p && !parents.some((x) => x.xref === p.xref)) parents.push(p);
      }
      for (const cx of f.children_xrefs) {
        if (cx === selectedInd.xref) continue;
        const s = byXref.get(cx);
        if (s && !siblings.some((x) => x.xref === s.xref)) siblings.push(s);
      }
    }

    for (const fx of selectedInd.fams) {
      const f = families.find((fam) => fam.xref === fx);
      if (!f) continue;
      const sx = f.husband_xref === selectedInd.xref ? f.wife_xref : f.husband_xref;
      const sp = sx ? byXref.get(sx) : undefined;
      if (sp && !spouses.some((x) => x.xref === sp.xref)) spouses.push(sp);
      for (const cx of f.children_xrefs) {
        const c = byXref.get(cx);
        if (c && !children.some((x) => x.xref === c.xref)) children.push(c);
      }
    }
    return { parents, spouses, siblings, children };
  }, [selectedInd, tree, byXref]);

  // Build generational rows relative to activeCenterXref (configurable ancestor depth!)
  const generationRows = useMemo(() => {
    if (!tree || !activeCenterXref) return [];
    const families = tree.families;
    const center = byXref.get(activeCenterXref);
    if (!center) return [];

    const getParents = (xref: string): GenealogyIndividual[] => {
      const ind = byXref.get(xref);
      if (!ind) return [];
      const out: GenealogyIndividual[] = [];
      for (const fx of ind.famc) {
        const f = families.find((fam) => fam.xref === fx);
        if (!f) continue;
        for (const px of [f.husband_xref, f.wife_xref]) {
          const p = px ? byXref.get(px) : undefined;
          if (p && !out.some((x) => x.xref === p.xref)) out.push(p);
        }
      }
      return out;
    };

    const getSpouses = (xref: string): GenealogyIndividual[] => {
      const ind = byXref.get(xref);
      if (!ind) return [];
      const out: GenealogyIndividual[] = [];
      for (const fx of ind.fams) {
        const f = families.find((fam) => fam.xref === fx);
        if (!f) continue;
        const sx = f.husband_xref === xref ? f.wife_xref : f.husband_xref;
        const sp = sx ? byXref.get(sx) : undefined;
        if (sp && !out.some((x) => x.xref === sp.xref)) out.push(sp);
      }
      return out;
    };

    const getChildren = (xref: string): GenealogyIndividual[] => {
      const ind = byXref.get(xref);
      if (!ind) return [];
      const out: GenealogyIndividual[] = [];
      for (const fx of ind.fams) {
        const f = families.find((fam) => fam.xref === fx);
        if (!f) continue;
        for (const cx of f.children_xrefs) {
          const c = byXref.get(cx);
          if (c && !out.some((x) => x.xref === c.xref)) out.push(c);
        }
      }
      return out;
    };

    const rows: Array<{ label: string; groups: Array<{ title?: string; members: GenealogyIndividual[] }> }> = [];

    // Dynamic ancestor rows up to ancestorDepth (supports Gen 1..8, e.g., 4th Great-Grandparents!)
    if (viewMode === 'hourglass' || viewMode === 'ancestors') {
      const levels: Array<{ depth: number; members: GenealogyIndividual[] }> = [];
      let frontier: GenealogyIndividual[] = [center];
      const seenAnc = new Set<string>([center.xref]);

      for (let d = 1; d <= ancestorDepth; d++) {
        const nextLevel: GenealogyIndividual[] = [];
        for (const node of frontier) {
          for (const p of getParents(node.xref)) {
            if (!seenAnc.has(p.xref)) {
              seenAnc.add(p.xref);
              nextLevel.push(p);
            }
          }
        }
        if (nextLevel.length === 0) break;
        levels.push({ depth: d, members: nextLevel });
        frontier = nextLevel;
      }

      for (const lvl of [...levels].reverse()) {
        if (lvl.depth === 1) {
          // Multi-marriage aware parent row: include stepparents flanking the parent
          const parentRowMembers: GenealogyIndividual[] = [];
          for (const p of lvl.members) {
            for (const sp of getSpouses(p.xref)) {
              if (!lvl.members.some((x) => x.xref === sp.xref) && !parentRowMembers.some((x) => x.xref === sp.xref)) {
                parentRowMembers.push(sp);
              }
            }
            if (!parentRowMembers.some((x) => x.xref === p.xref)) {
              parentRowMembers.push(p);
            }
          }
          rows.push({ label: ancestorRowLabel(1), groups: [{ members: parentRowMembers }] });
        } else {
          rows.push({ label: ancestorRowLabel(lvl.depth), groups: [{ members: lvl.members }] });
        }
      }
    }

    // Focus generation: Center + spouses + full & half siblings (with their spouses)
    const focusGroups: Array<{ title?: string; members: GenealogyIndividual[] }> = [];
    const seenFocus = new Set<string>();
    const parents = getParents(center.xref);
    const siblings: GenealogyIndividual[] = [];
    for (const p of parents) {
      for (const ch of getChildren(p.xref)) {
        if (ch.xref !== center.xref && !siblings.some((x) => x.xref === ch.xref)) {
          siblings.push(ch);
        }
      }
    }

    const centerUnit = [center, ...getSpouses(center.xref)];
    centerUnit.forEach((m) => seenFocus.add(m.xref));
    focusGroups.push({ title: 'Focus', members: centerUnit });

    for (const sib of siblings) {
      if (seenFocus.has(sib.xref)) continue;
      const unit = [sib, ...getSpouses(sib.xref)].filter((m) => !seenFocus.has(m.xref));
      unit.forEach((m) => seenFocus.add(m.xref));
      if (unit.length > 0) {
        focusGroups.push({ title: sib.kinship_label || 'Sibling', members: unit });
      }
    }
    rows.push({ label: 'Focus Generation', groups: focusGroups });

    // Descendant rows
    if (viewMode === 'hourglass' || viewMode === 'descendants') {
      const childGroups: Array<{ title?: string; members: GenealogyIndividual[] }> = [];
      const myKids = getChildren(center.xref);
      if (myKids.length > 0) {
        childGroups.push({ title: 'Children', members: myKids });
      }
      for (const sib of siblings) {
        const sibKids = getChildren(sib.xref);
        if (sibKids.length > 0) {
          childGroups.push({ title: `${sib.given_name || sib.display_name}'s Children`, members: sibKids });
        }
      }
      if (childGroups.length > 0) {
        rows.push({ label: 'Next Generation', groups: childGroups });
      }

      const grandKids: GenealogyIndividual[] = [];
      for (const k of myKids) {
        for (const gk of getChildren(k.xref)) {
          if (!grandKids.some((x) => x.xref === gk.xref)) grandKids.push(gk);
        }
      }
      if (grandKids.length > 0) {
        rows.push({ label: 'Grandchildren', groups: [{ members: grandKids }] });
      }
    }

    return rows;
  }, [tree, activeCenterXref, byXref, viewMode, ancestorDepth]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !tree?.individuals) return [];
    return tree.individuals
      .filter(
        (i) =>
          i.display_name.toLowerCase().includes(q) ||
          displayCardName(i).toLowerCase().includes(q) ||
          i.kinship_label.toLowerCase().includes(q) ||
          i.birth_place.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [searchQuery, tree]);

  const selectedFacts = useMemo(() => {
    if (!selectedInd || !tree) return [];
    return buildLifeFacts(selectedInd, byXref, tree.families);
  }, [selectedInd, tree, byXref]);

  const handleSelect = (ind: GenealogyIndividual) => {
    setSelectedId(ind.id);
    setLinkOpen(false);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', 'tree');
      next.set('individual', ind.id);
      return next;
    });
  };

  const handleTabChange = (nextTab: MainTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextTab === 'overview') {
        next.delete('tab');
        next.delete('individual');
        next.delete('person');
      } else {
        next.set('tab', nextTab);
      }
      return next;
    });
  };

  const handleJumpToTree = (individualId: string) => {
    const hit = tree?.individuals?.find((i) => i.id === individualId);
    if (hit) {
      setCenterXref(hit.xref);
      setSelectedId(hit.id);
    }
    setLinkOpen(false);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', 'tree');
      if (individualId) next.set('individual', individualId);
      return next;
    });
  };

  // Milestones memos + decade histogram
  const allMilestones = milestonesData?.milestones || [];
  const immediateMilestoneCount = useMemo(
    () => allMilestones.filter((m) => m.scope === 'immediate').length,
    [allMilestones],
  );

  const scopeMilestones = useMemo(
    () => (milestoneScope === 'all' ? allMilestones : allMilestones.filter((m) => m.scope === 'immediate')),
    [allMilestones, milestoneScope],
  );

  const milestoneEventCounts = useMemo(() => {
    let birth = 0;
    let marriage = 0;
    let death = 0;
    for (const m of scopeMilestones) {
      if (m.event_type === 'birth') birth += 1;
      else if (m.event_type === 'marriage') marriage += 1;
      else if (m.event_type === 'death') death += 1;
    }
    return { birth, marriage, death };
  }, [scopeMilestones]);

  const milestoneDecadeChart = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of scopeMilestones) {
      if (milestoneEventFilter !== 'all' && m.event_type !== milestoneEventFilter) continue;
      const dec = `${Math.floor(m.year / 10) * 10}s`;
      counts.set(dec, (counts.get(dec) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([decade, count]) => ({ decade, count }));
  }, [scopeMilestones, milestoneEventFilter]);

  const filteredMilestones = useMemo(() => {
    const q = milestoneSearch.trim().toLowerCase();
    const list = scopeMilestones.filter((m) => {
      if (milestoneEventFilter !== 'all' && m.event_type !== milestoneEventFilter) return false;
      if (milestoneDecadeFilter) {
        const dec = `${Math.floor(m.year / 10) * 10}s`;
        if (dec !== milestoneDecadeFilter) return false;
      }
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.subtitle.toLowerCase().includes(q) ||
        m.kinship_label.toLowerCase().includes(q) ||
        String(m.year).includes(q) ||
        m.date.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const cmp = a.date.localeCompare(b.date) || a.title.localeCompare(b.title);
      return milestoneSort === 'asc' ? cmp : -cmp;
    });
  }, [scopeMilestones, milestoneEventFilter, milestoneDecadeFilter, milestoneSearch, milestoneSort]);

  const milestonesByDecade = useMemo(() => {
    const groups: Array<{ decade: string; items: GenealogyMilestone[] }> = [];
    const byDecade = new Map<string, GenealogyMilestone[]>();
    for (const m of filteredMilestones) {
      const decadeNum = Math.floor(m.year / 10) * 10;
      const key = `${decadeNum}s`;
      let bucket = byDecade.get(key);
      if (!bucket) {
        bucket = [];
        byDecade.set(key, bucket);
        groups.push({ decade: key, items: bucket });
      }
      bucket.push(m);
    }
    return groups;
  }, [filteredMilestones]);

  const archiveMinYr = overviewData?.kpis.archive_min_year ?? 1960;

  return (
    <div className="space-y-5">
      {/* Header + 6 Top-Level Subpage Tabs */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-stone-900">Family</h1>
          <p className="mt-0.5 text-xs text-stone-500">
            Family archive hub, visual kinship tree, full relatives directory, milestones, ancestral roots map, and DNA heritage.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-stone-200 bg-white p-1">
          <button
            type="button"
            onClick={() => handleTabChange('overview')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'overview' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            Overview
          </button>
          <button
            type="button"
            onClick={() => handleTabChange('tree')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'tree' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <GitFork className="h-3.5 w-3.5" />
            Family Tree
          </button>
          <button
            type="button"
            onClick={() => handleTabChange('directory')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'directory' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Directory
            {tree && <span className="opacity-75">({tree.individual_count})</span>}
          </button>
          <button
            type="button"
            onClick={() => handleTabChange('milestones')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'milestones' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            Milestones
            {milestonesData && <span className="opacity-75">({milestonesData.total})</span>}
          </button>
          <button
            type="button"
            onClick={() => handleTabChange('roots')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'roots' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <Globe2 className="h-3.5 w-3.5" />
            Family Roots
            {familyPlacesData && <span className="opacity-75">({familyPlacesData.place_count})</span>}
          </button>
          <button
            type="button"
            onClick={() => handleTabChange('heritage')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'heritage' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <Dna className="h-3.5 w-3.5" />
            DNA &amp; Heritage
          </button>
        </div>
      </div>

      {/* Contextual Expandable Banner: Imported Family Sources (matches Health & Finance pattern) */}
      {(() => {
        const sourceItems = tree?.source_items || [];
        const platformNames = Array.from(
          new Set(sourceItems.map((it) => formatSourcePlatform(it.source_platform))),
        ).sort((a, b) => a.localeCompare(b));
        const filteredSources =
          sourcePlatformFilter === 'all'
            ? sourceItems
            : sourceItems.filter((it) => formatSourcePlatform(it.source_platform) === sourcePlatformFilter);

        return (
          <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs">
            <button
              type="button"
              onClick={() => setSourcesExpanded((v) => !v)}
              className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-stone-50/70"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="h-4 w-4 text-teal-700" />
                  <span className="text-sm font-semibold text-stone-900">Imported Family Sources</span>
                  <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200/70">
                    {sourceItems.length} {sourceItems.length === 1 ? 'Item' : 'Items'} · {platformNames.length}{' '}
                    {platformNames.length === 1 ? 'Platform' : 'Platforms'}
                  </span>
                </div>
                {platformNames.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {platformNames.map((plat) => (
                      <span
                        key={plat}
                        className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] font-medium text-stone-600"
                      >
                        {plat}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700">
                {sourcesExpanded ? 'Hide Sources' : 'Inspect All Sources'}
                {sourcesExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </span>
            </button>

            {sourcesExpanded && (
              <div className="border-t border-stone-200 bg-stone-50/50 px-4 py-3">
                {sourceItems.length === 0 ? (
                  <p className="py-2 text-xs text-stone-500">
                    No family or genealogy source files imported yet.
                  </p>
                ) : (
                  <>
                    {platformNames.length > 1 && (
                      <div className="mb-3 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSourcePlatformFilter('all')}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                            sourcePlatformFilter === 'all'
                              ? 'border-teal-700 bg-teal-700 text-white'
                              : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
                          }`}
                        >
                          All ({sourceItems.length})
                        </button>
                        {platformNames.map((plat) => {
                          const cnt = sourceItems.filter((it) => formatSourcePlatform(it.source_platform) === plat).length;
                          const active = sourcePlatformFilter === plat;
                          return (
                            <button
                              key={plat}
                              type="button"
                              onClick={() => setSourcePlatformFilter(active ? 'all' : plat)}
                              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                                active
                                  ? 'border-teal-700 bg-teal-700 text-white'
                                  : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
                              }`}
                            >
                              {plat} ({cnt})
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="max-h-[420px] overflow-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 z-10 border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                          <tr>
                            <th className="px-2 py-2">Source Title</th>
                            <th className="px-2 py-2">Platform</th>
                            <th className="px-2 py-2">Type</th>
                            <th className="px-2 py-2 text-right">Records</th>
                            <th className="px-2 py-2">Date</th>
                            <th className="px-2 py-2 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {filteredSources.map((item) => (
                            <tr key={item.id} className="hover:bg-white">
                              <td className="px-2 py-2 font-medium text-stone-900">{item.title}</td>
                              <td className="px-2 py-2 text-stone-600">{formatSourcePlatform(item.source_platform)}</td>
                              <td className="px-2 py-2 text-stone-500">
                                {item.extension.toLowerCase() === '.ged'
                                  ? 'GEDCOM Family Tree'
                                  : formatContentType(item.content_type)}
                              </td>
                              <td className="px-2 py-2 text-right font-mono text-[11px] tabular-nums text-stone-500">
                                {item.individual_count > 0 ? `${item.individual_count.toLocaleString()} people` : '—'}
                              </td>
                              <td className="px-2 py-2 font-mono text-[11px] text-stone-500">
                                {item.primary_date?.slice(0, 10) || '—'}
                              </td>
                              <td className="px-2 py-2 text-right">
                                <div className="inline-flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => setInspectItemId(item.id)}
                                    className="font-medium text-teal-700 hover:underline"
                                  >
                                    Inspect
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/reader?item=${encodeURIComponent(item.id)}`)}
                                    className="inline-flex items-center gap-1 font-medium text-stone-600 hover:text-stone-900"
                                  >
                                    <BookOpen className="h-3.5 w-3.5" />
                                    Reader
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}
          </section>
        );
      })()}

      {/* TAB 1: FAMILY OVERVIEW */}
      {tab === 'overview' ? (
        <FamilyOverviewTab
          data={overviewData}
          isLoading={isOverviewLoading}
          photoMode={photoMode}
          onPhotoModeChange={setPhotoMode}
          onShufflePhotos={() => setPhotoSeed((s) => s + 1)}
          onSwitchTab={handleTabChange}
          onJumpToTree={handleJumpToTree}
          onOpenDrawer={setDrawerReq}
          onInspectItem={setInspectItemId}
        />
      ) : tab === 'directory' ? (
        /* TAB 3: FULL-WIDTH RELATIVES DIRECTORY */
        <FamilyDirectoryTab
          individuals={tree?.individuals || []}
          isLoading={isLoading}
          onJumpToTree={handleJumpToTree}
          onOpenDrawer={setDrawerReq}
        />
      ) : tab === 'tree' ? (
        /* TAB 2: FAMILY TREE */
        isLoading ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
            Loading family tree…
          </div>
        ) : !tree || tree.individual_count === 0 ? (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center">
            <GitFork className="mx-auto h-8 w-8 text-stone-400" />
            <p className="mt-2 text-sm font-semibold text-stone-800">No Family Tree imported yet</p>
            <p className="mt-1 text-xs text-stone-500">
              Import a GEDCOM (.ged) export from MyHeritage, Ancestry, or Geni in the Import tab to visualize your tree.
            </p>
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left 8 cols: Tree Canvas */}
            <div className="flex flex-col rounded-2xl border border-stone-200 bg-white shadow-xs lg:col-span-8">
              {/* Compact Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 rounded-lg bg-stone-100 p-0.5">
                    {(['hourglass', 'ancestors', 'descendants'] as ViewMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setViewMode(m)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition ${
                          viewMode === m ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>

                  {viewMode !== 'descendants' && (
                    <select
                      value={ancestorDepth}
                      onChange={(e) => setAncestorDepth(Number(e.target.value))}
                      className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] font-medium text-stone-700"
                      aria-label="Ancestor depth"
                      title="Generations above focus person"
                    >
                      <option value={3}>3 Ancestor Gens</option>
                      <option value={5}>5 Ancestor Gens</option>
                      <option value={8}>All Generations</option>
                    </select>
                  )}
                </div>

                {/* Relative Search */}
                <div className="relative min-w-[160px] flex-1 max-w-xs">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Find relative..."
                    className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-8 pr-2.5 text-xs text-stone-800 focus:border-teal-500 focus:bg-white focus:outline-none"
                  />
                  {searchMatches.length > 0 && (
                    <div className="absolute left-0 right-0 top-9 z-20 rounded-xl border border-stone-200 bg-white py-1 shadow-lg">
                      {searchMatches.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setCenterXref(m.xref);
                            handleSelect(m);
                            setSearchQuery('');
                          }}
                          className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-teal-50"
                        >
                          <span className="font-medium text-stone-800">{displayCardName(m)}</span>
                          <span className="text-[10px] text-teal-700">{m.kinship_label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowBadges((v) => !v)}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                      showBadges
                        ? 'border-teal-200 bg-teal-50 text-teal-800'
                        : 'border-stone-200 bg-white text-stone-500'
                    }`}
                  >
                    Badges: {showBadges ? 'On' : 'Off'}
                  </button>
                  <div className="flex items-center rounded-lg border border-stone-200 bg-stone-50">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(70, z - 10))}
                      className="p-1 text-stone-600 hover:text-stone-900"
                      title="Zoom out"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(100)}
                      className="px-1.5 text-[10px] font-medium text-stone-600"
                      title="Reset zoom"
                    >
                      {zoom}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(130, z + 10))}
                      className="p-1 text-stone-600 hover:text-stone-900"
                      title="Zoom in"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Tree Canvas */}
              <div className="min-h-[520px] flex-1 overflow-auto bg-stone-50/70 p-6">
                <div
                  style={{ transform: `scale(${zoom / 100})`, transformOrigin: 'top center' }}
                  className="mx-auto flex flex-col items-center gap-5 transition-transform"
                >
                  {generationRows.map((row, rIdx) => (
                    <div key={row.label} className="flex w-full flex-col items-center">
                      {rIdx > 0 && (
                        <div className="mb-2 flex flex-col items-center">
                          <div className="h-4 w-px bg-stone-300" />
                          <div className="h-px w-24 bg-stone-300/80" />
                          <div className="h-2.5 w-px bg-stone-300" />
                        </div>
                      )}
                      <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                        {row.label}
                      </div>
                      <div className="flex flex-wrap items-start justify-center gap-4">
                        {row.groups.map((grp, gIdx) => (
                          <div
                            key={`${row.label}-${gIdx}`}
                            className="flex flex-col items-center rounded-2xl border border-stone-200/80 bg-white/75 p-2.5 shadow-2xs"
                          >
                            {grp.title && row.groups.length > 1 && (
                              <div className="mb-1.5 text-[10px] font-medium text-stone-500">{grp.title}</div>
                            )}
                            <div className="flex flex-wrap items-center justify-center gap-2">
                              {grp.members.map((ind, mIdx) => (
                                <div key={ind.id} className="flex items-center gap-2">
                                  {mIdx > 0 && grp.members.length === 2 && (
                                    <span className="h-px w-3 bg-stone-300" aria-hidden="true" />
                                  )}
                                  <PersonCard
                                    ind={ind}
                                    selected={selectedInd?.id === ind.id}
                                    showBadges={showBadges}
                                    onSelect={handleSelect}
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Footer stats */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 px-4 py-2 text-[11px] text-stone-500">
                <span>
                  {tree.individual_count} relatives · {tree.family_count} families · {tree.linked_count} linked to People Directory
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleTabChange('directory')}
                    className="font-medium text-stone-600 hover:text-teal-700"
                  >
                    Browse all {tree.individual_count} in Directory →
                  </button>
                  {activeCenterXref !== tree.root_xref && (
                    <button
                      type="button"
                      onClick={() => setCenterXref(tree.root_xref)}
                      className="font-medium text-teal-700 hover:underline"
                    >
                      Re-center on Self
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right 4 cols: Enriched Person Side Drawer */}
            <div className="lg:col-span-4">
              {selectedInd ? (
                <div className="sticky top-4 space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
                  {/* Block 1: Identity Header */}
                  <div className="flex items-start gap-3.5 border-b border-stone-100 pb-4">
                    {selectedInd.has_local_photo ? (
                      <img
                        src={genealogyPhotoUrl(selectedInd.id)}
                        alt={displayCardName(selectedInd)}
                        className="h-14 w-14 shrink-0 rounded-full border border-stone-200 object-cover"
                      />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-stone-100 text-base font-semibold text-stone-600">
                        {initialsOf(displayCardName(selectedInd))}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-bold text-stone-900">{displayCardName(selectedInd)}</h2>
                        {selectedInd.kinship_label && (
                          <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-medium text-teal-800 ring-1 ring-teal-200/70">
                            {selectedInd.kinship_label}
                          </span>
                        )}
                      </div>
                      {displayCardName(selectedInd) !== selectedInd.display_name && (
                        <div className="mt-0.5 text-[11px] text-stone-500">Birth name: {selectedInd.display_name}</div>
                      )}
                      {lifespanText(selectedInd) && (
                        <div className="mt-1 text-xs text-stone-600">{lifespanText(selectedInd)}</div>
                      )}
                      {selectedInd.birth_place && (
                        <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-stone-500">
                          <MapPin className="h-3 w-3 text-teal-700" />
                          {selectedInd.birth_place}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Archive Activity Sparkline + Content-Type Pills + Photo Strip */}
                  {selectedInd.person_id && selectedInd.archive_item_count > 0 && (
                    <div className="space-y-2.5 border-b border-stone-100 pb-4">
                      {(selectedHist?.years?.length || 0) > 1 && (
                        <ReaderTimelineStrip
                          years={selectedHist!.years}
                          title="Archive History Over Time"
                          compact
                          onSelectYear={(yr) =>
                            setDrawerReq({
                              title: `${displayCardName(selectedInd)} (${yr})`,
                              subtitle: `Linked archive items from ${yr}`,
                              filters: { person_id: selectedInd.person_id!, year_from: yr, year_to: yr },
                            })
                          }
                        />
                      )}

                      {(selectedInd.content_types?.length || 0) > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedInd.content_types!.map((ct) => (
                            <button
                              key={ct.content_type}
                              type="button"
                              onClick={() =>
                                setDrawerReq({
                                  title: `${displayCardName(selectedInd)} — ${formatContentType(ct.content_type)}`,
                                  subtitle: selectedInd.kinship_label,
                                  filters: { person_id: selectedInd.person_id!, content_type: ct.content_type },
                                })
                              }
                              className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 text-[10px] font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                            >
                              {formatContentType(ct.content_type)} · <strong>{ct.count.toLocaleString()}</strong>
                            </button>
                          ))}
                        </div>
                      )}

                      {(selectedInd.sample_photos?.length || 0) > 0 && (
                        <div className="grid grid-cols-4 gap-1.5">
                          {selectedInd.sample_photos!.map((ph) => (
                            <button
                              key={ph.id}
                              type="button"
                              onClick={() => setInspectItemId(ph.id)}
                              className="group relative h-14 overflow-hidden rounded-lg border border-stone-200 bg-stone-100"
                              title={ph.title}
                            >
                              <img
                                src={itemThumbnailUrl(ph.id)}
                                alt={ph.title}
                                loading="lazy"
                                className="h-full w-full object-cover transition-transform group-hover:scale-105"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Clickable Immediate Family Chips */}
                  {(selectedRelations.parents.length > 0 ||
                    selectedRelations.spouses.length > 0 ||
                    selectedRelations.siblings.length > 0 ||
                    selectedRelations.children.length > 0) && (
                    <div className="space-y-1.5 border-b border-stone-100 pb-4">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                        Immediate Family
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          ...selectedRelations.parents.map((p) => ({ role: 'Parent', ind: p })),
                          ...selectedRelations.spouses.map((p) => ({ role: 'Spouse', ind: p })),
                          ...selectedRelations.siblings.map((p) => ({ role: 'Sibling', ind: p })),
                          ...selectedRelations.children.map((p) => ({ role: 'Child', ind: p })),
                        ].map(({ role, ind }) => (
                          <button
                            key={`${role}-${ind.id}`}
                            type="button"
                            onClick={() => handleSelect(ind)}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                          >
                            <span className="text-[10px] text-stone-400">{role}:</span>
                            <span className="font-medium">{displayCardName(ind)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Block 2: Life Facts + GEDCOM Notes */}
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                        Life Facts
                      </h3>
                      {selectedFacts.length > 6 && (
                        <button
                          type="button"
                          onClick={() => setShowAllFacts((v) => !v)}
                          className="text-[11px] font-medium text-teal-700 hover:underline"
                        >
                          {showAllFacts ? 'Show fewer' : `Show all (${selectedFacts.length})`}
                        </button>
                      )}
                    </div>
                    {selectedFacts.length === 0 ? (
                      <p className="mt-2 text-xs text-stone-400">No dated life facts recorded in GEDCOM.</p>
                    ) : (
                      <div className="mt-2.5 space-y-2.5">
                        {(showAllFacts ? selectedFacts : selectedFacts.slice(0, 6)).map((f, idx) => (
                          <div key={idx} className="flex items-start gap-3">
                            <div className="w-12 shrink-0 text-right">
                              <div className="text-xs font-semibold text-stone-800">{f.year}</div>
                              {f.age && <div className="text-[10px] text-stone-400">{f.age}</div>}
                            </div>
                            <div className="min-w-0 flex-1 border-l border-stone-200 pl-3">
                              <div className="text-xs font-medium text-stone-900">{f.label}</div>
                              {f.detail && <div className="text-[11px] text-stone-500">{f.detail}</div>}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {selectedInd.notes && (
                      <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50/70 p-2.5 text-[11px] leading-relaxed text-stone-600">
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                          GEDCOM Notes
                        </div>
                        {selectedInd.notes}
                      </div>
                    )}
                  </div>

                  {/* Block 3: Complete Explore Elsewhere Action Bar */}
                  <div className="space-y-2 border-t border-stone-100 pt-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                      Explore Elsewhere
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedInd.person_id ? (
                        <>
                          {selectedInd.archive_item_count > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setDrawerReq({
                                  title: displayCardName(selectedInd),
                                  subtitle: `${selectedInd.kinship_label} · All linked archive items`,
                                  filters: { person_id: selectedInd.person_id! },
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              Browse {selectedInd.archive_item_count.toLocaleString()} Items
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                buildExplorerUrl({
                                  person_id: selectedInd.person_id!,
                                  person_name: displayCardName(selectedInd),
                                }),
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-teal-700" />
                            Reader
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(`/people?person=${encodeURIComponent(selectedInd.person_id!)}`)}
                            className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          >
                            <Users className="h-3.5 w-3.5 text-amber-600" />
                            People
                          </button>
                          <Link
                            to={`/timeline?person_id=${encodeURIComponent(selectedInd.person_id)}`}
                            className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          >
                            <BarChart3 className="h-3.5 w-3.5 text-teal-700" />
                            Timeline
                          </Link>
                          <Link
                            to={`/map?person_id=${encodeURIComponent(selectedInd.person_id)}`}
                            className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          >
                            <Globe2 className="h-3.5 w-3.5 text-sky-600" />
                            Map
                          </Link>
                        </>
                      ) : !IS_DEMO_MODE ? (
                        <button
                          type="button"
                          onClick={() => setLinkOpen((v) => !v)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          Link to Existing Person
                        </button>
                      ) : null}
                      <Link
                        to={`/chat?q=${encodeURIComponent(`Tell me what my archive has about ${displayCardName(selectedInd)} (${selectedInd.kinship_label || 'family member'}).`)}&from=family${selectedInd.person_id ? `&person_id=${encodeURIComponent(selectedInd.person_id)}` : ''}`}
                        className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                      >
                        <Bot className="h-3.5 w-3.5 text-teal-700" />
                        Ask AI
                      </Link>
                      <button
                        type="button"
                        onClick={() => setCenterXref(selectedInd.xref)}
                        className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                      >
                        <Compass className="h-3.5 w-3.5 text-stone-500" />
                        Center Tree
                      </button>
                      {!IS_DEMO_MODE && selectedInd.person_id && selectedInd.kinship_category !== 'self' && (
                        <button
                          type="button"
                          disabled={linkMutation.isPending}
                          onClick={() => {
                            if (window.confirm(`Unlink ${displayCardName(selectedInd)} from People Directory?`)) {
                              linkMutation.mutate({ individualId: selectedInd.id, personId: null });
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-500 hover:border-rose-300 hover:text-rose-700"
                          title="Unlink from People Directory"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                          Unlink
                        </button>
                      )}
                    </div>

                    {!IS_DEMO_MODE && linkOpen && (
                      <div className="mt-2 space-y-2 rounded-xl border border-stone-200 bg-stone-50 p-3">
                        <input
                          type="text"
                          value={linkSearch}
                          onChange={(e) => setLinkSearch(e.target.value)}
                          placeholder="Search People Directory…"
                          className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <div className="max-h-36 space-y-1 overflow-y-auto">
                          {(peopleCandidates?.people || []).map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              disabled={linkMutation.isPending}
                              onClick={() => linkMutation.mutate({ individualId: selectedInd.id, personId: p.id })}
                              className="flex w-full items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-left text-xs hover:bg-teal-50"
                            >
                              <span className="font-medium text-stone-800">{p.display_name}</span>
                              <span className="text-[10px] text-stone-400">{p.item_count} items</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        )
      ) : tab === 'milestones' ? (
        /* TAB 4: FAMILY MILESTONES */
        isMilestonesLoading ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
            Loading family milestones…
          </div>
        ) : allMilestones.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center">
            <Calendar className="mx-auto h-8 w-8 text-stone-400" />
            <p className="mt-2 text-sm font-semibold text-stone-800">No Family Milestones yet</p>
            <p className="mt-1 text-xs text-stone-500">
              Import a GEDCOM (.ged) family tree with birth, marriage, or passing dates to see your chronological family milestones here.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Decade Distribution Histogram (click a decade to filter) */}
            {milestoneDecadeChart.length > 1 && (
              <div className="rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-xs">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-semibold text-stone-800">Milestones by Decade</span>
                  {milestoneDecadeFilter ? (
                    <button
                      type="button"
                      onClick={() => setMilestoneDecadeFilter(null)}
                      className="text-[11px] font-medium text-teal-700 hover:underline"
                    >
                      Clear decade filter ({milestoneDecadeFilter})
                    </button>
                  ) : (
                    <span className="text-[11px] text-stone-400">Click a decade to filter</span>
                  )}
                </div>
                <div className="h-20 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={milestoneDecadeChart}
                      onClick={(e) => {
                        const dec = String(e?.activeLabel || '');
                        if (dec) {
                          setMilestoneDecadeFilter((cur) => (cur === dec ? null : dec));
                        }
                      }}
                    >
                      <XAxis dataKey="decade" tick={{ fontSize: 10, fill: '#626f91' }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{ borderRadius: '10px', borderColor: '#dce2f3', fontSize: '11px' }}
                        formatter={(val) => [`${val} milestones`, 'Count']}
                      />
                      <Bar dataKey="count" radius={[4, 4, 0, 0]} className="cursor-pointer">
                        {milestoneDecadeChart.map((entry) => (
                          <Cell
                            key={entry.decade}
                            fill={milestoneDecadeFilter === entry.decade ? '#4054b2' : '#afc0ff'}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Milestones Filter & Search Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setMilestoneScope('immediate')}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      milestoneScope === 'immediate'
                        ? 'bg-teal-700 text-white shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    Immediate ({immediateMilestoneCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMilestoneScope('all')}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      milestoneScope === 'all'
                        ? 'bg-teal-700 text-white shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    All Ancestors ({allMilestones.length})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  {(
                    [
                      { key: 'all', label: 'All', count: scopeMilestones.length },
                      { key: 'birth', label: 'Births', count: milestoneEventCounts.birth },
                      { key: 'marriage', label: 'Marriages', count: milestoneEventCounts.marriage },
                      { key: 'death', label: 'Passings', count: milestoneEventCounts.death },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setMilestoneEventFilter(opt.key)}
                      className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                        milestoneEventFilter === opt.key
                          ? 'border-teal-300 bg-teal-50 text-teal-900'
                          : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                      }`}
                    >
                      {opt.label} <span className="opacity-70">({opt.count})</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px]">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
                  <input
                    type="text"
                    value={milestoneSearch}
                    onChange={(e) => setMilestoneSearch(e.target.value)}
                    placeholder="Filter by name, place, year..."
                    className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-8 pr-2.5 text-xs text-stone-800 focus:border-teal-500 focus:bg-white focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setMilestoneSort((s) => (s === 'asc' ? 'desc' : 'asc'))}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  <ArrowDownUp className="h-3.5 w-3.5 text-stone-500" />
                  {milestoneSort === 'asc' ? 'Oldest first' : 'Newest first'}
                </button>
              </div>
            </div>

            {/* Decade-Grouped Chronological List */}
            {filteredMilestones.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-10 text-center text-xs text-stone-500">
                No milestones match your current filter.
              </div>
            ) : (
              <div className="space-y-4">
                {milestonesByDecade.map((group) => (
                  <div
                    key={group.decade}
                    className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs"
                  >
                    <div className="flex items-center justify-between border-b border-stone-100 bg-stone-50/70 px-4 py-2">
                      <span className="text-xs font-bold tracking-wide text-stone-800">{group.decade}</span>
                      <span className="text-[11px] text-stone-500">
                        {group.items.length} {group.items.length === 1 ? 'milestone' : 'milestones'}
                      </span>
                    </div>
                    <div className="divide-y divide-stone-100">
                      {group.items.map((m) => {
                        const badgeClass =
                          m.event_type === 'marriage'
                            ? 'bg-rose-100 text-rose-800'
                            : m.event_type === 'death'
                              ? 'bg-stone-200 text-stone-700'
                              : 'bg-teal-100 text-teal-800';
                        const typeLabel =
                          m.event_type === 'marriage'
                            ? 'Marriage'
                            : m.event_type === 'death'
                              ? 'Passing'
                              : 'Birth';
                        const hasFullDay = /^\d{4}-\d{2}-\d{2}$/.test(m.date);
                        const inArchiveSpan = m.year >= archiveMinYr;
                        const userAge = computeAgeAtDate(m.date, profile?.birth_date);

                        return (
                          <div
                            key={m.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition hover:bg-stone-50/60"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <span
                                className={`w-16 shrink-0 rounded-lg px-2 py-1 text-center font-mono text-xs font-semibold ${badgeClass}`}
                              >
                                {m.year}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-semibold text-stone-900">{m.title}</span>
                                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-600">
                                    {typeLabel}
                                  </span>
                                  {m.date && m.date.length > 4 && (
                                    <span className="font-mono text-[11px] text-stone-400">{m.date}</span>
                                  )}
                                  {userAge !== null && userAge > 0 && (
                                    <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-800">
                                      Age {userAge}
                                    </span>
                                  )}
                                </div>
                                {m.subtitle && (
                                  <div className="mt-0.5 text-xs text-stone-500">{m.subtitle}</div>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                              {hasFullDay && inArchiveSpan && (
                                <Link
                                  to={`/timeline?date=${encodeURIComponent(m.date)}`}
                                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50"
                                >
                                  <BarChart3 className="h-3 w-3 text-teal-700" />
                                  Day on Timeline
                                </Link>
                              )}
                              {inArchiveSpan && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDrawerReq({
                                      title: `Archive Items from ${m.year}`,
                                      subtitle: m.title,
                                      filters: {
                                        year_from: m.year,
                                        year_to: m.year,
                                        ...(m.person_id ? { person_id: m.person_id } : {}),
                                      },
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50"
                                >
                                  <FileText className="h-3 w-3 text-stone-500" />
                                  {m.year} Items
                                </button>
                              )}
                              {m.person_id && (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/people?person=${encodeURIComponent(m.person_id!)}`)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50"
                                >
                                  <Users className="h-3 w-3 text-teal-700" />
                                  People
                                </button>
                              )}
                              {m.individual_id && (
                                <button
                                  type="button"
                                  onClick={() => handleJumpToTree(m.individual_id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50/60 px-2.5 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100"
                                >
                                  <GitFork className="h-3 w-3" />
                                  Tree
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      ) : tab === 'roots' ? (
        /* TAB 5: FAMILY ROOTS MAP */
        <FamilyRootsMap
          data={familyPlacesData}
          isLoading={isPlacesLoading}
          onSelectIndividual={handleJumpToTree}
          onOpenDrawer={setDrawerReq}
        />
      ) : (
        /* TAB 6: DNA & HERITAGE */
        <FamilyHeritageTab
          heritage={heritage}
          onInspectItem={setInspectItemId}
          onSwitchToTree={() => handleTabChange('tree')}
        />
      )}

      {/* Standard On-Page Drawers */}
      <FilteredItemsDrawer
        request={drawerReq}
        canonicalDomains={facets?.canonical_domains}
        onClose={() => setDrawerReq(null)}
      />
      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={facets?.canonical_domains || []}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </div>
  );
}
