import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  FolderSync,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';
import { api, formatBytes, type FolderPreview, type SourceRecord, type WordPressMigrationPreview } from '../api/client';
import { DomainBadge } from '../components/Badges';
import { DemoReadOnlyBanner } from '../components/DemoReadOnlyBanner';
import { LocalBrowserModal } from '../components/LocalBrowserModal';
import { formatContentTypePlural } from '../lib/labels';
import { IS_DEMO_MODE } from '../lib/mediaUrls';

const EXTRACTION_STATUS_ORDER = ['ready', 'partial', 'metadata_only', 'unsupported', 'failed'] as const;

const EXTRACTION_STATUS_PILL_CLASSES: Record<string, string> = {
  ready: 'border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100',
  partial: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100',
  metadata_only: 'border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100',
  unsupported: 'border-stone-200 bg-stone-100 text-stone-700 hover:bg-stone-200',
  failed: 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100',
};

export function SourcesPage() {
  const qc = useQueryClient();
  const [rootPath, setRootPath] = useState('');
  const [browserOpen, setBrowserOpen] = useState(false);
  const [preview, setPreview] = useState<FolderPreview | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [defaultDomain, setDefaultDomain] = useState('');
  const [defaultTags, setDefaultTags] = useState('');
  const [folderMap, setFolderMap] = useState<Record<string, string>>({});
  const [watchEnabled, setWatchEnabled] = useState(true);
  const [includeDrafts, setIncludeDrafts] = useState(true);
  const [wpMigrationPreview, setWpMigrationPreview] = useState<WordPressMigrationPreview | null>(null);
  const [deletePolicy, setDeletePolicy] = useState<'auto_delete' | 'keep_missing'>('auto_delete');
  const [tagImportPolicy, setTagImportPolicy] = useState<'auto_clean' | 'stage_review' | 'known_only' | 'ignore_all'>('auto_clean');
  const [editingSource, setEditingSource] = useState<SourceRecord | null>(null);
  const [editMap, setEditMap] = useState<Record<string, string>>({});
  const [editDefaultDomain, setEditDefaultDomain] = useState('');
  const [editWatchEnabled, setEditWatchEnabled] = useState(true);
  const [editDeletePolicy, setEditDeletePolicy] = useState<'auto_delete' | 'keep_missing'>('auto_delete');
  const [editTagImportPolicy, setEditTagImportPolicy] = useState<'auto_clean' | 'stage_review' | 'known_only' | 'ignore_all'>('auto_clean');
  const [formatsOpen, setFormatsOpen] = useState(false);

  const { data: sources = [] } = useQuery({
    queryKey: ['sources'],
    queryFn: api.listSources,
  });

  const { data: watcherStatus } = useQuery({
    queryKey: ['watcher-status'],
    queryFn: api.getWatcherStatus,
    refetchInterval: 8000,
  });

  const { data: jobs = [] } = useQuery({
    queryKey: ['jobs'],
    queryFn: () => api.listJobs(25),
    refetchInterval: (q) => {
      const list = q.state.data || [];
      return list.some((j) => j.status === 'queued' || j.status === 'running') ? 1500 : 6000;
    },
  });

  // Automatically refresh source counts and explorer totals as soon as a scan job finishes.
  const prevCompletedKey = useRef<string | null>(null);
  useEffect(() => {
    const completedKey = jobs
      .filter((j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled')
      .map((j) => `${j.id}:${j.updated_at}`)
      .join('|');
    if (prevCompletedKey.current !== null && completedKey !== prevCompletedKey.current) {
      qc.invalidateQueries({ queryKey: ['sources'] });
      qc.invalidateQueries({ queryKey: ['watcher-status'] });
      qc.invalidateQueries({ queryKey: ['system-status'] });
      qc.invalidateQueries({ queryKey: ['items-search'] });
      qc.invalidateQueries({ queryKey: ['items-facets'] });
    }
    prevCompletedKey.current = completedKey;
  }, [jobs, qc]);

  const { data: status } = useQuery({
    queryKey: ['system-status'],
    queryFn: api.getSystemStatus,
  });
  const canonicalDomains = [
    ...(status?.taxonomy.domains || [
      'Career',
      'Communication',
      'Creative & Publishing',
      'Events',
      'Finance',
      'Genealogy',
      'Health',
      'Hobbies & Sports',
      'Knowledge',
      'Personal & Family',
      'Social Media',
      'Travel & Places',
      'Unclassified',
    ]),
  ].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

  const previewMutation = useMutation({
    mutationFn: (path: string) => api.previewFolder(path),
    onSuccess: (data) => {
      setPreview(data);
      setSourceName(data.suggested_name);
      setDefaultDomain(data.default_domain || '');
      const initialMap: Record<string, string> = {};
      (data.subfolders || []).forEach((sf) => {
        if (sf.proposed_domain && sf.proposed_domain !== 'Unclassified') {
          initialMap[sf.folder] = sf.proposed_domain;
        }
      });
      setFolderMap(initialMap);
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createSource({
        name: sourceName.trim() || preview?.suggested_name || 'Archive Folder',
        root_path: preview?.root_path || rootPath.trim(),
        default_domain: defaultDomain || null,
        folder_domain_map: folderMap,
        default_tags: defaultTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        auto_scan: true,
        watch_enabled: watchEnabled,
        delete_policy: deletePolicy,
        tag_import_policy: tagImportPolicy,
        include_drafts: includeDrafts,
      }),
    onSuccess: () => {
      setPreview(null);
      setWpMigrationPreview(null);
      setIncludeDrafts(true);
      setRootPath('');
      setSourceName('');
      setDefaultDomain('');
      setDefaultTags('');
      setFolderMap({});
      setWatchEnabled(true);
      setDeletePolicy('auto_delete');
      setTagImportPolicy('auto_clean');
      qc.invalidateQueries({ queryKey: ['sources'] });
      qc.invalidateQueries({ queryKey: ['watcher-status'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      qc.invalidateQueries({ queryKey: ['system-status'] });
    },
  });

  const scanMutation = useMutation({
    mutationFn: (sourceId: string) => api.scanSource(sourceId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  const wpMigrationPreviewMutation = useMutation({
    mutationFn: (legacySourceId: string) =>
      api.previewWordPressMigration({
        archive_root_path: preview?.root_path || rootPath.trim(),
        legacy_source_id: legacySourceId,
      }),
    onSuccess: (data) => {
      setWpMigrationPreview(data);
    },
  });

  const wpMigrationExecuteMutation = useMutation({
    mutationFn: (legacySourceId: string) =>
      api.executeWordPressMigration({
        archive_root_path: preview?.root_path || rootPath.trim(),
        legacy_source_id: legacySourceId,
        new_source_name: sourceName.trim() || preview?.wordpress_archive?.site_name || preview?.suggested_name,
        retire_legacy_source: true,
        include_drafts: includeDrafts,
      }),
    onSuccess: () => {
      setPreview(null);
      setWpMigrationPreview(null);
      setRootPath('');
      setSourceName('');
      qc.invalidateQueries({ queryKey: ['sources'] });
      qc.invalidateQueries({ queryKey: ['watcher-status'] });
      qc.invalidateQueries({ queryKey: ['system-status'] });
      qc.invalidateQueries({ queryKey: ['items-search'] });
      qc.invalidateQueries({ queryKey: ['items-facets'] });
    },
  });

  const updateSourceMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Partial<SourceRecord> }) => api.updateSource(id, payload),
    onSuccess: () => {
      setEditingSource(null);
      qc.invalidateQueries({ queryKey: ['sources'] });
      qc.invalidateQueries({ queryKey: ['watcher-status'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteSource(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sources'] });
      qc.invalidateQueries({ queryKey: ['watcher-status'] });
      qc.invalidateQueries({ queryKey: ['items-search'] });
      qc.invalidateQueries({ queryKey: ['items-facets'] });
      qc.invalidateQueries({ queryKey: ['system-status'] });
    },
  });

  const cancelJobMutation = useMutation({
    mutationFn: (jobId: string) => api.cancelJob(jobId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['jobs'] }),
  });

  const uploadMutation = useMutation({
    mutationFn: (files: FileList) => api.uploadFiles(files),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sources'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-stone-900">Sources & Reference-in-Place Indexing</h1>
        <p className="mt-1 text-sm text-stone-600">
          Pick local folders or individual files without copying originals. Preview subfolder structures to configure automatic Folder-to-Domain mapping before scanning.
        </p>
      </div>

      <DemoReadOnlyBanner message="Interactive Web Demo — browse Alicia Smith's configured archive sources, supported data formats, and scan history below. Adding, uploading, editing, or rescanning local folders is disabled." />

      {/* Add & Preview Folder or File Card */}
      {!IS_DEMO_MODE && (
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <FolderPlus className="h-4 w-4 text-teal-700" />
          Add Reference-in-Place Folder or File
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (rootPath.trim()) previewMutation.mutate(rootPath.trim());
          }}
          className="mt-3 flex flex-col gap-2 sm:flex-row"
        >
          <button
            type="button"
            onClick={() => setBrowserOpen(true)}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-teal-300 bg-teal-50/70 px-3.5 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100"
          >
            <FolderOpen className="h-4 w-4" />
            Browse…
          </button>
          <input
            type="text"
            value={rootPath}
            onChange={(e) => setRootPath(e.target.value)}
            placeholder="Click Browse… to pick a folder or file, or paste a path (e.g. D:\My Data\Vault)"
            className="flex-1 rounded-xl border border-stone-300 bg-stone-50/50 px-3.5 py-2 font-mono text-xs text-stone-900 focus:border-teal-600 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={previewMutation.isPending || !rootPath.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {previewMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Preview
          </button>
        </form>

        {previewMutation.isError && (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {(previewMutation.error as Error).message}
          </div>
        )}

        {/* Interactive Folder-to-Domain Mapper Preview */}
        {preview && (
          <div className="mt-5 space-y-4 rounded-xl border border-teal-200 bg-teal-50/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-200/70 pb-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-teal-950">
                  <span>Preview: {preview.root_path}</span>
                  <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-medium text-teal-900">
                    {preview.is_file ? 'Single File' : 'Folder'}
                  </span>
                </div>
                <div className="text-xs text-teal-800">
                  {preview.is_file ? (
                    <>1 file ({formatBytes(preview.total_bytes)}) · indexed in place without copying</>
                  ) : (
                    <>
                      {preview.total_files.toLocaleString()} files ({formatBytes(preview.total_bytes)}) ·{' '}
                      {preview.subfolders.length} top-level folders
                      {preview.truncated && ' (preview capped at 50k files)'}
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {preview.extensions.slice(0, 8).map((e) => (
                  <span key={e.ext} className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] text-stone-700 ring-1 ring-stone-200">
                    {e.ext} ({e.count})
                  </span>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-700">Source Name</label>
                <input
                  type="text"
                  value={sourceName}
                  onChange={(e) => setSourceName(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-700">Default Domain (fallback)</label>
                <select
                  value={defaultDomain}
                  onChange={(e) => setDefaultDomain(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
                >
                  <option value="">Auto / Unclassified</option>
                  {canonicalDomains.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-700">Default Tags (comma-separated)</label>
                <input
                  type="text"
                  value={defaultTags}
                  onChange={(e) => setDefaultTags(e.target.value)}
                  placeholder="e.g. vault, archive"
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex items-center justify-between rounded-lg border border-stone-200 bg-white px-3 py-2 text-xs">
                <span className="font-medium text-stone-700">Auto-watch for file edits, moves &amp; deletes</span>
                <input
                  type="checkbox"
                  checked={watchEnabled}
                  onChange={(e) => setWatchEnabled(e.target.checked)}
                />
              </label>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-white px-3 py-2 text-xs">
                <span className="font-medium text-stone-700">When disk files are deleted</span>
                <select
                  value={deletePolicy}
                  onChange={(e) => setDeletePolicy(e.target.value as 'auto_delete' | 'keep_missing')}
                  className="rounded-md border border-stone-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="auto_delete">Auto-delete imported data</option>
                  <option value="keep_missing">Keep as Missing</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-white px-3 py-2 text-xs">
                <span className="font-medium text-stone-700">Incoming tags</span>
                <select
                  value={tagImportPolicy}
                  onChange={(e) =>
                    setTagImportPolicy(
                      e.target.value as 'auto_clean' | 'stage_review' | 'known_only' | 'ignore_all',
                    )
                  }
                  className="rounded-md border border-stone-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="auto_clean">Import & Auto-Clean (default)</option>
                  <option value="stage_review">Hold in Inbox for review</option>
                  <option value="known_only">Match my vocabulary only</option>
                  <option value="ignore_all">Skip external tags</option>
                </select>
              </div>
            </div>

            {preview.wordpress_archive && (
              <div
                className={`rounded-xl border p-4 text-xs ${
                  preview.wordpress_archive.valid
                    ? 'border-teal-200 bg-teal-50/70 text-teal-950'
                    : 'border-rose-200 bg-rose-50 text-rose-900'
                }`}
              >
                {preview.wordpress_archive.valid ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-teal-950">
                          WordPress Markdown Archive Detected — {preview.wordpress_archive.site_name}
                        </div>
                        <div className="text-[11px] text-teal-800">
                          {preview.wordpress_archive.site} · Format: <span className="font-mono">{preview.wordpress_archive.format}</span> v{preview.wordpress_archive.version}
                          {preview.wordpress_archive.min_year && preview.wordpress_archive.max_year
                            ? ` · ${preview.wordpress_archive.min_year}–${preview.wordpress_archive.max_year}`
                            : ''}
                        </div>
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-800">
                        <input
                          type="checkbox"
                          checked={includeDrafts}
                          onChange={(e) => setIncludeDrafts(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-stone-300 text-teal-700"
                        />
                        Include drafts &amp; private posts
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                      <div className="rounded-lg bg-white/80 px-2.5 py-1.5">
                        <div className="text-[10px] text-stone-500">Published</div>
                        <div className="font-mono text-sm font-semibold text-stone-900">
                          {(preview.wordpress_archive.published_count ?? 0).toLocaleString()}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white/80 px-2.5 py-1.5">
                        <div className="text-[10px] text-stone-500">Drafts / Private</div>
                        <div className="font-mono text-sm font-semibold text-stone-900">
                          {((preview.wordpress_archive.draft_count ?? 0) + (preview.wordpress_archive.private_count ?? 0)).toLocaleString()}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white/80 px-2.5 py-1.5">
                        <div className="text-[10px] text-stone-500">Local Media</div>
                        <div className="font-mono text-sm font-semibold text-stone-900">
                          {(preview.wordpress_archive.available_media_count ?? 0).toLocaleString()}
                          {(preview.wordpress_archive.missing_media_count ?? 0) > 0 && (
                            <span className="ml-1 text-[10px] text-amber-700">
                              ({preview.wordpress_archive.missing_media_count} missing)
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white/80 px-2.5 py-1.5">
                        <div className="text-[10px] text-stone-500">Comments</div>
                        <div className="font-mono text-sm font-semibold text-stone-900">
                          {(preview.wordpress_archive.comments_count ?? 0).toLocaleString()}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white/80 px-2.5 py-1.5">
                        <div className="text-[10px] text-stone-500">Embeds (YT / X)</div>
                        <div className="font-mono text-sm font-semibold text-stone-900">
                          {(preview.wordpress_archive.youtube_count ?? 0)} / {(preview.wordpress_archive.social_count ?? 0)}
                        </div>
                      </div>
                    </div>

                    <p className="text-[11px] text-teal-800">
                      Manifest-driven import: assets remain in place in your Obsidian folder (zero duplication), and supporting indexes/JSON/HTML files are excluded from becoming standalone items.
                    </p>

                    {preview.wordpress_archive.legacy_xml_sources && preview.wordpress_archive.legacy_xml_sources.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/90 p-3 text-amber-950">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold">Existing WordPress XML Import Detected</div>
                            <div className="text-[11px] text-amber-800">
                              Upgrade in-place to preserve existing Atlas item IDs, tags, concepts, people links, and notes without duplicates.
                            </div>
                          </div>
                          {preview.wordpress_archive.legacy_xml_sources.map((ls) => (
                            <button
                              key={ls.id}
                              type="button"
                              onClick={() => wpMigrationPreviewMutation.mutate(ls.id)}
                              disabled={wpMigrationPreviewMutation.isPending}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                            >
                              {wpMigrationPreviewMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                              Preview Migration from &ldquo;{ls.name}&rdquo; ({ls.item_count} items)
                            </button>
                          ))}
                        </div>

                        {wpMigrationPreview && (
                          <div className="mt-3 space-y-2 border-t border-amber-200 pt-3 text-[11px]">
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                              <div className="rounded bg-white px-2 py-1">
                                Matched in-place: <strong className="font-mono">{wpMigrationPreview.summary.matched_count}</strong>
                              </div>
                              <div className="rounded bg-white px-2 py-1">
                                New in archive: <strong className="font-mono">{wpMigrationPreview.summary.new_in_archive_count}</strong>
                              </div>
                              <div className="rounded bg-white px-2 py-1">
                                Unmatched XML: <strong className="font-mono">{wpMigrationPreview.summary.unmatched_existing_count}</strong>
                              </div>
                              <div className="rounded bg-white px-2 py-1">
                                Preserved tags/people: <strong className="font-mono">{wpMigrationPreview.preserved_associations.tags} / {wpMigrationPreview.preserved_associations.people}</strong>
                              </div>
                            </div>
                            <div className="flex items-center justify-end gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => setWpMigrationPreview(null)}
                                className="rounded-md border border-stone-300 bg-white px-2.5 py-1 text-stone-700 hover:bg-stone-50"
                              >
                                Close Preview
                              </button>
                              <button
                                type="button"
                                disabled={wpMigrationExecuteMutation.isPending}
                                onClick={() => wpMigrationExecuteMutation.mutate(wpMigrationPreview.legacy_source.id)}
                                className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-3 py-1 font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                              >
                                {wpMigrationExecuteMutation.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
                                Migrate {wpMigrationPreview.summary.matched_count} Posts In-Place
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <div>
                      <div className="font-semibold">Invalid WordPress Markdown Archive</div>
                      <p className="mt-0.5">{preview.wordpress_archive.error}</p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {preview.subfolders.length > 0 && !preview.wordpress_archive?.valid && (
              <div>
                <div className="mb-2 text-xs font-semibold text-stone-800">
                  Proposed Folder-to-Domain Mapping
                </div>
                <div className="max-h-64 overflow-y-auto rounded-lg border border-stone-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase tracking-wider text-stone-500">
                      <tr>
                        <th className="px-3 py-2">Subfolder</th>
                        <th className="px-3 py-2">Files</th>
                        <th className="px-3 py-2">Top Formats</th>
                        <th className="px-3 py-2">Assigned Life Domain</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {preview.subfolders.map((sf) => (
                        <tr key={sf.folder} className="hover:bg-stone-50/60">
                          <td className="px-3 py-2 font-mono font-medium text-stone-800">{sf.folder}</td>
                          <td className="px-3 py-2 text-stone-600">{sf.file_count.toLocaleString()}</td>
                          <td className="px-3 py-2 font-mono text-[11px] text-stone-500">
                            {sf.top_extensions.map((x) => x.ext).join(', ') || '—'}
                          </td>
                          <td className="px-3 py-1.5">
                            <select
                              value={folderMap[sf.folder] || ''}
                              onChange={(e) => {
                                const next = { ...folderMap };
                                if (e.target.value) next[sf.folder] = e.target.value;
                                else delete next[sf.folder];
                                setFolderMap(next);
                              }}
                              className="rounded-md border border-stone-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="">Use default / auto</option>
                              {canonicalDomains.map((d) => (
                                <option key={d} value={d}>{d}</option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {preview.overlaps && preview.overlaps.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div className="space-y-1">
                    <div className="font-semibold">
                      Duplicate Prevention: Overlapping Source Detected
                    </div>
                    <p className="text-rose-800">
                      This path overlaps with {preview.overlaps.length === 1 ? 'an already-registered source' : `${preview.overlaps.length} already-registered sources`}. Registering overlapping folders is blocked to prevent duplicate records:
                    </p>
                    <ul className="list-disc space-y-0.5 pl-4 font-mono text-[11px] text-rose-900">
                      {preview.overlaps.map((o) => (
                        <li key={o.source_id}>
                          <span className="font-sans font-semibold">{o.source_name}</span> ({o.relation === 'same' ? 'already registered' : o.relation === 'child_of' ? 'parent folder already registered' : 'nested child source already registered'}) — {o.root_path}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              {createMutation.isError ? (
                <span className="text-xs text-rose-700">{(createMutation.error as Error).message}</span>
              ) : (
                <span className="text-xs text-stone-500">Files are indexed in place and never modified or copied.</span>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => createMutation.mutate()}
                  disabled={
                    createMutation.isPending ||
                    Boolean(preview.has_overlap) ||
                    Boolean(preview.wordpress_archive && !preview.wordpress_archive.valid)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {createMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Register Source & Start Scan
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
      )}

      {/* Collapsible Supported File Types & Data Imports Reference */}
      <section className="rounded-2xl border border-stone-200 bg-white shadow-xs">
        <button
          type="button"
          onClick={() => setFormatsOpen((o) => !o)}
          aria-expanded={formatsOpen}
          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-stone-50/70"
        >
          <div className="flex items-center gap-2.5">
            <FileCode2 className="h-4 w-4 shrink-0 text-teal-700" />
            <div>
              <div className="text-sm font-semibold text-stone-900">
                Supported File Types &amp; Platform Data Imports
              </div>
              <div className="text-xs text-stone-500">
                43 dedicated extractors · 61 indexed file extensions · Health, Finance, Career, Messaging, Social, Media, Maps, Calendars, Documents &amp; Genealogy
              </div>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs font-medium text-stone-600">
            {formatsOpen ? (
              <>
                <ChevronDown className="h-3.5 w-3.5" /> Hide
              </>
            ) : (
              <>
                <ChevronRight className="h-3.5 w-3.5" /> Show all formats
              </>
            )}
          </span>
        </button>

        {formatsOpen && (
          <div className="border-t border-stone-200 px-5 py-4 text-xs text-stone-600">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="font-semibold text-stone-900">Supported Data Sources &amp; Extractors (Auto-Detected)</div>
                  <span className="text-[11px] font-medium text-teal-700">43 extractors · 61 extensions</span>
                </div>
                <p className="mt-1 text-[11px] text-stone-500">
                  Unzip downloaded archive bundles into a folder and add it above — LifeScribe detects each format automatically:
                </p>
                <div className="mt-2.5 overflow-x-auto rounded-lg border border-stone-200 bg-white">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-stone-200 bg-stone-50 text-stone-600">
                        <th className="px-2.5 py-1.5 font-semibold">Category</th>
                        <th className="px-2 py-1.5 text-right font-semibold">Count</th>
                        <th className="px-2.5 py-1.5 font-semibold">Supported Data Sources / Formats</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 align-top text-stone-700">
                      {[
                        {
                          category: 'Health & Clinical',
                          count: 9,
                          sources:
                            'Google Health Takeout, FHIR JSON, Google Health Coach Chat, Oura, Withings, Wyze Scale, C-CDA Medical Records (XML), 23andMe Health, Clinical PDFs',
                        },
                        {
                          category: 'Finance',
                          count: 5,
                          sources: 'Quicken (.qif), Mint CSV, Simplifi CSV, Charles Schwab CSV, Vanguard CSV',
                        },
                        {
                          category: 'Career & Earnings',
                          count: 3,
                          sources: 'LinkedIn Data Export (.zip / Positions.csv), SSA Earnings Record (.xlsx / .csv), Resume / CV (.docx)',
                        },
                        {
                          category: 'Messaging, Email & Calls',
                          count: 7,
                          sources:
                            'Outlook .pst, Outlook .msg, Google Voice (SMS, calls & voicemail MP3s), SMS Backup & Restore XML, OPML / generic SMS XML, Trillian chat logs, Legacy ICQ logs',
                        },
                        {
                          category: 'Social Media, Blogs & Web',
                          count: 6,
                          sources:
                            'Instagram & Threads exports (with cross-post dedup), Facebook exports, Twitter/X archives, WordPress Markdown Archive Kit vaults, WordPress WXR XML, Netscape / Firefox / Delicious bookmarks HTML',
                        },
                        {
                          category: 'Photos, Video & Transcripts',
                          count: 3,
                          sources:
                            'Photos (EXIF, GPS, XMP, MWG-RS face tags), Videos (QuickTime/EXIF metadata), Transcripts (.srt, .vtt, .txt sidecars)',
                        },
                        {
                          category: 'Location & Maps',
                          count: 3,
                          sources: 'Google Timeline / Location History JSON, KML location files, GPX GPS tracks & waypoints (.gpx)',
                        },
                        {
                          category: 'Documents, Calendars & Diagrams',
                          count: 4,
                          sources:
                            'Text & Office (.txt, .md, .csv, .tsv, .json, .xml, .html, .url, .pdf, .docx, .xlsx, .xls, .pptx, .eml), ICS Calendars (.ics, .ical), Microsoft Visio (.vsdx), Balsamiq (.bmpr)',
                        },
                        {
                          category: 'Contacts & Genealogy',
                          count: 3,
                          sources: 'GEDCOM (.ged) family trees (+ 23andMe Ancestry), Google Contacts CSV, vCard (.vcf)',
                        },
                      ].map((row) => (
                        <tr key={row.category} className="hover:bg-stone-50/70">
                          <td className="whitespace-nowrap px-2.5 py-1.5 font-medium text-stone-900">{row.category}</td>
                          <td className="px-2 py-1.5 text-right font-mono text-stone-500">{row.count}</td>
                          <td className="px-2.5 py-1.5 text-stone-600">{row.sources}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="space-y-3">
                <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3.5">
                  <div className="font-semibold text-stone-900">Documents, Spreadsheets, Web &amp; Email</div>
                  <div className="mt-1.5 flex flex-wrap gap-1 font-mono text-[11px]">
                    {[
                      '.bmpr',
                      '.csv',
                      '.docx',
                      '.eml',
                      '.gdoc',
                      '.gpx',
                      '.htm',
                      '.html',
                      '.ical',
                      '.ics',
                      '.json',
                      '.kml',
                      '.log',
                      '.md',
                      '.msg',
                      '.ost',
                      '.pdf',
                      '.pptx',
                      '.prt',
                      '.pst',
                      '.qif',
                      '.sql',
                      '.tsv',
                      '.txt',
                      '.url',
                      '.vcf',
                      '.vsdx',
                      '.xls',
                      '.xlsm',
                      '.xlsx',
                      '.xml',
                    ].map((ext) => (
                      <span key={ext} className="rounded bg-white px-1.5 py-0.5 text-stone-700 ring-1 ring-stone-200">
                        {ext}
                      </span>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-stone-500">
                    Scanned/image-only PDFs are automatically flagged for optional local OCR in Settings → Enrichment &amp; Export.
                  </p>
                </div>

                <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3.5">
                  <div className="font-semibold text-stone-900">Photos, Metadata &amp; Sidecars</div>
                  <div className="mt-1.5 flex flex-wrap gap-1 font-mono text-[11px]">
                    {['.bmp', '.gif', '.heic', '.jpeg', '.jpg', '.png', '.tif', '.tiff', '.webp', '.xmp'].map((ext) => (
                      <span key={ext} className="rounded bg-white px-1.5 py-0.5 text-stone-700 ring-1 ring-stone-200">
                        {ext}
                      </span>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-stone-500">
                    Extracts EXIF capture dates, GPS (offline country + city), embedded &amp; sidecar XMP (including HEIC/tail packets), MWG-RS face regions, IPTC keywords, optional ExifTool, and optional Image OCR.
                  </p>
                </div>

                <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3.5">
                  <div className="font-semibold text-stone-900">Video, Audio &amp; Transcripts</div>
                  <div className="mt-1.5 flex flex-wrap gap-1 font-mono text-[11px]">
                    {['.avi', '.flac', '.m4a', '.m4v', '.mkv', '.mov', '.mp3', '.mp4', '.ogg', '.srt', '.vtt', '.wav'].map(
                      (ext) => (
                        <span key={ext} className="rounded bg-white px-1.5 py-0.5 text-stone-700 ring-1 ring-stone-200">
                          {ext}
                        </span>
                      ),
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] text-stone-500">
                    Reads QuickTime/EXIF video dates, duration, GPS, adjacent <code className="font-mono">.srt</code>/<code className="font-mono">.vtt</code>/<code className="font-mono">.transcript.txt</code> files, and supports optional local Whisper transcription.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-3 rounded-xl border border-amber-200/80 bg-amber-50/60 px-3.5 py-2.5 text-[11px] text-amber-900">
              <strong>Legacy / Unsupported Binaries (Inventory-Only):</strong> Files like{' '}
              <code className="font-mono">.doc</code>, <code className="font-mono">.wpd</code>,{' '}
              <code className="font-mono">.pub</code>, <code className="font-mono">.qdf</code>,{' '}
              <code className="font-mono">.mdb</code>, <code className="font-mono">.accdb</code>, and{' '}
              <code className="font-mono">.qxd</code> are never silently skipped — they are cataloged in Archive Health with conversion guidance.
            </div>
          </div>
        )}
      </section>

      {/* Two columns: Configured Sources + Scan Jobs */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="space-y-3 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-stone-900">Configured Sources ({sources.length})</h2>
              {watcherStatus && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    watcherStatus.enabled && watcherStatus.watched_count > 0
                      ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                      : 'bg-stone-100 text-stone-600'
                  }`}
                  title={`Debounce: ${watcherStatus.debounce_seconds}s · Auto-sync batches: ${watcherStatus.total_batches_dispatched}`}
                >
                  {watcherStatus.enabled && watcherStatus.watched_count > 0 ? (
                    <>
                      <Eye className="h-3 w-3" />
                      Watching {watcherStatus.watched_count} source{watcherStatus.watched_count === 1 ? '' : 's'}
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-3 w-3" />
                      {watcherStatus.enabled ? 'Watcher idle' : 'Auto-watch disabled'}
                    </>
                  )}
                </span>
              )}
            </div>
            {!IS_DEMO_MODE && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50">
                <Upload className="h-3.5 w-3.5 text-teal-700" />
                {uploadMutation.isPending ? 'Uploading...' : 'Upload Files (Copy)'}
                <input
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      uploadMutation.mutate(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />
              </label>
            )}
          </div>

          {sources.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-500">
              No folders registered yet. Paste a local folder path above and click <strong>Preview Folder</strong>.
            </div>
          ) : (
            sources.map((src) => (
              <div key={src.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-stone-900">{src.name}</span>
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600">
                        {src.mode === 'reference' ? 'Reference-in-Place' : 'Managed Upload'}
                      </span>
                      {IS_DEMO_MODE ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            src.watch_enabled
                              ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200'
                              : 'bg-stone-100 text-stone-500'
                          }`}
                        >
                          {src.watch_enabled ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                          {src.watch_enabled ? 'Auto-Watch' : 'Manual Scan'}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            updateSourceMutation.mutate({
                              id: src.id,
                              payload: { watch_enabled: !src.watch_enabled },
                            })
                          }
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                            src.watch_enabled
                              ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200 hover:bg-teal-100'
                              : 'bg-stone-100 text-stone-500 hover:bg-stone-200'
                          }`}
                          title="Toggle automatic live file monitoring for this source"
                        >
                          {src.watch_enabled ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                          {src.watch_enabled ? 'Auto-Watch' : 'Manual Scan'}
                        </button>
                      )}
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          src.delete_policy === 'auto_delete'
                            ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/80'
                            : 'bg-stone-100 text-stone-600'
                        }`}
                        title={
                          src.delete_policy === 'auto_delete'
                            ? 'Deleted files are automatically removed from the LifeScribe index (with offline & mass-delete protection)'
                            : 'Deleted files are kept as Missing in Archive Health'
                        }
                      >
                        {src.delete_policy === 'auto_delete' ? 'Auto-Delete' : 'Keep Missing'}
                      </span>
                      {src.default_domain && <DomainBadge domain={src.default_domain} source="folder_rule" />}
                    </div>
                    <div className="mt-1 break-all font-mono text-xs text-stone-500">{src.root_path}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-600">
                      <span>
                        <strong>{src.item_count.toLocaleString()}</strong> indexed {src.item_count === 1 ? 'file' : 'files'}
                      </span>
                      {(src.child_count ?? 0) > 0 && (
                        <span>
                          <strong>{src.child_count!.toLocaleString()}</strong> extracted {src.child_count === 1 ? 'record' : 'records'}
                        </span>
                      )}
                      {(src.total_bytes ?? 0) > 0 && <span>{formatBytes(src.total_bytes!)}</span>}
                      {(src.total_words ?? 0) > 0 && (
                        <span>
                          <strong>{src.total_words!.toLocaleString()}</strong> words
                        </span>
                      )}
                      {(src.missing_count ?? 0) > 0 && (
                        <span className="text-amber-700"><strong>{src.missing_count}</strong> missing</span>
                      )}
                      {(src.offline_count ?? 0) > 0 && (
                        <span className="text-rose-700"><strong>{src.offline_count}</strong> offline</span>
                      )}
                      <span>
                        Last scan: {src.last_scanned_at ? new Date(src.last_scanned_at).toLocaleString() : 'Never'}
                      </span>
                    </div>
                    {(src.date_min || (src.people_count ?? 0) > 0 || (src.location_count ?? 0) > 0) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-700">
                        {src.date_min && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3.5 w-3.5 text-teal-700" />
                            <span>
                              Date range: <strong>{src.date_min}</strong>
                              {src.date_max && src.date_max !== src.date_min ? (
                                <>
                                  {' – '}
                                  <strong>{src.date_max}</strong>
                                </>
                              ) : null}
                            </span>
                          </span>
                        )}
                        {(src.people_count ?? 0) > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3.5 w-3.5 text-indigo-600" />
                            <span>
                              <strong>{src.people_count!.toLocaleString()}</strong>{' '}
                              {src.people_count === 1 ? 'person' : 'people'}
                            </span>
                          </span>
                        )}
                        {(src.location_count ?? 0) > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 text-sky-600" />
                            <span>
                              <strong>{src.location_count!.toLocaleString()}</strong>{' '}
                              {src.location_count === 1 ? 'place' : 'places'}
                              {((src.city_count ?? 0) > 0 || (src.country_count ?? 0) > 0) && (
                                <span className="text-stone-500">
                                  {' '}
                                  (
                                  {[
                                    (src.city_count ?? 0) > 0
                                      ? `${src.city_count!.toLocaleString()} ${src.city_count === 1 ? 'city' : 'cities'}`
                                      : null,
                                    (src.country_count ?? 0) > 0
                                      ? `${src.country_count!.toLocaleString()} ${src.country_count === 1 ? 'country' : 'countries'}`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(', ')}
                                  )
                                </span>
                              )}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                    {(() => {
                      const statusPills = EXTRACTION_STATUS_ORDER.filter(
                        (st) => (src.extraction_statuses?.[st] ?? 0) > 0,
                      );
                      const contentTypes = src.content_types ?? [];
                      if (statusPills.length === 0 && contentTypes.length === 0) return null;
                      return (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {statusPills.map((st) => {
                            const cnt = src.extraction_statuses![st]!;
                            return (
                              <Link
                                key={st}
                                to={`/reader?source_id=${encodeURIComponent(src.id)}&extraction_status=${encodeURIComponent(st)}`}
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize transition-colors ${
                                  EXTRACTION_STATUS_PILL_CLASSES[st] || EXTRACTION_STATUS_PILL_CLASSES.unsupported
                                }`}
                                title={`Filter ${st.replace('_', ' ')} items in Reader`}
                              >
                                {cnt.toLocaleString()} {st.replace('_', ' ')}
                              </Link>
                            );
                          })}
                          {statusPills.length > 0 && contentTypes.length > 0 && (
                            <span className="mx-0.5 text-stone-300" aria-hidden="true">
                              ·
                            </span>
                          )}
                          {contentTypes.slice(0, 4).map((ct) => (
                            <Link
                              key={ct.content_type}
                              to={`/reader?source_id=${encodeURIComponent(src.id)}&content_type=${encodeURIComponent(ct.content_type)}`}
                              className="inline-flex items-center rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-700 transition-colors hover:border-teal-300 hover:bg-teal-50/70 hover:text-teal-900"
                              title={`Filter ${formatContentTypePlural(ct.content_type, 2)} in Reader`}
                            >
                              {ct.count.toLocaleString()} {formatContentTypePlural(ct.content_type, ct.count)}
                            </Link>
                          ))}
                          {contentTypes.length > 4 && (
                            <span className="text-[11px] text-stone-400">
                              +{contentTypes.length - 4} more
                            </span>
                          )}
                        </div>
                      );
                    })()}
                    {Object.keys(src.folder_domain_map).length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {Object.entries(src.folder_domain_map).map(([folder, dom]) => (
                          <span
                            key={folder}
                            className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-700"
                          >
                            {folder} → <strong>{dom}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Link
                      to={`/reader?source_id=${encodeURIComponent(src.id)}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50/70 px-2.5 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                    >
                      <FolderSearch className="h-3.5 w-3.5" />
                      View in Reader
                    </Link>
                    {!IS_DEMO_MODE && (
                      <>
                        <button
                          type="button"
                          disabled={deleteMutation.isPending && deleteMutation.variables === src.id}
                          onClick={() => {
                            setEditingSource(src);
                            setEditMap({ ...src.folder_domain_map });
                            setEditDefaultDomain(src.default_domain || '');
                            setEditWatchEnabled(src.watch_enabled);
                            setEditDeletePolicy(src.delete_policy || 'auto_delete');
                            setEditTagImportPolicy(src.tag_import_policy || 'auto_clean');
                          }}
                          className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => scanMutation.mutate(src.id)}
                          disabled={scanMutation.isPending || (deleteMutation.isPending && deleteMutation.variables === src.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Re-scan
                        </button>
                        <button
                          type="button"
                          disabled={deleteMutation.isPending}
                          onClick={() => {
                            if (window.confirm(`Remove "${src.name}" from the LifeScribe index? Original files on disk are NOT deleted.`)) {
                              deleteMutation.mutate(src.id);
                            }
                          }}
                          className={
                            deleteMutation.isPending && deleteMutation.variables === src.id
                              ? 'inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700'
                              : 'rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40'
                          }
                          title="Remove from index (never deletes original files)"
                        >
                          {deleteMutation.isPending && deleteMutation.variables === src.id ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Removing…
                            </>
                          ) : (
                            <Trash2 className="h-4 w-4" />
                          )}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {deleteMutation.isPending && deleteMutation.variables === src.id && (
                  <div className="mt-2 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-800">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    <span>
                      Removing <strong>{src.name}</strong> and its indexed records from LifeScribe… Original files on disk are untouched.
                    </span>
                  </div>
                )}
                {deleteMutation.isError && deleteMutation.variables === src.id && (
                  <div className="mt-2 flex items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>Failed to remove source: {String((deleteMutation.error as Error)?.message || 'Unknown error')}</span>
                  </div>
                )}

                {/* Inline Folder Map Editor */}
                {editingSource?.id === src.id && (
                  <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-stone-800">Edit Source Settings &amp; Folder Mappings</span>
                      <select
                        value={editDefaultDomain}
                        onChange={(e) => setEditDefaultDomain(e.target.value)}
                        className="rounded-md border border-stone-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="">No default domain</option>
                        {canonicalDomains.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                    <div className="mb-3 grid gap-2 sm:grid-cols-2">
                      <label className="flex items-center justify-between rounded-lg border border-stone-200 bg-white px-2.5 py-1.5">
                        <span className="text-stone-700">Auto-watch for changes</span>
                        <input
                          type="checkbox"
                          checked={editWatchEnabled}
                          onChange={(e) => setEditWatchEnabled(e.target.checked)}
                        />
                      </label>
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5">
                        <span className="text-stone-700">On file delete</span>
                        <select
                          value={editDeletePolicy}
                          onChange={(e) => setEditDeletePolicy(e.target.value as 'auto_delete' | 'keep_missing')}
                          className="rounded border border-stone-300 bg-white px-1.5 py-0.5 text-xs"
                        >
                          <option value="auto_delete">Auto-delete imported data</option>
                          <option value="keep_missing">Keep as Missing</option>
                        </select>
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5">
                        <span className="text-stone-700">Incoming tags</span>
                        <select
                          value={editTagImportPolicy}
                          onChange={(e) =>
                            setEditTagImportPolicy(
                              e.target.value as 'auto_clean' | 'stage_review' | 'known_only' | 'ignore_all',
                            )
                          }
                          className="rounded border border-stone-300 bg-white px-1.5 py-0.5 text-xs"
                        >
                          <option value="auto_clean">Import & Auto-Clean</option>
                          <option value="stage_review">Hold in Inbox</option>
                          <option value="known_only">Known vocabulary only</option>
                          <option value="ignore_all">Skip external tags</option>
                        </select>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      {Object.entries(editMap).map(([folder, dom]) => (
                        <div key={folder} className="flex items-center gap-2">
                          <span className="w-40 truncate font-mono text-stone-700">{folder}</span>
                          <select
                            value={dom}
                            onChange={(e) => setEditMap({ ...editMap, [folder]: e.target.value })}
                            className="rounded-md border border-stone-300 bg-white px-2 py-1 text-xs"
                          >
                            {canonicalDomains.map((d) => (
                              <option key={d} value={d}>{d}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...editMap };
                              delete next[folder];
                              setEditMap(next);
                            }}
                            className="text-stone-400 hover:text-rose-600"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingSource(null)}
                        className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateSourceMutation.mutate({
                            id: src.id,
                            payload: {
                              default_domain: editDefaultDomain || null,
                              folder_domain_map: editMap,
                              watch_enabled: editWatchEnabled,
                              delete_policy: editDeletePolicy,
                              tag_import_policy: editTagImportPolicy,
                            },
                          })
                        }
                        className="rounded-lg bg-teal-700 px-3 py-1 text-xs font-medium text-white"
                      >
                        Save Settings
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </section>

        {/* Background Scan Jobs Monitor */}
        <section className="space-y-3">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
            <FolderSync className="h-4 w-4 text-teal-700" />
            Recent Scan Jobs
          </h2>
          <div className="space-y-2.5">
            {jobs.length === 0 ? (
              <div className="rounded-2xl border border-stone-200 bg-white p-5 text-center text-xs text-stone-500">
                No scan jobs yet.
              </div>
            ) : (
              jobs.map((job) => {
                const p = job.payload as Record<string, number | string | boolean>;
                const isActive = job.status === 'queued' || job.status === 'running';
                return (
                  <div key={job.id} className="rounded-xl border border-stone-200 bg-white p-3.5 text-xs shadow-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-medium text-stone-900">
                        {isActive && <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600" />}
                        {job.status === 'completed' && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                        {(job.status === 'failed' || job.status === 'cancelled' || job.status === 'interrupted') && (
                          <XCircle className="h-3.5 w-3.5 text-rose-600" />
                        )}
                        <span className="truncate">{String(p.source_name || job.job_type)}</span>
                      </div>
                      {isActive && !IS_DEMO_MODE ? (
                        <button
                          type="button"
                          onClick={() => cancelJobMutation.mutate(job.id)}
                          className="inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                        >
                          <Square className="h-2.5 w-2.5" /> Cancel
                        </button>
                      ) : (
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium capitalize text-stone-600">
                          {job.status}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-1.5 text-[11px] text-stone-600">
                      <div>Added: <strong>{Number(p.added || 0)}</strong></div>
                      <div>Updated: <strong>{Number(p.updated || 0)}</strong></div>
                      <div>Moved: <strong>{Number(p.moved || 0)}</strong></div>
                      <div>Deleted: <strong>{Number(p.deleted || 0)}</strong></div>
                      <div>Missing: <strong>{Number(p.missing || 0)}</strong></div>
                      <div>Skipped: <strong>{Number(p.skipped || 0)}</strong></div>
                    </div>
                    {Number(p.failed || 0) > 0 && (
                      <div className="mt-1 text-[11px] text-rose-700">Failed: <strong>{Number(p.failed)}</strong></div>
                    )}
                    {Boolean(p.mass_delete_guard_triggered) && (
                      <div className="mt-1.5 flex items-start gap-1.5 rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-900">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>
                          Mass-deletion guard triggered — {Number(p.missing || 0)} missing items held in Archive Health for confirmation.
                        </span>
                      </div>
                    )}
                    {Boolean(p.offline_root) && (
                      <div className="mt-1.5 rounded bg-rose-50 px-2 py-1 text-[11px] text-rose-800">
                        Root folder unreachable — items marked offline (auto-delete paused).
                      </div>
                    )}
                    <div className="mt-1.5 text-[10px] text-stone-400">
                      {new Date(job.updated_at).toLocaleString()}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
      {!IS_DEMO_MODE && (
        <LocalBrowserModal
          open={browserOpen}
          initialPath={rootPath.trim()}
          foldersOnly={false}
          title="Browse Local Folder or File"
          onSelect={(picked) => {
            setRootPath(picked);
            previewMutation.mutate(picked);
          }}
          onClose={() => setBrowserOpen(false)}
        />
      )}
    </div>
  );
}
