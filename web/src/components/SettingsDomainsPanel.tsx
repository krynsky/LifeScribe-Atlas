import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  CheckCircle2,
  Layers,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api, type LifeDomainNode } from '../api/client';
import { IS_DEMO_MODE } from '../lib/mediaUrls';

export function SettingsDomainsPanel() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['taxonomy-domains'],
    queryFn: api.getDomainsTree,
  });

  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [deletingNode, setDeletingNode] = useState<LifeDomainNode | null>(null);
  const [reassignTo, setReassignTo] = useState('Unclassified');
  const [notice, setNotice] = useState<string | null>(null);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['taxonomy-domains'] });
    qc.invalidateQueries({ queryKey: ['settings'] });
    qc.invalidateQueries({ queryKey: ['items-facets'] });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      api.createDomainNode({
        name: newName.trim(),
        parent_id: null,
      }),
    onSuccess: () => {
      const added = newName.trim();
      setNewName('');
      invalidate();
      showNotice(`Added Life Domain "${added}".`);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api.updateDomainNode(id, { name }),
    onSuccess: (res) => {
      setEditingId(null);
      invalidate();
      if (res.items_updated && res.items_updated > 0) {
        showNotice(`Renamed Life Domain (${res.items_updated.toLocaleString()} items updated).`);
      } else {
        showNotice('Life Domain renamed.');
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, target }: { id: string; target: string }) => api.deleteDomainNode(id, target),
    onSuccess: (res) => {
      setDeletingNode(null);
      invalidate();
      showNotice(
        res.items_moved && res.items_moved > 0
          ? `Deleted domain and moved ${res.items_moved.toLocaleString()} item(s) to "${res.reassigned_to}".`
          : 'Life Domain deleted.',
      );
    },
  });

  const adoptPillarsMutation = useMutation({
    mutationFn: api.adoptLifePillars,
    onSuccess: () => {
      invalidate();
      showNotice('Added any missing Life Pillars domains (your existing domains and items were kept intact).');
    },
  });

  const flat = data?.flat || [];

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Layers className="h-4 w-4 text-teal-700" />
            Life Domains ({flat.length})
          </div>
          <p className="mt-0.5 text-xs text-stone-500">
            High-level life pillars for broad filtering and dashboards. Use Content Types for formats (Email, Photo, Chat) and Tags for specific topics.
          </p>
        </div>

        {!IS_DEMO_MODE && (
          <button
            type="button"
            onClick={() => adoptPillarsMutation.mutate()}
            disabled={adoptPillarsMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-xl border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100 disabled:opacity-50"
            title="Adds any missing Life Pillars preset domains without removing your existing domains"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Add Life Pillars Preset
          </button>
        )}
      </div>

      {/* Add new Life Domain */}
      {!IS_DEMO_MODE && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim()) createMutation.mutate();
          }}
          className="mt-4 flex flex-wrap gap-2"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Add a Life Domain (e.g. Home, Legal, Education)..."
            className="min-w-[240px] flex-1 rounded-xl border border-stone-300 bg-stone-50/50 px-3 py-1.5 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newName.trim() || createMutation.isPending}
            className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" /> Add Domain
          </button>
        </form>
      )}

      {notice && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {(createMutation.isError || updateMutation.isError || deleteMutation.isError) && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {((createMutation.error || updateMutation.error || deleteMutation.error) as Error).message}
        </div>
      )}

      {/* Safe Delete Confirmation Bar */}
      {deletingNode && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <span>
            Delete <strong>{deletingNode.name}</strong> ({deletingNode.item_count.toLocaleString()} items)? Move its items to:
          </span>
          <select
            value={reassignTo}
            onChange={(e) => setReassignTo(e.target.value)}
            className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs"
          >
            {flat
              .filter((d) => d.id !== deletingNode.id)
              .map((d) => (
                <option key={d.id} value={d.name}>
                  {d.name}
                </option>
              ))}
          </select>
          <button
            type="button"
            disabled={deleteMutation.isPending}
            onClick={() => deleteMutation.mutate({ id: deletingNode.id, target: reassignTo })}
            className="rounded-lg bg-rose-700 px-3 py-1 font-medium text-white hover:bg-rose-800 disabled:opacity-50"
          >
            Confirm Delete
          </button>
          <button
            type="button"
            onClick={() => setDeletingNode(null)}
            className="ml-auto text-stone-600 hover:text-stone-900"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Flat Life Domains List */}
      <div className="mt-4 divide-y divide-stone-100 rounded-xl border border-stone-200">
        {isLoading ? (
          <div className="py-10 text-center text-xs text-stone-500">Loading Life Domains...</div>
        ) : (
          flat.map((node) => {
            const isEditing = editingId === node.id;
            return (
              <div
                key={node.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs hover:bg-stone-50/70"
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (editName.trim() && editName.trim() !== node.name) {
                        updateMutation.mutate({ id: node.id, name: editName.trim() });
                      } else {
                        setEditingId(null);
                      }
                    }}
                    className="flex flex-1 items-center gap-2"
                  >
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      autoFocus
                      className="w-60 rounded-lg border border-teal-400 bg-white px-2.5 py-1 text-xs focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={updateMutation.isPending}
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-800"
                    >
                      <Check className="h-3.5 w-3.5" /> Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-lg p-1 text-stone-500 hover:bg-stone-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="font-semibold text-stone-900">{node.name}</span>
                      {node.is_system && (
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-500">
                          Built-in Fallback
                        </span>
                      )}
                      <span className="text-[11px] text-stone-400">
                        {node.item_count.toLocaleString()} items
                      </span>
                    </div>

                    {!node.is_system && !IS_DEMO_MODE && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(node.id);
                            setEditName(node.name);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-100"
                          title="Rename domain (propagates to items, sources, and rules)"
                        >
                          <Pencil className="h-3 w-3" /> Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeletingNode(node);
                            setReassignTo('Unclassified');
                          }}
                          className="rounded-lg border border-stone-200 bg-white p-1 text-stone-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                          title="Delete domain (re-homes existing items safely)"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
