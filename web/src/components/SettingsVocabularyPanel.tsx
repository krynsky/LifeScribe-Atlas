import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  ExternalLink,
  EyeOff,
  GitBranch,
  GitMerge,
  GripVertical,
  Inbox,
  List,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Tags,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import {
  api,
  buildExplorerUrl,
  IS_DEMO_MODE,
  type VocabularyConcept,
  type VocabularyTreeNode,
} from '../api/client';
import { DomainBadge } from './Badges';
import { DemoReadOnlyBanner } from './DemoReadOnlyBanner';
import { ItemInspectorDrawer } from './ItemInspectorDrawer';
import { formatContentType } from '../lib/labels';

type VocabTab = 'active' | 'unreviewed' | 'canonical' | 'ignored';
type ViewMode = 'tree' | 'list';

const CONCEPT_KINDS = [
  { value: 'topic', label: 'Topic / Keyword' },
  { value: 'event', label: 'Event' },
  { value: 'organization', label: 'Organization' },
  { value: 'place', label: 'Place' },
  { value: 'category', label: 'Category' },
];

export function SettingsVocabularyPanel() {
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [tab, setTab] = useState<VocabTab>('active');
  const [viewMode, setViewMode] = useState<ViewMode>('tree');
  const [ignoredPeopleFilter, setIgnoredPeopleFilter] = useState<'non_people' | 'people_only' | 'all'>('non_people');
  const [reviewPeopleOpen, setReviewPeopleOpen] = useState(false);
  const [reviewPeopleSelected, setReviewPeopleSelected] = useState<string[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [sort, setSort] = useState<'count_desc' | 'alpha_asc'>('count_desc');
  const [offset, setOffset] = useState(0);
  const limit = 40;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [bulkParentId, setBulkParentId] = useState('');
  const [bulkNewParent, setBulkNewParent] = useState('');
  const [draggingNode, setDraggingNode] = useState<{ id: string; label: string; hasParent: boolean } | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [pendingDrop, setPendingDrop] = useState<{
    sourceId: string;
    sourceLabel: string;
    targetId: string;
    targetLabel: string;
  } | null>(null);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  // Add top-level term
  const [newLabel, setNewLabel] = useState('');
  const [newKind, setNewKind] = useState('topic');

  // Inspector edit state
  const [editLabel, setEditLabel] = useState('');
  const [editKind, setEditKind] = useState('topic');
  const [editParentId, setEditParentId] = useState('');
  const [newChildLabel, setNewChildLabel] = useState('');
  const [newAliasInput, setNewAliasInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const activePeopleFilter = tab === 'ignored' ? ignoredPeopleFilter : 'all';

  const { data: listData, isLoading: listLoading } = useQuery({
    queryKey: ['taxonomy-concepts', { q, status: tab, kindFilter, activePeopleFilter, sort, offset }],
    queryFn: () =>
      api.getConcepts({
        q: q || undefined,
        status: tab,
        concept_kind: kindFilter || undefined,
        people_filter: activePeopleFilter,
        sort,
        offset,
        limit,
      }),
  });

  const { data: treeData, isLoading: treeLoading } = useQuery({
    queryKey: ['taxonomy-concepts-tree', { q, status: tab, kindFilter, activePeopleFilter }],
    queryFn: () =>
      api.getConceptsTree({
        status: tab,
        q: q || undefined,
        concept_kind: kindFilter || undefined,
        people_filter: activePeopleFilter,
      }),
    enabled: viewMode === 'tree',
  });

  const {
    data: peopleMatchesData,
    isLoading: peopleMatchesLoading,
    isError: peopleMatchesError,
    error: peopleMatchesErrObj,
  } = useQuery({
    queryKey: ['taxonomy-people-matches'],
    queryFn: api.getPeopleMatchingConcepts,
    enabled: reviewPeopleOpen,
  });

  useEffect(() => {
    if (reviewPeopleOpen && peopleMatchesData?.matches) {
      setReviewPeopleSelected(peopleMatchesData.matches.map((m) => m.id));
    }
  }, [reviewPeopleOpen, peopleMatchesData]);

  const { data: detail } = useQuery({
    queryKey: ['taxonomy-concept-detail', selectedId],
    queryFn: () => api.getConceptDetail(selectedId!),
    enabled: Boolean(selectedId),
  });

  useEffect(() => {
    if (!detail) return;
    setEditLabel(detail.pref_label || '');
    setEditKind(detail.concept_kind || 'topic');
    setEditParentId(detail.parent_id || '');
  }, [detail]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['taxonomy-concepts'] });
    qc.invalidateQueries({ queryKey: ['taxonomy-concepts-tree'] });
    qc.invalidateQueries({ queryKey: ['taxonomy-people-matches'] });
    if (selectedId) qc.invalidateQueries({ queryKey: ['taxonomy-concept-detail', selectedId] });
    qc.invalidateQueries({ queryKey: ['items-facets'] });
  };

  const syncMutation = useMutation({
    mutationFn: api.syncConcepts,
    onSuccess: (res) => {
      invalidate();
      showNotice(
        `Synced ${res.processed_tags.toLocaleString()} tags (${res.concepts_created} new terms, ${res.links_created} links).`,
      );
    },
  });

  const createMutation = useMutation({
    mutationFn: ({
      pref_label,
      concept_kind,
      parent_id,
    }: {
      pref_label: string;
      concept_kind?: string;
      parent_id?: string | null;
    }) =>
      api.createConcept({
        pref_label,
        concept_kind: concept_kind || 'topic',
        parent_id: parent_id || null,
        status: 'canonical',
      }),
    onSuccess: (res, vars) => {
      if (vars.parent_id) {
        setNewChildLabel('');
        setExpandedIds((prev) => ({ ...prev, [vars.parent_id!]: true }));
        showNotice(`Added sub-tag "${res.pref_label}".`);
      } else {
        setNewLabel('');
        setSelectedId(res.id);
        showNotice(`Added canonical tag "${res.pref_label}".`);
      }
      invalidate();
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      pref_label,
      concept_kind,
      parent_id,
      status,
    }: {
      id: string;
      pref_label?: string;
      concept_kind?: string;
      parent_id?: string | null;
      status?: string;
    }) => api.updateConcept(id, { pref_label, concept_kind, parent_id, status }),
    onSuccess: (res, vars) => {
      if (vars.parent_id) {
        setExpandedIds((prev) => ({ ...prev, [vars.parent_id!]: true }));
      }
      invalidate();
      showNotice(`Updated "${res.pref_label}".`);
    },
  });

  const bulkStatusMutation = useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: 'canonical' | 'ignored' }) =>
      api.bulkConceptStatus(ids, status),
    onSuccess: (res, vars) => {
      setCheckedIds([]);
      setReviewPeopleOpen(false);
      invalidate();
      showNotice(
        vars.status === 'canonical'
          ? `Approved ${res.updated} tag(s) into Canonical Vocabulary.`
          : `Moved ${res.updated} tag(s) to Ignored (view or restore anytime in the Ignored tab).`,
      );
    },
  });

  const bulkParentMutation = useMutation({
    mutationFn: (payload: {
      concept_ids: string[];
      parent_id?: string | null;
      new_parent_label?: string | null;
      also_approve?: boolean;
    }) => api.bulkConceptParent(payload),
    onSuccess: (res) => {
      setCheckedIds([]);
      setBulkParentId('');
      setBulkNewParent('');
      if (res.parent_id) {
        setExpandedIds((prev) => ({ ...prev, [res.parent_id!]: true }));
      }
      invalidate();
      showNotice(
        res.parent_label
          ? `Nested ${res.updated} tag(s) under "${res.parent_label}".`
          : `Moved ${res.updated} tag(s) to Top-Level.`,
      );
    },
  });

  const convertToPeopleMutation = useMutation({
    mutationFn: (ids: string[]) => api.convertConceptsToPeople(ids),
    onSuccess: (res) => {
      setCheckedIds([]);
      setSelectedId(null);
      invalidate();
      qc.invalidateQueries({ queryKey: ['people-directory'] });
      qc.invalidateQueries({ queryKey: ['people-duplicates'] });
      showNotice(
        `Converted ${res.converted_count} tag(s) to People (${res.people_created} new person record(s), ${res.links_transferred} item link(s) transferred).`,
      );
    },
  });

  const mergeMutation = useMutation({
    mutationFn: ({ sources, target }: { sources: string[]; target: string }) =>
      api.mergeConcepts(sources, target),
    onSuccess: (res) => {
      setCheckedIds([]);
      setMergeTargetId('');
      setSelectedId(res.target_id);
      invalidate();
      showNotice(
        `Merged ${res.merged_count} tag(s) into "${res.target_label}" (${res.aliases_moved} synonyms remembered permanently).`,
      );
    },
  });

  const addAliasMutation = useMutation({
    mutationFn: ({ id, value }: { id: string; value: string }) => api.addConceptAlias(id, value),
    onSuccess: () => {
      setNewAliasInput('');
      invalidate();
      showNotice('Synonym remembered for future scans.');
    },
  });

  const removeAliasMutation = useMutation({
    mutationFn: ({ conceptId, aliasId }: { conceptId: string; aliasId: number }) =>
      api.removeConceptAlias(conceptId, aliasId),
    onSuccess: () => invalidate(),
  });

  const concepts = listData?.concepts || [];
  const total = listData?.total || 0;
  const canonicalCount = listData?.canonical_count || 0;
  const unreviewedCount = listData?.unreviewed_count || 0;
  const ignoredCount = listData?.ignored_count || 0;
  const peopleMatchCount = listData?.people_match_count || 0;
  const parentChoices = listData?.parent_choices || [];
  const treeRoots = treeData?.tree || [];

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (next.length >= 2 && !next.includes(mergeTargetId)) {
        setMergeTargetId(next[0]);
      }
      return next;
    });
  };

  const selectedConcepts: VocabularyConcept[] = concepts.filter((c) => checkedIds.includes(c.id));

  const renderTreeNode = (node: VocabularyTreeNode, depth: number) => {
    const hasChildren = node.children.length > 0;
    const isExpanded = Boolean(expandedIds[node.id] ?? (depth === 0 && hasChildren));
    const isSelected = selectedId === node.id;
    const isDragTarget = dragOverId === node.id && draggingNode && draggingNode.id !== node.id;

    return (
      <div key={node.id}>
        <div
          draggable={!IS_DEMO_MODE}
          onDragStart={(e) => {
            if (IS_DEMO_MODE) return;
            e.stopPropagation();
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', node.id);
            setDraggingNode({
              id: node.id,
              label: node.pref_label,
              hasParent: Boolean(node.parent_id),
            });
            setPendingDrop(null);
          }}
          onDragOver={(e) => {
            if (IS_DEMO_MODE || !draggingNode || draggingNode.id === node.id) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dragOverId !== node.id) setDragOverId(node.id);
          }}
          onDragLeave={() => {
            if (dragOverId === node.id) setDragOverId(null);
          }}
          onDrop={(e) => {
            if (IS_DEMO_MODE) return;
            e.preventDefault();
            e.stopPropagation();
            setDragOverId(null);
            if (!draggingNode || draggingNode.id === node.id) return;
            setPendingDrop({
              sourceId: draggingNode.id,
              sourceLabel: draggingNode.label,
              targetId: node.id,
              targetLabel: node.pref_label,
            });
            setDraggingNode(null);
          }}
          onDragEnd={() => {
            setDraggingNode(null);
            setDragOverId(null);
          }}
          onClick={() => setSelectedId(node.id)}
          style={{ paddingLeft: `${8 + depth * 18}px` }}
          className={`group flex cursor-pointer items-center justify-between gap-2 py-2 pr-3 text-xs transition-colors ${
            isDragTarget
              ? 'bg-teal-100/90 ring-2 ring-inset ring-teal-500'
              : isSelected
                ? 'bg-teal-50/90 text-teal-950'
                : 'hover:bg-stone-50'
          }`}
        >
          <div className="flex min-w-0 items-center gap-1">
            {!IS_DEMO_MODE && (
              <GripVertical
                className="h-3.5 w-3.5 shrink-0 cursor-grab text-stone-300 group-hover:text-stone-500 active:cursor-grabbing"
                aria-hidden="true"
              />
            )}
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedIds((prev) => ({ ...prev, [node.id]: !isExpanded }));
                }}
                className="rounded p-0.5 text-stone-400 hover:bg-stone-200/70 hover:text-stone-800"
                aria-label={isExpanded ? 'Collapse' : 'Expand'}
              >
                {isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
            ) : (
              <span className="inline-flex w-4 justify-center text-stone-300">
                {depth > 0 ? <CornerDownRight className="h-3 w-3" /> : '•'}
              </span>
            )}
            <span className={`truncate ${hasChildren ? 'font-semibold text-stone-900' : 'font-medium text-stone-800'}`}>
              {node.pref_label}
            </span>
            {node.status === 'unreviewed' && (
              <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                Inbox
              </span>
            )}
            {node.is_person_match && (
              <span className="shrink-0 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">
                Person
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-stone-400">
            {isDragTarget && (
              <span className="rounded bg-teal-700 px-1.5 py-0.5 text-[10px] font-medium text-white">
                Drop to Nest / Merge
              </span>
            )}
            {!IS_DEMO_MODE && node.status === 'unreviewed' && !isDragTarget && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  updateMutation.mutate({ id: node.id, status: 'canonical' });
                }}
                className="hidden rounded p-0.5 text-emerald-700 hover:bg-emerald-100 group-hover:inline-flex"
                title="Approve as Canonical"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
            )}
            {hasChildren && (
              <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                {node.children.length} sub
              </span>
            )}
            <span>
              <strong className="text-stone-700">{node.total_item_count.toLocaleString()}</strong>
            </span>
          </div>
        </div>
        {hasChildren && isExpanded && (
          <div className="border-l border-stone-200/70 ml-4">
            {node.children.map((ch) => renderTreeNode(ch, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
      <DemoReadOnlyBanner section="Tags & vocabulary" />
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Tags className="h-4 w-4 text-teal-700" />
            Controlled Tag Vocabulary &amp; Hierarchy
          </div>
          <p className="mt-0.5 text-xs text-stone-500">
            Organize tags into parent → child trees, remember synonyms permanently, preview linked items, or ignore noisy terms forever.
          </p>
        </div>

        {!IS_DEMO_MODE && (
          <div className="flex flex-wrap items-center gap-2">
            {peopleMatchCount > 0 && (
              <button
                type="button"
                onClick={() => setReviewPeopleOpen(!reviewPeopleOpen)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                  reviewPeopleOpen
                    ? 'border-amber-400 bg-amber-100 text-amber-950'
                    : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                }`}
                title="Inspect and selectively ignore tags that duplicate names already tracked in your People directory"
              >
                <UserX className="h-3.5 w-3.5" />
                Review People-Matching Tags ({peopleMatchCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
              Sync from Archive
            </button>
          </div>
        )}
      </div>

      {/* Sub-tabs + View Mode + Add Term */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setTab('active');
                setOffset(0);
                setCheckedIds([]);
              }}
              className={`rounded-lg px-3 py-1.5 ${
                tab === 'active' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              All Active ({(canonicalCount + unreviewedCount).toLocaleString()})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('unreviewed');
                setOffset(0);
                setCheckedIds([]);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 ${
                tab === 'unreviewed' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Inbox className="h-3.5 w-3.5 text-amber-600" />
              Inbox ({unreviewedCount.toLocaleString()})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('canonical');
                setOffset(0);
                setCheckedIds([]);
              }}
              className={`rounded-lg px-3 py-1.5 ${
                tab === 'canonical' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Canonical ({canonicalCount.toLocaleString()})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('ignored');
                setOffset(0);
                setCheckedIds([]);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 ${
                tab === 'ignored' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <EyeOff className="h-3.5 w-3.5 text-stone-400" />
              Ignored ({ignoredCount.toLocaleString()})
            </button>
          </div>

          <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setViewMode('tree')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 ${
                viewMode === 'tree' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:text-stone-900'
              }`}
              title="Hierarchical parent → child tree"
            >
              <GitBranch className="h-3.5 w-3.5" /> Tree
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 ${
                viewMode === 'list' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:text-stone-900'
              }`}
              title={IS_DEMO_MODE ? 'Flat list view' : 'Flat list with bulk checkboxes for merge & ignore'}
            >
              <List className="h-3.5 w-3.5" /> {IS_DEMO_MODE ? 'Flat' : 'Flat / Bulk'}
            </button>
          </div>
        </div>

        {/* Add top-level canonical tag */}
        {!IS_DEMO_MODE && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newLabel.trim()) {
                createMutation.mutate({ pref_label: newLabel.trim(), concept_kind: newKind });
              }
            }}
            className="flex flex-wrap items-center gap-1.5 text-xs"
          >
            <select
              value={newKind}
              onChange={(e) => setNewKind(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2 py-1.5"
            >
              {CONCEPT_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="New canonical tag..."
              className="w-40 rounded-lg border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newLabel.trim() || createMutation.isPending}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-800 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </form>
        )}
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {/* Review & Ignore People-Matching Tags Panel */}
      {reviewPeopleOpen && (
        <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-4 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="font-semibold text-amber-950">
                Tags Matching People in Your Directory ({peopleMatchesData?.total ?? peopleMatchCount})
              </div>
              <p className="mt-0.5 text-[11px] text-amber-900/80">
                These tags duplicate names already tracked on the <strong>People</strong> page (usually from XMP photo keywords). Uncheck any you want to keep as tags, then move the rest to <strong>Ignored</strong> — they stay viewable and restorable in the Ignored tab anytime.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReviewPeopleOpen(false)}
              className="rounded p-1 text-amber-700 hover:bg-amber-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {peopleMatchesLoading ? (
            <div className="py-4 text-center text-amber-800">Loading matching tags...</div>
          ) : peopleMatchesError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              Could not load matching tags ({(peopleMatchesErrObj as Error)?.message || 'restart the LifeScribe server to activate the updated backend'}).
            </div>
          ) : (
            <>
              <div className="max-h-56 divide-y divide-amber-200/60 overflow-y-auto rounded-lg border border-amber-200 bg-white">
                {(peopleMatchesData?.matches || []).map((m) => {
                  const checked = reviewPeopleSelected.includes(m.id);
                  return (
                    <label
                      key={m.id}
                      className="flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 hover:bg-amber-50/50"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setReviewPeopleSelected((prev) =>
                              prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id],
                            )
                          }
                          className="rounded border-stone-300 text-teal-700"
                        />
                        <span className="font-medium text-stone-900">{m.pref_label}</span>
                        {m.matched_person.toLowerCase() !== m.pref_label.toLowerCase() && (
                          <span className="text-[11px] text-stone-500">→ {m.matched_person}</span>
                        )}
                      </div>
                      <span className="text-[11px] text-stone-400">
                        {m.item_count.toLocaleString()} items
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setReviewPeopleSelected((peopleMatchesData?.matches || []).map((m) => m.id))
                    }
                    className="text-[11px] font-medium text-amber-900 underline hover:text-amber-950"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewPeopleSelected([])}
                    className="text-[11px] font-medium text-amber-900 underline hover:text-amber-950"
                  >
                    Select none
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setReviewPeopleOpen(false)}
                    className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-medium text-stone-700 hover:bg-stone-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={reviewPeopleSelected.length === 0 || bulkStatusMutation.isPending}
                    onClick={() =>
                      bulkStatusMutation.mutate({ ids: reviewPeopleSelected, status: 'ignored' })
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-800 px-3 py-1.5 font-medium text-white hover:bg-amber-900 disabled:opacity-40"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    Move {reviewPeopleSelected.length} to Ignored
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {(mergeMutation.isError || updateMutation.isError || createMutation.isError) && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {((mergeMutation.error || updateMutation.error || createMutation.error) as Error).message}
        </div>
      )}

      {/* Bulk Action Bar (Flat / Bulk mode) */}
      {!IS_DEMO_MODE && viewMode === 'list' && checkedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-teal-300 bg-teal-50 px-3.5 py-2 text-xs">
          <span className="font-semibold text-teal-950">{checkedIds.length} selected</span>
          {tab !== 'canonical' && (
            <button
              type="button"
              disabled={bulkStatusMutation.isPending}
              onClick={() => bulkStatusMutation.mutate({ ids: checkedIds, status: 'canonical' })}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 font-medium text-white hover:bg-emerald-800"
            >
              <Check className="h-3.5 w-3.5" /> Approve
            </button>
          )}
          {tab !== 'ignored' && (
            <>
              <button
                type="button"
                disabled={convertToPeopleMutation.isPending}
                onClick={() => convertToPeopleMutation.mutate(checkedIds)}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 font-medium text-sky-900 hover:bg-sky-100 disabled:opacity-50"
                title="Create/link Person records, transfer all tagged items to People, and move these tags to Ignored"
              >
                <UserPlus className="h-3.5 w-3.5" /> Convert to People
              </button>
              <button
                type="button"
                disabled={bulkStatusMutation.isPending}
                onClick={() => bulkStatusMutation.mutate({ ids: checkedIds, status: 'ignored' })}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100"
              >
                <EyeOff className="h-3.5 w-3.5" /> Ignore
              </button>
            </>
          )}
          {checkedIds.length >= 2 && (
            <>
              <span className="text-stone-400">|</span>
              <GitMerge className="h-3.5 w-3.5 text-teal-700" />
              <select
                value={mergeTargetId}
                onChange={(e) => setMergeTargetId(e.target.value)}
                className="rounded-lg border border-teal-300 bg-white px-2 py-1 text-xs"
              >
                {selectedConcepts.map((c) => (
                  <option key={c.id} value={c.id}>
                    Merge into: {c.pref_label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!mergeTargetId || mergeMutation.isPending}
                onClick={() =>
                  mergeMutation.mutate({
                    sources: checkedIds.filter((id) => id !== mergeTargetId),
                    target: mergeTargetId,
                  })
                }
                className="rounded-lg bg-teal-700 px-3 py-1 font-medium text-white hover:bg-teal-800"
              >
                Merge &amp; Remember Synonyms
              </button>
            </>
          )}
          <span className="text-stone-400">|</span>
          <GitBranch className="h-3.5 w-3.5 text-teal-700" />
          <select
            value={bulkParentId}
            onChange={(e) => {
              setBulkParentId(e.target.value);
              if (e.target.value) setBulkNewParent('');
            }}
            className="max-w-[160px] rounded-lg border border-teal-300 bg-white px-2 py-1 text-xs"
          >
            <option value="">Nest under existing…</option>
            {parentChoices
              .filter((p) => !checkedIds.includes(p.id))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.pref_label}
                </option>
              ))}
          </select>
          <input
            type="text"
            value={bulkNewParent}
            onChange={(e) => {
              setBulkNewParent(e.target.value);
              if (e.target.value) setBulkParentId('');
            }}
            placeholder="or new parent name..."
            className="w-36 rounded-lg border border-teal-300 bg-white px-2 py-1 text-xs focus:outline-none"
          />
          <button
            type="button"
            disabled={(!bulkParentId && !bulkNewParent.trim()) || bulkParentMutation.isPending}
            onClick={() =>
              bulkParentMutation.mutate({
                concept_ids: checkedIds,
                parent_id: bulkParentId || null,
                new_parent_label: bulkNewParent.trim() || null,
              })
            }
            className="rounded-lg border border-teal-700 bg-white px-2.5 py-1 font-medium text-teal-900 hover:bg-teal-100 disabled:opacity-40"
          >
            Nest Selected
          </button>
          <button
            type="button"
            onClick={() => setCheckedIds([])}
            className="ml-auto text-stone-500 hover:text-stone-800"
          >
            Clear
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setQ(e.target.value.trim());
              setOffset(0);
            }}
            placeholder="Search tags or remembered synonyms..."
            className="w-full rounded-xl border border-stone-300 bg-stone-50/50 py-1.5 pl-8 pr-3 focus:border-teal-600 focus:bg-white focus:outline-none"
          />
        </div>
        <select
          value={kindFilter}
          onChange={(e) => {
            setKindFilter(e.target.value);
            setOffset(0);
          }}
          className="rounded-xl border border-stone-300 bg-white px-2.5 py-1.5"
        >
          <option value="">All Kinds</option>
          {CONCEPT_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
        {tab === 'ignored' && (
          <select
            value={ignoredPeopleFilter}
            onChange={(e) => {
              setIgnoredPeopleFilter(e.target.value as 'non_people' | 'people_only' | 'all');
              setOffset(0);
            }}
            className="rounded-xl border border-sky-300 bg-sky-50/70 px-2.5 py-1.5 font-medium text-sky-900"
            title="Filter ignored tags between non-people tags and People-matching tags"
          >
            <option value="non_people">Ignored: Non-People Only</option>
            <option value="people_only">Ignored: People Tags Only</option>
            <option value="all">Ignored: All</option>
          </select>
        )}
        {viewMode === 'list' && (
          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as 'count_desc' | 'alpha_asc');
              setOffset(0);
            }}
            className="rounded-xl border border-stone-300 bg-white px-2.5 py-1.5"
          >
            <option value="count_desc">Most Used</option>
            <option value="alpha_asc">Alphabetical (A–Z)</option>
          </select>
        )}
      </div>

      {/* Master-Detail Split: Left Tree/List + Right Sticky Tag Inspector */}
      <div className="grid items-start gap-5 lg:grid-cols-12">
        {/* Left Column */}
        <div className="space-y-2 lg:col-span-5">
          {/* Drag-and-Drop Confirmation Bar (Nest vs Merge) */}
          {pendingDrop && (
            <div className="space-y-2 rounded-xl border border-teal-300 bg-teal-50 p-3 text-xs shadow-xs">
              <div className="font-medium text-teal-950">
                Dropped <strong>&ldquo;{pendingDrop.sourceLabel}&rdquo;</strong> onto{' '}
                <strong>&ldquo;{pendingDrop.targetLabel}&rdquo;</strong>:
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={updateMutation.isPending}
                  onClick={() => {
                    updateMutation.mutate({
                      id: pendingDrop.sourceId,
                      parent_id: pendingDrop.targetId,
                    });
                    setPendingDrop(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 font-medium text-white hover:bg-teal-800"
                >
                  <CornerDownRight className="h-3.5 w-3.5" />
                  Nest as Sub-Tag
                </button>
                <button
                  type="button"
                  disabled={mergeMutation.isPending}
                  onClick={() => {
                    mergeMutation.mutate({
                      sources: [pendingDrop.sourceId],
                      target: pendingDrop.targetId,
                    });
                    setPendingDrop(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-white px-2.5 py-1 font-medium text-teal-900 hover:bg-teal-100"
                >
                  <GitMerge className="h-3.5 w-3.5" />
                  Merge as Synonym
                </button>
                <button
                  type="button"
                  onClick={() => setPendingDrop(null)}
                  className="ml-auto text-stone-500 hover:text-stone-800"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Drop-to-Top-Level zone while dragging a nested tag */}
          {viewMode === 'tree' && draggingNode?.hasParent && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverId('__root__');
              }}
              onDragLeave={() => {
                if (dragOverId === '__root__') setDragOverId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverId(null);
                updateMutation.mutate({ id: draggingNode.id, parent_id: null });
                setDraggingNode(null);
              }}
              className={`rounded-xl border border-dashed px-3 py-2 text-center text-xs font-medium transition-colors ${
                dragOverId === '__root__'
                  ? 'border-teal-600 bg-teal-100 text-teal-950'
                  : 'border-teal-300 bg-teal-50/50 text-teal-800'
              }`}
            >
              Drop here to promote &ldquo;{draggingNode.label}&rdquo; back to Top-Level
            </div>
          )}

          {!IS_DEMO_MODE && viewMode === 'tree' && !pendingDrop && !draggingNode && (
            <div className="px-1 text-[11px] text-stone-400">
              Tip: Drag any tag onto another tag to nest it as a sub-tag or merge it as a synonym.
            </div>
          )}

          <div className="max-h-[calc(100vh-320px)] overflow-y-auto rounded-xl border border-stone-200 bg-white">
            {viewMode === 'tree' ? (
              treeLoading ? (
                <div className="py-10 text-center text-xs text-stone-500">Building tag tree...</div>
              ) : treeRoots.length === 0 ? (
                <div className="py-10 text-center text-xs text-stone-500">No tags in this view yet.</div>
              ) : (
                <div className="divide-y divide-stone-100">
                  {treeRoots.map((root) => renderTreeNode(root, 0))}
                </div>
              )
            ) : listLoading ? (
              <div className="py-10 text-center text-xs text-stone-500">Loading tags...</div>
            ) : concepts.length === 0 ? (
              <div className="py-10 text-center text-xs text-stone-500">No tags in this view yet.</div>
            ) : (
              <div className="divide-y divide-stone-100">
                {concepts.map((c) => {
                  const isSelected = selectedId === c.id;
                  return (
                    <div
                      key={c.id}
                      onClick={() => setSelectedId(c.id)}
                      className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs ${
                        isSelected ? 'bg-teal-50/90' : 'hover:bg-stone-50'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {!IS_DEMO_MODE && (
                          <input
                            type="checkbox"
                            checked={checkedIds.includes(c.id)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleCheck(c.id)}
                            className="rounded border-stone-300 text-teal-700"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {c.parent_label && (
                              <span className="text-[10px] text-stone-400">{c.parent_label} ›</span>
                            )}
                            <span className="truncate font-medium text-stone-900">{c.pref_label}</span>
                            {c.is_person_match && (
                              <span className="shrink-0 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">
                                Person
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] text-stone-400">
                        <strong className="text-stone-700">{c.item_count.toLocaleString()}</strong>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {viewMode === 'list' && total > limit && (
            <div className="flex items-center justify-between px-1 text-xs text-stone-500">
              <span>
                {offset + 1}–{Math.min(offset + limit, total)} of {total.toLocaleString()}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - limit))}
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={offset + limit >= total}
                  onClick={() => setOffset(offset + limit)}
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Sticky Tag Inspector & Hierarchy Editor */}
        <div className="lg:sticky lg:top-4 lg:col-span-7">
          {!detail ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-stone-300 bg-stone-50/50 p-6 text-center text-xs text-stone-500">
              Click any tag on the left to inspect its items, rename it, nest it under a parent, add sub-tags, or manage its remembered synonyms.
            </div>
          ) : (
            <div className="max-h-[calc(100vh-160px)] space-y-4 overflow-y-auto rounded-xl border border-stone-200 bg-stone-50/40 p-4">
              {/* Inspector Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-stone-200 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {detail.parent_label && (
                      <span className="text-xs text-stone-400">{detail.parent_label} ›</span>
                    )}
                    <h3 className="text-base font-bold text-stone-900">{detail.pref_label}</h3>
                    {detail.status === 'unreviewed' && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-900">
                        Unreviewed
                      </span>
                    )}
                    {detail.status === 'canonical' && (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-900">
                        Canonical
                      </span>
                    )}
                    {detail.status === 'ignored' && (
                      <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[10px] font-medium text-stone-700">
                        Ignored
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-stone-500">
                    <strong className="text-stone-800">{detail.item_count.toLocaleString()}</strong> direct items
                    {detail.children.length > 0 && ` · ${detail.children.length} sub-tag(s)`}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      navigate(buildExplorerUrl({ concept_id: detail.id, concept_label: detail.pref_label }))
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-teal-300 bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                    title="View items tagged with this term or any of its sub-tags"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Explorer
                  </button>
                  {!IS_DEMO_MODE && detail.status === 'unreviewed' && (
                    <button
                      type="button"
                      onClick={() => updateMutation.mutate({ id: detail.id, status: 'canonical' })}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve
                    </button>
                  )}
                  {!IS_DEMO_MODE && (detail.status !== 'ignored' ? (
                    <>
                      <button
                        type="button"
                        disabled={convertToPeopleMutation.isPending}
                        onClick={() => convertToPeopleMutation.mutate([detail.id])}
                        className="inline-flex items-center gap-1 rounded-xl border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-900 hover:bg-sky-100 disabled:opacity-50"
                        title="Create/link this tag as a Person, transfer all linked items to People, and ignore the old tag"
                      >
                        <UserPlus className="h-3.5 w-3.5" /> Convert to Person
                      </button>
                      <button
                        type="button"
                        onClick={() => updateMutation.mutate({ id: detail.id, status: 'ignored' })}
                        className="inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                      >
                        <EyeOff className="h-3.5 w-3.5" /> Ignore
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => updateMutation.mutate({ id: detail.id, status: 'canonical' })}
                      className="inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Restore
                    </button>
                  ))}
                </div>
              </div>

              {/* Edit Tag Properties (Rename, Kind, Parent) */}
              <fieldset disabled={IS_DEMO_MODE} className="grid gap-3 rounded-xl border border-stone-200 bg-white p-3.5 sm:grid-cols-3 disabled:opacity-90">
                <div>
                  <label className="block text-[11px] font-medium text-stone-600">Canonical Label</label>
                  <input
                    type="text"
                    value={editLabel}
                    onChange={(e) => setEditLabel(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs focus:border-teal-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-stone-50"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-stone-600">Kind</label>
                  <select
                    value={editKind}
                    onChange={(e) => setEditKind(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:bg-stone-50"
                  >
                    {CONCEPT_KINDS.map((k) => (
                      <option key={k.value} value={k.value}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-stone-600">Parent Tag (Hierarchy)</label>
                  <select
                    value={editParentId}
                    onChange={(e) => setEditParentId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:bg-stone-50"
                  >
                    <option value="">Top-level (no parent)</option>
                    {parentChoices
                      .filter((p) => p.id !== detail.id)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.pref_label}
                        </option>
                      ))}
                  </select>
                </div>
                {!IS_DEMO_MODE && (
                  <div className="flex justify-end sm:col-span-3">
                    <button
                      type="button"
                      disabled={!editLabel.trim() || updateMutation.isPending}
                      onClick={() =>
                        updateMutation.mutate({
                          id: detail.id,
                          pref_label: editLabel.trim(),
                          concept_kind: editKind,
                          parent_id: editParentId || null,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
                    >
                      <Save className="h-3.5 w-3.5" /> Save Changes
                    </button>
                  </div>
                )}
              </fieldset>

              {/* Sub-Tags (Children) */}
              <div className="space-y-2 rounded-xl border border-stone-200 bg-white p-3.5 text-xs">
                <div className="font-semibold text-stone-900">
                  Sub-Tags under &ldquo;{detail.pref_label}&rdquo; ({detail.children.length})
                </div>
                {!IS_DEMO_MODE && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (newChildLabel.trim()) {
                        createMutation.mutate({
                          pref_label: newChildLabel.trim(),
                          concept_kind: detail.concept_kind,
                          parent_id: detail.id,
                        });
                      }
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      value={newChildLabel}
                      onChange={(e) => setNewChildLabel(e.target.value)}
                      placeholder={`Add a child tag under ${detail.pref_label}...`}
                      className="flex-1 rounded-lg border border-stone-300 bg-stone-50/50 px-2.5 py-1 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!newChildLabel.trim() || createMutation.isPending}
                      className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-900 hover:bg-teal-100 disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Sub-Tag
                    </button>
                  </form>
                )}
                {detail.children.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {detail.children.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setSelectedId(ch.id)}
                        className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50/60 px-2.5 py-0.5 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
                      >
                        <CornerDownRight className="h-3 w-3 opacity-60" />
                        {ch.pref_label}
                        <span className="opacity-60">({ch.item_count})</span>
                      </button>
                    ))}
                  </div>
                ) : IS_DEMO_MODE ? (
                  <div className="text-[11px] text-stone-400">No sub-tags.</div>
                ) : null}
              </div>

              {/* Remembered Synonyms */}
              <div className="space-y-2 rounded-xl border border-stone-200 bg-white p-3.5 text-xs">
                <div className="font-semibold text-stone-900">
                  Remembered Synonyms ({detail.aliases.length})
                </div>
                {!IS_DEMO_MODE && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (newAliasInput.trim()) {
                        addAliasMutation.mutate({ id: detail.id, value: newAliasInput.trim() });
                      }
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      value={newAliasInput}
                      onChange={(e) => setNewAliasInput(e.target.value)}
                      placeholder="Add synonym (auto-maps on future scans)..."
                      className="flex-1 rounded-lg border border-stone-300 bg-stone-50/50 px-2.5 py-1 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!newAliasInput.trim() || addAliasMutation.isPending}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </form>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {detail.aliases.map((a) => (
                    <span
                      key={a.id}
                      className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-[11px] text-stone-700"
                    >
                      {a.value}
                      {!IS_DEMO_MODE && (
                        <button
                          type="button"
                          onClick={() => removeAliasMutation.mutate({ conceptId: detail.id, aliasId: a.id })}
                          className="text-stone-400 hover:text-rose-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  ))}
                  {IS_DEMO_MODE && detail.aliases.length === 0 && (
                    <span className="text-[11px] text-stone-400">No remembered synonyms.</span>
                  )}
                </div>
              </div>

              {/* Recent Linked Items Preview */}
              <div className="space-y-2 rounded-xl border border-stone-200 bg-white p-3.5 text-xs">
                <div className="font-semibold text-stone-900">
                  Sample Linked Items ({detail.recent_items.length})
                </div>
                {detail.recent_items.length === 0 ? (
                  <div className="text-[11px] text-stone-400">No items currently linked to this tag.</div>
                ) : (
                  <div className="max-h-52 divide-y divide-stone-100 overflow-y-auto rounded-lg border border-stone-200">
                    {detail.recent_items.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => setInspectItemId(it.id)}
                        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs hover:bg-teal-50/60"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-stone-900">{it.title}</div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-stone-500">
                            <DomainBadge domain={it.domain} />
                            <span>{formatContentType(it.content_type)}</span>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-stone-400">
                          {it.primary_date ? it.primary_date.slice(0, 10) : '—'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={[]}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </section>
  );
}
