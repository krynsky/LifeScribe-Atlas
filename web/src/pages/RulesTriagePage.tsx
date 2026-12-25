import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Filter,
  Loader2,
  Pencil,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  User,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { api, IS_DEMO_MODE, type ClassificationRule, type RulePreviewResponse } from '../api/client';
import { DomainBadge } from '../components/Badges';
import { DemoReadOnlyBanner } from '../components/DemoReadOnlyBanner';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import {
  ConceptMultiPicker,
  PersonMultiPicker,
  type PickedConcept,
  type PickedPerson,
} from '../components/RuleEntityPickers';
import { formatContentType, formatSourcePlatform } from '../lib/labels';

const RELATIONSHIP_OPTIONS = [
  { value: 'spouse', label: 'Spouse' },
  { value: 'partner', label: 'Partner' },
  { value: 'parent', label: 'Parent' },
  { value: 'child', label: 'Child' },
  { value: 'sibling', label: 'Sibling' },
  { value: 'family', label: 'Family' },
  { value: 'friend', label: 'Friend' },
  { value: 'colleague', label: 'Colleague' },
  { value: 'acquaintance', label: 'Acquaintance' },
];

const RELATIONSHIP_LABELS: Record<string, string> = Object.fromEntries(
  RELATIONSHIP_OPTIONS.map((r) => [r.value, r.label]),
);

function asStringArray(val: unknown): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((v) => String(v)).filter(Boolean);
  if (typeof val === 'string' && val.trim()) return [val.trim()];
  return [];
}

function asString(val: unknown): string {
  if (!val) return '';
  if (Array.isArray(val)) return val.map((v) => String(v)).filter(Boolean).join(', ');
  return String(val);
}

