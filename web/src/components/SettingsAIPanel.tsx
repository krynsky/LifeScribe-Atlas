import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { api, type EmbeddingStatus, type SavedLLMProvider } from '../api/client';
import { IS_DEMO_MODE } from '../lib/mediaUrls';

type ProviderPresetMeta = {
  label: string;
  shortLabel: string;
  defaultName: string;
  baseUrl: string;
  allowCloud: boolean;
  localPrimary?: boolean;
  subtitle: string;
  hint: string;
  modelPlaceholder: string;
  apiKeyLabel: string;
  apiKeyPlaceholder: string;
};

const PROVIDER_PRESETS: Record<SavedLLMProvider['provider'], ProviderPresetMeta> = {
  unsloth: {
    label: 'Unsloth Studio',
    shortLabel: 'Unsloth Studio',
    defaultName: 'Unsloth Studio',
    baseUrl: 'http://127.0.0.1:8888/v1',
    allowCloud: false,
    localPrimary: true,
    subtitle: 'Fixed port 8888 · routes to your active model',
    hint: 'Connects via Unsloth Studio on port 8888 so it keeps working even when models reload. Create a key in Unsloth Studio → Settings → API, or enable Keyless API Access there.',
    modelPlaceholder: 'e.g. unsloth/gemma-4-26B-A4B-it-GGUF',
    apiKeyLabel: 'Unsloth API Key (optional if Keyless API Access is enabled)',
    apiKeyPlaceholder: 'sk-unsloth-...',
  },
  lmstudio: {
    label: 'LM Studio',
    shortLabel: 'LM Studio',
    defaultName: 'LM Studio',
    baseUrl: 'http://127.0.0.1:1234/v1',
    allowCloud: false,
    localPrimary: true,
    subtitle: 'Local server on port 1234 · no key needed',
    hint: 'Turn on the OpenAI-compatible Local Server in LM Studio.',
    modelPlaceholder: 'e.g. qwen2.5-14b-instruct (or pick in Chat)',
    apiKeyLabel: 'API Key (optional for LM Studio)',
    apiKeyPlaceholder: 'Leave blank for local LM Studio',
  },
  ollama: {
    label: 'Ollama',
    shortLabel: 'Ollama',
    defaultName: 'Ollama (Local)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    allowCloud: false,
    localPrimary: true,
    subtitle: 'Local or LAN GPU on port 11434 · no key needed',
    hint: 'Use http://127.0.0.1:11434/v1 locally or http://<lan-ip>:11434/v1 for a LAN GPU machine.',
    modelPlaceholder: 'e.g. qwen2.5:14b, llama3.1:8b',
    apiKeyLabel: 'API Key (optional for local Ollama)',
    apiKeyPlaceholder: 'Leave blank for local Ollama',
  },
  openai: {
    label: 'OpenAI (Cloud)',
    shortLabel: 'OpenAI',
    defaultName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    allowCloud: true,
    subtitle: 'Cloud HTTPS · requires API key',
    hint: 'Requires Cloud HTTPS opt-in and an OpenAI API key.',
    modelPlaceholder: 'e.g. gpt-4o-mini',
    apiKeyLabel: 'OpenAI API Key (required)',
    apiKeyPlaceholder: 'sk-...',
  },
  github_models: {
    label: 'GitHub Models (Cloud)',
    shortLabel: 'GitHub Models',
    defaultName: 'GitHub Models',
    baseUrl: 'https://models.inference.ai.azure.com',
    allowCloud: true,
    subtitle: 'Cloud HTTPS · requires GitHub PAT',
    hint: 'Requires Cloud HTTPS opt-in and a GitHub PAT with models:read.',
    modelPlaceholder: 'e.g. gpt-4o-mini',
    apiKeyLabel: 'GitHub Token (required)',
    apiKeyPlaceholder: 'github_pat_...',
  },
  custom: {
    label: 'Custom OpenAI-Compatible',
    shortLabel: 'Custom',
    defaultName: 'Custom LLM Server',
    baseUrl: 'http://127.0.0.1:8000/v1',
    allowCloud: false,
    subtitle: 'Any /v1/chat/completions endpoint',
    hint: 'Any OpenAI-compatible /v1/chat/completions server.',
    modelPlaceholder: 'Model ID (optional — can also pick in Chat)',
    apiKeyLabel: 'API Key (if required by server)',
    apiKeyPlaceholder: 'Enter API key if required',
  },
};

