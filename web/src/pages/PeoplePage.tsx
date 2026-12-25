import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AtSign,
  Bot,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  EyeOff,
  ExternalLink,
  GitFork,
  GitMerge,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Split,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api, buildExplorerUrl, IS_DEMO_MODE, type CanonicalPersonSummary } from '../api/client';
import { DomainBadge } from '../components/Badges';
import { DemoReadOnlyBanner } from '../components/DemoReadOnlyBanner';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { PeopleDuplicatesTab } from '../components/PeopleDuplicatesTab';
import { formatContentType } from '../lib/labels';

type PeopleTab = 'active' | 'unreviewed' | 'duplicates' | 'ignored';
type ConceptKind = 'organization' | 'topic' | 'event' | 'place' | 'category';

const CONCEPT_KINDS: { value: ConceptKind; label: string }[] = [
  { value: 'organization', label: 'Organization' },
  { value: 'topic', label: 'Topic' },
  { value: 'event', label: 'Event' },
  { value: 'place', label: 'Place' },
  { value: 'category', label: 'Category' },
];

const RELATIONSHIPS = [
  { value: '', label: 'Unspecified' },
  { value: 'acquaintance', label: 'Acquaintance' },
  { value: 'child', label: 'Child' },
  { value: 'colleague', label: 'Colleague' },
  { value: 'family', label: 'Extended Family' },
  { value: 'friend', label: 'Friend' },
  { value: 'other', label: 'Other' },
  { value: 'parent', label: 'Parent' },
  { value: 'partner', label: 'Partner' },
  { value: 'sibling', label: 'Sibling' },
  { value: 'spouse', label: 'Spouse' },
];

const IDENTITY_TYPES = [
  { value: 'alias', label: 'Alias / Nickname' },
  { value: 'email', label: 'Email Address' },
  { value: 'name', label: 'Full Name' },
  { value: 'handle', label: 'Handle / Username' },
  { value: 'icq_uin', label: 'ICQ Number' },
  { value: 'other', label: 'Other' },
  { value: 'phone', label: 'Phone Number' },
  { value: 'xmp_face', label: 'Photo Face Label' },
];

const IDENTITY_LABELS: Record<string, string> = {
  name: 'Name',
  alias: 'Alias',
  email: 'Email',
  phone: 'Phone',
  icq_uin: 'ICQ',
  handle: 'Handle',
  xmp_face: 'Photo Face',
  other: 'Other',
};

