import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Ban,
  Calendar,
  ExternalLink,
  Eye,
  EyeOff,
  GitMerge,
  UserPlus,
  X,
} from 'lucide-react';
import {
  api,
  buildExplorerUrl,
  IS_DEMO_MODE,
  type CanonicalPersonDetail,
  type PersonDuplicateSuggestion,
} from '../api/client';
import { DomainBadge } from './Badges';
import { ItemInspectorDrawer } from './ItemInspectorDrawer';
import { formatContentType } from '../lib/labels';

interface Props {
  duplicates: PersonDuplicateSuggestion[];
  isLoading: boolean;
  onNotice: (msg: string) => void;
}

export function PeopleDuplicatesTab({ duplicates, isLoading, onNotice }: Props) {
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [selectedPairKey, setSelectedPairKey] = useState<string | null>(null);
  const [swappedKeys, setSwappedKeys] = useState<Record<string, boolean>>({});
  const [customMergeKey, setCustomMergeKey] = useState<string | null>(null);
  const [customMode, setCustomMode] = useState<'new' | 'existing'>('new');
  const [newCanonicalName, setNewCanonicalName] = useState('');
  const [existingSearch, setExistingSearch] = useState('');
  const [existingTargetId, setExistingTargetId] = useState('');
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  const activePair =
    duplicates.find((d) => `${d.source_person.id}::${d.target_person.id}` === selectedPairKey) ||
    null;

  const activeIsSwapped = selectedPairKey ? Boolean(swappedKeys[selectedPairKey]) : false;
  const previewLeftId = activePair
    ? activeIsSwapped
      ? activePair.target_person.id
      : activePair.source_person.id
    : null;
  const previewRightId = activePair
    ? activeIsSwapped
      ? activePair.source_person.id
      : activePair.target_person.id
    : null;

  const { data: leftDetail } = useQuery({
    queryKey: ['person-detail', previewLeftId],
    queryFn: () => api.getPersonDetail(previewLeftId!),
    enabled: Boolean(previewLeftId),
  });

  const { data: rightDetail } = useQuery({
    queryKey: ['person-detail', previewRightId],
    queryFn: () => api.getPersonDetail(previewRightId!),
    enabled: Boolean(previewRightId),
  });

  const { data: existingCandidates } = useQuery({
    queryKey: ['people-merge-search', existingSearch],
    queryFn: () =>
      api.getPeopleDirectory({
        q: existingSearch || undefined,
        status: 'active',
        sort: 'alpha_asc',
        limit: 30,
      }),
    enabled: Boolean(customMergeKey && customMode === 'existing'),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['people-directory'] });
    qc.invalidateQueries({ queryKey: ['people-duplicates'] });
    qc.invalidateQueries({ queryKey: ['analytics-overview'] });
    qc.invalidateQueries({ queryKey: ['analytics-mentions'] });
    qc.invalidateQueries({ queryKey: ['items-facets'] });
    if (previewLeftId) qc.invalidateQueries({ queryKey: ['person-detail', previewLeftId] });
    if (previewRightId) qc.invalidateQueries({ queryKey: ['person-detail', previewRightId] });
  };

  const mergeMutation = useMutation({
    mutationFn: ({
      sources,
      target,
      newName,
    }: {
      sources: string[];
      target?: string | null;
      newName?: string | null;
    }) => api.mergePeople(sources, target, newName),
    onSuccess: (res) => {
      setCustomMergeKey(null);
      setNewCanonicalName('');
      setExistingTargetId('');
      setSelectedPairKey(null);
      invalidate();
      onNotice(
        `Merged ${res.merged_count} record(s) into "${res.target_person.display_name}" (${res.identities_moved} aliases remembered).`,
      );
    },
  });

  const dismissMutation = useMutation({
    mutationFn: ({ a, b }: { a: string; b: string }) => api.dismissDuplicatePair(a, b),
    onSuccess: () => {
      setSelectedPairKey(null);
      invalidate();
      onNotice('Marked as not a duplicate — this pair will not be suggested again.');
    },
  });

  const ignoreMutation = useMutation({
    mutationFn: (personIds: string[]) => api.bulkPersonStatus(personIds, 'ignored'),
    onSuccess: (res) => {
      setSelectedPairKey(null);
      invalidate();
      onNotice(`Ignored ${res.updated} record(s) permanently (reversible in the Ignored tab).`);
    },
  });

  const renderPreviewCard = (person: CanonicalPersonDetail | undefined, roleLabel: string) => {
    if (!person) {
      return (
        <div className="rounded-xl border border-stone-200 bg-stone-50/50 p-3 text-xs text-stone-400">
          Loading {roleLabel}...
        </div>
      );
    }
    return (
      <div className="space-y-2.5 rounded-xl border border-stone-200 bg-white p-3.5 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-400">
              {roleLabel}
            </div>
            <div className="truncate text-sm font-bold text-stone-900">{person.display_name}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
              <span>
                <strong className="text-stone-800">{person.item_count.toLocaleString()}</strong> items
              </span>
              {person.first_seen_date && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3 w-3 text-teal-700" />
                  {person.first_seen_date.slice(0, 10)}
                  {person.last_seen_date && person.last_seen_date !== person.first_seen_date
                    ? ` → ${person.last_seen_date.slice(0, 10)}`
                    : ''}
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() =>
                navigate(buildExplorerUrl({ person_id: person.id, person_name: person.display_name }))
              }
              className="rounded-lg border border-stone-200 px-2 py-1 text-[11px] text-teal-800 hover:bg-teal-50"
              title="Open all items in Explorer"
            >
              <ExternalLink className="h-3 w-3" />
            </button>
            {!IS_DEMO_MODE && !person.is_primary_user && (
              <button
                type="button"
                disabled={ignoreMutation.isPending}
                onClick={() => ignoreMutation.mutate([person.id])}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-100"
                title={`Ignore "${person.display_name}" forever`}
              >
                <EyeOff className="h-3 w-3" /> Ignore
              </button>
            )}
          </div>
        </div>

        {/* Content types */}
        {person.content_types.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {person.content_types.map((ct) => (
              <span
                key={ct.content_type}
                className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-700"
              >
                {formatContentType(ct.content_type)}: <strong>{ct.count}</strong>
              </span>
            ))}
          </div>
        )}

        {/* Known aliases */}
        {person.identities.length > 0 && (
          <div className="flex flex-wrap gap-1 text-[10px]">
            {person.identities.slice(0, 6).map((i) => (
              <span
                key={i.id}
                className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 text-stone-600"
              >
                {i.value}
              </span>
            ))}
          </div>
        )}

        {/* Recent items (click to inspect!) */}
        {person.recent_items.length > 0 ? (
          <div className="max-h-44 divide-y divide-stone-100 overflow-y-auto rounded-lg border border-stone-200">
            {person.recent_items.slice(0, 8).map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => setInspectItemId(it.id)}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] hover:bg-teal-50/60"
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
        ) : (
          <div className="text-[11px] text-stone-400">No linked items.</div>
        )}
      </div>
    );
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Left: Suggested Pairs List */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-7">
        <div className="mb-3">
          <h2 className="text-sm font-semibold text-stone-900">Suggested Duplicate Merges (Zero-AI)</h2>
          <p className="mt-0.5 text-xs text-stone-500">
            Click any pair to inspect its items before deciding. Merge as-is, merge both into a new or existing person, dismiss if they&apos;re different people, or ignore automated junk forever.
          </p>
        </div>

        {(mergeMutation.isError || dismissMutation.isError || ignoreMutation.isError) && (
          <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {((mergeMutation.error || dismissMutation.error || ignoreMutation.error) as Error).message}
          </div>
        )}

        {isLoading ? (
          <div className="py-10 text-center text-xs text-stone-500">Scanning for likely duplicates...</div>
        ) : duplicates.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-200 py-10 text-center text-xs text-stone-500">
            No obvious duplicate people detected right now.
          </div>
        ) : (
          <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
            {duplicates.map((dup) => {
              const pairKey = `${dup.source_person.id}::${dup.target_person.id}`;
              const isSelected = selectedPairKey === pairKey;
              const isSwapped = Boolean(swappedKeys[pairKey]);
              const fromPerson = isSwapped ? dup.target_person : dup.source_person;
              const intoPerson = isSwapped ? dup.source_person : dup.target_person;
              const isCustomOpen = customMergeKey === pairKey;
              const eitherIsPrimary = dup.target_person.is_primary_user;

              return (
                <div
                  key={pairKey}
                  className={`space-y-2.5 px-4 py-3 text-xs transition-colors ${
                    isSelected ? 'bg-teal-50/70' : 'hover:bg-stone-50/70'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedPairKey(pairKey)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-stone-800 underline decoration-stone-300 underline-offset-2 hover:text-teal-800">
                          {fromPerson.display_name}
                        </span>
                        <span className="text-stone-400">({fromPerson.item_count} items)</span>
                        <span className="text-stone-400">→</span>
                        <span className="font-semibold text-teal-900 underline decoration-teal-300 underline-offset-2 hover:text-teal-700">
                          {intoPerson.display_name}
                        </span>
                        <span className="text-stone-500">({intoPerson.item_count} items)</span>
                        {'is_primary_user' in intoPerson && Boolean(intoPerson.is_primary_user) && (
                          <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-semibold text-teal-900">
                            You
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-stone-500">{dup.reason}</div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedPairKey(pairKey)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                        isSelected
                          ? 'border-teal-400 bg-teal-700 text-white'
                          : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
                      }`}
                    >
                      <Eye className="h-3 w-3" /> Preview
                    </button>
                  </div>

                  {/* Action Buttons */}
                  {!IS_DEMO_MODE && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={mergeMutation.isPending}
                      onClick={() =>
                        mergeMutation.mutate({
                          sources: [fromPerson.id],
                          target: intoPerson.id,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      <GitMerge className="h-3 w-3" />
                      Merge into {intoPerson.display_name}
                    </button>

                    {!eitherIsPrimary && (
                      <button
                        type="button"
                        onClick={() =>
                          setSwappedKeys((prev) => ({ ...prev, [pairKey]: !prev[pairKey] }))
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-100"
                        title="Swap merge direction"
                      >
                        <ArrowLeftRight className="h-3 w-3" /> Swap
                      </button>
                    )}

                    {!eitherIsPrimary && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isCustomOpen) {
                            setCustomMergeKey(null);
                          } else {
                            setCustomMergeKey(pairKey);
                            setCustomMode('new');
                            setNewCanonicalName('');
                            setExistingTargetId('');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
                        title="Merge both into a different name (e.g. Mike Malloy) or an existing person"
                      >
                        <UserPlus className="h-3 w-3" /> Merge into…
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={dismissMutation.isPending}
                      onClick={() =>
                        dismissMutation.mutate({
                          a: dup.source_person.id,
                          b: dup.target_person.id,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-100"
                      title="Keep both separate and never suggest this pair again"
                    >
                      <Ban className="h-3 w-3" /> Not a Duplicate
                    </button>

                    {!eitherIsPrimary && (
                      <button
                        type="button"
                        disabled={ignoreMutation.isPending}
                        onClick={() =>
                          ignoreMutation.mutate([dup.source_person.id, dup.target_person.id])
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                        title="Ignore both records permanently (e.g. automated senders or mailing lists)"
                      >
                        <EyeOff className="h-3 w-3" /> Ignore Both
                      </button>
                    )}
                  </div>
                  )}

                  {/* Inline "Merge into new or existing person" form */}
                  {!IS_DEMO_MODE && isCustomOpen && (
                    <div className="space-y-2 rounded-xl border border-teal-200 bg-white p-3">
                      <div className="flex items-center justify-between">
                        <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-medium">
                          <button
                            type="button"
                            onClick={() => setCustomMode('new')}
                            className={`rounded-md px-2.5 py-1 ${
                              customMode === 'new' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600'
                            }`}
                          >
                            New Person Name
                          </button>
                          <button
                            type="button"
                            onClick={() => setCustomMode('existing')}
                            className={`rounded-md px-2.5 py-1 ${
                              customMode === 'existing' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600'
                            }`}
                          >
                            Existing Person
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCustomMergeKey(null)}
                          className="text-stone-400 hover:text-stone-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {customMode === 'new' ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (newCanonicalName.trim()) {
                              mergeMutation.mutate({
                                sources: [dup.source_person.id, dup.target_person.id],
                                target: null,
                                newName: newCanonicalName.trim(),
                              });
                            }
                          }}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <input
                            type="text"
                            value={newCanonicalName}
                            onChange={(e) => setNewCanonicalName(e.target.value)}
                            placeholder="Enter canonical name (e.g. Mike Malloy)..."
                            autoFocus
                            className="min-w-[200px] flex-1 rounded-lg border border-teal-400 px-2.5 py-1.5 text-xs focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={!newCanonicalName.trim() || mergeMutation.isPending}
                            className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
                          >
                            Create & Merge Both
                          </button>
                        </form>
                      ) : (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={existingSearch}
                            onChange={(e) => setExistingSearch(e.target.value)}
                            placeholder="Filter existing people..."
                            className="w-full rounded-lg border border-stone-300 px-2.5 py-1 text-xs focus:border-teal-600 focus:outline-none"
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={existingTargetId}
                              onChange={(e) => setExistingTargetId(e.target.value)}
                              className="min-w-[200px] flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="">Select existing person...</option>
                              {(existingCandidates?.people || [])
                                .filter(
                                  (p) =>
                                    p.id !== dup.source_person.id && p.id !== dup.target_person.id,
                                )
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.display_name} ({p.item_count} items)
                                  </option>
                                ))}
                            </select>
                            <button
                              type="button"
                              disabled={!existingTargetId || mergeMutation.isPending}
                              onClick={() =>
                                mergeMutation.mutate({
                                  sources: [dup.source_person.id, dup.target_person.id],
                                  target: existingTargetId,
                                })
                              }
                              className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
                            >
                              Merge Both Into Selected
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Right: Side-by-Side Preview Panel */}
      <aside className="space-y-3 lg:col-span-5">
        {!activePair ? (
          <div className="flex h-64 items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white/60 p-6 text-center text-xs text-stone-500">
            Click any suggested pair (or its Preview button) to inspect both records&apos; emails, chats, and photos before merging or ignoring.
          </div>
        ) : (
          <div className="space-y-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-stone-800">Side-by-Side Evidence Preview</div>
              <button
                type="button"
                onClick={() => setSelectedPairKey(null)}
                className="rounded p-1 text-stone-400 hover:bg-stone-200 hover:text-stone-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {renderPreviewCard(leftDetail, 'Source Record')}
            {renderPreviewCard(rightDetail, 'Target Record')}
          </div>
        )}
      </aside>

      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={[]}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </div>
  );
}
