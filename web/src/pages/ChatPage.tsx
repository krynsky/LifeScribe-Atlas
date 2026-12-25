import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  Filter,
  GitFork,
  Globe2,
  HeartPulse,
  Info,
  Landmark,
  Layers,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  Sparkles,
  Square,
  Trash2,
  User,
  Wrench,
  X,
} from 'lucide-react';
import {
  api,
  IS_DEMO_MODE,
  streamChatMessage,
  type ChatCitation,
  type ChatMessageRecord,
  type ChatToolCallRecord,
  type ChatToolSummary,
} from '../api/client';
import { DomainBadge } from '../components/Badges';
import { FilteredItemsDrawer, type FilteredItemsDrawerRequest } from '../components/FilteredItemsDrawer';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { formatContentType, formatSourcePlatform } from '../lib/labels';
import { itemThumbnailUrl } from '../lib/mediaUrls';

interface LiveTurn {
  userContent: string;
  assistantContent: string;
  reasoning: string;
  toolCalls: ChatToolCallRecord[];
  retrievedSources: ChatCitation[];
  citations: ChatCitation[];
  warning: string;
}

interface ChatScope {
  domain: string;
  personId: string;
  yearFrom: string;
  yearTo: string;
  contentType: string;
  country: string;
  itemId: string;
  fromHub: string;
}

const EMPTY_SCOPE: ChatScope = {
  domain: '',
  personId: '',
  yearFrom: '',
  yearTo: '',
  contentType: '',
  country: '',
  itemId: '',
  fromHub: '',
};

const HUB_DISPLAY_NAMES: Record<string, string> = {
  finance: 'Finance Hub',
  health: 'Personal Health Hub',
  family: 'Family Hub',
  map: 'Travel Map',
  timeline: 'Timeline',
  reader: 'Reader',
  domains: 'Domains',
  people: 'People Directory',
  dashboard: 'Dashboard',
};

const TOOL_LABELS: Record<string, string> = {
  search_archive: 'Searched Archive',
  filter_timeline_and_places: 'Checked Timeline & Places',
  get_archive_stats: 'Computed Archive Stats',
  get_item_details: 'Read Item Details',
  query_finance: 'Queried Finance Ledger',
  query_personal_health: 'Checked Personal Health',
  query_family_history: 'Queried Family Tree & DNA',
  lookup_person: 'Resolved Canonical Person',
};

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  const diffMs = Date.now() - dt.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 14) return `${days}d ago`;
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatMonthDayLabel(mmDd: string): string {
  const [m, d] = mmDd.split('-').map(Number);
  if (!m || !d) return 'Today';
  const dt = new Date(Date.UTC(2024, m - 1, d));
  return dt.toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
}

function formatYearSpan(minYear: number | null | undefined, maxYear: number | null | undefined): string {
  if (!minYear && !maxYear) return '—';
  if (minYear && maxYear) return minYear === maxYear ? String(minYear) : `${minYear}–${maxYear}`;
  return String(minYear || maxYear);
}

function buildExploreLinks(toolCalls: ChatToolCallRecord[], citations: ChatCitation[]): { to: string; label: string; kind: string }[] {
  const links: { to: string; label: string; kind: string }[] = [];
  const seen = new Set<string>();
  const add = (to: string, label: string, kind: string) => {
    if (seen.has(to)) return;
    seen.add(to);
    links.push({ to, label, kind });
  };

  for (const tc of toolCalls) {
    if (tc.tool === 'query_finance') add('/finance', 'Open Finance Hub', 'finance');
    else if (tc.tool === 'query_personal_health') add('/health', 'Open Health Hub', 'health');
    else if (tc.tool === 'query_family_history') add('/family', 'Open Family Hub', 'family');
    else if (tc.tool === 'filter_timeline_and_places') {
      if (tc.arguments?.on_this_day) add('/timeline', 'View on Timeline', 'timeline');
      else add('/map', 'Explore Travel Map', 'travel');
    } else if (tc.tool === 'lookup_person') {
      add('/people', 'Open People Directory', 'people');
    } else if (tc.tool === 'search_archive' && citations.length > 0) {
      const q = typeof tc.arguments?.query === 'string' ? tc.arguments.query : '';
      add(q ? `/reader?q=${encodeURIComponent(q)}` : '/reader', 'Browse in Reader', 'reader');
    }
  }
  return links.slice(0, 3);
}