const LOCAL_PRIMARY_PRESETS: SavedLLMProvider['provider'][] = ['unsloth', 'lmstudio', 'ollama'];
const OTHER_PRESETS: SavedLLMProvider['provider'][] = ['openai', 'github_models', 'custom'];

function formatLocality(locality: string): string {
  if (locality === 'loopback') return 'Local';
  if (locality === 'lan') return 'LAN';
  if (locality === 'cloud') return 'Cloud';
  return locality;
}

function ProviderStatusPill({ providerId }: { providerId: string }) {
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['llm-provider-models', providerId],
    queryFn: () => api.probeLLMProviderModels(providerId),
    staleTime: 30000,
    retry: false,
    enabled: !IS_DEMO_MODE,
  });

  if (IS_DEMO_MODE) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
        <Wifi className="h-3 w-3" />
        Interactive Demo
      </span>
    );
  }

  if (isLoading || isFetching) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-500">
        <Loader2 className="h-3 w-3 animate-spin" /> Checking…
      </span>
    );
  }
  if (data?.online) {
    return (
      <button
        type="button"
        onClick={() => refetch()}
        title="Click to refresh model list"
        className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800 hover:bg-emerald-100"
      >
        <Wifi className="h-3 w-3" />
        Online · {data.models.length} model{data.models.length === 1 ? '' : 's'}
      </button>
    );
  }
  const errText = data?.error || '';
  const isAuthError = /\b401\b|unauthorized|forbidden|\b403\b/i.test(errText);
  if (isAuthError) {
    return (
      <button
        type="button"
        onClick={() => refetch()}
        title="Server is running, but rejected the request (401 Unauthorized). Add an API key or enable Keyless API Access."
        className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800 hover:bg-amber-100"
      >
        <KeyRound className="h-3 w-3" />
        API key needed
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => refetch()}
      title={errText || 'Server unreachable — click to retry'}
      className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-700 hover:bg-rose-100"
    >
      <WifiOff className="h-3 w-3" />
      Offline
    </button>
  );
}

