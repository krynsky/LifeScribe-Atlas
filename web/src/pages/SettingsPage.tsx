import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRightLeft,
  Bot,
  CheckCircle2,
  FolderOpen,
  FolderOutput,
  FolderSync,
  HardDrive,
  Layers,
  Save,
  ShieldCheck,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { api, formatBytes } from '../api/client';
import { IS_DEMO_MODE } from '../lib/mediaUrls';
import { DemoReadOnlyBanner } from '../components/DemoReadOnlyBanner';
import { LocalBrowserModal } from '../components/LocalBrowserModal';
import { SettingsAIPanel } from '../components/SettingsAIPanel';
import { SettingsDomainsPanel } from '../components/SettingsDomainsPanel';
import { SettingsEnrichmentExportPanel } from '../components/SettingsEnrichmentExportPanel';
import { SettingsProfilePanel } from '../components/SettingsProfilePanel';
import { SettingsVocabularyPanel } from '../components/SettingsVocabularyPanel';

type SettingsTab = 'profile' | 'storage' | 'domains' | 'tags' | 'ai' | 'enrichment';

export function SettingsPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') as SettingsTab | null;
  const validTabs: SettingsTab[] = ['profile', 'storage', 'domains', 'tags', 'ai', 'enrichment'];
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    initialTab && validTabs.includes(initialTab) ? initialTab : 'profile',
  );

  useEffect(() => {
    const paramTab = searchParams.get('tab') as SettingsTab | null;
    if (paramTab && validTabs.includes(paramTab)) {
      setActiveTab(paramTab);
    }
  }, [searchParams]);

  const selectTab = (tab: SettingsTab) => {
    setActiveTab(tab);
    setSearchParams({ tab }, { replace: true });
  };

  const { data: settingsData } = useQuery({ queryKey: ['settings'], queryFn: api.getSettings });
  const { data: storageData } = useQuery({
    queryKey: ['storage'],
    queryFn: api.getStorage,
    enabled: activeTab === 'storage',
  });
  const { data: systemStatus } = useQuery({ queryKey: ['system-status'], queryFn: api.getSystemStatus });
  const { data: demoStatus } = useQuery({
    queryKey: ['demo-archive-status'],
    queryFn: api.getDemoArchiveStatus,
    enabled: !IS_DEMO_MODE && activeTab === 'storage',
  });

  const enterDemoMutation = useMutation({
    mutationFn: () => api.activateDemoArchive(),
    onSuccess: () => {
      qc.invalidateQueries();
      setStorageMsg('Loaded Alicia Smith sample archive in an isolated folder. Click "Exit Sample Archive" in the top bar to return to your archive.');
    },
  });

  const exitDemoMutation = useMutation({
    mutationFn: () => api.exitDemoArchive(),
    onSuccess: () => {
      qc.invalidateQueries();
      setStorageMsg('Returned to your active archive directory.');
    },
  });

  // Storage & preferences state
  const [switchDir, setSwitchDir] = useState('');
  const [migrateDir, setMigrateDir] = useState('');
  const [browseTarget, setBrowseTarget] = useState<'switch' | 'migrate' | null>(null);
  const [storageMsg, setStorageMsg] = useState<string | null>(null);
  const [genThumbs, setGenThumbs] = useState(true);
  const [useExiftool, setUseExiftool] = useState(true);
  const [defaultPrivacy, setDefaultPrivacy] = useState('private');
  const [scanHidden, setScanHidden] = useState(false);
  const [autoWatchEnabled, setAutoWatchEnabled] = useState(true);
  const [autoScanOnStartup, setAutoScanOnStartup] = useState(true);
  const [watchDebounceSeconds, setWatchDebounceSeconds] = useState(2.5);
  const [defaultDeletePolicy, setDefaultDeletePolicy] = useState<'auto_delete' | 'keep_missing'>('auto_delete');
  const [massDeleteGuard, setMassDeleteGuard] = useState(50);
  const [prefsSaved, setPrefsSaved] = useState(false);

  useEffect(() => {
    if (!settingsData) return;
    setGenThumbs(settingsData.settings.generate_thumbnails);
    setUseExiftool(settingsData.settings.use_exiftool);
    setDefaultPrivacy(settingsData.settings.default_privacy_label);
    setScanHidden(settingsData.settings.scan_hidden_files);
    setAutoWatchEnabled(settingsData.settings.auto_watch_enabled ?? true);
    setAutoScanOnStartup(settingsData.settings.auto_scan_on_startup ?? true);
    setWatchDebounceSeconds(settingsData.settings.watch_debounce_seconds ?? 2.5);
    setDefaultDeletePolicy(settingsData.settings.default_delete_policy ?? 'auto_delete');
    setMassDeleteGuard(settingsData.settings.mass_delete_guard_threshold ?? 50);
  }, [settingsData]);

  const domains = settingsData?.domains || [];

  const saveSettingsMutation = useMutation({
    mutationFn: () =>
      api.updateSettings({
        generate_thumbnails: genThumbs,
        use_exiftool: useExiftool,
        default_privacy_label: defaultPrivacy,
        scan_hidden_files: scanHidden,
        auto_watch_enabled: autoWatchEnabled,
        auto_scan_on_startup: autoScanOnStartup,
        watch_debounce_seconds: watchDebounceSeconds,
        default_delete_policy: defaultDeletePolicy,
        mass_delete_guard_threshold: massDeleteGuard,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['watcher-status'] });
      setPrefsSaved(true);
      setTimeout(() => setPrefsSaved(false), 2500);
    },
  });

  const switchMutation = useMutation({
    mutationFn: (target: string) => api.switchStorage(target),
    onSuccess: (res) => {
      setStorageMsg(`Switched active storage to ${res.storage.data_dir}. Services reloaded cleanly.`);
      setSwitchDir('');
      qc.invalidateQueries();
    },
  });

  const migrateMutation = useMutation({
    mutationFn: (target: string) => api.migrateStorage(target),
    onSuccess: (res) => {
      setStorageMsg(
        `Migrated ${res.migration.files_verified} verified file(s) (${formatBytes(res.migration.total_bytes)}) to ${res.migration.target_dir}. ` +
          `WAL checkpointed & SHA-256 verified (${res.migration.db_sha256?.slice(0, 12) || 'ok'}…). Previous copy left intact.`,
      );
      setMigrateDir('');
      qc.invalidateQueries();
    },
  });

  const storage = storageData?.storage || settingsData?.storage;
  const caps = settingsData?.capabilities;

  return (
    <div className="space-y-5">
      {/* Header + Clean Section Tabs */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-stone-900">Settings & Configuration</h1>
            {systemStatus?.version && (
              <span
                className="inline-flex items-center rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-teal-800"
                title="Installed LifeScribe Atlas application version"
              >
                v{systemStatus.version}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-stone-600">
            Manage storage location, extraction preferences, Life Domains, and tag vocabulary.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl border border-stone-200 bg-white p-1 text-xs font-medium shadow-2xs">
          <button
            type="button"
            onClick={() => selectTab('profile')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
              activeTab === 'profile' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <UserRound className="h-3.5 w-3.5" />
            Profile
          </button>
          <button
            type="button"
            onClick={() => selectTab('storage')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
              activeTab === 'storage' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" />
            Storage & Preferences
          </button>
          <button
            type="button"
            onClick={() => selectTab('domains')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
              activeTab === 'domains' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Life Domains ({domains.length})
          </button>
          <button
            type="button"
            onClick={() => selectTab('ai')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
              activeTab === 'ai' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            AI, Embeddings & MCP
          </button>
          <button
            type="button"
            onClick={() => selectTab('enrichment')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition-colors ${
              activeTab === 'enrichment' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <FolderOutput className="h-3.5 w-3.5" />
            Enrichment & Export
          </button>
        </div>
      </div>

      {/* TAB 0: ARCHIVE SUBJECT PROFILE */}
      <DemoReadOnlyBanner message="Interactive Web Demo — explore how LifeScribe Atlas is configured. Editing profile details, storage, domains, AI providers, or exports is disabled." />

      {activeTab === 'profile' && <SettingsProfilePanel />}

      {/* TAB 2: 2-LEVEL LIFE DOMAINS */}
      {activeTab === 'domains' && <SettingsDomainsPanel />}

      {/* TAB 3: SKOS-LITE CONTROLLED TAG VOCABULARY */}
      {activeTab === 'tags' && <SettingsVocabularyPanel />}

      {/* TAB 4: AI, EMBEDDINGS & MCP */}
      {activeTab === 'ai' && <SettingsAIPanel />}

      {/* TAB 5: ENRICHMENT (WHISPER / OCR) & EXPORT */}
      {activeTab === 'enrichment' && <SettingsEnrichmentExportPanel domains={domains} />}

      {/* TAB 1: STORAGE & PREFERENCES */}
      {activeTab === 'storage' && (
        <div className="space-y-6">
          {!IS_DEMO_MODE && (
            <section className="rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50/70 via-white to-teal-50/60 p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="max-w-2xl">
                  <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
                    <Sparkles className="h-4 w-4 text-amber-600" />
                    Sample Archive Explorer — Alicia Smith (1986–2026)
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-stone-600">
                    Explore every LifeScribe Atlas page (Map trips, Reader chats, Family Tree &amp; 23andMe DNA, 11-year Finance ledger, and Personal Health) using a fictional sample archive stored in its own isolated folder. Your real archive and <code className="font-mono">bootstrap.json</code> are never modified.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {demoStatus?.is_demo_active ? (
                    <button
                      type="button"
                      disabled={exitDemoMutation.isPending}
                      onClick={() => exitDemoMutation.mutate()}
                      className="rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
                    >
                      {exitDemoMutation.isPending ? 'Returning…' : 'Exit Sample Archive'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={enterDemoMutation.isPending}
                      onClick={() => enterDemoMutation.mutate()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-teal-800 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                      {enterDemoMutation.isPending ? 'Loading Sample Archive…' : 'Load Sample Archive'}
                    </button>
                  )}
                </div>
              </div>
              {(enterDemoMutation.isError || exitDemoMutation.isError) && (
                <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                  {((enterDemoMutation.error || exitDemoMutation.error) as Error).message}
                </div>
              )}
            </section>
          )}
          <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
            <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
              <HardDrive className="h-4 w-4 text-teal-700" />
              Active Application Data Directory
            </div>

            {storage && (
              <div className="mt-4 space-y-4">
                <div className="rounded-xl border border-stone-200 bg-stone-50 p-3.5 text-xs">
                  <div className="font-mono text-sm font-semibold text-stone-900">{storage.data_dir}</div>
                  <div className="mt-2 grid gap-2 text-stone-600 sm:grid-cols-3">
                    <div>Resolution Source: <strong className="text-stone-900">{storage.resolution_source}</strong></div>
                    <div>SQLite DB Size: <strong className="text-stone-900">{formatBytes(storage.db_size_bytes)}</strong></div>
                    <div>Schema Migrations: <strong className="text-stone-900">{(storageData?.migrations || []).join(', ') || '—'}</strong></div>
                  </div>
                  <div className="mt-1.5 text-[11px] text-stone-500">
                    Bootstrap Pointer: <span className="font-mono">{storage.bootstrap_path}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {Object.entries(storage.subdirs).map(([name, info]) => (
                    <div key={name} className="rounded-xl border border-stone-200 bg-white p-3 text-xs">
                      <div className="font-mono font-medium text-stone-800">{name}/</div>
                      <div className="mt-1 text-stone-500">
                        {info.file_count} files · {formatBytes(info.total_bytes)}
                      </div>
                    </div>
                  ))}
                </div>

                {storage.env_override && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <span>
                      Currently overridden by environment variable <code className="font-mono">{storage.env_var_name}</code>.
                      Unset it and restart to switch or migrate via Settings.
                    </span>
                  </div>
                )}

                {storageMsg && (
                  <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>{storageMsg}</span>
                  </div>
                )}

                {(switchMutation.isError || migrateMutation.isError) && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                    {((switchMutation.error || migrateMutation.error) as Error).message}
                  </div>
                )}

                {!IS_DEMO_MODE && (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-xl border border-stone-200 p-4 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-stone-900">
                      <FolderSync className="h-4 w-4 text-teal-700" />
                      Mode 1: Switch to Existing Directory
                    </div>
                    <p className="mt-1 text-stone-600">
                      Validates target contains a compatible <code className="font-mono">archive.sqlite3</code> (or initializes a fresh empty one), updates <code className="font-mono">bootstrap.json</code>, and reloads services.
                    </p>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (switchDir.trim()) switchMutation.mutate(switchDir.trim());
                      }}
                      className="mt-3 flex flex-wrap gap-2"
                    >
                      <input
                        type="text"
                        value={switchDir}
                        onChange={(e) => setSwitchDir(e.target.value)}
                        disabled={storage.env_override}
                        placeholder={storage.suggested_default}
                        className="min-w-[160px] flex-1 rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs disabled:bg-stone-100"
                      />
                      <button
                        type="button"
                        disabled={storage.env_override}
                        onClick={() => setBrowseTarget('switch')}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Browse…
                      </button>
                      <button
                        type="submit"
                        disabled={storage.env_override || !switchDir.trim() || switchMutation.isPending}
                        className="rounded-lg border border-teal-700 bg-white px-3 py-1.5 font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-40"
                      >
                        {switchMutation.isPending ? 'Switching...' : 'Switch'}
                      </button>
                    </form>
                  </div>

                  <div className="rounded-xl border border-teal-200 bg-teal-50/30 p-4 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-teal-950">
                      <ArrowRightLeft className="h-4 w-4 text-teal-700" />
                      Mode 2: Migrate Current Data
                    </div>
                    <p className="mt-1 text-stone-600">
                      Pauses background workers, executes <code className="font-mono">PRAGMA wal_checkpoint(TRUNCATE)</code>, copies DB & subdirectories, verifies SHA-256 checksums, and keeps old copy intact.
                    </p>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (migrateDir.trim()) migrateMutation.mutate(migrateDir.trim());
                      }}
                      className="mt-3 flex flex-wrap gap-2"
                    >
                      <input
                        type="text"
                        value={migrateDir}
                        onChange={(e) => setMigrateDir(e.target.value)}
                        disabled={storage.env_override}
                        placeholder="D:\My Data\App Data\LifeScribe Atlas"
                        className="min-w-[160px] flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-mono text-xs disabled:bg-stone-100"
                      />
                      <button
                        type="button"
                        disabled={storage.env_override}
                        onClick={() => setBrowseTarget('migrate')}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Browse…
                      </button>
                      <button
                        type="submit"
                        disabled={storage.env_override || !migrateDir.trim() || migrateMutation.isPending}
                        className="rounded-lg bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-800 disabled:opacity-40"
                      >
                        {migrateMutation.isPending ? 'Migrating...' : 'Migrate Data'}
                      </button>
                    </form>
                  </div>
                </div>
                )}
              </div>
            )}
          </section>

          <div className="grid gap-6 md:grid-cols-2">
            <section className="rounded-2xl border border-stone-200 bg-white p-5 text-xs shadow-xs">
              <div className="mb-3 text-sm font-semibold text-stone-900">Indexing & Extraction Preferences</div>
              <fieldset disabled={IS_DEMO_MODE} className="space-y-3 disabled:opacity-80">
                <label className="flex items-center justify-between gap-3">
                  <span>Generate lightweight JPEG thumbnails (max 600px) for photos</span>
                  <input type="checkbox" checked={genThumbs} onChange={(e) => setGenThumbs(e.target.checked)} />
                </label>
                <label className="flex items-center justify-between gap-3">
                  <span>Use external ExifTool when installed on PATH</span>
                  <input type="checkbox" checked={useExiftool} onChange={(e) => setUseExiftool(e.target.checked)} />
                </label>
                <label className="flex items-center justify-between gap-3">
                  <span>Include hidden dot-files during folder scans</span>
                  <input type="checkbox" checked={scanHidden} onChange={(e) => setScanHidden(e.target.checked)} />
                </label>
                <div className="flex items-center justify-between gap-3">
                  <span>Default privacy label for new items</span>
                  <select
                    value={defaultPrivacy}
                    onChange={(e) => setDefaultPrivacy(e.target.value)}
                    className="rounded-lg border border-stone-300 px-2.5 py-1 disabled:bg-stone-100"
                  >
                    <option value="private">private</option>
                    <option value="shareable">shareable</option>
                    <option value="publishable">publishable</option>
                    <option value="restricted">restricted</option>
                  </select>
                </div>

                <div className="border-t border-stone-200 pt-3">
                  <div className="mb-2 font-semibold text-stone-800">Live File Monitoring &amp; Sync</div>
                  <div className="space-y-2.5">
                    <label className="flex items-center justify-between gap-3">
                      <span>Auto-watch enabled sources for file edits, moves &amp; deletes</span>
                      <input
                        type="checkbox"
                        checked={autoWatchEnabled}
                        onChange={(e) => setAutoWatchEnabled(e.target.checked)}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3">
                      <span>Run incremental catch-up scan on app startup</span>
                      <input
                        type="checkbox"
                        checked={autoScanOnStartup}
                        onChange={(e) => setAutoScanOnStartup(e.target.checked)}
                      />
                    </label>
                    <div className="flex items-center justify-between gap-3">
                      <span>Default behavior for new sources when disk files are deleted</span>
                      <select
                        value={defaultDeletePolicy}
                        onChange={(e) => setDefaultDeletePolicy(e.target.value as 'auto_delete' | 'keep_missing')}
                        className="rounded-lg border border-stone-300 px-2.5 py-1 disabled:bg-stone-100"
                      >
                        <option value="auto_delete">Auto-delete imported data</option>
                        <option value="keep_missing">Keep as Missing</option>
                      </select>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span>Atomic-save debounce window (seconds)</span>
                      <input
                        type="number"
                        min={0.2}
                        max={30}
                        step={0.5}
                        value={watchDebounceSeconds}
                        onChange={(e) => setWatchDebounceSeconds(Number(e.target.value) || 2.5)}
                        className="w-20 rounded-lg border border-stone-300 px-2 py-1 text-right font-mono disabled:bg-stone-100"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span>Mass-deletion safety guard threshold (files)</span>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        step={10}
                        value={massDeleteGuard}
                        onChange={(e) => setMassDeleteGuard(Math.max(0, Number(e.target.value) || 0))}
                        className="w-20 rounded-lg border border-stone-300 px-2 py-1 text-right font-mono disabled:bg-stone-100"
                      />
                    </div>
                  </div>
                </div>
              </fieldset>
              {!IS_DEMO_MODE && (
                <div className="mt-4 flex items-center justify-between">
                  {prefsSaved ? <span className="text-emerald-700">Preferences saved.</span> : <span />}
                  <button
                    type="button"
                    onClick={() => saveSettingsMutation.mutate()}
                    disabled={saveSettingsMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 font-medium text-white hover:bg-teal-800"
                  >
                    <Save className="h-3.5 w-3.5" /> Save Preferences
                  </button>
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-stone-200 bg-white p-5 text-xs shadow-xs">
              <div className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                <ShieldCheck className="h-4 w-4 text-teal-700" />
                Local Extraction Capabilities
              </div>
              {caps && (
                <dl className="space-y-2.5">
                  <div>
                    <dt className="font-medium text-stone-700">Privacy Boundary</dt>
                    <dd className="text-stone-600">{caps.privacy}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-stone-700">ExifTool (MWG-RS / QuickTime)</dt>
                    <dd className="text-stone-600">{caps.exiftool_status}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-stone-700">OCR</dt>
                    <dd className="text-stone-600">{caps.ocr_status}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-stone-700">Offline Geocoding</dt>
                    <dd className="text-stone-600">{caps.geocoding}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-stone-700">Registered Extractors</dt>
                    <dd className="mt-1 flex flex-wrap gap-1">
                      {caps.extractors.map((ext) => (
                        <span key={ext} className="rounded bg-stone-100 px-2 py-0.5 font-mono text-[10px] text-stone-700">
                          {ext}
                        </span>
                      ))}
                    </dd>
                  </div>
                </dl>
              )}
            </section>
          </div>
        </div>
      )}

      <LocalBrowserModal
        open={browseTarget !== null}
        initialPath={(browseTarget === 'switch' ? switchDir : migrateDir) || storage?.data_dir || ''}
        foldersOnly
        title={browseTarget === 'switch' ? 'Choose Existing Archive Directory' : 'Choose Migration Target Directory'}
        onSelect={(picked) => {
          if (browseTarget === 'switch') setSwitchDir(picked);
          else if (browseTarget === 'migrate') setMigrateDir(picked);
        }}
        onClose={() => setBrowseTarget(null)}
      />
    </div>
  );
}