function exportSessionMarkdown(title: string, messages: ChatMessageRecord[]) {
  const lines: string[] = [`# ${title}`, ''];
  for (const m of messages) {
    lines.push(m.role === 'user' ? '## You' : '## LifeScribe Atlas');
    lines.push('');
    lines.push(m.content);
    if (m.citations && m.citations.length > 0) {
      lines.push('');
      lines.push('**Sources:**');
      for (const c of m.citations) {
        lines.push(`- [${c.marker}] ${c.title}${c.primary_date ? ` (${c.primary_date.slice(0, 10)})` : ''} — ${c.locator}`);
      }
    }
    lines.push('');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'lifescribe-chat'}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ChatPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [drawerReq, setDrawerReq] = useState<FilteredItemsDrawerRequest | null>(null);
  const [input, setInput] = useState(() => searchParams.get('q') || '');
  const [scope, setScope] = useState<ChatScope>(() => ({
    domain: searchParams.get('domain') || '',
    personId: searchParams.get('person_id') || '',
    yearFrom: searchParams.get('year_from') || '',
    yearTo: searchParams.get('year_to') || '',
    contentType: searchParams.get('content_type') || '',
    country: searchParams.get('country') || '',
    itemId: searchParams.get('item_id') || '',
    fromHub: searchParams.get('from') || '',
  }));
  const [scopeOpen, setScopeOpen] = useState(() =>
    Boolean(
      searchParams.get('domain') ||
        searchParams.get('person_id') ||
        searchParams.get('year_from') ||
        searchParams.get('year_to') ||
        searchParams.get('content_type') ||
        searchParams.get('country') ||
        searchParams.get('item_id'),
    ),
  );
  const [sessionSearch, setSessionSearch] = useState('');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [selectedProviderId, setSelectedProviderId] = useState<string>('__default__');
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [streaming, setStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [liveTurn, setLiveTurn] = useState<LiveTurn | null>(null);
  const [lastWarningByMsgId, setLastWarningByMsgId] = useState<Record<string, string>>({});

  const abortRef = useRef<AbortController | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const userScrolledUpRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Sync incoming URL query handoffs (from Finance, Health, Family, Map, Timeline, Reader, Inspector, etc.)
  useEffect(() => {
    const qParam = searchParams.get('q');
    const domainP = searchParams.get('domain');
    const personP = searchParams.get('person_id');
    const yFromP = searchParams.get('year_from');
    const yToP = searchParams.get('year_to');
    const ctypeP = searchParams.get('content_type');
    const countryP = searchParams.get('country');
    const itemP = searchParams.get('item_id');
    const fromP = searchParams.get('from');

    const hasAny = Boolean(qParam || domainP || personP || yFromP || yToP || ctypeP || countryP || itemP || fromP);
    if (!hasAny) return;

    if (qParam) setInput(qParam);
    if (domainP || personP || yFromP || yToP || ctypeP || countryP || itemP || fromP) {
      setScope({
        domain: domainP || '',
        personId: personP || '',
        yearFrom: yFromP || '',
        yearTo: yToP || '',
        contentType: ctypeP || '',
        country: countryP || '',
        itemId: itemP || '',
        fromHub: fromP || '',
      });
      setScopeOpen(true);
      setActiveSessionId(null);
      setLiveTurn(null);
    }

    const next = new URLSearchParams(searchParams);
    ['q', 'domain', 'person_id', 'year_from', 'year_to', 'content_type', 'country', 'item_id', 'from'].forEach((k) =>
      next.delete(k),
    );
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Auto-grow composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  const todayMonthDay = useMemo(() => {
    const now = new Date();
    return `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }, []);

  const { data: profile } = useQuery({ queryKey: ['profile'], queryFn: api.getProfile, staleTime: 60000 });
  const { data: overview } = useQuery({
    queryKey: ['analytics-overview', false, todayMonthDay, 0, 'recent', 0],
    queryFn: () =>
      api.getAnalyticsOverview({
        include_self: false,
        on_this_day: todayMonthDay,
        otd_seed: 0,
        photo_mode: 'recent',
        photo_seed: 0,
      }),
    staleTime: 60000,
  });
  const { data: llmCfg } = useQuery({ queryKey: ['llm-config'], queryFn: api.getLLMConfig });
  const { data: providersResp } = useQuery({ queryKey: ['llm-providers'], queryFn: api.listLLMProviders });
  const savedProviders = providersResp?.providers || [];

  const effectiveProviderId =
    selectedProviderId === '__default__' ? providersResp?.active_provider_id || 'none' : selectedProviderId;

  const { data: probedModels } = useQuery({
    queryKey: ['llm-provider-models', effectiveProviderId],
    queryFn: () => api.probeLLMProviderModels(effectiveProviderId),
    enabled: !IS_DEMO_MODE && Boolean(effectiveProviderId && effectiveProviderId !== 'none'),
    staleTime: 30000,
    retry: false,
  });

  const activeSavedProvider = savedProviders.find((p) => p.id === effectiveProviderId) || null;

  useEffect(() => {
    if (effectiveProviderId === 'none') {
      setSelectedModel('');
      return;
    }
    const defaultM = activeSavedProvider?.model || llmCfg?.model || '';
    setSelectedModel(defaultM);
  }, [effectiveProviderId, activeSavedProvider?.model, llmCfg?.model]);

  const { data: facets } = useQuery({ queryKey: ['items-facets'], queryFn: api.getFacets, staleTime: 60000 });
  const { data: sessions = [] } = useQuery({ queryKey: ['chat-sessions'], queryFn: api.listChatSessions });
  const { data: sessionDetail } = useQuery({
    queryKey: ['chat-session', activeSessionId],
    queryFn: () => api.getChatSession(activeSessionId!),
    enabled: Boolean(activeSessionId) && !streaming,
  });

  // Fetch scoped item title if arriving with ?item_id=
  const { data: scopedItemDetail } = useQuery({
    queryKey: ['item-detail', scope.itemId],
    queryFn: () => api.getItem(scope.itemId),
    enabled: Boolean(scope.itemId),
    staleTime: 60000,
  });

  const renameMutation = useMutation({
    mutationFn: ({ sid, title }: { sid: string; title: string }) => api.renameChatSession(sid, title),
    onSuccess: () => {
      setEditingSessionId(null);
      qc.invalidateQueries({ queryKey: ['chat-sessions'] });
      if (activeSessionId) qc.invalidateQueries({ queryKey: ['chat-session', activeSessionId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (sid: string) => api.deleteChatSession(sid),
    onSuccess: (_res, sid) => {
      if (activeSessionId === sid) setActiveSessionId(null);
      qc.invalidateQueries({ queryKey: ['chat-sessions'] });
    },
  });

  const messages: ChatMessageRecord[] = sessionDetail?.messages || [];

  // Smart auto-scroll during streaming and when new messages arrive
  useEffect(() => {
    const el = threadRef.current;
    if (!el || userScrolledUpRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, liveTurn?.assistantContent, liveTurn?.reasoning, liveTurn?.toolCalls.length]);

  const activeScopeCount = useMemo(() => {
    let n = 0;
    if (scope.domain) n++;
    if (scope.personId) n++;
    if (scope.yearFrom || scope.yearTo) n++;
    if (scope.contentType) n++;
    if (scope.country) n++;
    if (scope.itemId) n++;
    return n;
  }, [scope]);

  const selectedPersonObj = useMemo(
    () => (facets?.top_people || []).find((p) => p.person_id === scope.personId) || null,
    [facets?.top_people, scope.personId],
  );

  const filteredSessions = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, sessionSearch]);

  const buildFiltersPayload = (overrideScope?: Partial<ChatScope>): Record<string, unknown> => {
    const s = { ...scope, ...overrideScope };
    const filters: Record<string, unknown> = {};
    if (s.domain) filters.domain = s.domain;
    if (s.personId) filters.person_id = s.personId;
    if (s.yearFrom && /^\d{4}$/.test(s.yearFrom.trim())) filters.year_from = Number(s.yearFrom.trim());
    if (s.yearTo && /^\d{4}$/.test(s.yearTo.trim())) filters.year_to = Number(s.yearTo.trim());
    if (s.contentType) filters.content_type = s.contentType;
    if (s.country) filters.country = s.country;
    if (s.itemId) filters.item_id = s.itemId;
    return filters;
  };

  const sendMessage = async (textOverride?: string, overrideScope?: Partial<ChatScope>) => {
    const msg = (textOverride ?? input).trim();
    if (!msg || streaming) return;

    if (overrideScope) {
      setScope((prev) => ({ ...prev, ...overrideScope }));
    }
    if (textOverride === undefined) setInput('');
    setStreamError(null);
    setStreaming(true);
    userScrolledUpRef.current = false;
    setLiveTurn({
      userContent: msg,
      assistantContent: '',
      reasoning: '',
      toolCalls: [],
      retrievedSources: [],
      citations: [],
      warning: '',
    });

    const controller = new AbortController();
    abortRef.current = controller;
    let resolvedSessionId = activeSessionId;
    let capturedWarning = '';
    let savedMessageId = '';

    try {
      await streamChatMessage(
        {
          message: msg,
          session_id: activeSessionId,
          filters: buildFiltersPayload(overrideScope),
          provider_id: selectedProviderId === '__default__' ? null : selectedProviderId,
          model: effectiveProviderId === 'none' ? null : selectedModel.trim() || null,
        },
        {
          onSession: (s) => {
            resolvedSessionId = s.session_id;
            setActiveSessionId(s.session_id);
          },
          onToolCall: (tc) => {
            setLiveTurn((prev) => (prev ? { ...prev, toolCalls: [...prev.toolCalls, tc] } : prev));
          },
          onRetrieval: (ret) => {
            setLiveTurn((prev) => (prev ? { ...prev, retrievedSources: ret.sources || [] } : prev));
          },
          onReasoning: (delta) => {
            setLiveTurn((prev) => (prev ? { ...prev, reasoning: prev.reasoning + delta } : prev));
          },
          onChunk: (delta) => {
            setLiveTurn((prev) => (prev ? { ...prev, assistantContent: prev.assistantContent + delta } : prev));
          },
          onCitations: (c) => {
            capturedWarning = c.warning || '';
            setLiveTurn((prev) => (prev ? { ...prev, citations: c.citations || [], warning: capturedWarning } : prev));
          },
          onDone: (d) => {
            savedMessageId = d.message_id || '';
            if (savedMessageId && capturedWarning) {
              setLastWarningByMsgId((prev) => ({ ...prev, [savedMessageId]: capturedWarning }));
            }
            qc.invalidateQueries({ queryKey: ['chat-sessions'] });
          },
          onError: (detail) => {
            setStreamError(detail);
          },
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setStreamError((err as Error).message);
      }
    } finally {
      if (resolvedSessionId) {
        try {
          await qc.fetchQuery({
            queryKey: ['chat-session', resolvedSessionId],
            queryFn: () => api.getChatSession(resolvedSessionId!),
            staleTime: 0,
          });
        } catch {
          // ignore refetch error
        }
      }
      qc.invalidateQueries({ queryKey: ['chat-sessions'] });
      setStreaming(false);
      setLiveTurn(null);
      abortRef.current = null;
    }
  };

  // Dynamic Dashboard-inspired starter cards
  const starterCards = useMemo(() => {
    const kpis = overview?.kpis;
    const pillars = overview?.pillars;
    const otd = overview?.on_this_day;
    const topPeople = (facets?.top_people || []).filter((p) => !p.is_primary_user);
    const cards: {
      id: string;
      title: string;
      subtitle: string;
      prompt: string;
      icon: typeof Sparkles;
      tone: string;
      scopePatch?: Partial<ChatScope>;
    }[] = [];

    if ((otd?.total_count ?? 0) > 0 || (otd?.family_events?.length ?? 0) > 0) {
      cards.push({
        id: 'otd',
        title: `On This Day (${formatMonthDayLabel(todayMonthDay)})`,
        subtitle: `${(otd?.total_count ?? 0).toLocaleString()} items across ${otd?.distinct_years ?? 0} yrs`,
        prompt: `What happened on this day (${formatMonthDayLabel(todayMonthDay)}) across my archive and family milestones?`,
        icon: Sparkles,
        tone: 'amber',
      });
    }

    if ((pillars?.finance.transactions ?? 0) > 0) {
      const yr = pillars?.finance.max_year;
      cards.push({
        id: 'finance',
        title: 'Finance & Investing',
        subtitle: `${pillars!.finance.transactions.toLocaleString()} transactions · ${formatYearSpan(pillars!.finance.min_year, pillars!.finance.max_year)}`,
        prompt: yr
          ? `Summarize my ${yr} financial spending, top categories, and dividend income`
          : 'Summarize my financial history, top spending categories, and dividend growth',
        icon: Landmark,
        tone: 'emerald',
        scopePatch: { domain: 'Finance' },
      });
    }

    if (
      (pillars?.health.daily_days ?? 0) > 0 ||
      (pillars?.health.workouts ?? 0) > 0 ||
      (pillars?.health.clinical_records ?? 0) > 0
    ) {
      cards.push({
        id: 'health',
        title: 'Personal Health & Labs',
        subtitle: `${(pillars?.health.clinical_records ?? 0).toLocaleString()} clinical · ${(pillars?.health.daily_days ?? 0).toLocaleString()} biometric days`,
        prompt: 'Summarize my personal health trends, abnormal lab results, and workout history',
        icon: HeartPulse,
        tone: 'rose',
        scopePatch: { domain: 'Health' },
      });
    }

    if ((pillars?.genealogy.individuals ?? 0) > 0 || pillars?.genealogy.has_dna) {
      cards.push({
        id: 'family',
        title: 'Family & Heritage',
        subtitle: `${(pillars?.genealogy.individuals ?? 0).toLocaleString()} individuals · ${pillars?.genealogy.places_count ?? 0} ancestral places`,
        prompt: 'Summarize my family history, ancestral migration places, and DNA heritage',
        icon: GitFork,
        tone: 'violet',
      });
    }

    if ((pillars?.travel.location_points ?? 0) > 0) {
      const yr = kpis?.max_year;
      cards.push({
        id: 'travel',
        title: 'Travel & Places',
        subtitle: `${pillars!.travel.countries_count} countries · ${pillars!.travel.cities_count} cities`,
        prompt: yr ? `What places, countries, and cities did I visit in ${yr}?` : 'What countries and cities have I visited most?',
        icon: Globe2,
        tone: 'sky',
      });
    }

    if (topPeople.length > 0) {
      const p = topPeople[0];
      cards.push({
        id: 'person',
        title: `Memories with ${p.value}`,
        subtitle: `${p.count.toLocaleString()} shared items across your archive`,
        prompt: `Summarize my conversations, photos, and shared memories with ${p.value}`,
        icon: User,
        tone: 'teal',
        scopePatch: { personId: p.person_id },
      });
    }

    if (cards.length < 3) {
      cards.push({
        id: 'overview',
        title: 'Archive Overview',
        subtitle: `${(kpis?.total_items ?? 0).toLocaleString()} indexed items`,
        prompt: 'Give me an archive overview and breakdown by life domain and year',
        icon: Layers,
        tone: 'stone',
      });
    }

    return cards.slice(0, 6);
  }, [overview, facets?.top_people, todayMonthDay]);

  const firstName = useMemo(() => {
    const name = profile?.display_name?.trim();
    return name ? name.split(/\s+/)[0] || '' : '';
  }, [profile?.display_name]);

  const privacyBadge = useMemo(() => {
    if (IS_DEMO_MODE) {
      return { label: 'Interactive Demo · Local Data', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    }
    if (effectiveProviderId === 'none') {
      return { label: 'Zero-AI · Local SQLite', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    }
    const loc = activeSavedProvider?.locality || 'loopback';
    if (loc === 'loopback' || loc === 'local') {
      return { label: '100% Local LLM', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    }
    if (loc === 'lan') return { label: 'Private LAN LLM', cls: 'bg-sky-50 text-sky-800 border-sky-200' };
    return { label: 'Cloud LLM', cls: 'bg-amber-50 text-amber-900 border-amber-200' };
  }, [effectiveProviderId, activeSavedProvider?.locality]);

  const formatLocalityLabel = (locality: string) => {
    if (locality === 'loopback' || locality === 'local') return 'Local';
    if (locality === 'lan') return 'LAN';
    if (locality === 'cloud') return 'Cloud';
    return locality;
  };

  const reportsModelLoadState = Array.isArray(probedModels?.loaded_models);
  const isSelectedModelLoaded =
    !reportsModelLoadState || (selectedModel ? (probedModels?.loaded_models || []).includes(selectedModel) : false);

  const lastUserMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') return messages[i].content;
    }
    return null;
  }, [messages]);

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Sessions Sidebar */}
      <aside className="space-y-3 lg:col-span-3">
        <div className="rounded-2xl border border-stone-200 bg-white p-3.5 shadow-xs">
          <button
            type="button"
            onClick={() => {
              setActiveSessionId(null);
              setLiveTurn(null);
              setStreamError(null);
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800"
          >
            <MessageSquarePlus className="h-4 w-4" />
            New Chat Session
          </button>

          {/* Provider & Privacy Card */}
          <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-2.5 text-[11px]">
            <div className="flex items-center justify-between text-stone-600">
              <span className="font-medium">Model &amp; Privacy</span>
              <Link to="/settings" className="inline-flex items-center gap-0.5 text-teal-700 hover:underline">
                <Settings className="h-3 w-3" /> Settings
              </Link>
            </div>
            <div className="mt-1 truncate font-mono font-semibold text-stone-900">
              {IS_DEMO_MODE
                ? 'Interactive Demo · Simulated RAG'
                : effectiveProviderId === 'none'
                  ? 'Evidence-only (Zero-AI)'
                  : `${activeSavedProvider?.display_name || llmCfg?.provider || '—'} · ${selectedModel || activeSavedProvider?.model || '(select model)'}`}
            </div>
            <div className="mt-1.5 flex items-center gap-1.5">
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${privacyBadge.cls}`}>
                <Shield className="h-2.5 w-2.5" />
                {privacyBadge.label}
              </span>
            </div>
          </div>

          {/* Session Search */}
          {sessions.length > 3 && (
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={sessionSearch}
                onChange={(e) => setSessionSearch(e.target.value)}
                placeholder="Filter chats..."
                className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pr-7 pl-8 text-xs text-stone-800 placeholder:text-stone-400 focus:border-teal-500 focus:bg-white focus:outline-none"
              />
              {sessionSearch && (
                <button
                  type="button"
                  onClick={() => setSessionSearch('')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          {/* Session List */}
          <div className="mt-3 max-h-[460px] space-y-1 overflow-y-auto">
            {filteredSessions.length === 0 ? (
              <div className="py-6 text-center text-xs text-stone-400">
                {sessions.length === 0 ? 'No chat history yet.' : 'No matching sessions.'}
              </div>
            ) : (
              filteredSessions.map((s) => {
                const isEditing = editingSessionId === s.id;
                return (
                  <div
                    key={s.id}
                    className={`group flex items-center justify-between gap-1 rounded-xl px-2.5 py-2 text-xs transition-colors ${
                      activeSessionId === s.id
                        ? 'bg-teal-50 text-teal-950 ring-1 ring-teal-200'
                        : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (editingTitle.trim()) renameMutation.mutate({ sid: s.id, title: editingTitle.trim() });
                        }}
                        className="flex min-w-0 flex-1 items-center gap-1"
                      >
                        <input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingSessionId(null);
                          }}
                          className="min-w-0 flex-1 rounded border border-teal-400 bg-white px-1.5 py-0.5 text-xs text-stone-900 focus:outline-none"
                        />
                        <button type="submit" className="rounded p-1 text-teal-700 hover:bg-teal-100" title="Save">
                          <Check className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSessionId(null)}
                          className="rounded p-1 text-stone-400 hover:bg-stone-200"
                          title="Cancel"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setActiveSessionId(s.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate font-medium">{s.title}</div>
                          <div className="flex items-center gap-1.5 text-[10px] text-stone-400">
                            <span>{s.message_count} msgs</span>
                            {s.updated_at && <span>· {formatRelativeTime(s.updated_at)}</span>}
                          </div>
                        </button>
                        {!IS_DEMO_MODE && (
                          <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSessionId(s.id);
                                setEditingTitle(s.title);
                              }}
                              className="rounded p-1 text-stone-400 hover:bg-stone-200 hover:text-stone-700"
                              title="Rename session"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteMutation.mutate(s.id)}
                              className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-700"
                              title="Delete session"
                            >
                              <Trash2 className="h-3 w-3" />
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
        </div>
      </aside>

      {/* Chat Thread & Composer */}
      <section className="flex h-[calc(100vh-7.5rem)] min-h-[600px] flex-col rounded-2xl border border-stone-200 bg-white shadow-xs lg:col-span-9">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 px-5 py-3.5">
          <div>
            <h1 className="flex items-center gap-2 text-base font-semibold text-stone-900">
              <Bot className="h-4 w-4 text-teal-700" />
              Archive Chat
            </h1>
            <p className="text-xs text-stone-500">
              Grounded RAG &amp; structured tools across Documents, Finance, Health, Family, People &amp; Map with verified{' '}
              <code className="font-mono">[S1]</code> citations.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* In-Chat Model Switcher Pill */}
            {IS_DEMO_MODE ? (
              <div
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs"
                title="Simulated grounded archive chat in the static web demo. Download LifeScribe Atlas to connect Ollama, LM Studio, or cloud models."
              >
                <Cpu className="h-3.5 w-3.5 text-teal-700" />
                <span className="font-medium text-stone-800">Interactive Demo</span>
                <span className="text-stone-300">/</span>
                <span className="font-mono text-[11px] text-stone-600">Simulated Local RAG</span>
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
              </div>
            ) : (
            <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs">
              <Cpu className="h-3.5 w-3.5 text-teal-700" />
              <select
                value={selectedProviderId === '__default__' ? effectiveProviderId : selectedProviderId}
                onChange={(e) => setSelectedProviderId(e.target.value)}
                aria-label="Select LLM provider for chat"
                className="bg-transparent font-medium text-stone-800 focus:outline-none"
              >
                <option value="none">Evidence-only (Zero-AI)</option>
                {[...savedProviders]
                  .sort((a, b) => a.display_name.localeCompare(b.display_name, undefined, { sensitivity: 'base' }))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.display_name} ({formatLocalityLabel(p.locality)})
                    </option>
                  ))}
              </select>

              {effectiveProviderId !== 'none' && (
                <>
                  <span className="text-stone-300">/</span>
                  {probedModels?.models && probedModels.models.length > 0 ? (
                    <select
                      value={selectedModel}
                      onChange={(e) => setSelectedModel(e.target.value)}
                      aria-label="Select chat model"
                      className="max-w-[170px] bg-transparent font-mono text-[11px] text-stone-700 focus:outline-none"
                    >
                      {!probedModels.models.includes(selectedModel) && selectedModel && (
                        <option value={selectedModel}>{selectedModel}</option>
                      )}
                      {[...probedModels.models]
                        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
                        .map((m) => (
                          <option key={m} value={m}>
                            {reportsModelLoadState && (probedModels.loaded_models || []).includes(m)
                              ? `${m} (loaded)`
                              : m}
                          </option>
                        ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={selectedModel}
                      onChange={(e) => setSelectedModel(e.target.value)}
                      placeholder="model name"
                      aria-label="Chat model name"
                      className="w-28 bg-transparent font-mono text-[11px] text-stone-700 focus:outline-none"
                    />
                  )}
                  <span
                    className={`h-2 w-2 rounded-full ${
                      !probedModels?.online
                        ? 'bg-stone-300'
                        : isSelectedModelLoaded
                          ? 'bg-emerald-500'
                          : 'bg-amber-400'
                    }`}
                    title={
                      !probedModels?.online
                        ? probedModels?.error || 'Checking status…'
                        : isSelectedModelLoaded
                          ? `Online (${probedModels.models.length} models)`
                          : 'Server online · model not loaded yet (Atlas will auto-load on send, or load it in Unsloth Studio)'
                    }
                  />
                </>
              )}
            </div>
            )}

            {/* Scope Toggle Button */}
            <button
              type="button"
              onClick={() => setScopeOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                activeScopeCount > 0 || scopeOpen
                  ? 'border-teal-300 bg-teal-50 text-teal-900'
                  : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              Scope{activeScopeCount > 0 ? ` (${activeScopeCount})` : ''}
              {scopeOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>

            {/* Export Session */}
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => exportSessionMarkdown(sessionDetail?.title || 'LifeScribe Chat', messages)}
                className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-50 hover:text-stone-900"
                title="Export conversation as Markdown"
              >
                <Download className="h-3.5 w-3.5" />
                Export
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Multi-Dimensional Scope Bar */}
        {scopeOpen && (
          <div className="border-b border-stone-200 bg-stone-50/80 px-5 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={scope.domain}
                onChange={(e) => setScope((prev) => ({ ...prev, domain: e.target.value }))}
                aria-label="Scope to Life Domain"
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700 focus:border-teal-500 focus:outline-none"
              >
                <option value="">All Domains</option>
                {[...(facets?.domains || [])]
                  .sort((a, b) => String(a.value).localeCompare(String(b.value), undefined, { sensitivity: 'base' }))
                  .map((d) => (
                    <option key={String(d.value)} value={String(d.value)}>
                      Domain: {String(d.value)}
                    </option>
                  ))}
              </select>

              <select
                value={scope.personId}
                onChange={(e) => setScope((prev) => ({ ...prev, personId: e.target.value }))}
                aria-label="Scope to Person"
                className="max-w-[200px] rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700 focus:border-teal-500 focus:outline-none"
              >
                <option value="">All People</option>
                {(facets?.top_people || []).map((p) => (
                  <option key={p.person_id} value={p.person_id}>
                    {p.value} ({p.count})
                  </option>
                ))}
              </select>

              <select
                value={scope.contentType}
                onChange={(e) => setScope((prev) => ({ ...prev, contentType: e.target.value }))}
                aria-label="Scope to Content Type"
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700 focus:border-teal-500 focus:outline-none"
              >
                <option value="">All Types</option>
                {[...(facets?.content_types || [])]
                  .sort((a, b) =>
                    formatContentType(String(a.value)).localeCompare(formatContentType(String(b.value))),
                  )
                  .map((ct) => (
                    <option key={String(ct.value)} value={String(ct.value)}>
                      {formatContentType(String(ct.value))}
                    </option>
                  ))}
              </select>

              <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1">
                <span className="text-[11px] text-stone-400">Years</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={scope.yearFrom}
                  onChange={(e) => setScope((prev) => ({ ...prev, yearFrom: e.target.value.replace(/[^\d]/g, '') }))}
                  placeholder="From"
                  className="w-12 bg-transparent text-center font-mono text-xs text-stone-800 focus:outline-none"
                />
                <span className="text-stone-300">–</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={scope.yearTo}
                  onChange={(e) => setScope((prev) => ({ ...prev, yearTo: e.target.value.replace(/[^\d]/g, '') }))}
                  placeholder="To"
                  className="w-12 bg-transparent text-center font-mono text-xs text-stone-800 focus:outline-none"
                />
              </div>

              {activeScopeCount > 0 && (
                <button
                  type="button"
                  onClick={() => setScope(EMPTY_SCOPE)}
                  className="ml-auto text-xs font-medium text-teal-700 hover:underline"
                >
                  Clear all scope
                </button>
              )}
            </div>
          </div>
        )}

        {/* Active Scope / Handoff Context Chips (visible even when Scope Bar is collapsed) */}
        {(activeScopeCount > 0 || scope.fromHub) && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-stone-100 bg-teal-50/40 px-5 py-2 text-[11px]">
            {scope.fromHub && (
              <span className="inline-flex items-center gap-1 rounded-full bg-teal-100 px-2 py-0.5 font-medium text-teal-900">
                From {HUB_DISPLAY_NAMES[scope.fromHub] || scope.fromHub}
                <button
                  type="button"
                  onClick={() => setScope((p) => ({ ...p, fromHub: '' }))}
                  className="hover:text-teal-700"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
            {scope.domain && (
              <ScopeChip label={`Domain: ${scope.domain}`} onClear={() => setScope((p) => ({ ...p, domain: '' }))} />
            )}
            {scope.personId && (
              <ScopeChip
                label={`Person: ${selectedPersonObj?.value || scope.personId.slice(0, 8)}`}
                onClear={() => setScope((p) => ({ ...p, personId: '' }))}
              />
            )}
            {(scope.yearFrom || scope.yearTo) && (
              <ScopeChip
                label={`Years: ${scope.yearFrom || '…'}–${scope.yearTo || '…'}`}
                onClear={() => setScope((p) => ({ ...p, yearFrom: '', yearTo: '' }))}
              />
            )}
            {scope.contentType && (
              <ScopeChip
                label={`Type: ${formatContentType(scope.contentType)}`}
                onClear={() => setScope((p) => ({ ...p, contentType: '' }))}
              />
            )}
            {scope.country && (
              <ScopeChip label={`Country: ${scope.country}`} onClear={() => setScope((p) => ({ ...p, country: '' }))} />
            )}
            {scope.itemId && (
              <ScopeChip
                label={`Item: ${scopedItemDetail?.title || scope.itemId.slice(0, 10)}`}
                onClear={() => setScope((p) => ({ ...p, itemId: '' }))}
              />
            )}
          </div>
        )}

        {/* Messages Area */}
        <div
          ref={threadRef}
          onScroll={() => {
            const el = threadRef.current;
            if (!el) return;
            const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
            userScrolledUpRef.current = !nearBottom;
          }}
          className="flex-1 space-y-4 overflow-y-auto p-5"
        >
          {/* Dashboard-Inspired Data-Aware Welcome Canvas */}
          {messages.length === 0 && !liveTurn && (
            <div className="mx-auto max-w-3xl py-6">
              <div className="text-center">
                <h2 className="text-lg font-semibold tracking-tight text-stone-900">
                  {firstName ? `Ask your archive, ${firstName}` : 'Ask questions about your indexed life archive'}
                </h2>
                <p className="mt-1 text-xs text-stone-500">
                  {overview?.kpis?.total_items
                    ? `${formatYearSpan(overview.kpis.min_year, overview.kpis.max_year)} · ${overview.kpis.total_items.toLocaleString()} indexed items across ${overview.kpis.sources_count} source${overview.kpis.sources_count === 1 ? '' : 's'}.`
                    : 'Query documents, social history, media, finance, health, and family in one place.'}
                </p>

                {/* Active Pillar Badges */}
                {overview?.pillars && (
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
                    {(overview.pillars.finance.transactions ?? 0) > 0 && (
                      <Link
                        to="/finance"
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-900 hover:bg-emerald-100"
                      >
                        <Landmark className="h-3 w-3" /> Finance Ready
                      </Link>
                    )}
                    {((overview.pillars.health.daily_days ?? 0) > 0 ||
                      (overview.pillars.health.clinical_records ?? 0) > 0) && (
                      <Link
                        to="/health"
                        className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 font-medium text-rose-900 hover:bg-rose-100"
                      >
                        <HeartPulse className="h-3 w-3" /> Health Ready
                      </Link>
                    )}
                    {((overview.pillars.genealogy.individuals ?? 0) > 0 || overview.pillars.genealogy.has_dna) && (
                      <Link
                        to="/family"
                        className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 font-medium text-violet-900 hover:bg-violet-100"
                      >
                        <GitFork className="h-3 w-3" /> Family Ready
                      </Link>
                    )}
                    {(overview.pillars.travel.location_points ?? 0) > 0 && (
                      <Link
                        to="/map"
                        className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 font-medium text-sky-900 hover:bg-sky-100"
                      >
                        <Globe2 className="h-3 w-3" /> Travel Map Ready
                      </Link>
                    )}
                  </div>
                )}
              </div>

              {/* Pillar-Grouped Starter Prompt Cards */}
              <div className="mt-6 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {starterCards.map((card) => {
                  const Icon = card.icon;
                  const toneMap: Record<string, string> = {
                    amber: 'bg-amber-50 text-amber-700 border-amber-200',
                    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                    rose: 'bg-rose-50 text-rose-700 border-rose-200',
                    violet: 'bg-violet-50 text-violet-700 border-violet-200',
                    sky: 'bg-sky-50 text-sky-700 border-sky-200',
                    teal: 'bg-teal-50 text-teal-700 border-teal-200',
                    stone: 'bg-stone-100 text-stone-700 border-stone-200',
                  };
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => sendMessage(card.prompt, card.scopePatch)}
                      className="group flex flex-col justify-between rounded-2xl border border-stone-200 bg-stone-50/50 p-3.5 text-left transition-all hover:border-teal-300 hover:bg-white hover:shadow-xs"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`inline-flex rounded-lg border p-1.5 ${toneMap[card.tone] || toneMap.stone}`}>
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-stone-300 transition-transform group-hover:translate-x-0.5 group-hover:text-teal-700" />
                        </div>
                        <div className="mt-2.5 text-xs font-semibold text-stone-900">{card.title}</div>
                        <div className="mt-0.5 text-[11px] text-stone-500">{card.subtitle}</div>
                      </div>
                      <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-stone-600">{card.prompt}</p>
                    </button>
                  );
                })}
              </div>

              <p className="mt-5 text-center text-[11px] text-stone-400">
                Prefer using Claude Desktop, Gemini CLI, or Codex with your existing subscription? Copy the Local MCP config in{' '}
                <Link to="/settings" className="font-medium text-teal-700 underline">
                  Settings → AI, Embeddings &amp; MCP
                </Link>
                .
              </p>
            </div>
          )}

          {/* Persisted Messages */}
          {messages.map((m, idx) => (
            <MessageBubble
              key={m.id}
              msg={m}
              warning={lastWarningByMsgId[m.id]}
              isLatestAssistant={m.role === 'assistant' && idx === messages.length - 1 && !streaming}
              onInspect={(id) => setInspectItemId(id)}
              onRegenerate={
                lastUserMessage && !streaming
                  ? () => sendMessage(lastUserMessage)
                  : undefined
              }
              onInspectAll={(cites) => {
                const uniqueIds = Array.from(new Set(cites.map((c) => c.item_id).filter(Boolean)));
                if (uniqueIds.length === 1) {
                  setInspectItemId(uniqueIds[0]);
                } else if (uniqueIds.length > 1) {
                  setDrawerReq({
                    title: `Cited Sources (${uniqueIds.length} items)`,
                    subtitle: 'Archive items referenced in this answer',
                    filters: { q: cites[0]?.title?.split(/\s+/).slice(0, 3).join(' ') || undefined },
                  });
                }
              }}
            />
          ))}

          {/* Live Streaming Turn */}
          {liveTurn && (
            <>
              <div className="flex justify-end">
                <div className="max-w-2xl rounded-2xl bg-teal-700 px-4 py-2.5 text-sm text-white shadow-2xs">
                  {liveTurn.userContent}
                </div>
              </div>
              <div className="max-w-3xl space-y-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-4 text-sm">
                {liveTurn.toolCalls.length > 0 && <ToolCallTrace toolCalls={liveTurn.toolCalls} />}

                <InlineSummaryCards toolCalls={liveTurn.toolCalls} />

                {liveTurn.reasoning && (
                  <details open className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-600">
                    <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-stone-700">
                      <Brain className="h-3.5 w-3.5 text-violet-600" />
                      Model Reasoning
                    </summary>
                    <pre className="mt-2 whitespace-pre-wrap font-sans text-xs leading-relaxed text-stone-500">
                      {liveTurn.reasoning}
                    </pre>
                  </details>
                )}

                {liveTurn.assistantContent ? (
                  <MarkdownRenderer
                    content={liveTurn.assistantContent}
                    compact
                    onCitationClick={(marker) => {
                      const pool = liveTurn.citations.length > 0 ? liveTurn.citations : liveTurn.retrievedSources;
                      const match = pool.find((c) => c.marker === marker);
                      if (match?.item_id) setInspectItemId(match.item_id);
                    }}
                  />
                ) : (
                  <div className="flex items-center gap-2 text-xs text-stone-500">
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-teal-600" />
                    Searching archive &amp; composing grounded answer...
                  </div>
                )}

                {liveTurn.warning && <WarningBanner warning={liveTurn.warning} />}

                {(liveTurn.citations.length > 0 || liveTurn.retrievedSources.length > 0) && (
                  <CitationStrip
                    citations={liveTurn.citations.length > 0 ? liveTurn.citations : liveTurn.retrievedSources}
                    onInspect={(id) => setInspectItemId(id)}
                  />
                )}
              </div>
            </>
          )}

          {streamError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{streamError}</span>
            </div>
          )}
        </div>

        {/* Multi-Line Auto-Growing Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="border-t border-stone-200 bg-stone-50/40 p-3.5"
        >
          <div className="flex items-end gap-2">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              placeholder="Ask about your documents, finances, health, family, travel, or people... (Enter to send, Shift+Enter for newline)"
              disabled={streaming}
              className="max-h-40 flex-1 resize-none rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none disabled:opacity-60"
            />
            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-medium text-white hover:bg-rose-700"
              >
                <Square className="h-3.5 w-3.5" /> Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-teal-700 px-4 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" /> Send
              </button>
            )}
          </div>
        </form>
      </section>

      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={facets?.canonical_domains || []}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />

      <FilteredItemsDrawer
        request={drawerReq}
        canonicalDomains={facets?.canonical_domains || []}
        onClose={() => setDrawerReq(null)}
      />
    </div>
  );
}

function ScopeChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-white px-2.5 py-0.5 font-medium text-stone-700">
      {label}
      <button type="button" onClick={onClear} className="text-stone-400 hover:text-stone-800" title="Remove filter">
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}

function ToolCallTrace({ toolCalls }: { toolCalls: ChatToolCallRecord[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {toolCalls.map((tc, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/80 px-2 py-0.5 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
            title="Click to inspect tool arguments"
          >
            <Wrench className="h-3 w-3 text-teal-700" />
            <span>{TOOL_LABELS[tc.tool] || tc.tool}</span>
            {typeof tc.sources_added === 'number' && tc.sources_added > 0 && (
              <span className="rounded bg-white/80 px-1 font-mono text-[10px] text-teal-800">
                {tc.sources_added} src
              </span>
            )}
          </button>
        ))}
      </div>
      {expanded && (
        <div className="rounded-xl border border-stone-200 bg-white p-2.5 font-mono text-[11px] text-stone-600">
          {toolCalls.map((tc, i) => (
            <div key={i} className="truncate py-0.5">
              <span className="font-semibold text-teal-800">{tc.tool}</span>({JSON.stringify(tc.arguments || {})})
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function InlineSummaryCards({ toolCalls }: { toolCalls: ChatToolCallRecord[] }) {
  const summaries: ChatToolSummary[] = [];
  const seen = new Set<string>();
  for (const tc of toolCalls) {
    if (tc.summary && tc.summary.metrics && tc.summary.metrics.length > 0) {
      const key = `${tc.summary.kind}:${tc.summary.title}`;
      if (!seen.has(key)) {
        seen.add(key);
        summaries.push(tc.summary);
      }
    }
  }
  if (summaries.length === 0) return null;

  const toneStyles: Record<string, { border: string; iconBg: string; icon: typeof Landmark }> = {
    finance: { border: 'border-emerald-200 bg-emerald-50/40', iconBg: 'text-emerald-700', icon: Landmark },
    health: { border: 'border-rose-200 bg-rose-50/40', iconBg: 'text-rose-700', icon: HeartPulse },
    family: { border: 'border-violet-200 bg-violet-50/40', iconBg: 'text-violet-700', icon: GitFork },
    travel: { border: 'border-sky-200 bg-sky-50/40', iconBg: 'text-sky-700', icon: Globe2 },
    timeline: { border: 'border-amber-200 bg-amber-50/40', iconBg: 'text-amber-700', icon: BarChart3 },
  };

  return (
    <div className="space-y-2">
      {summaries.map((sum, idx) => {
        const style = toneStyles[sum.kind] || toneStyles.timeline;
        const Icon = style.icon;
        return (
          <div key={idx} className={`rounded-xl border p-3 ${style.border}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
                <Icon className={`h-3.5 w-3.5 ${style.iconBg}`} />
                <span>{sum.title}</span>
              </div>
              {sum.link && (
                <Link
                  to={sum.link}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
                >
                  Open Hub <ArrowRight className="h-3 w-3" />
                </Link>
              )}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {sum.metrics.map((m, mi) => (
                <div key={mi} className="rounded-lg bg-white/90 px-2.5 py-1.5 shadow-2xs">
                  <div className="text-[10px] font-medium text-stone-500">{m.label}</div>
                  <div className="truncate text-xs font-semibold text-stone-900">{m.value}</div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function WarningBanner({ warning }: { warning: string }) {
  const isAlert = /invalid citation|did not include/i.test(warning);
  return (
    <div
      className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] ${
        isAlert
          ? 'border-amber-200 bg-amber-50 text-amber-900'
          : 'border-stone-200 bg-white/80 text-stone-500'
      }`}
    >
      {isAlert ? (
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
      ) : (
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
      )}
      <span>{warning}</span>
    </div>
  );
}

function MessageBubble({
  msg,
  warning,
  isLatestAssistant,
  onInspect,
  onRegenerate,
  onInspectAll,
}: {
  msg: ChatMessageRecord;
  warning?: string;
  isLatestAssistant?: boolean;
  onInspect: (itemId: string) => void;
  onRegenerate?: () => void;
  onInspectAll?: (citations: ChatCitation[]) => void;
}) {
  const [copied, setCopied] = useState(false);

  if (msg.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-2xl whitespace-pre-wrap rounded-2xl bg-teal-700 px-4 py-2.5 text-sm text-white shadow-2xs">
          {msg.content}
        </div>
      </div>
    );
  }

  const exploreLinks = buildExploreLinks(msg.tool_calls || [], msg.citations || []);

  const handleCopy = () => {
    navigator.clipboard?.writeText(msg.content).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="max-w-3xl space-y-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-4 text-sm">
      {msg.tool_calls && msg.tool_calls.length > 0 && <ToolCallTrace toolCalls={msg.tool_calls} />}

      {msg.tool_calls && msg.tool_calls.length > 0 && <InlineSummaryCards toolCalls={msg.tool_calls} />}

      {msg.reasoning_content && (
        <details className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-600">
          <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-stone-700">
            <Brain className="h-3.5 w-3.5 text-violet-600" />
            Reasoning Trace
          </summary>
          <pre className="mt-2 whitespace-pre-wrap font-sans text-xs leading-relaxed text-stone-500">
            {msg.reasoning_content}
          </pre>
        </details>
      )}

      <MarkdownRenderer
        content={msg.content}
        compact
        onCitationClick={(marker) => {
          const match = (msg.citations || []).find((c) => c.marker === marker);
          if (match?.item_id) onInspect(match.item_id);
        }}
      />

      {warning && <WarningBanner warning={warning} />}

      {msg.citations && msg.citations.length > 0 && (
        <CitationStrip citations={msg.citations} onInspect={onInspect} onInspectAll={onInspectAll} />
      )}

      {/* Footer: Explore Further Deep Links + Message Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/80 pt-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {exploreLinks.map((lnk) => (
            <Link
              key={lnk.to}
              to={lnk.to}
              className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-white px-2.5 py-1 font-medium text-teal-800 transition-colors hover:bg-teal-50"
            >
              <span>{lnk.label}</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          ))}
        </div>

        <div className="flex items-center gap-1.5 text-stone-500">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-stone-200/70 hover:text-stone-800"
            title="Copy answer as Markdown"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          {isLatestAssistant && onRegenerate && (
            <button
              type="button"
              onClick={onRegenerate}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-stone-200/70 hover:text-stone-800"
              title="Regenerate response"
            >
              <RefreshCw className="h-3 w-3" />
              Regenerate
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function CitationStrip({
  citations,
  onInspect,
  onInspectAll,
}: {
  citations: ChatCitation[];
  onInspect: (id: string) => void;
  onInspectAll?: (citations: ChatCitation[]) => void;
}) {
  return (
    <div className="border-t border-stone-200 pt-2.5">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
          Cited Sources ({citations.length})
        </span>
        {onInspectAll && citations.length > 1 && (
          <button
            type="button"
            onClick={() => onInspectAll(citations)}
            className="text-[11px] font-medium text-teal-700 hover:underline"
          >
            Browse all →
          </button>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {citations.map((c, idx) => {
          const isMedia = c.content_type === 'photo' || c.content_type === 'video';
          const typeLabel = formatContentType(c.content_type);
          const platLabel = formatSourcePlatform(c.source_platform);
          return (
            <div
              key={`${c.marker}-${idx}`}
              className="group flex items-start gap-2.5 rounded-xl border border-stone-200 bg-white p-2.5 text-left text-xs transition-colors hover:border-teal-300 hover:bg-teal-50/30"
            >
              {isMedia && c.item_id ? (
                <button
                  type="button"
                  onClick={() => onInspect(c.item_id)}
                  className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-stone-200 bg-stone-100"
                >
                  <img
                    src={itemThumbnailUrl(c.item_id)}
                    alt={c.title}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute top-0.5 left-0.5 rounded bg-teal-900/85 px-1 font-mono text-[9px] font-semibold text-white">
                    {c.marker}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!c.item_id}
                  onClick={() => c.item_id && onInspect(c.item_id)}
                  className="shrink-0 rounded bg-teal-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-teal-900 hover:bg-teal-200 disabled:opacity-60"
                >
                  [{c.marker}]
                </button>
              )}

              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-1.5">
                  <button
                    type="button"
                    disabled={!c.item_id}
                    onClick={() => c.item_id && onInspect(c.item_id)}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left font-medium text-stone-900 hover:text-teal-800 disabled:opacity-60"
                  >
                    <FileText className="h-3 w-3 shrink-0 text-stone-400" />
                    <span className="truncate">{c.title}</span>
                  </button>
                  {c.item_id && (
                    <Link
                      to={`/reader?inspect=${encodeURIComponent(c.item_id)}`}
                      className="shrink-0 rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-teal-700"
                      title="Open in Reader"
                    >
                      <BookOpen className="h-3 w-3" />
                    </Link>
                  )}
                </div>

                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-stone-500">
                  {c.domain && <DomainBadge domain={c.domain} />}
                  {typeLabel && <span>{typeLabel}</span>}
                  {platLabel && <span>· {platLabel}</span>}
                  {c.primary_date && <span className="font-mono">· {c.primary_date.slice(0, 10)}</span>}
                </div>

                {c.snippet && c.snippet.trim().toLowerCase() !== c.title.trim().toLowerCase() && (
                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-stone-500">{c.snippet}</p>
                )}

                {c.locator && (
                  <div className="mt-0.5 truncate text-[10px] text-stone-400">{c.locator}</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