export function SettingsAIPanel() {
  const qc = useQueryClient();
  const { data: embStatus } = useQuery({
    queryKey: ['embeddings-status'],
    queryFn: api.getEmbeddingsStatus,
    refetchInterval: 4000,
  });
  const { data: providersResp } = useQuery({
    queryKey: ['llm-providers'],
    queryFn: api.listLLMProviders,
  });
  const { data: mcpInfo } = useQuery({ queryKey: ['mcp-info'], queryFn: api.getMCPInfo });

  // Embeddings form state
  const [embProvider, setEmbProvider] = useState<EmbeddingStatus['config']['provider']>('none');
  const [embModel, setEmbModel] = useState('BAAI/bge-small-en-v1.5');
  const [embBaseUrl, setEmbBaseUrl] = useState('http://127.0.0.1:11434/v1');
  const [embAllowLan, setEmbAllowLan] = useState(true);
  const [embAllowCloud, setEmbAllowCloud] = useState(false);
  const [embNotice, setEmbNotice] = useState('');

  // Multi-provider LLM Add/Edit form state
  const [showProviderForm, setShowProviderForm] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formType, setFormType] = useState<SavedLLMProvider['provider']>('unsloth');
  const [formName, setFormName] = useState(PROVIDER_PRESETS.unsloth.defaultName);
  const [formBaseUrl, setFormBaseUrl] = useState(PROVIDER_PRESETS.unsloth.baseUrl);
  const [formModel, setFormModel] = useState('');
  const [formApiKey, setFormApiKey] = useState('');
  const [formAllowLan, setFormAllowLan] = useState(true);
  const [formAllowCloud, setFormAllowCloud] = useState(false);
  const [formEnableTools, setFormEnableTools] = useState(true);
  const [formSetActive, setFormSetActive] = useState(true);
  const [llmNotice, setLlmNotice] = useState('');

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [mcpTab, setMcpTab] = useState<'claude' | 'gemini' | 'codex' | 'cli'>('claude');

  useEffect(() => {
    if (!embStatus) return;
    setEmbProvider(embStatus.config.provider);
    setEmbModel(embStatus.config.model);
    setEmbBaseUrl(embStatus.config.base_url);
    setEmbAllowLan(embStatus.config.allow_lan);
    setEmbAllowCloud(embStatus.config.allow_cloud);
  }, [embStatus]);

  const selectPreset = (presetType: SavedLLMProvider['provider']) => {
    const preset = PROVIDER_PRESETS[presetType];
    setFormType(presetType);
    if (!editingId) {
      setFormName(preset.defaultName);
      setFormBaseUrl(preset.baseUrl);
      setFormAllowCloud(preset.allowCloud);
    }
    setShowAdvanced(preset.allowCloud);
  };

  const resetProviderForm = (presetType: SavedLLMProvider['provider'] = 'unsloth', keepOpen = false) => {
    const preset = PROVIDER_PRESETS[presetType];
    setEditingId(null);
    setFormType(presetType);
    setFormName(preset.defaultName);
    setFormBaseUrl(preset.baseUrl);
    setFormModel('');
    setFormApiKey('');
    setFormAllowLan(true);
    setFormAllowCloud(preset.allowCloud);
    setFormEnableTools(true);
    setFormSetActive(true);
    setShowAdvanced(preset.allowCloud);
    setShowProviderForm(keepOpen);
  };

  const startEditProvider = (p: SavedLLMProvider) => {
    setEditingId(p.id);
    setFormType(p.provider);
    setFormName(p.display_name);
    setFormBaseUrl(p.base_url);
    setFormModel(p.model);
    setFormApiKey('');
    setFormAllowLan(p.allow_lan);
    setFormAllowCloud(p.allow_cloud);
    setFormEnableTools(p.enable_tool_calling);
    setShowAdvanced(p.allow_cloud);
    setShowProviderForm(true);
    setLlmNotice('');
  };

  const saveEmbMutation = useMutation({
    mutationFn: () =>
      api.saveEmbeddingsConfig({
        provider: embProvider,
        model: embModel.trim(),
        base_url: embBaseUrl.trim(),
        allow_lan: embAllowLan,
        allow_cloud: embAllowCloud,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['embeddings-status'] });
      setEmbNotice('Embedding settings saved.');
      setTimeout(() => setEmbNotice(''), 3000);
    },
  });

  const runEmbMutation = useMutation({
    mutationFn: (forceRebuild: boolean) => api.runEmbeddings(forceRebuild),
    onSuccess: (job) => {
      qc.invalidateQueries({ queryKey: ['embeddings-status'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      setEmbNotice(`Background embedding job queued (${job.id.slice(0, 8)}…).`);
    },
  });

  const saveProviderMutation = useMutation({
    mutationFn: async () => {
      if (editingId) {
        return api.updateLLMProvider(editingId, {
          display_name: formName.trim(),
          provider: formType,
          base_url: formBaseUrl.trim(),
          model: formModel.trim(),
          api_key: formApiKey.trim() ? formApiKey.trim() : undefined,
          allow_lan: formAllowLan,
          allow_cloud: formAllowCloud,
          enable_tool_calling: formEnableTools,
        });
      }
      return api.createLLMProvider({
        display_name: formName.trim() || PROVIDER_PRESETS[formType].defaultName,
        provider: formType,
        base_url: formBaseUrl.trim(),
        model: formModel.trim(),
        api_key: formApiKey.trim() ? formApiKey.trim() : undefined,
        allow_lan: formAllowLan,
        allow_cloud: formAllowCloud,
        enable_tool_calling: formEnableTools,
        set_active: formSetActive,
      });
    },
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: ['llm-providers'] });
      qc.invalidateQueries({ queryKey: ['llm-config'] });
      qc.invalidateQueries({ queryKey: ['llm-provider-models', saved.id] });
      setLlmNotice(editingId ? `Updated "${saved.display_name}".` : `Added provider "${saved.display_name}".`);
      resetProviderForm('unsloth', false);
    },
  });

  const activateMutation = useMutation({
    mutationFn: ({ id, model }: { id: string; model?: string }) => api.activateLLMProvider(id, model),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['llm-providers'] });
      qc.invalidateQueries({ queryKey: ['llm-config'] });
      setLlmNotice(vars.id === 'none' ? 'Switched default chat to Evidence-only (Zero-AI).' : 'Updated active default LLM provider.');
    },
  });

  const deleteProviderMutation = useMutation({
    mutationFn: (id: string) => api.deleteLLMProvider(id),
    onSuccess: (_res, id) => {
      if (editingId === id) resetProviderForm('unsloth', false);
      qc.invalidateQueries({ queryKey: ['llm-providers'] });
      qc.invalidateQueries({ queryKey: ['llm-config'] });
      setLlmNotice('Removed saved provider.');
    },
  });

  const copySnippet = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const mcpSnippetText = !mcpInfo
    ? ''
    : mcpTab === 'claude'
      ? JSON.stringify(mcpInfo.claude_desktop_json, null, 2)
      : mcpTab === 'gemini'
        ? JSON.stringify(mcpInfo.gemini_cli_json, null, 2)
        : mcpTab === 'codex'
          ? mcpInfo.codex_toml
          : mcpInfo.cli_command;

  const savedProviders = providersResp?.providers || [];
  const activeProviderId = providersResp?.active_provider_id || null;

  return (
    <div className="space-y-6">
      {/* 1. Background Semantic Embeddings (sqlite-vec) */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 text-xs shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
              <Cpu className="h-4 w-4 text-teal-700" />
              Background Semantic Embeddings (sqlite-vec + RRF Hybrid Search)
            </div>
            <p className="mt-0.5 text-stone-500">
              Optional vector index merged with FTS5 via Reciprocal Rank Fusion. Search and all 5 dashboards work without it.
            </p>
          </div>
          {embStatus && (
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="rounded-full bg-teal-50 px-2.5 py-0.5 font-medium text-teal-800">
                {embStatus.vector_count.toLocaleString()} vectors
              </span>
              <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-stone-700">
                {embStatus.items_ready} ready · {embStatus.items_pending} pending
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 ${
                  embStatus.vec_available ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                }`}
              >
                sqlite-vec: {embStatus.vec_available ? 'loaded' : 'unavailable'}
              </span>
            </div>
          )}
        </div>

        <fieldset disabled={IS_DEMO_MODE} className="mt-4 grid gap-3 sm:grid-cols-3 disabled:opacity-80">
          <div>
            <label className="mb-1 block font-medium text-stone-700">Embedding Engine</label>
            <select
              value={embProvider}
              onChange={(e) => {
                const next = e.target.value as EmbeddingStatus['config']['provider'];
                setEmbProvider(next);
                if (next === 'fastembed') setEmbModel('BAAI/bge-small-en-v1.5');
                if (next === 'openai_compatible') setEmbModel('nomic-embed-text');
              }}
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 disabled:bg-stone-100"
            >
              <option value="none">Disabled (FTS5 Lexical Only)</option>
              <option value="fastembed">
                Local ONNX (fastembed){embStatus?.fastembed_available ? '' : ' — not installed'}
              </option>
              <option value="openai_compatible">OpenAI-Compatible /v1/embeddings (Ollama / LAN)</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block font-medium text-stone-700">Embedding Model</label>
            <input
              type="text"
              value={embModel}
              onChange={(e) => setEmbModel(e.target.value)}
              disabled={IS_DEMO_MODE || embProvider === 'none'}
              className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono disabled:bg-stone-100"
            />
          </div>

          {embProvider === 'openai_compatible' && (
            <div>
              <label className="mb-1 block font-medium text-stone-700">Embeddings Base URL</label>
              <input
                type="text"
                value={embBaseUrl}
                onChange={(e) => setEmbBaseUrl(e.target.value)}
                placeholder="http://127.0.0.1:11434/v1"
                className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono disabled:bg-stone-100"
              />
            </div>
          )}
        </fieldset>

        {embProvider === 'openai_compatible' && (
          <div className="mt-3 flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" disabled={IS_DEMO_MODE} checked={embAllowLan} onChange={(e) => setEmbAllowLan(e.target.checked)} />
              Allow LAN server (e.g. Ubuntu GPU box)
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" disabled={IS_DEMO_MODE} checked={embAllowCloud} onChange={(e) => setEmbAllowCloud(e.target.checked)} />
              Allow Cloud HTTPS embeddings (opt-in)
            </label>
          </div>
        )}

        {(saveEmbMutation.isError || runEmbMutation.isError) && (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
            {((saveEmbMutation.error || runEmbMutation.error) as Error).message}
          </div>
        )}
        {embNotice && (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
            {embNotice}
          </div>
        )}

        {!IS_DEMO_MODE && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => saveEmbMutation.mutate()}
              disabled={saveEmbMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-medium text-stone-700 hover:bg-stone-50"
            >
              <Save className="h-3.5 w-3.5" /> Save Embedding Config
            </button>
            <button
              type="button"
              onClick={() => runEmbMutation.mutate(false)}
              disabled={embProvider === 'none' || runEmbMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 font-medium text-white hover:bg-teal-800 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" /> Embed Pending Items
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Rebuild all semantic vectors from scratch?')) runEmbMutation.mutate(true);
              }}
              disabled={embProvider === 'none' || runEmbMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-medium text-stone-600 hover:bg-stone-50 disabled:opacity-40"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Rebuild All
            </button>
          </div>
        )}
      </section>

      {/* 2. Saved LLM Providers (Multi-Provider Registry + Live Online/Offline Status) */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 text-xs shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
              <Bot className="h-4 w-4 text-teal-700" />
              LLM Providers (Built-in Chat &amp; AI Triage)
            </div>
            <p className="mt-0.5 text-stone-500">
              Connect a local runtime (Unsloth Studio, LM Studio, or Ollama) or an opt-in cloud API. Switch models anytime in Archive Chat.
            </p>
          </div>
          {!IS_DEMO_MODE && (
            <div className="flex flex-wrap items-center gap-2">
              {savedProviders.length > 0 && !showProviderForm && (
                <button
                  type="button"
                  onClick={() => resetProviderForm('unsloth', true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Provider
                </button>
              )}
              <button
                type="button"
                onClick={() => activateMutation.mutate({ id: 'none' })}
                disabled={!activeProviderId || activateMutation.isPending}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  !activeProviderId
                    ? 'border-teal-300 bg-teal-50 text-teal-900'
                    : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
                }`}
              >
                {!activeProviderId && <CheckCircle2 className="h-3.5 w-3.5 text-teal-700" />}
                Evidence-only (Zero-AI) {!activeProviderId ? '· Active' : ''}
              </button>
            </div>
          )}
        </div>

        {/* Saved Provider List */}
        <div className="mt-4 space-y-2">
          {savedProviders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 p-4 text-center text-stone-500">
              No LLM providers configured yet. Pick Unsloth Studio, LM Studio, or Ollama below — or stay in Evidence-only mode.
            </div>
          ) : (
            savedProviders.map((p) => {
              const presetLabel = PROVIDER_PRESETS[p.provider]?.shortLabel || p.provider;
              return (
                <div
                  key={p.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 transition-colors ${
                    p.is_active ? 'border-teal-300 bg-teal-50/40' : 'border-stone-200 bg-stone-50/40'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-stone-900">{p.display_name}</span>
                      <span className="rounded bg-stone-200/80 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                        {presetLabel} · {formatLocality(p.locality)}
                      </span>
                      <ProviderStatusPill providerId={p.id} />
                      {p.has_api_key && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700">
                          <KeyRound className="h-3 w-3" /> Key saved
                        </span>
                      )}
                      {p.is_active && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-teal-700 px-2 py-0.5 text-[10px] font-medium text-white">
                          <Check className="h-3 w-3" /> Active Default
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-stone-500">
                      <span className="truncate">{p.base_url}</span>
                      <span>Model: {p.model || '(pick in Chat)'}</span>
                    </div>
                  </div>

                  {!IS_DEMO_MODE && (
                    <div className="flex items-center gap-1.5">
                      {!p.is_active && (
                        <button
                          type="button"
                          onClick={() => activateMutation.mutate({ id: p.id })}
                          disabled={activateMutation.isPending}
                          className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-teal-800"
                        >
                          Set Active
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEditProvider(p)}
                        className="rounded-lg border border-stone-300 bg-white p-1.5 text-stone-600 hover:bg-stone-100"
                        title="Edit provider"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Delete saved provider "${p.display_name}"?`)) {
                            deleteProviderMutation.mutate(p.id);
                          }
                        }}
                        className="rounded-lg border border-stone-300 bg-white p-1.5 text-stone-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
                        title="Delete provider"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {(saveProviderMutation.isError || activateMutation.isError || deleteProviderMutation.isError) && !showProviderForm && (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
            {((saveProviderMutation.error || activateMutation.error || deleteProviderMutation.error) as Error).message}
          </div>
        )}
        {llmNotice && !showProviderForm && (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
            {llmNotice}
          </div>
        )}

        {/* Add / Edit Provider Form (always shown when no providers exist, or when adding/editing) */}
        {!IS_DEMO_MODE && (showProviderForm || savedProviders.length === 0) && (
          <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50/70 p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-semibold text-stone-800">
                {editingId ? 'Edit Saved Provider' : 'Add LLM Provider'}
              </span>
              {(editingId || savedProviders.length > 0) && (
                <button
                  type="button"
                  onClick={() => resetProviderForm('unsloth', false)}
                  className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-stone-800"
                >
                  <X className="h-3.5 w-3.5" /> {editingId ? 'Cancel Edit' : 'Close'}
                </button>
              )}
            </div>

            {/* Quick-pick Local Runtimes */}
            <div>
              <div className="mb-1.5 text-[11px] font-medium text-stone-600">Local Runtimes</div>
              <div className="grid gap-2 sm:grid-cols-3">
                {LOCAL_PRIMARY_PRESETS.map((k) => {
                  const preset = PROVIDER_PRESETS[k];
                  const selected = formType === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => selectPreset(k)}
                      className={`rounded-xl border p-2.5 text-left transition-colors ${
                        selected
                          ? 'border-teal-600 bg-teal-50/70 ring-1 ring-teal-600/20'
                          : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-stone-900">{preset.label}</span>
                        {selected && <Check className="h-3.5 w-3.5 text-teal-700" />}
                      </div>
                      <div className="mt-0.5 text-[11px] text-stone-500">{preset.subtitle}</div>
                    </button>
                  );
                })}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-stone-500">Other:</span>
                {OTHER_PRESETS.map((k) => {
                  const preset = PROVIDER_PRESETS[k];
                  const selected = formType === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => selectPreset(k)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        selected
                          ? 'border-teal-600 bg-teal-50 text-teal-900'
                          : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <p className="mt-2 text-[11px] text-stone-500">{PROVIDER_PRESETS[formType].hint}</p>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-medium text-stone-700">Display Name</label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder={PROVIDER_PRESETS[formType].defaultName}
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700">Base URL</label>
                <input
                  type="text"
                  value={formBaseUrl}
                  onChange={(e) => setFormBaseUrl(e.target.value)}
                  placeholder={PROVIDER_PRESETS[formType].baseUrl}
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-mono"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700">
                  {PROVIDER_PRESETS[formType].apiKeyLabel}
                </label>
                <input
                  type="password"
                  value={formApiKey}
                  onChange={(e) => setFormApiKey(e.target.value)}
                  placeholder={
                    editingId
                      ? 'Leave blank to keep existing saved key'
                      : PROVIDER_PRESETS[formType].apiKeyPlaceholder
                  }
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-mono"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700">
                  Default Model <span className="font-normal text-stone-400">(optional)</span>
                </label>
                <input
                  type="text"
                  value={formModel}
                  onChange={(e) => setFormModel(e.target.value)}
                  placeholder={PROVIDER_PRESETS[formType].modelPlaceholder}
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-mono"
                />
              </div>
            </div>

            {/* Collapsible Advanced Options */}
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500 hover:text-stone-800"
              >
                {showAdvanced ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Advanced options
              </button>
              {showAdvanced && (
                <div className="mt-2 flex flex-wrap gap-4 rounded-lg border border-stone-200 bg-white p-2.5">
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={formAllowLan} onChange={(e) => setFormAllowLan(e.target.checked)} />
                    Allow private LAN endpoints
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={formAllowCloud} onChange={(e) => setFormAllowCloud(e.target.checked)} />
                    <span className="inline-flex items-center gap-1">
                      <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                      Allow remote Cloud HTTPS
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={formEnableTools}
                      onChange={(e) => setFormEnableTools(e.target.checked)}
                    />
                    Enable bounded tool calling
                  </label>
                  {!editingId && (
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={formSetActive}
                        onChange={(e) => setFormSetActive(e.target.checked)}
                      />
                      Set as active default
                    </label>
                  )}
                </div>
              )}
            </div>

            {(saveProviderMutation.isError || activateMutation.isError || deleteProviderMutation.isError) && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
                {((saveProviderMutation.error || activateMutation.error || deleteProviderMutation.error) as Error).message}
              </div>
            )}
            {llmNotice && (
              <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
                {llmNotice}
              </div>
            )}

            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => saveProviderMutation.mutate()}
                disabled={!formBaseUrl.trim() || saveProviderMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 font-medium text-white hover:bg-teal-800 disabled:opacity-40"
              >
                {editingId ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {editingId ? 'Save Provider Changes' : 'Save Provider'}
              </button>
              <span className="text-[11px] text-stone-400">
                Keys are stored in {providersResp?.key_storage || 'OS credential store'}.
              </span>
            </div>
          </div>
        )}
      </section>

      {/* 3. Monthly AI Subscriptions via Local MCP */}
      <section className="rounded-2xl border border-teal-200 bg-teal-50/30 p-5 text-xs shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-teal-950">
              <Terminal className="h-4 w-4 text-teal-700" />
              Use Your Monthly AI Subscriptions via Local MCP (Read-Only)
            </div>
            <p className="mt-0.5 text-teal-900/80">
              Connect <strong>Claude Desktop (Pro/Max)</strong>, <strong>ChatGPT / Codex</strong>, <strong>Gemini CLI</strong>, or <strong>Antigravity</strong> directly to your local archive using your existing monthly plan — zero extra API fees.
            </p>
          </div>
          {mcpInfo && (
            <div className="flex flex-wrap gap-1">
              {mcpInfo.tools.map((t) => (
                <span key={t} className="rounded bg-white px-2 py-0.5 font-mono text-[10px] text-teal-900 ring-1 ring-teal-200">
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl border border-teal-200 bg-white p-0.5 text-xs font-medium">
            {(
              [
                ['claude', 'Claude Desktop'],
                ['gemini', 'Gemini CLI / Antigravity'],
                ['codex', 'Codex / ChatGPT'],
                ['cli', 'Direct CLI Command'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setMcpTab(k)}
                className={`rounded-lg px-3 py-1 ${mcpTab === k ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'}`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => copySnippet(mcpTab, mcpSnippetText)}
            className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-white px-3 py-1.5 font-medium text-teal-900 hover:bg-teal-50"
          >
            {copiedKey === mcpTab ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedKey === mcpTab ? 'Copied!' : 'Copy Config'}
          </button>
        </div>

        <pre className="mt-3 overflow-x-auto rounded-xl border border-teal-200 bg-stone-900 p-3.5 font-mono text-[11px] leading-relaxed text-stone-100">
          {mcpSnippetText || 'Loading MCP configuration...'}
        </pre>
      </section>
    </div>
  );
}