export function PeoplePage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [tab, setTab] = useState<PeopleTab>('active');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [relFilter, setRelFilter] = useState('');
  const [nameFilter, setNameFilter] = useState<'all' | 'named' | 'email_only' | 'handles_only'>('all');
  const [sort, setSort] = useState<'count_desc' | 'alpha_asc'>('count_desc');
  const [offset, setOffset] = useState(0);
  const limit = 40;

  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get('person'));
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [bulkConceptKind, setBulkConceptKind] = useState<ConceptKind>('organization');
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignSearch, setAssignSearch] = useState('');
  const [assignTargetId, setAssignTargetId] = useState('');
  const [moveTagOpen, setMoveTagOpen] = useState(false);
  const [moveTagKind, setMoveTagKind] = useState<ConceptKind>('organization');
  const [moveTagLabel, setMoveTagLabel] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  const { data: facets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
    staleTime: 30000,
  });

  // Add person quick form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newPersonName, setNewPersonName] = useState('');
  const [newPersonRel, setNewPersonRel] = useState('');

  // Detail edit state
  const [editName, setEditName] = useState('');
  const [editRel, setEditRel] = useState('');
  const [editBirth, setEditBirth] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [newIdType, setNewIdType] = useState('alias');
  const [newIdValue, setNewIdValue] = useState('');

  const dirStatus = tab === 'ignored' ? 'ignored' : tab === 'unreviewed' ? 'unreviewed' : 'active';
  const { data: dirData, isLoading } = useQuery({
    queryKey: ['people-directory', { q, status: dirStatus, relFilter, nameFilter, sort, offset }],
    queryFn: () =>
      api.getPeopleDirectory({
        q: q || undefined,
        status: dirStatus,
        relationship: tab === 'active' ? relFilter || undefined : undefined,
        name_filter: tab === 'active' ? nameFilter : 'all',
        sort,
        offset,
        limit,
      }),
  });

  const { data: assignCandidates } = useQuery({
    queryKey: ['people-assign-search', assignSearch],
    queryFn: () =>
      api.getPeopleDirectory({
        q: assignSearch || undefined,
        status: 'active',
        name_filter: 'named',
        sort: 'count_desc',
        limit: 40,
      }),
    enabled: assignOpen,
  });

  const { data: dupData, isLoading: dupLoading } = useQuery({
    queryKey: ['people-duplicates'],
    queryFn: () => api.getPeopleDuplicates(40),
  });

  const { data: detail } = useQuery({
    queryKey: ['person-detail', selectedId],
    queryFn: () => api.getPersonDetail(selectedId!),
    enabled: Boolean(selectedId),
  });

  useEffect(() => {
    if (!detail) return;
    setEditName(detail.display_name || '');
    setEditRel(detail.relationship || '');
    setEditBirth(detail.birth_date || '');
    setEditNotes(detail.notes || '');
  }, [detail]);

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['people-directory'] });
    qc.invalidateQueries({ queryKey: ['people-duplicates'] });
    qc.invalidateQueries({ queryKey: ['analytics-overview'] });
    qc.invalidateQueries({ queryKey: ['analytics-mentions'] });
    qc.invalidateQueries({ queryKey: ['items-facets'] });
    qc.invalidateQueries({ queryKey: ['taxonomy-concepts'] });
    qc.invalidateQueries({ queryKey: ['concepts'] });
    if (selectedId) qc.invalidateQueries({ queryKey: ['person-detail', selectedId] });
  };

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const syncMutation = useMutation({
    mutationFn: api.syncPeople,
    onSuccess: (res) => {
      invalidateAll();
      showNotice(
        `Synced ${res.processed_tags.toLocaleString()} person tags (${res.people_created} new people, ${res.links_created} new links).`,
      );
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createPerson({
        display_name: newPersonName.trim(),
        relationship: newPersonRel,
      }),
    onSuccess: (created) => {
      setNewPersonName('');
      setNewPersonRel('');
      setShowAddForm(false);
      setSelectedId(created.id);
      invalidateAll();
      showNotice(`Added ${created.display_name}.`);
    },
  });

  const updateMutation = useMutation({
    mutationFn: (payload: {
      personId: string;
      display_name?: string;
      relationship?: string;
      birth_date?: string | null;
      notes?: string;
      status?: string;
    }) => {
      const { personId, ...rest } = payload;
      return api.updatePerson(personId, rest);
    },
    onSuccess: (updated) => {
      invalidateAll();
      showNotice(`Updated ${updated.display_name}.`);
    },
  });

  const addIdentityMutation = useMutation({
    mutationFn: () =>
      api.addPersonIdentity(selectedId!, {
        identifier_type: newIdType,
        value: newIdValue.trim(),
      }),
    onSuccess: () => {
      setNewIdValue('');
      invalidateAll();
      showNotice('Alias remembered and existing matching items re-linked.');
    },
  });

  const removeIdentityMutation = useMutation({
    mutationFn: (identityId: number) => api.removePersonIdentity(selectedId!, identityId),
    onSuccess: () => {
      invalidateAll();
    },
  });

  const splitIdentityMutation = useMutation({
    mutationFn: ({ identityId, label }: { identityId: number; label: string }) =>
      api.splitPersonIdentity(selectedId!, identityId, label),
    onSuccess: (res) => {
      invalidateAll();
      showNotice(
        `Split "${res.new_person.display_name}" into a separate person (${res.links_moved} item links moved).`,
      );
    },
  });

  const mergeMutation = useMutation({
    mutationFn: ({ sources, target }: { sources: string[]; target: string }) =>
      api.mergePeople(sources, target),
    onSuccess: (res) => {
      setCheckedIds([]);
      setMergeTargetId('');
      setAssignOpen(false);
      setAssignTargetId('');
      setSelectedId(res.target_person.id);
      invalidateAll();
      showNotice(
        `Merged ${res.merged_count} record(s) into "${res.target_person.display_name}" (${res.identities_moved} aliases remembered, ${res.links_moved} item links updated).`,
      );
    },
  });

  const bulkStatusMutation = useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: 'active' | 'ignored' }) =>
      api.bulkPersonStatus(ids, status),
    onSuccess: (res, vars) => {
      setCheckedIds([]);
      if (selectedId && vars.ids.includes(selectedId)) setSelectedId(null);
      invalidateAll();
      showNotice(
        vars.status === 'active'
          ? `Confirmed ${res.updated} record(s) as active people.`
          : `Ignored ${res.updated} record(s) permanently.`,
      );
    },
  });

  const convertToConceptMutation = useMutation({
    mutationFn: ({
      ids,
      kind,
      label,
    }: {
      ids: string[];
      kind: ConceptKind;
      label?: string;
    }) => api.convertPeopleToConcepts(ids, kind, label),
    onSuccess: (res, vars) => {
      setCheckedIds([]);
      setMoveTagOpen(false);
      setMoveTagLabel('');
      if (selectedId && vars.ids.includes(selectedId)) setSelectedId(null);
      invalidateAll();
      const first = res.concepts[0];
      const summary =
        res.converted_count === 1 && first
          ? `Moved to ${first.concept_kind} "${first.pref_label}" (${res.links_transferred} item links moved).`
          : `Moved ${res.converted_count} record(s) to ${vars.kind} tags (${res.links_transferred} item links moved).`;
      showNotice(summary);
    },
  });

  const people = dirData?.people || [];
  const total = dirData?.total || 0;
  const activeCount = dirData?.active_count || 0;
  const unreviewedCount = dirData?.unreviewed_count || 0;
  const ignoredCount = dirData?.ignored_count || 0;
  const duplicates = dupData?.suggestions || [];

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (next.length >= 2 && !next.includes(mergeTargetId)) {
        // Default target to Primary User if selected, otherwise first checked
        const primary = people.find((p) => p.is_primary_user && next.includes(p.id));
        setMergeTargetId(primary ? primary.id : next[0]);
      }
      return next;
    });
  };

  const checkedPeople: CanonicalPersonSummary[] = people.filter((p) => checkedIds.includes(p.id));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-stone-900">People</h1>
          <p className="mt-0.5 text-xs text-stone-500">
            Canonical people across your photos, emails, chats, and documents. Merges remember aliases permanently across future scans.
          </p>
        </div>

        {!IS_DEMO_MODE && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
              title="Scan existing extracted person tags and link any newly matched aliases"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
              Sync from Archive
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm(!showAddForm)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Add Person
            </button>
          </div>
        )}
      </div>

      <DemoReadOnlyBanner section="People directory & aliases" />

      {/* Add Person inline form */}
      {!IS_DEMO_MODE && showAddForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newPersonName.trim()) createMutation.mutate();
          }}
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-teal-200 bg-teal-50/60 p-3.5 text-xs"
        >
          <input
            type="text"
            value={newPersonName}
            onChange={(e) => setNewPersonName(e.target.value)}
            placeholder="Canonical full name (e.g. Jane Doe)"
            autoFocus
            className="min-w-[220px] flex-1 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
          />
          <select
            value={newPersonRel}
            onChange={(e) => setNewPersonRel(e.target.value)}
            className="rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs"
          >
            {RELATIONSHIPS.map((r) => (
              <option key={r.value} value={r.value}>
                Relationship: {r.label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!newPersonName.trim() || createMutation.isPending}
            className="rounded-xl bg-teal-700 px-3.5 py-1.5 font-medium text-white hover:bg-teal-800 disabled:opacity-40"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm(false)}
            className="rounded-lg p-1 text-stone-500 hover:text-stone-800"
          >
            <X className="h-4 w-4" />
          </button>
        </form>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {(mergeMutation.isError || updateMutation.isError || createMutation.isError || convertToConceptMutation.isError) && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">
          {((mergeMutation.error || updateMutation.error || createMutation.error || convertToConceptMutation.error) as Error).message}
        </div>
      )}

      {/* Tabs */}
      <div className="inline-flex flex-wrap rounded-xl border border-stone-200 bg-white p-1 text-xs font-medium shadow-2xs">
        <button
          type="button"
          onClick={() => {
            setTab('active');
            setOffset(0);
            setCheckedIds([]);
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
            tab === 'active' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
          }`}
        >
          <Users className="h-3.5 w-3.5" />
          Directory ({activeCount.toLocaleString()})
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('unreviewed');
            setOffset(0);
            setCheckedIds([]);
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
            tab === 'unreviewed' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
          }`}
          title="Unconfirmed social handles (@…) staged out of Top People until confirmed, merged, or moved to Organization/Tags"
        >
          <AtSign className="h-3.5 w-3.5" />
          Unreviewed Handles ({unreviewedCount.toLocaleString()})
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('duplicates');
            setCheckedIds([]);
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
            tab === 'duplicates' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          Possible Duplicates ({duplicates.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('ignored');
            setOffset(0);
            setCheckedIds([]);
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
            tab === 'ignored' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
          }`}
        >
          <EyeOff className="h-3.5 w-3.5" />
          Ignored ({ignoredCount.toLocaleString()})
        </button>
      </div>

      {/* TAB: POSSIBLE DUPLICATES */}
      {tab === 'duplicates' && (
        <PeopleDuplicatesTab
          duplicates={duplicates}
          isLoading={dupLoading}
          onNotice={showNotice}
        />
      )}

      {/* TAB: DIRECTORY / IGNORED */}
      {tab !== 'duplicates' && (
        <div className="space-y-4">
          {/* Bulk Action Bar (Confirm / Move to Tag / Ignore 1+ or Merge 2+) */}
          {!IS_DEMO_MODE && (tab === 'active' || tab === 'unreviewed') && checkedIds.length >= 1 && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-teal-300 bg-teal-50 px-4 py-2.5 text-xs shadow-xs">
              <span className="font-semibold text-teal-950">{checkedIds.length} selected</span>
              {tab === 'unreviewed' && (
                <button
                  type="button"
                  disabled={bulkStatusMutation.isPending}
                  onClick={() => bulkStatusMutation.mutate({ ids: checkedIds, status: 'active' })}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  Confirm Person
                </button>
              )}
              <div className="inline-flex items-center gap-1">
                <select
                  value={bulkConceptKind}
                  onChange={(e) => setBulkConceptKind(e.target.value as ConceptKind)}
                  className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs"
                  aria-label="Tag kind"
                >
                  {CONCEPT_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={convertToConceptMutation.isPending}
                  onClick={() =>
                    convertToConceptMutation.mutate({ ids: checkedIds, kind: bulkConceptKind })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                  title="Move selected non-person accounts into Tags/Vocabulary and keep them out of People"
                >
                  <Building2 className="h-3.5 w-3.5" />
                  {convertToConceptMutation.isPending ? 'Moving...' : 'Move to Tag'}
                </button>
              </div>
              <button
                type="button"
                disabled={bulkStatusMutation.isPending}
                onClick={() => bulkStatusMutation.mutate({ ids: checkedIds, status: 'ignored' })}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
              >
                <EyeOff className="h-3.5 w-3.5" />
                Ignore
              </button>
              {checkedIds.length >= 2 && (
                <>
                  <span className="text-stone-400">|</span>
                  <GitMerge className="h-4 w-4 text-teal-700" />
                  <span className="font-medium text-teal-950">Merge into:</span>
                  <select
                    value={mergeTargetId}
                    onChange={(e) => setMergeTargetId(e.target.value)}
                    className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs font-medium"
                  >
                    {checkedPeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.display_name} ({p.item_count} items){p.is_primary_user ? ' [You]' : ''}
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
                    className="rounded-lg bg-teal-700 px-3 py-1 font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {mergeMutation.isPending ? 'Merging...' : 'Merge & Remember Aliases'}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setCheckedIds([])}
                className="ml-auto text-stone-600 hover:text-stone-900"
              >
                Cancel
              </button>
            </div>
          )}

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-stone-200 bg-white p-3 text-xs shadow-2xs">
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
                placeholder="Search by name, alias, email, phone, or ICQ number..."
                className="w-full rounded-xl border border-stone-300 bg-stone-50/50 py-1.5 pl-8 pr-3 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
              />
            </div>
            {tab === 'active' && (
              <>
                <select
                  value={nameFilter}
                  onChange={(e) => {
                    setNameFilter(e.target.value as 'all' | 'named' | 'email_only' | 'handles_only');
                    setOffset(0);
                    setCheckedIds([]);
                  }}
                  className="rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                  title="Filter between Named People, Unresolved Emails, and Social Handles"
                >
                  <option value="all">Show: All Entries</option>
                  <option value="named">Show: Named People Only</option>
                  <option value="email_only">Show: Unresolved Emails Only</option>
                  <option value="handles_only">Show: Social Handles (@) Only</option>
                </select>
                <select
                  value={relFilter}
                  onChange={(e) => {
                    setRelFilter(e.target.value);
                    setOffset(0);
                  }}
                  className="rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">All Relationships</option>
                  {RELATIONSHIPS.filter((r) => r.value).map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </>
            )}
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as 'count_desc' | 'alpha_asc');
                setOffset(0);
              }}
              className="rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="count_desc">Sort: Most Items</option>
              <option value="alpha_asc">Sort: Name (A–Z)</option>
            </select>
          </div>

          {/* Master-Detail Split */}
          <div className="grid items-start gap-5 lg:grid-cols-12">
            {/* People List (bounded height with independent scroll) */}
            <div className="space-y-2 lg:col-span-5">
              <div className="max-h-[calc(100vh-280px)] overflow-y-auto rounded-2xl border border-stone-200 bg-white shadow-xs">
                {isLoading ? (
                  <div className="py-12 text-center text-xs text-stone-500">Loading people...</div>
                ) : people.length === 0 ? (
                  <div className="py-12 text-center text-xs text-stone-500">
                    {tab === 'ignored'
                      ? 'No ignored people.'
                      : tab === 'unreviewed'
                        ? 'No unreviewed social handles waiting for triage.'
                        : 'No people found. Click "Sync from Archive" or import photos, emails, or chats.'}
                  </div>
                ) : (
                  <div className="divide-y divide-stone-100">
                    {people.map((p) => {
                      const isSelected = selectedId === p.id;
                      const isChecked = checkedIds.includes(p.id);
                      const aliasPreview = p.identities
                        .map((i) => i.value)
                        .filter((v) => v.toLowerCase() !== p.display_name.toLowerCase())
                        .slice(0, 3);
                      return (
                        <div
                          key={p.id}
                          onClick={() => setSelectedId(p.id)}
                          className={`flex cursor-pointer items-start gap-2.5 px-3.5 py-3 text-xs transition-colors ${
                            isSelected ? 'bg-teal-50/80' : 'hover:bg-stone-50'
                          }`}
                        >
                          {!IS_DEMO_MODE && (tab === 'active' || tab === 'unreviewed') && (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleCheck(p.id)}
                              className="mt-0.5 rounded border-stone-300 text-teal-700"
                              aria-label={`Select ${p.display_name}`}
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate font-semibold text-stone-900">{p.display_name}</span>
                              {p.is_primary_user && (
                                <span className="rounded-full bg-teal-700 px-2 py-0.5 text-[10px] font-medium text-white">
                                  You
                                </span>
                              )}
                              {!p.is_primary_user && (p.kinship_label || p.relationship) && (
                                <span
                                  className={
                                    p.kinship_label
                                      ? 'rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-800 ring-1 ring-teal-200/70'
                                      : 'rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium capitalize text-stone-600'
                                  }
                                >
                                  {p.kinship_label || p.relationship}
                                </span>
                              )}
                            </div>
                            {aliasPreview.length > 0 && (
                              <div className="mt-0.5 truncate text-[11px] text-stone-500">
                                Aliases: {aliasPreview.join(', ')}
                                {p.identities.length > aliasPreview.length + 1 && '…'}
                              </div>
                            )}
                            <div className="mt-1 flex items-center gap-3 text-[11px] text-stone-400">
                              <span>
                                <strong className="text-stone-700">{p.item_count.toLocaleString()}</strong> items
                              </span>
                              {p.first_seen_date && (
                                <span>
                                  {p.first_seen_date.slice(0, 4)}
                                  {p.last_seen_date && p.last_seen_date.slice(0, 4) !== p.first_seen_date.slice(0, 4)
                                    ? `–${p.last_seen_date.slice(0, 4)}`
                                    : ''}
                                </span>
                              )}
                            </div>
                          </div>
                          {!IS_DEMO_MODE && tab === 'ignored' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                updateMutation.mutate({ personId: p.id, status: 'active' });
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Restore
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Pagination */}
              {total > limit && (
                <div className="flex items-center justify-between px-1 text-xs text-stone-500">
                  <span>
                    Showing {offset + 1}–{Math.min(offset + limit, total)} of {total.toLocaleString()}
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

            {/* Person Detail Inspector (sticky & independently scrollable) */}
            <div className="lg:sticky lg:top-4 lg:col-span-7">
              {!detail ? (
                <div className="flex h-64 items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white/60 p-6 text-center text-xs text-stone-500">
                  Select a person on the left to inspect their remembered aliases, edit details, split a mistaken merge, or browse their archive items.
                </div>
              ) : (
                <div className="max-h-[calc(100vh-140px)] space-y-4 overflow-y-auto rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
                  {/* Top Action Bar */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-bold text-stone-900">{detail.display_name}</h2>
                        {detail.is_primary_user && (
                          <span className="rounded-full bg-teal-700 px-2 py-0.5 text-[10px] font-medium text-white">
                            Archive Subject (You)
                          </span>
                        )}
                        {!detail.is_primary_user && detail.kinship_label && (
                          <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-medium text-teal-800 ring-1 ring-teal-200/70">
                            {detail.kinship_label}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-stone-500">
                        <span>
                          <strong className="text-stone-800">{detail.item_count.toLocaleString()}</strong> linked items
                        </span>
                        {detail.first_seen_date && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3.5 w-3.5 text-teal-700" />
                            {detail.first_seen_date.slice(0, 10)}
                            {detail.last_seen_date && detail.last_seen_date !== detail.first_seen_date
                              ? ` → ${detail.last_seen_date.slice(0, 10)}`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/chat?q=${encodeURIComponent(`Summarize my conversations, photos, and shared memories with ${detail.display_name}`)}&person_id=${encodeURIComponent(detail.id)}&from=people`,
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                        title="Ask Archive Chat about this person"
                      >
                        <Bot className="h-3.5 w-3.5 text-teal-700" />
                        Ask Chat
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            buildExplorerUrl({
                              person_id: detail.id,
                              person_name: detail.display_name,
                            }),
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        View in Explorer
                      </button>
                      {detail.kinship_label && (
                        <button
                          type="button"
                          onClick={() => navigate(`/family?person=${encodeURIComponent(detail.id)}`)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          title="Inspect this relative on your Family page"
                        >
                          <GitFork className="h-3.5 w-3.5 text-teal-700" />
                          Family
                        </button>
                      )}
                      {!IS_DEMO_MODE && !detail.is_primary_user && detail.status === 'unreviewed' && (
                        <button
                          type="button"
                          onClick={() =>
                            updateMutation.mutate({
                              personId: detail.id,
                              status: 'active',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
                          title="Confirm this handle is a real person and promote to the active directory"
                        >
                          <Check className="h-3.5 w-3.5" /> Confirm Person
                        </button>
                      )}
                      {!IS_DEMO_MODE && !detail.is_primary_user && detail.status !== 'ignored' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setAssignOpen(!assignOpen);
                              setMoveTagOpen(false);
                              setAssignSearch('');
                              setAssignTargetId('');
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-teal-300 bg-white px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-50"
                            title="Assign this email/handle as an alias of an existing person"
                          >
                            <GitMerge className="h-3.5 w-3.5" /> Assign to Person…
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextOpen = !moveTagOpen;
                              setMoveTagOpen(nextOpen);
                              setAssignOpen(false);
                              if (nextOpen) {
                                setMoveTagKind('organization');
                                setMoveTagLabel(detail.display_name.replace(/^@+/, ''));
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
                            title="Not a person? Move this handle/name to Organizations or Tags so it stays out of People"
                          >
                            <Building2 className="h-3.5 w-3.5" /> Move to Org / Tag…
                          </button>
                        </>
                      )}
                      {!IS_DEMO_MODE && !detail.is_primary_user && (
                        <button
                          type="button"
                          onClick={() =>
                            updateMutation.mutate({
                              personId: detail.id,
                              status: detail.status === 'ignored' ? 'active' : 'ignored',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-50"
                          title={
                            detail.status === 'ignored'
                              ? 'Restore person to active directory'
                              : 'Hide permanently (even on future scans)'
                          }
                        >
                          {detail.status === 'ignored' ? (
                            <>
                              <RotateCcw className="h-3.5 w-3.5" /> Restore
                            </>
                          ) : (
                            <>
                              <EyeOff className="h-3.5 w-3.5" /> Ignore
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inline Move to Organization / Tag bar */}
                  {moveTagOpen && !detail.is_primary_user && (
                    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
                      <div className="flex items-center justify-between font-medium text-amber-950">
                        <span>Move &ldquo;{detail.display_name}&rdquo; out of People into Tags / Vocabulary:</span>
                        <button
                          type="button"
                          onClick={() => setMoveTagOpen(false)}
                          className="text-stone-400 hover:text-stone-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={moveTagKind}
                          onChange={(e) => setMoveTagKind(e.target.value as ConceptKind)}
                          className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          {CONCEPT_KINDS.map((k) => (
                            <option key={k.value} value={k.value}>
                              {k.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={moveTagLabel}
                          onChange={(e) => setMoveTagLabel(e.target.value)}
                          placeholder="Canonical label (e.g. XPRIZE)"
                          className="min-w-[180px] flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs focus:border-amber-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={convertToConceptMutation.isPending}
                          onClick={() =>
                            convertToConceptMutation.mutate({
                              ids: [detail.id],
                              kind: moveTagKind,
                              label: moveTagLabel.trim() || undefined,
                            })
                          }
                          className="rounded-lg bg-amber-700 px-3 py-1.5 font-medium text-white hover:bg-amber-800 disabled:opacity-50"
                        >
                          {convertToConceptMutation.isPending ? 'Moving...' : 'Move & Remember'}
                        </button>
                      </div>
                      <p className="text-[11px] text-amber-900/80">
                        Transfers all linked items to this {moveTagKind}, remembers &ldquo;{detail.display_name}&rdquo; as an alias on future scans, and removes it from People.
                      </p>
                    </div>
                  )}

                  {/* Inline Assign to Existing Person bar */}
                  {assignOpen && !detail.is_primary_user && (
                    <div className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-xs">
                      <div className="flex items-center justify-between font-medium text-teal-950">
                        <span>Assign &ldquo;{detail.display_name}&rdquo; as an alias of:</span>
                        <button
                          type="button"
                          onClick={() => setAssignOpen(false)}
                          className="text-stone-400 hover:text-stone-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={assignSearch}
                        onChange={(e) => setAssignSearch(e.target.value)}
                        placeholder="Search named people (e.g. Mark Krynsky)..."
                        autoFocus
                        className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs focus:border-teal-600 focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={assignTargetId}
                          onChange={(e) => setAssignTargetId(e.target.value)}
                          className="min-w-[200px] flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Choose a person...</option>
                          {(assignCandidates?.people || [])
                            .filter((p) => p.id !== detail.id)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.display_name} ({p.item_count} items){p.is_primary_user ? ' [You]' : ''}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={!assignTargetId || mergeMutation.isPending}
                          onClick={() =>
                            mergeMutation.mutate({
                              sources: [detail.id],
                              target: assignTargetId,
                            })
                          }
                          className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
                        >
                          Assign & Merge
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Content Type Breakdown */}
                  {detail.content_types.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {detail.content_types.map((ct) => (
                        <span
                          key={ct.content_type}
                          className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] text-stone-700"
                        >
                          {formatContentType(ct.content_type)}: <strong>{ct.count}</strong>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Edit Person Details */}
                  <fieldset disabled={IS_DEMO_MODE} className="grid gap-3 sm:grid-cols-3 disabled:opacity-90">
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">Canonical Name</label>
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs focus:border-teal-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-stone-50"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">Relationship</label>
                      <select
                        value={editRel}
                        disabled={detail.is_primary_user || IS_DEMO_MODE}
                        onChange={(e) => setEditRel(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs disabled:opacity-60"
                      >
                        {detail.is_primary_user ? (
                          <option value="self">Self (Archive Subject)</option>
                        ) : (
                          RELATIONSHIPS.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">Birthday (optional)</label>
                      <input
                        type="date"
                        value={editBirth}
                        onChange={(e) => setEditBirth(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:bg-stone-50"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-stone-600">Notes</label>
                      <textarea
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        rows={2}
                        placeholder={IS_DEMO_MODE ? 'No notes recorded.' : 'Optional notes about this person...'}
                        className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50/50 p-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-stone-50"
                      />
                    </div>
                    {!IS_DEMO_MODE && (
                      <div className="flex justify-end sm:col-span-3">
                        <button
                          type="button"
                          disabled={!editName.trim() || updateMutation.isPending}
                          onClick={() =>
                            updateMutation.mutate({
                              personId: detail.id,
                              display_name: editName.trim(),
                              relationship: editRel,
                              birth_date: editBirth || null,
                              notes: editNotes,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
                        >
                          <Save className="h-3.5 w-3.5" />
                          Save Details
                        </button>
                      </div>
                    )}
                  </fieldset>

                  {/* Remembered Aliases & Identifiers */}
                  <div className="border-t border-stone-100 pt-4">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
                      <AtSign className="h-3.5 w-3.5 text-teal-700" />
                      Remembered Aliases & Identifiers ({detail.identities.length})
                    </div>
                    <p className="mt-0.5 text-[11px] text-stone-500">
                      Any file, photo face, email, or chat log containing these identifiers automatically resolves to {detail.display_name}.
                    </p>

                    {!IS_DEMO_MODE && (
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <select
                          value={newIdType}
                          onChange={(e) => setNewIdType(e.target.value)}
                          className="rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          {IDENTITY_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={newIdValue}
                          onChange={(e) => setNewIdValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && newIdValue.trim()) {
                              e.preventDefault();
                              addIdentityMutation.mutate();
                            }
                          }}
                          placeholder="Add alias, email, ICQ #, or handle..."
                          className="min-w-[180px] flex-1 rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={!newIdValue.trim() || addIdentityMutation.isPending}
                          onClick={() => addIdentityMutation.mutate()}
                          className="inline-flex items-center gap-1 rounded-xl border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100 disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add
                        </button>
                      </div>
                    )}

                    <div className="mt-2.5 divide-y divide-stone-100 rounded-xl border border-stone-200">
                      {detail.identities.map((ident) => (
                        <div
                          key={ident.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="shrink-0 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                              {IDENTITY_LABELS[ident.identifier_type] || ident.identifier_type}
                            </span>
                            <span className="truncate font-medium text-stone-800">{ident.value}</span>
                            <span
                              className={`shrink-0 text-[11px] ${
                                (ident.item_count || 0) > 0 ? 'text-stone-500' : 'text-stone-400'
                              }`}
                            >
                              ({(ident.item_count || 0).toLocaleString()} items)
                            </span>
                          </div>
                          {!IS_DEMO_MODE && (
                            <div className="flex shrink-0 items-center gap-1">
                              {detail.identities.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        `Split "${ident.value}" out into its own separate person record?`,
                                      )
                                    ) {
                                      splitIdentityMutation.mutate({
                                        identityId: ident.id,
                                        label: ident.value,
                                      });
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600 hover:bg-stone-100"
                                  title="Split this alias back into a separate person"
                                >
                                  <Split className="h-3 w-3" /> Split
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => removeIdentityMutation.mutate(ident.id)}
                                className="rounded p-1 text-stone-400 hover:text-rose-600"
                                title="Remove alias rule"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Recent Linked Items */}
                  {detail.recent_items.length > 0 && (
                    <div className="border-t border-stone-100 pt-4">
                      <div className="mb-2 text-xs font-semibold text-stone-900">
                        Recent Linked Items ({detail.recent_items.length})
                      </div>
                      <div className="max-h-64 divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200">
                        {detail.recent_items.map((it) => (
                          <button
                            key={it.id}
                            type="button"
                            onClick={() => setInspectItemId(it.id)}
                            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-stone-50"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-stone-900">{it.title}</div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                                <DomainBadge domain={it.domain} />
                                <span>{formatContentType(it.content_type)}</span>
                                {it.raw_label.toLowerCase() !== detail.display_name.toLowerCase() && (
                                  <span className="text-stone-400">as &ldquo;{it.raw_label}&rdquo;</span>
                                )}
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] text-stone-400">
                              {it.primary_date ? it.primary_date.slice(0, 10) : '—'}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={facets?.canonical_domains || []}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </div>
  );
}