export function RulesTriagePage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<'rules' | 'triage' | 'ai_queue'>('rules');
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  // Saved Rules editor state
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleName, setRuleName] = useState('');
  const [priority, setPriority] = useState(100);
  const [condConcepts, setCondConcepts] = useState<PickedConcept[]>([]);
  const [includeDescendants, setIncludeDescendants] = useState(true);
  const [condPeople, setCondPeople] = useState<PickedPerson[]>([]);
  const [condRelationships, setCondRelationships] = useState<string[]>([]);
  const [condDomain, setCondDomain] = useState('');
  const [showAdvancedConds, setShowAdvancedConds] = useState(false);
  const [pathContains, setPathContains] = useState('');
  const [titleContains, setTitleContains] = useState('');
  const [extIn, setExtIn] = useState('');
  const [textMatches, setTextMatches] = useState('');
  const [condContentType, setCondContentType] = useState('');
  const [condPlatform, setCondPlatform] = useState('');
  const [legacyTagPresent, setLegacyTagPresent] = useState('');

  const [actionDomain, setActionDomain] = useState('');
  const [actionConcepts, setActionConcepts] = useState<PickedConcept[]>([]);
  const [actionExtraTags, setActionExtraTags] = useState('');
  const [actionPrivacy, setActionPrivacy] = useState('');
  const [actionContentType, setActionContentType] = useState('');

  const [overrideManualLocks, setOverrideManualLocks] = useState(false);
  const [previewResult, setPreviewResult] = useState<RulePreviewResponse | null>(null);
  const [previewLabel, setPreviewLabel] = useState<string>('');
  const [applyFeedback, setApplyFeedback] = useState('');

  // Bulk Triage state
  const [triageOnlyUnclassified, setTriageOnlyUnclassified] = useState(true);
  const [triageSearchInput, setTriageSearchInput] = useState('');
  const [triageQ, setTriageQ] = useState('');
  const [triageFilterDomain, setTriageFilterDomain] = useState('');
  const [triageFilterContentType, setTriageFilterContentType] = useState('');
  const [triageFilterPlatform, setTriageFilterPlatform] = useState('');
  const [triageFilterConcept, setTriageFilterConcept] = useState<PickedConcept[]>([]);
  const [triageFilterPerson, setTriageFilterPerson] = useState<PickedPerson[]>([]);
  const [triageOffset, setTriageOffset] = useState(0);
  const triageLimit = 50;

  const [triageSelected, setTriageSelected] = useState<string[]>([]);
  const [triageDomain, setTriageDomain] = useState('');
  const [triageAddConcepts, setTriageAddConcepts] = useState<PickedConcept[]>([]);
  const [triageExtraTags, setTriageExtraTags] = useState('');
  const [triagePrivacy, setTriagePrivacy] = useState('');
  const [triageFeedback, setTriageFeedback] = useState('');

  // AI Queue state
  const [selectedSuggestions, setSelectedSuggestions] = useState<string[]>([]);
  const [aiQueueNotice, setAiQueueNotice] = useState('');

  // Support URL prefill from DomainsPage Unclassified Triage (e.g., /rules?platform=digsby&cond_domain=Unclassified&action_domain=Communication)
  useEffect(() => {
    const prefillPlatform = searchParams.get('platform');
    const prefillCondDomain = searchParams.get('cond_domain');
    const prefillActionDomain = searchParams.get('action_domain');
    if (prefillPlatform || prefillCondDomain || prefillActionDomain) {
      setTab('rules');
      if (prefillPlatform) {
        setCondPlatform(prefillPlatform);
        setShowAdvancedConds(true);
      }
      if (prefillCondDomain) setCondDomain(prefillCondDomain);
      if (prefillActionDomain) setActionDomain(prefillActionDomain);
      if (prefillPlatform && prefillActionDomain) {
        setRuleName(`Classify ${formatSourcePlatform(prefillPlatform)} as ${prefillActionDomain}`);
      }
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const { data: status } = useQuery({ queryKey: ['system-status'], queryFn: api.getSystemStatus });
  const canonicalDomains = [...(status?.taxonomy.domains || [])].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }),
  );
  const canonicalContentTypes = [...(status?.taxonomy.content_types || [])].sort((a, b) =>
    formatContentType(a).localeCompare(formatContentType(b), undefined, { sensitivity: 'base' }),
  );
  const canonicalPlatforms = [...(status?.taxonomy.source_platforms || [])].sort((a, b) =>
    formatSourcePlatform(a).localeCompare(formatSourcePlatform(b), undefined, { sensitivity: 'base' }),
  );

  useEffect(() => {
    if (!triageDomain && canonicalDomains.length > 0) {
      const preferred = canonicalDomains.find((d) => d !== 'Unclassified' && d !== 'Misc') || canonicalDomains[0];
      setTriageDomain(preferred);
    }
  }, [canonicalDomains, triageDomain]);

  const { data: rules = [] } = useQuery({
    queryKey: ['rules'],
    queryFn: api.listRules,
  });

  const { data: triageItems, isLoading: triageLoading } = useQuery({
    queryKey: [
      'triage-items',
      {
        triageOnlyUnclassified,
        triageQ,
        triageFilterDomain,
        triageFilterContentType,
        triageFilterPlatform,
        conceptId: triageFilterConcept[0]?.id || '',
        personId: triageFilterPerson[0]?.id || '',
        triageOffset,
      },
    ],
    queryFn: () =>
      api.searchItems({
        q: triageQ || undefined,
        unclassified_only: triageOnlyUnclassified && !triageFilterDomain,
        domain: triageFilterDomain || undefined,
        content_type: triageFilterContentType || undefined,
        source_platform: triageFilterPlatform || undefined,
        concept_id: triageFilterConcept[0]?.id || undefined,
        person_id: triageFilterPerson[0]?.id || undefined,
        sort: 'updated_desc',
        offset: triageOffset,
        limit: triageLimit,
      }),
  });

  const { data: unclassifiedSummary } = useQuery({
    queryKey: ['triage-unclassified-count'],
    queryFn: () => api.searchItems({ unclassified_only: true, limit: 1 }),
  });

  const { data: aiSuggestions = [] } = useQuery({
    queryKey: ['ai-suggestions'],
    queryFn: () => api.listAISuggestions('pending'),
  });

  const { data: llmCfg } = useQuery({
    queryKey: ['llm-config'],
    queryFn: api.getLLMConfig,
  });

  const resetRuleEditor = () => {
    setEditingRuleId(null);
    setRuleName('');
    setPriority(100);
    setCondConcepts([]);
    setIncludeDescendants(true);
    setCondPeople([]);
    setCondRelationships([]);
    setCondDomain('');
    setPathContains('');
    setTitleContains('');
    setExtIn('');
    setTextMatches('');
    setCondContentType('');
    setCondPlatform('');
    setLegacyTagPresent('');
    setShowAdvancedConds(false);
    setActionDomain('');
    setActionConcepts([]);
    setActionExtraTags('');
    setActionPrivacy('');
    setActionContentType('');
    setPreviewResult(null);
    setPreviewLabel('');
  };

  const loadRuleIntoEditor = (rule: ClassificationRule, asDuplicate = false) => {
    const c = rule.conditions || {};
    const a = rule.actions || {};
    setEditingRuleId(asDuplicate ? null : rule.id);
    setRuleName(asDuplicate ? `${rule.name} (Copy)` : rule.name);
    setPriority(rule.priority);

    setCondConcepts(rule.resolved?.concepts || []);
    setIncludeDescendants(c.include_descendants !== false);
    setCondPeople(rule.resolved?.people || []);
    setCondRelationships(asStringArray(c.person_relationships));
    setCondDomain(asStringArray(c.domain_in)[0] || '');

    const pPath = asString(c.path_contains);
    const pTitle = asString(c.title_contains);
    const pExt = asStringArray(c.ext_in).join(', ');
    const pText = asString(c.text_matches);
    const pCt = asStringArray(c.content_type_in)[0] || '';
    const pPlat = asStringArray(c.source_platform_in)[0] || '';
    const pLegacyTag = asString(c.tag_present);

    setPathContains(pPath);
    setTitleContains(pTitle);
    setExtIn(pExt);
    setTextMatches(pText);
    setCondContentType(pCt);
    setCondPlatform(pPlat);
    setLegacyTagPresent(pLegacyTag);
    setShowAdvancedConds(Boolean(pPath || pTitle || pExt || pText || pCt || pPlat || pLegacyTag));

    setActionDomain(asString(a.set_domain));
    setActionConcepts(rule.resolved?.add_concepts || []);
    setActionExtraTags(
      Array.isArray(a.add_tags)
        ? a.add_tags
            .map((t) => (typeof t === 'string' ? t : String((t as { value?: string })?.value || '')))
            .filter(Boolean)
            .join(', ')
        : asString(a.add_tags),
    );
    setActionPrivacy(asString(a.set_privacy_label));
    setActionContentType(asString(a.set_content_type));
    setPreviewResult(null);
    setPreviewLabel('');
    setTab('rules');
  };

  const buildRulePayload = () => {
    const conditions: Record<string, unknown> = {};
    if (condConcepts.length > 0) {
      conditions.concept_ids = condConcepts.map((c) => c.id);
      conditions.include_descendants = includeDescendants;
    }
    if (condPeople.length > 0) {
      conditions.person_ids = condPeople.map((p) => p.id);
    }
    if (condRelationships.length > 0) {
      conditions.person_relationships = condRelationships;
    }
    if (condDomain) conditions.domain_in = [condDomain];
    if (pathContains.trim()) conditions.path_contains = pathContains.trim();
    if (titleContains.trim()) conditions.title_contains = titleContains.trim();
    if (extIn.trim()) {
      conditions.ext_in = extIn
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean);
    }
    if (textMatches.trim()) conditions.text_matches = textMatches.trim();
    if (condContentType) conditions.content_type_in = [condContentType];
    if (condPlatform) conditions.source_platform_in = [condPlatform];
    if (legacyTagPresent.trim()) conditions.tag_present = legacyTagPresent.trim();

    const actions: Record<string, unknown> = {};
    if (actionDomain) actions.set_domain = actionDomain;
    if (actionConcepts.length > 0) {
      actions.add_concept_ids = actionConcepts.map((c) => c.id);
    }
    if (actionExtraTags.trim()) {
      actions.add_tags = actionExtraTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    }
    if (actionPrivacy) actions.set_privacy_label = actionPrivacy;
    if (actionContentType) actions.set_content_type = actionContentType;
    return { conditions, actions };
  };

  const hasAnyCondition = () => {
    const { conditions } = buildRulePayload();
    return Object.keys(conditions).some((k) => k !== 'include_descendants');
  };

  const hasAnyAction = () => {
    const { actions } = buildRulePayload();
    return Object.keys(actions).length > 0;
  };

  const toggleRelationship = (rel: string) => {
    setCondRelationships((prev) => (prev.includes(rel) ? prev.filter((r) => r !== rel) : [...prev, rel]));
  };

  const invalidateArchive = () => {
    qc.invalidateQueries({ queryKey: ['items-search'] });
    qc.invalidateQueries({ queryKey: ['items-facets'] });
    qc.invalidateQueries({ queryKey: ['triage-items'] });
    qc.invalidateQueries({ queryKey: ['triage-unclassified-count'] });
    qc.invalidateQueries({ queryKey: ['taxonomy-concepts'] });
    qc.invalidateQueries({ queryKey: ['taxonomy-concepts-tree'] });
  };

  const previewAdhocMutation = useMutation({
    mutationFn: () => {
      const { conditions, actions } = buildRulePayload();
      return api.previewAdhocRule(conditions, actions, !overrideManualLocks);
    },
    onSuccess: (data) => {
      setPreviewResult(data);
      setPreviewLabel(editingRuleId ? 'Current edits' : 'Draft rule');
    },
  });

  const previewSavedMutation = useMutation({
    mutationFn: (rule: ClassificationRule) => api.previewRule(rule.id, !overrideManualLocks),
    onSuccess: (data, rule) => {
      setPreviewResult(data);
      setPreviewLabel(rule.name);
    },
  });

  const saveRuleMutation = useMutation({
    mutationFn: () => {
      const { conditions, actions } = buildRulePayload();
      if (editingRuleId) {
        return api.updateRule(editingRuleId, {
          name: ruleName.trim(),
          priority,
          conditions,
          actions,
        });
      }
      return api.createRule({
        name: ruleName.trim(),
        priority,
        enabled: true,
        conditions,
        actions,
      });
    },
    onSuccess: () => {
      const wasEditing = Boolean(editingRuleId);
      resetRuleEditor();
      qc.invalidateQueries({ queryKey: ['rules'] });
      setApplyFeedback(wasEditing ? 'Saved changes to rule.' : 'Created new classification rule.');
    },
  });

  const applyRuleMutation = useMutation({
    mutationFn: (ruleId: string) => api.applyRule(ruleId, !overrideManualLocks),
    onSuccess: (res) => {
      setApplyFeedback(
        `Matched ${res.matched} item(s), updated ${res.updated}${
          res.skipped_manual_domain > 0 ? ` (${res.skipped_manual_domain} manually locked skipped)` : ''
        }.`,
      );
      invalidateArchive();
    },
  });

  const applyAllMutation = useMutation({
    mutationFn: () => api.applyAllRules(!overrideManualLocks),
    onSuccess: (res) => {
      setApplyFeedback(`Evaluated ${res.rules_evaluated} enabled rule(s); updated ${res.total_updated} item(s).`);
      invalidateArchive();
    },
  });

  const toggleRuleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => api.updateRule(id, { enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }),
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (id: string) => api.deleteRule(id),
    onSuccess: (_res, id) => {
      if (editingRuleId === id) resetRuleEditor();
      qc.invalidateQueries({ queryKey: ['rules'] });
    },
  });

  const bulkTriageMutation = useMutation({
    mutationFn: () => {
      const combinedTags = [
        ...triageAddConcepts.map((c) => ({ tag_type: 'keyword', value: c.pref_label })),
        ...triageExtraTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .map((value) => ({ tag_type: 'keyword', value })),
      ];
      return api.bulkTriage({
        item_ids: triageSelected,
        domain: triageDomain || null,
        privacy_label: triagePrivacy || null,
        add_tags: combinedTags.length > 0 ? combinedTags : undefined,
      });
    },
    onSuccess: (res) => {
      setTriageFeedback(`Updated ${res.updated} item(s) with manual domain lock.`);
      setTriageSelected([]);
      setTriageAddConcepts([]);
      setTriageExtraTags('');
      invalidateArchive();
    },
  });

  const generateAiMutation = useMutation({
    mutationFn: () => api.generateAISuggestions(10),
    onSuccess: (res) => {
      setAiQueueNotice(
        `Evaluated ${res.candidates_evaluated} item(s); queued ${res.suggestions_created} reviewable suggestion(s).`,
      );
      qc.invalidateQueries({ queryKey: ['ai-suggestions'] });
    },
  });

  const approveAiMutation = useMutation({
    mutationFn: (ids: string[]) => api.approveAISuggestions(ids),
    onSuccess: (res) => {
      setSelectedSuggestions([]);
      setAiQueueNotice(`Approved ${res.approved} suggestion(s) (${res.skipped_manual} manually locked skipped).`);
      qc.invalidateQueries();
    },
  });

  const rejectAiMutation = useMutation({
    mutationFn: (ids: string[]) => api.rejectAISuggestions(ids),
    onSuccess: (res) => {
      setSelectedSuggestions([]);
      setAiQueueNotice(`Rejected ${res.rejected} suggestion(s).`);
      qc.invalidateQueries({ queryKey: ['ai-suggestions'] });
    },
  });

  const hasTriageFilters = Boolean(
    triageQ ||
      triageFilterDomain ||
      triageFilterContentType ||
      triageFilterPlatform ||
      triageFilterConcept.length > 0 ||
      triageFilterPerson.length > 0,
  );

  const promoteTriageFilterToRule = () => {
    resetRuleEditor();
    const parts: string[] = [];
    if (triageFilterConcept.length > 0) {
      setCondConcepts(triageFilterConcept);
      setIncludeDescendants(true);
      parts.push(triageFilterConcept[0].pref_label);
    }
    if (triageFilterPerson.length > 0) {
      setCondPeople(triageFilterPerson);
      parts.push(triageFilterPerson[0].display_name);
    }
    if (triageFilterDomain) {
      setCondDomain(triageFilterDomain);
      parts.push(triageFilterDomain);
    }
    if (triageFilterContentType) {
      setCondContentType(triageFilterContentType);
      setShowAdvancedConds(true);
      parts.push(formatContentType(triageFilterContentType));
    }
    if (triageFilterPlatform) {
      setCondPlatform(triageFilterPlatform);
      setShowAdvancedConds(true);
      parts.push(formatSourcePlatform(triageFilterPlatform));
    }
    if (triageQ) {
      setTextMatches(triageQ);
      setShowAdvancedConds(true);
      parts.push(`"${triageQ}"`);
    }
    if (triageDomain) {
      setActionDomain(triageDomain);
    }
    setRuleName(parts.length > 0 ? `${parts.join(' + ')} → ${triageDomain || 'Domain'}` : '');
    setTab('rules');
  };

  const queueItems = triageItems?.items || [];
  const triageTotal = triageItems?.total ?? queueItems.length;
  const unclassifiedTotal = unclassifiedSummary?.total ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-stone-900">Classification Rules & Bulk Triage</h1>
          <p className="mt-1 text-sm text-stone-600">
            Route items into Life Domains automatically using your curated Tags, People, Relationships, and file patterns — zero LLM required.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-stone-200 bg-white p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setTab('rules')}
            className={`rounded-lg px-3.5 py-1.5 ${tab === 'rules' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'}`}
          >
            Saved Rules ({rules.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('triage')}
            className={`rounded-lg px-3.5 py-1.5 ${tab === 'triage' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'}`}
          >
            Bulk Triage ({unclassifiedTotal.toLocaleString()})
          </button>
          <button
            type="button"
            onClick={() => setTab('ai_queue')}
            className={`rounded-lg px-3.5 py-1.5 ${tab === 'ai_queue' ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'}`}
          >
            AI Review Queue ({aiSuggestions.length})
          </button>
        </div>
      </div>

      <DemoReadOnlyBanner section="Classification rules & triage" />

      {/* TAB 1: SAVED CLASSIFICATION RULES */}
      {tab === 'rules' && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Pane: Saved Rules List */}
          <section className={`space-y-3 ${IS_DEMO_MODE ? 'lg:col-span-12' : 'lg:col-span-7'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-xs">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-semibold text-stone-900">Saved Auto-Classification Rules</h2>
                {!IS_DEMO_MODE && (
                  <button
                    type="button"
                    onClick={resetRuleEditor}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> New Rule
                  </button>
                )}
              </div>

              {!IS_DEMO_MODE && (
                <div className="flex flex-wrap items-center gap-3">
                  <label
                    className="flex items-center gap-1.5 text-[11px] text-stone-600"
                    title="By default, items whose Life Domain was manually set are skipped."
                  >
                    <input
                      type="checkbox"
                      checked={overrideManualLocks}
                      onChange={(e) => setOverrideManualLocks(e.target.checked)}
                      className="rounded border-stone-300 text-teal-700"
                    />
                    Override manual locks
                  </label>
                  <button
                    type="button"
                    onClick={() => applyAllMutation.mutate()}
                    disabled={rules.length === 0 || applyAllMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
                  >
                    {applyAllMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    Apply All Enabled
                  </button>
                </div>
              )}
            </div>

            {applyFeedback && (
              <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800">
                <span>{applyFeedback}</span>
                <button type="button" onClick={() => setApplyFeedback('')} className="text-emerald-700 hover:text-emerald-900">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {rules.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-10 text-center text-sm text-stone-500">
                <p className="font-medium text-stone-700">No saved classification rules yet</p>
                <p className="mt-1 text-xs text-stone-500">
                  Build a rule on the right to map your curated Tags, People, Relationships, or file patterns to Life Domains.
                </p>
              </div>
            ) : (
              rules.map((rule) => {
                const c = rule.conditions || {};
                const a = rule.actions || {};
                const isEditing = editingRuleId === rule.id;
                const resolvedConcepts = rule.resolved?.concepts || [];
                const resolvedPeople = rule.resolved?.people || [];
                const resolvedAddConcepts = rule.resolved?.add_concepts || [];
                const rels = asStringArray(c.person_relationships);
                const condDomains = asStringArray(c.domain_in);
                const condTypes = asStringArray(c.content_type_in);
                const condPlats = asStringArray(c.source_platform_in);
                const condExts = asStringArray(c.ext_in);
                const legacyTags = asStringArray(c.tag_present);
                const rawAddTags = Array.isArray(a.add_tags)
                  ? a.add_tags
                      .map((t) => (typeof t === 'string' ? t : String((t as { value?: string })?.value || '')))
                      .filter(Boolean)
                  : asStringArray(a.add_tags);

                return (
                  <div
                    key={rule.id}
                    className={`rounded-2xl border bg-white p-4 text-xs shadow-xs transition-colors ${
                      isEditing ? 'border-teal-500 ring-1 ring-teal-500/30' : 'border-stone-200'
                    } ${!rule.enabled ? 'opacity-65' : ''}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-stone-900">{rule.name}</span>
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-600">
                            priority {rule.priority}
                          </span>
                          {IS_DEMO_MODE ? (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                rule.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'
                              }`}
                            >
                              {rule.enabled ? 'Enabled' : 'Disabled'}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => toggleRuleMutation.mutate({ id: rule.id, enabled: !rule.enabled })}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                rule.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'
                              }`}
                            >
                              {rule.enabled ? 'Enabled' : 'Disabled'}
                            </button>
                          )}
                        </div>

                        {/* IF pills */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                            IF
                          </span>
                          {resolvedConcepts.map((rc) => (
                            <span
                              key={rc.id}
                              className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-900"
                            >
                              <Tag className="h-2.5 w-2.5 text-teal-700" />
                              {rc.pref_label}
                              {c.include_descendants !== false && (
                                <span className="text-[10px] font-normal text-teal-600">+subtags</span>
                              )}
                            </span>
                          ))}
                          {resolvedPeople.map((rp) => (
                            <span
                              key={rp.id}
                              className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-900"
                            >
                              <User className="h-2.5 w-2.5 text-indigo-700" />
                              {rp.display_name}
                            </span>
                          ))}
                          {rels.map((rel) => (
                            <span
                              key={rel}
                              className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-900"
                            >
                              <Users className="h-2.5 w-2.5 text-violet-700" />
                              {RELATIONSHIP_LABELS[rel] || rel}
                            </span>
                          ))}
                          {condDomains.map((d) => (
                            <span
                              key={d}
                              className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900"
                            >
                              Domain: {d}
                            </span>
                          ))}
                          {condTypes.map((ct) => (
                            <span
                              key={ct}
                              className="rounded-full border border-stone-200 bg-stone-100 px-2 py-0.5 text-[11px] text-stone-700"
                            >
                              Type: {formatContentType(ct)}
                            </span>
                          ))}
                          {condPlats.map((p) => (
                            <span
                              key={p}
                              className="rounded-full border border-stone-200 bg-stone-100 px-2 py-0.5 text-[11px] text-stone-700"
                            >
                              Platform: {formatSourcePlatform(p)}
                            </span>
                          ))}
                          {Boolean(c.path_contains) && (
                            <span className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[10px] text-stone-700">
                              path ~ "{asString(c.path_contains)}"
                            </span>
                          )}
                          {Boolean(c.title_contains) && (
                            <span className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[10px] text-stone-700">
                              title ~ "{asString(c.title_contains)}"
                            </span>
                          )}
                          {condExts.length > 0 && (
                            <span className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[10px] text-stone-700">
                              ext: {condExts.join(', ')}
                            </span>
                          )}
                          {Boolean(c.text_matches) && (
                            <span className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[10px] text-stone-700">
                              text /{asString(c.text_matches)}/
                            </span>
                          )}
                          {legacyTags.map((lt) => (
                            <span
                              key={lt}
                              className="rounded-full border border-teal-200 bg-teal-50/60 px-2 py-0.5 text-[11px] text-teal-800"
                            >
                              tag: {lt}
                            </span>
                          ))}
                        </div>

                        {/* THEN pills */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-0.5 rounded bg-teal-700 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                            THEN <ArrowRight className="h-2.5 w-2.5" />
                          </span>
                          {Boolean(a.set_domain) && (
                            <DomainBadge domain={String(a.set_domain)} source="custom_rule" />
                          )}
                          {resolvedAddConcepts.map((ac) => (
                            <span
                              key={ac.id}
                              className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800"
                            >
                              +{ac.pref_label}
                            </span>
                          ))}
                          {rawAddTags.map((t) => (
                            <span
                              key={t}
                              className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800"
                            >
                              +{t}
                            </span>
                          ))}
                          {Boolean(a.set_content_type) && (
                            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-700">
                              Type → {formatContentType(String(a.set_content_type))}
                            </span>
                          )}
                          {Boolean(a.set_privacy_label) && (
                            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-700">
                              Privacy → {String(a.set_privacy_label)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Rule Actions */}
                      {!IS_DEMO_MODE && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => previewSavedMutation.mutate(rule)}
                          disabled={previewSavedMutation.isPending}
                          className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                          title="Preview matching items"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => loadRuleIntoEditor(rule, false)}
                          className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                          title="Edit rule"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => loadRuleIntoEditor(rule, true)}
                          className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                          title="Duplicate rule"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => applyRuleMutation.mutate(rule.id)}
                          disabled={applyRuleMutation.isPending}
                          className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-900 hover:bg-teal-100"
                        >
                          <Play className="h-3 w-3" /> Apply
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Delete rule "${rule.name}"?`)) {
                              deleteRuleMutation.mutate(rule.id);
                            }
                          }}
                          className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-700"
                          title="Delete rule"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </section>

          {/* Right Pane: Visual Rule Builder / Editor */}
          {!IS_DEMO_MODE && (
          <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-5 lg:self-start">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
                <SlidersHorizontal className="h-4 w-4 text-teal-700" />
                {editingRuleId ? 'Edit Classification Rule' : 'Create Classification Rule'}
              </div>
              {editingRuleId && (
                <button
                  type="button"
                  onClick={resetRuleEditor}
                  className="text-xs font-medium text-stone-500 hover:text-stone-800"
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div className="grid gap-3 text-xs sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block font-medium text-stone-700">Rule Name</label>
                <input
                  type="text"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="e.g. Family Photos → Personal & Family"
                  className="w-full rounded-lg border border-stone-300 px-3 py-1.5 focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-stone-700">Priority</label>
                <input
                  type="number"
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                  className="w-full rounded-lg border border-stone-300 px-3 py-1.5 focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>

            {/* IF: Taxonomy & People */}
            <div className="space-y-3 rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 text-xs">
              <div>
                <div className="font-semibold text-stone-800">IF — Tags, People & Current Domain</div>
                <p className="text-[11px] text-stone-500">All filled criteria must match (within a list, any selected item matches).</p>
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700">Canonical Tags</label>
                <ConceptMultiPicker
                  selected={condConcepts}
                  onChange={setCondConcepts}
                  placeholder="Search curated tags from Tags & Vocabulary..."
                />
                {condConcepts.length > 0 && (
                  <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-stone-600">
                    <input
                      type="checkbox"
                      checked={includeDescendants}
                      onChange={(e) => setIncludeDescendants(e.target.checked)}
                      className="rounded border-stone-300 text-teal-700"
                    />
                    Include child tags in hierarchy (sub-tags & merged aliases)
                  </label>
                )}
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700">People</label>
                <PersonMultiPicker
                  selected={condPeople}
                  onChange={setCondPeople}
                  placeholder="Search people from People directory..."
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700">Person Relationship</label>
                <div className="flex flex-wrap gap-1.5">
                  {RELATIONSHIP_OPTIONS.map((rel) => {
                    const active = condRelationships.includes(rel.value);
                    return (
                      <button
                        key={rel.value}
                        type="button"
                        onClick={() => toggleRelationship(rel.value)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-violet-600 bg-violet-600 text-white'
                            : 'border-stone-300 bg-white text-stone-600 hover:bg-stone-100'
                        }`}
                      >
                        {rel.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700">Current Life Domain</label>
                <select
                  value={condDomain}
                  onChange={(e) => setCondDomain(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                >
                  <option value="">Any current Life Domain</option>
                  {canonicalDomains.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              {/* Collapsible File & Content Criteria */}
              <div className="border-t border-stone-200 pt-2.5">
                <button
                  type="button"
                  onClick={() => setShowAdvancedConds((v) => !v)}
                  className="flex w-full items-center justify-between text-left text-[11px] font-semibold text-stone-700 hover:text-stone-900"
                >
                  <span>File, Content & Platform Criteria (optional)</span>
                  {showAdvancedConds ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>

                {showAdvancedConds && (
                  <div className="mt-2.5 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={condContentType}
                        onChange={(e) => setCondContentType(e.target.value)}
                        className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                      >
                        <option value="">Any content type</option>
                        {canonicalContentTypes.map((ct) => (
                          <option key={ct} value={ct}>
                            {formatContentType(ct)}
                          </option>
                        ))}
                      </select>
                      <select
                        value={condPlatform}
                        onChange={(e) => setCondPlatform(e.target.value)}
                        className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                      >
                        <option value="">Any source platform</option>
                        {canonicalPlatforms.map((p) => (
                          <option key={p} value={p}>
                            {formatSourcePlatform(p)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      value={pathContains}
                      onChange={(e) => setPathContains(e.target.value)}
                      placeholder="Path contains (e.g. Kaiser, Taxes/2024)"
                      className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={titleContains}
                      onChange={(e) => setTitleContains(e.target.value)}
                      placeholder="Title contains"
                      className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={extIn}
                      onChange={(e) => setExtIn(e.target.value)}
                      placeholder="Extensions (comma-separated, e.g. .pdf, .docx)"
                      className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={textMatches}
                      onChange={(e) => setTextMatches(e.target.value)}
                      placeholder="Text matches (regex or phrase)"
                      className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                    />
                    {legacyTagPresent && (
                      <input
                        type="text"
                        value={legacyTagPresent}
                        onChange={(e) => setLegacyTagPresent(e.target.value)}
                        placeholder="Legacy raw tag text"
                        className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                      />
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* THEN: Actions */}
            <div className="space-y-2.5 rounded-xl border border-teal-200 bg-teal-50/40 p-3.5 text-xs">
              <div className="font-semibold text-teal-950">THEN — Actions</div>
              <div>
                <label className="mb-1 block font-medium text-teal-900">Set Life Domain</label>
                <select
                  value={actionDomain}
                  onChange={(e) => setActionDomain(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                >
                  <option value="">Keep current domain...</option>
                  {canonicalDomains.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block font-medium text-teal-900">Add Canonical Tags</label>
                <ConceptMultiPicker
                  selected={actionConcepts}
                  onChange={setActionConcepts}
                  placeholder="Pick canonical tags to apply..."
                />
                <input
                  type="text"
                  value={actionExtraTags}
                  onChange={(e) => setActionExtraTags(e.target.value)}
                  placeholder="Or type new tags (comma-separated, auto-added to Tags)"
                  className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block font-medium text-teal-900">Set Privacy</label>
                  <select
                    value={actionPrivacy}
                    onChange={(e) => setActionPrivacy(e.target.value)}
                    className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">Keep privacy</option>
                    <option value="private">Private</option>
                    <option value="shareable">Shareable</option>
                    <option value="publishable">Publishable</option>
                    <option value="restricted">Restricted</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-teal-900">Set Content Type</label>
                  <select
                    value={actionContentType}
                    onChange={(e) => setActionContentType(e.target.value)}
                    className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">Keep content type</option>
                    {canonicalContentTypes.map((ct) => (
                      <option key={ct} value={ct}>
                        {formatContentType(ct)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {(previewAdhocMutation.isError || saveRuleMutation.isError) && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {((previewAdhocMutation.error || saveRuleMutation.error) as Error).message}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => previewAdhocMutation.mutate()}
                disabled={previewAdhocMutation.isPending || !hasAnyCondition()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
              >
                {previewAdhocMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                Preview Matches
              </button>
              <button
                type="button"
                onClick={() => saveRuleMutation.mutate()}
                disabled={saveRuleMutation.isPending || !ruleName.trim() || !hasAnyCondition() || !hasAnyAction()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
              >
                {editingRuleId ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {editingRuleId ? 'Save Changes' : 'Save Rule'}
              </button>
            </div>

            {/* Live Impact Preview */}
            {previewResult && (
              <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-stone-800">
                    Preview{previewLabel ? ` (${previewLabel})` : ''}: {previewResult.match_count.toLocaleString()} match
                    {previewResult.match_count === 1 ? '' : 'es'}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewResult(null)}
                    className="text-stone-400 hover:text-stone-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-stone-600">
                  <span className="font-medium text-teal-800">
                    {previewResult.would_change_count.toLocaleString()} would update
                  </span>
                  {previewResult.manual_locked_count > 0 && (
                    <span className="text-amber-700">
                      • {previewResult.manual_locked_count.toLocaleString()} manually locked
                      {overrideManualLocks ? ' (will override)' : ' (skipped)'}
                    </span>
                  )}
                </div>
                {previewResult.samples.length > 0 && (
                  <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto text-[11px] text-stone-600">
                    {previewResult.samples.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => setInspectItemId(s.id)}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left hover:bg-white"
                        >
                          <span className="min-w-0 truncate">
                            <strong className="text-stone-900">{s.title}</strong>{' '}
                            <span className="font-mono text-[10px] text-stone-400">{s.canonical_path}</span>
                          </span>
                          <DomainBadge domain={s.domain} source={s.domain_source} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
          )}
        </div>
      )}

      {/* TAB 2: BULK TRIAGE */}
      {tab === 'triage' && (
        <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          {/* Filter Bar */}
          <div className="space-y-3 border-b border-stone-100 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs font-medium text-stone-700">
                  <input
                    type="checkbox"
                    checked={triageOnlyUnclassified && !triageFilterDomain}
                    onChange={(e) => {
                      setTriageOnlyUnclassified(e.target.checked);
                      if (e.target.checked) setTriageFilterDomain('');
                      setTriageOffset(0);
                      setTriageSelected([]);
                    }}
                    className="rounded border-stone-300 text-teal-700"
                  />
                  Show only Misc & Unclassified
                </label>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
                  <input
                    type="text"
                    value={triageSearchInput}
                    onChange={(e) => setTriageSearchInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setTriageQ(triageSearchInput.trim());
                        setTriageOffset(0);
                      }
                    }}
                    placeholder="Search title or text (Enter)..."
                    className="w-56 rounded-lg border border-stone-300 bg-white py-1.5 pl-8 pr-2.5 text-xs focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                {hasTriageFilters && (
                  <>
                    {!IS_DEMO_MODE && (
                      <button
                        type="button"
                        onClick={promoteTriageFilterToRule}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                      >
                        <Wand2 className="h-3.5 w-3.5" /> Save Filter as Rule
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setTriageSearchInput('');
                        setTriageQ('');
                        setTriageFilterDomain('');
                        setTriageFilterContentType('');
                        setTriageFilterPlatform('');
                        setTriageFilterConcept([]);
                        setTriageFilterPerson([]);
                        setTriageOffset(0);
                      }}
                      className="rounded-lg px-2.5 py-1.5 text-xs text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                    >
                      Clear filters
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-5">
              <ConceptMultiPicker
                selected={triageFilterConcept}
                onChange={(next) => {
                  setTriageFilterConcept(next);
                  setTriageOffset(0);
                  setTriageSelected([]);
                }}
                placeholder="Filter by canonical tag..."
                single
              />
              <PersonMultiPicker
                selected={triageFilterPerson}
                onChange={(next) => {
                  setTriageFilterPerson(next);
                  setTriageOffset(0);
                  setTriageSelected([]);
                }}
                placeholder="Filter by person..."
                single
              />
              <select
                value={triageFilterDomain}
                onChange={(e) => {
                  setTriageFilterDomain(e.target.value);
                  if (e.target.value) setTriageOnlyUnclassified(false);
                  setTriageOffset(0);
                  setTriageSelected([]);
                }}
                className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              >
                <option value="">All Life Domains</option>
                {canonicalDomains.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <select
                value={triageFilterContentType}
                onChange={(e) => {
                  setTriageFilterContentType(e.target.value);
                  setTriageOffset(0);
                  setTriageSelected([]);
                }}
                className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              >
                <option value="">All content types</option>
                {canonicalContentTypes.map((ct) => (
                  <option key={ct} value={ct}>
                    {formatContentType(ct)}
                  </option>
                ))}
              </select>
              <select
                value={triageFilterPlatform}
                onChange={(e) => {
                  setTriageFilterPlatform(e.target.value);
                  setTriageOffset(0);
                  setTriageSelected([]);
                }}
                className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              >
                <option value="">All platforms</option>
                {canonicalPlatforms.map((p) => (
                  <option key={p} value={p}>
                    {formatSourcePlatform(p)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Bulk Assign Bar */}
          {IS_DEMO_MODE ? (
            <div className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs font-medium text-stone-700">
              <Filter className="h-3.5 w-3.5 text-teal-700" />
              <span>{triageTotal.toLocaleString()} matching item(s) — click any row to inspect</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50/70 p-3 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-stone-700 pt-1">
                <Filter className="h-3.5 w-3.5 text-teal-700" />
                <span>
                  {triageSelected.length} selected of {triageTotal.toLocaleString()} matching
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={triageDomain}
                  onChange={(e) => setTriageDomain(e.target.value)}
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                >
                  <option value="">Keep domain</option>
                  {canonicalDomains.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <div className="w-52">
                  <ConceptMultiPicker
                    selected={triageAddConcepts}
                    onChange={setTriageAddConcepts}
                    placeholder="Add canonical tags..."
                  />
                </div>
                <input
                  type="text"
                  value={triageExtraTags}
                  onChange={(e) => setTriageExtraTags(e.target.value)}
                  placeholder="Or new tags (comma-sep)"
                  className="w-40 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                />
                <select
                  value={triagePrivacy}
                  onChange={(e) => setTriagePrivacy(e.target.value)}
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
                >
                  <option value="">Keep privacy</option>
                  <option value="private">Private</option>
                  <option value="shareable">Shareable</option>
                  <option value="publishable">Publishable</option>
                  <option value="restricted">Restricted</option>
                </select>
                <button
                  type="button"
                  disabled={triageSelected.length === 0 || bulkTriageMutation.isPending}
                  onClick={() => bulkTriageMutation.mutate()}
                  className="rounded-lg bg-teal-700 px-3.5 py-1.5 font-medium text-white hover:bg-teal-800 disabled:opacity-40"
                >
                  Assign to {triageSelected.length} selected
                </button>
              </div>
            </div>
          )}

          {triageFeedback && (
            <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <span>{triageFeedback}</span>
              <button type="button" onClick={() => setTriageFeedback('')} className="text-emerald-700">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {triageLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-stone-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading items...
            </div>
          ) : queueItems.length === 0 ? (
            <div className="py-10 text-center text-sm text-stone-500">
              No items match the current filters.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase tracking-wider text-stone-500">
                    <tr>
                      {!IS_DEMO_MODE && (
                        <th className="w-8 px-3 py-2">
                          <input
                            type="checkbox"
                            checked={queueItems.length > 0 && queueItems.every((i) => triageSelected.includes(i.id))}
                            onChange={() =>
                              setTriageSelected(
                                queueItems.every((i) => triageSelected.includes(i.id)) ? [] : queueItems.map((i) => i.id),
                              )
                            }
                          />
                        </th>
                      )}
                      <th className="px-3 py-2">Title & Path</th>
                      <th className="px-3 py-2">Life Domain</th>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2">Platform</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {queueItems.map((it) => (
                      <tr key={it.id} className="hover:bg-stone-50/70">
                        {!IS_DEMO_MODE && (
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={triageSelected.includes(it.id)}
                              onChange={() =>
                                setTriageSelected((prev) =>
                                  prev.includes(it.id) ? prev.filter((x) => x !== it.id) : [...prev, it.id],
                                )
                              }
                            />
                          </td>
                        )}
                        <td className="max-w-md px-3 py-2">
                          <button
                            type="button"
                            onClick={() => setInspectItemId(it.id)}
                            className="block max-w-full text-left hover:text-teal-700"
                          >
                            <div className="truncate font-medium text-stone-900">{it.title}</div>
                            <div className="truncate font-mono text-[11px] text-stone-400">{it.canonical_path}</div>
                          </button>
                        </td>
                        <td className="px-3 py-2">
                          <DomainBadge domain={it.domain} source={it.domain_source} />
                        </td>
                        <td className="px-3 py-2 text-stone-600">{formatContentType(it.content_type)}</td>
                        <td className="px-3 py-2 text-stone-500">{formatSourcePlatform(it.source_platform)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {triageTotal > triageLimit && (
                <div className="flex items-center justify-between border-t border-stone-100 pt-3 text-xs text-stone-600">
                  <span>
                    Showing {triageOffset + 1}–{Math.min(triageOffset + queueItems.length, triageTotal)} of{' '}
                    {triageTotal.toLocaleString()}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={triageOffset === 0}
                      onClick={() => {
                        setTriageOffset((o) => Math.max(0, o - triageLimit));
                        setTriageSelected([]);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 hover:bg-stone-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" /> Prev
                    </button>
                    <button
                      type="button"
                      disabled={triageOffset + triageLimit >= triageTotal}
                      onClick={() => {
                        setTriageOffset((o) => o + triageLimit);
                        setTriageSelected([]);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 hover:bg-stone-50 disabled:opacity-40"
                    >
                      Next <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* TAB 3: OPTIONAL AI SUGGESTION REVIEW QUEUE */}
      {tab === 'ai_queue' && (
        <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-4">
            <div>
              <div className="text-sm font-semibold text-stone-900">
                Optional AI Classification Review Queue
              </div>
              <p className="text-xs text-stone-500">
                On-demand suggestions for Misc/Unclassified items. Suggestions never mutate your data until you explicitly approve them.
              </p>
            </div>

            {!IS_DEMO_MODE && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={llmCfg?.provider === 'none' || generateAiMutation.isPending}
                  onClick={() => generateAiMutation.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 font-medium text-white hover:bg-teal-800 disabled:opacity-40"
                >
                  {generateAiMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Generate Suggestions (Up to 10)
                </button>
                {selectedSuggestions.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => approveAiMutation.mutate(selectedSuggestions)}
                      disabled={approveAiMutation.isPending}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-800"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve ({selectedSuggestions.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => rejectAiMutation.mutate(selectedSuggestions)}
                      disabled={rejectAiMutation.isPending}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-medium text-rose-700 hover:bg-rose-50"
                    >
                      <X className="h-3.5 w-3.5" /> Reject ({selectedSuggestions.length})
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {!IS_DEMO_MODE && llmCfg?.provider === 'none' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              No LLM provider is configured. Configure local Ollama, LM Studio, or an opt-in cloud model under{' '}
              <Link to="/settings" className="font-semibold underline">
                Settings → AI, Embeddings & MCP
              </Link>{' '}
              to enable optional AI triage suggestions.
            </div>
          )}

          {generateAiMutation.isError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">
              {(generateAiMutation.error as Error).message}
            </div>
          )}
          {aiQueueNotice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800">
              {aiQueueNotice}
            </div>
          )}

          {aiSuggestions.length === 0 ? (
            <div className="py-10 text-center text-sm text-stone-500">
              No pending AI suggestions. Click <strong>Generate Suggestions</strong> when an LLM provider is configured.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                  <tr>
                    {!IS_DEMO_MODE && (
                      <th className="w-8 px-3 py-2">
                        <input
                          type="checkbox"
                          checked={aiSuggestions.length > 0 && aiSuggestions.every((s) => selectedSuggestions.includes(s.id))}
                          onChange={() =>
                            setSelectedSuggestions(
                              aiSuggestions.every((s) => selectedSuggestions.includes(s.id))
                                ? []
                                : aiSuggestions.map((s) => s.id),
                            )
                          }
                        />
                      </th>
                    )}
                    <th className="px-3 py-2">Item</th>
                    <th className="px-3 py-2">Proposed Classification</th>
                    <th className="px-3 py-2">Rationale</th>
                    {!IS_DEMO_MODE && <th className="px-3 py-2 text-right">Review</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {aiSuggestions.map((sug) => (
                    <tr key={sug.id} className="hover:bg-stone-50/70">
                      {!IS_DEMO_MODE && (
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={selectedSuggestions.includes(sug.id)}
                            onChange={() =>
                              setSelectedSuggestions((prev) =>
                                prev.includes(sug.id) ? prev.filter((x) => x !== sug.id) : [...prev, sug.id],
                              )
                            }
                          />
                        </td>
                      )}
                      <td className="max-w-xs px-3 py-2">
                        <button
                          type="button"
                          onClick={() => setInspectItemId(sug.item_id)}
                          className="block max-w-full text-left hover:text-teal-700"
                        >
                          <div className="truncate font-medium text-stone-900">{sug.title}</div>
                          <div className="truncate font-mono text-[10px] text-stone-400">{sug.canonical_path}</div>
                        </button>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <DomainBadge domain={sug.suggested_domain || sug.current_domain} source="llm_suggested" />
                          {sug.suggested_content_type && (
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-700">
                              {formatContentType(sug.suggested_content_type)}
                            </span>
                          )}
                          {sug.suggested_date && (
                            <span className="font-mono text-[10px] text-teal-800">{sug.suggested_date}</span>
                          )}
                        </div>
                        {sug.suggested_tags.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {sug.suggested_tags.map((t, idx) => {
                              const label =
                                typeof t === 'string'
                                  ? t
                                  : String((t as { value?: string })?.value ?? '');
                              if (!label) return null;
                              return (
                                <span
                                  key={`${label}-${idx}`}
                                  className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] text-teal-800"
                                >
                                  +{label}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="max-w-sm px-3 py-2 text-stone-600">{sug.rationale || '—'}</td>
                      {!IS_DEMO_MODE && (
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => approveAiMutation.mutate([sug.id])}
                              className="rounded-lg bg-emerald-50 px-2 py-1 font-medium text-emerald-800 hover:bg-emerald-100"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => rejectAiMutation.mutate([sug.id])}
                              className="rounded-lg bg-rose-50 px-2 py-1 font-medium text-rose-700 hover:bg-rose-100"
                            >
                              Reject
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={canonicalDomains}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </div>
  );
}
