import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileText,
  Film,
  Image as ImageIcon,
  Info,
  Layers,
  MapPin,
  Search,
  SlidersHorizontal,
  Square,
  Tag,
  User,
  Users,
  X,
} from 'lucide-react';
import { api, formatBytes, formatDuration, type ItemSummary, type PersonRecord } from '../api/client';
import { AvailabilityBadge, DomainBadge, ExtractionStatusBadge } from '../components/Badges';
import { CalendarDatePicker } from '../components/CalendarDatePicker';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { ReaderContent, type ChatViewMode } from '../components/ReaderContent';
import {
  computeAgeAtDate,
  formatAvailability,
  formatContentType,
  formatDateType,
  formatExtractionStatus,
  formatSourcePlatform,
} from '../lib/labels';
import { shiftIsoDate } from '../lib/mapLayers';
import { cleanPreviewText, formatShortDate, getContentTypeBadge } from '../lib/readerParser';

type BrowseMode = 'all' | 'person';
type DateFilterMode = 'all' | 'day' | 'range';

const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.heic', '.gif', '.bmp']);

const ALL_READABLE_TYPES = [
  'chat_log',
  'sms_log',
  'call_log',
  'voicemail',
  'email',
  'blog_post',
  'note',
  'social_post',
  'document',
  'transcript',
  'web_archive',
].join(',');

const READABLE_CONTENT_SET = new Set(ALL_READABLE_TYPES.split(','));

const TYPE_PILLS: { id: string; label: string; contentTypes: string }[] = [
  { id: 'all', label: 'All Types', contentTypes: '' },
  { id: 'calls', label: 'Calls & Voicemails', contentTypes: 'call_log,voicemail' },
  { id: 'chat', label: 'Chats', contentTypes: 'chat_log' },
  { id: 'email', label: 'Emails', contentTypes: 'email' },
  { id: 'finance', label: 'Finance', contentTypes: 'financial_record' },
  { id: 'media', label: 'Photos & Videos', contentTypes: 'photo,video' },
  { id: 'posts', label: 'Posts & Notes', contentTypes: 'blog_post,note,document,transcript' },
  { id: 'social', label: 'Social Media', contentTypes: 'social_post' },
  { id: 'sms', label: 'Texts', contentTypes: 'sms_log' },
];

const PERSON_TYPE_PILLS: { id: string; label: string; contentTypes: string }[] = [
  { id: 'all', label: 'All Types', contentTypes: ALL_READABLE_TYPES },
  { id: 'calls', label: 'Calls & Voicemails', contentTypes: 'call_log,voicemail' },
  { id: 'chat', label: 'Chats', contentTypes: 'chat_log' },
  { id: 'email', label: 'Emails', contentTypes: 'email' },
  { id: 'posts', label: 'Posts & Notes', contentTypes: 'blog_post,note,document,transcript' },
  { id: 'social', label: 'Social Media', contentTypes: 'social_post' },
  { id: 'sms', label: 'Texts', contentTypes: 'sms_log' },
];

const SOCIAL_PLATFORM_KEYS = [
  'twitter',
  'instagram',
  'facebook',
  'threads',
  'google_buzz',
  'google_plus',
  'posterous',
] as const;

const VALID_SORTS = new Set(['relevance', 'date_desc', 'date_asc', 'updated_desc', 'title_asc', 'size_desc']);

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function renderFtsSnippet(snippet: string) {
  const parts = snippet.split(/(\[[^\]]+\])/g);
  return parts.map((part, i) => {
    if (part.startsWith('[') && part.endsWith(']') && part.length > 2) {
      return (
        <mark key={i} className="rounded bg-amber-200/90 px-0.5 text-stone-950">
          {part.slice(1, -1)}
        </mark>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function getActionLabel(contentType: string): string {
  if (contentType === 'chat_log' || contentType === 'sms_log') return 'Open full conversation';
  if (contentType === 'voicemail') return 'Open voicemail';
  if (contentType === 'call_log') return 'Open call log';
  if (contentType === 'email') return 'Open full email';
  if (contentType === 'blog_post') return 'Open full post';
  return 'Open full document';
}

function isReadableForFullView(item: ItemSummary): boolean {
  if (item.content_type === 'photo' || item.content_type === 'video') return false;
  if (READABLE_CONTENT_SET.has(item.content_type)) return true;
  return item.word_count > 0;
}

export function ReaderPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialMode: BrowseMode = searchParams.get('mode') === 'person' ? 'person' : 'all';
  const [browseMode, setBrowseMode] = useState<BrowseMode>(initialMode);

  // Shared Date Scope state (applies across All Items and By Person)
  const initialDate = searchParams.get('date') || '';
  const initialFrom = searchParams.get('date_from') || '';
  const initialTo = searchParams.get('date_to') || '';
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>(
    initialFrom ? 'range' : initialDate ? 'day' : 'all',
  );
  const [selectedDay, setSelectedDay] = useState<string>(initialDate);
  const [dateFrom, setDateFrom] = useState<string>(initialFrom);
  const [dateTo, setDateTo] = useState<string>(initialTo || initialFrom);

  const activeDateFrom =
    dateFilterMode === 'day'
      ? selectedDay || undefined
      : dateFilterMode === 'range'
        ? dateFrom || undefined
        : undefined;
  const activeDateTo =
    dateFilterMode === 'day'
      ? selectedDay || undefined
      : dateFilterMode === 'range'
        ? dateTo || dateFrom || undefined
        : undefined;
  const hasDateFilter = Boolean(activeDateFrom || activeDateTo);

  // All Items (Explorer + Reader) filters
  const [facetsOpen, setFacetsOpen] = useState(true);
  const [searchInput, setSearchInput] = useState(searchParams.get('q') || '');
  const [debouncedQ, setDebouncedQ] = useState(searchParams.get('q') || '');
  const [activeTypeId, setActiveTypeId] = useState<string>('all');
  const [facetContentType, setFacetContentType] = useState<string>(searchParams.get('content_type') || '');
  const [platform, setPlatform] = useState<string>(searchParams.get('source_platform') || '');
  const [sourceId, setSourceId] = useState<string>(searchParams.get('source_id') || '');
  const [domain, setDomain] = useState<string>(searchParams.get('domain') || '');
  const [country, setCountry] = useState<string>(searchParams.get('country') || '');
  const [city, setCity] = useState<string>(searchParams.get('city') || '');
  const [yearFrom, setYearFrom] = useState<string>(searchParams.get('year_from') || searchParams.get('year') || '');
  const [yearTo, setYearTo] = useState<string>(searchParams.get('year_to') || searchParams.get('year') || '');
  const [availability, setAvailability] = useState<string>(searchParams.get('availability') || '');
  const [extractionStatus, setExtractionStatus] = useState<string>(searchParams.get('extraction_status') || '');
  const [tag, setTag] = useState<string>(searchParams.get('tag') || '');
  const [personFilter, setPersonFilter] = useState<string>(searchParams.get('person_id') || '');
  const [personFilterName, setPersonFilterName] = useState<string>(searchParams.get('person_name') || '');
  const [conceptId, setConceptId] = useState<string>(searchParams.get('concept_id') || '');
  const [conceptLabel, setConceptLabel] = useState<string>(searchParams.get('concept_label') || '');
  const [unclassifiedOnly, setUnclassifiedOnly] = useState<boolean>(searchParams.get('unclassified_only') === 'true');
  const initialQ = searchParams.get('q') || '';
  const initialSortParam = searchParams.get('sort');
  const initialSort =
    initialSortParam && VALID_SORTS.has(initialSortParam)
      ? initialSortParam
      : initialQ.trim()
        ? 'relevance'
        : 'date_desc';
  const [sort, setSort] = useState<string>(initialSort);
  const browseSortRef = useRef<string>(initialSort === 'relevance' ? 'date_desc' : initialSort);
  const hadQueryRef = useRef<boolean>(Boolean(initialQ.trim()));
  const [offset, setOffset] = useState(0);
  const limit = 40;

  // Bulk triage state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDomain, setBulkDomain] = useState('');
  const [bulkTags, setBulkTags] = useState('');
  const [bulkPrivacy, setBulkPrivacy] = useState('');

  // By Person state
  const [personSearchInput, setPersonSearchInput] = useState('');
  const [debouncedPersonQ, setDebouncedPersonQ] = useState('');
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(searchParams.get('person_id') || null);
  const [selectedPersonName, setSelectedPersonName] = useState<string | null>(searchParams.get('person') || null);
  const [personTypeId, setPersonTypeId] = useState<string>('all');
  const [personSocialPlatform, setPersonSocialPlatform] = useState<string>('');
  const [personSort, setPersonSort] = useState<'date_asc' | 'date_desc'>('date_asc');
  const [personHistoryQuery, setPersonHistoryQuery] = useState('');
  const [debouncedPersonHistoryQ, setDebouncedPersonHistoryQ] = useState('');
  const [personHistoryOffset, setPersonHistoryOffset] = useState(0);
  const personHistoryLimit = 50;

  // Full-width Reader view & Inspect drawer state (Option B)
  const [readingItemId, setReadingItemId] = useState<string | null>(searchParams.get('item'));
  const [readingReturnTo, setReadingReturnTo] = useState<'all' | { personId: string; personName: string } | null>(
    searchParams.get('item') ? 'all' : null,
  );
  const [inspectId, setInspectId] = useState<string | null>(searchParams.get('inspect'));
  const [chatViewMode, setChatViewMode] = useState<ChatViewMode>('slack');
  const [inDocSearch, setInDocSearch] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [mobileShowPersonPane, setMobileShowPersonPane] = useState(false);

  const feedScrollRef = useRef<HTMLDivElement>(null);

  // Debounce search inputs (300ms for main archive FTS5; Enter submits immediately)
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQ) return;
    const t = setTimeout(() => {
      setDebouncedQ(trimmed);
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, debouncedQ]);

  // Automatically switch to Relevance when a search query is entered, and restore browse sort when cleared
  useEffect(() => {
    const hasQ = Boolean(debouncedQ);
    if (hasQ && !hadQueryRef.current) {
      if (sort !== 'relevance') {
        browseSortRef.current = sort;
        setSort('relevance');
      }
    } else if (!hasQ && hadQueryRef.current) {
      if (sort === 'relevance') {
        setSort(browseSortRef.current || 'date_desc');
      }
    }
    hadQueryRef.current = hasQ;
  }, [debouncedQ, sort]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedPersonQ(personSearchInput.trim()), 200);
    return () => clearTimeout(t);
  }, [personSearchInput]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedPersonHistoryQ(personHistoryQuery.trim());
      setPersonHistoryOffset(0);
    }, 200);
    return () => clearTimeout(t);
  }, [personHistoryQuery]);

  // Reset in-doc search when switching read item
  useEffect(() => {
    setInDocSearch('');
    setActiveMatchIdx(0);
    setMatchCount(0);
  }, [readingItemId]);

  // Scroll feed to top when paginating
  useEffect(() => {
    feedScrollRef.current?.scrollTo({ top: 0 });
  }, [offset]);

  // Facets & profile
  const { data: facets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
    staleTime: 30000,
  });

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: api.getProfile,
    staleTime: 60000,
  });

  // People list (respects shared date filter)
  const { data: peopleData, isLoading: peopleLoading } = useQuery({
    queryKey: ['reader-people', debouncedPersonQ, activeDateFrom, activeDateTo],
    queryFn: () =>
      api.listPeople({
        q: debouncedPersonQ || undefined,
        content_types: ALL_READABLE_TYPES,
        date_from: activeDateFrom,
        date_to: activeDateTo,
        exclude_containers: true,
        has_text: true,
        limit: 200,
      }),
    staleTime: 15000,
  });

  const peopleList = peopleData?.people ?? [];

  // Social platforms present in archive
  const availableSocialPlatforms = useMemo(() => {
    const socialSet = new Set<string>(SOCIAL_PLATFORM_KEYS);
    const fromFacets = (facets?.source_platforms || [])
      .map((f) => String(f.value).toLowerCase())
      .filter((v) => socialSet.has(v));
    const ordered = fromFacets.length > 0 ? fromFacets : [...SOCIAL_PLATFORM_KEYS];
    return Array.from(new Set(ordered)).map((value) => ({
      value,
      label: formatSourcePlatform(value),
    }));
  }, [facets?.source_platforms]);

  // Resolve content_type / content_types for All Items query
  const activeTypePill = TYPE_PILLS.find((p) => p.id === activeTypeId) || TYPE_PILLS[0];
  const effectiveSort = sort === 'relevance' && !debouncedQ ? 'date_desc' : sort;

  const { data: feedResults, isLoading: feedLoading } = useQuery({
    queryKey: [
      'reader-items',
      {
        q: debouncedQ,
        sourceId,
        domain,
        facetContentType,
        pillTypes: activeTypePill.contentTypes,
        platform,
        country,
        city,
        yearFrom,
        yearTo,
        activeDateFrom,
        activeDateTo,
        availability,
        extractionStatus,
        tag,
        personFilter,
        conceptId,
        unclassifiedOnly,
        sort: effectiveSort,
        offset,
      },
    ],
    queryFn: () =>
      api.searchItems({
        q: debouncedQ || undefined,
        source_id: sourceId || undefined,
        domain: domain || undefined,
        content_type: facetContentType || undefined,
        content_types: !facetContentType && activeTypePill.contentTypes ? activeTypePill.contentTypes : undefined,
        source_platform: platform || undefined,
        country: country || undefined,
        city: city || undefined,
        year_from: !hasDateFilter && yearFrom ? Number(yearFrom) : undefined,
        year_to: !hasDateFilter && yearTo ? Number(yearTo) : undefined,
        date_from: activeDateFrom,
        date_to: activeDateTo,
        availability: availability || undefined,
        extraction_status: extractionStatus || undefined,
        tag: tag || undefined,
        person_id: personFilter || undefined,
        concept_id: conceptId || undefined,
        unclassified_only: unclassifiedOnly || undefined,
        include_preview: true,
        sort: effectiveSort,
        offset,
        limit,
      }),
    enabled: browseMode === 'all',
  });

  const feedItems = feedResults?.items ?? [];
  const feedTotal = feedResults?.total ?? 0;

  // By Person Unified History query
  const activePersonTypePill = PERSON_TYPE_PILLS.find((p) => p.id === personTypeId) || PERSON_TYPE_PILLS[0];
  const activePersonPlatform = personTypeId === 'social' && personSocialPlatform ? personSocialPlatform : undefined;

  const { data: personHistory, isLoading: personHistoryLoading } = useQuery({
    queryKey: [
      'reader-person-history',
      {
        personId: selectedPersonId,
        personName: selectedPersonId ? null : selectedPersonName,
        contentTypes: activePersonTypePill.contentTypes,
        sourcePlatform: activePersonPlatform,
        q: debouncedPersonHistoryQ,
        dateFrom: activeDateFrom,
        dateTo: activeDateTo,
        sort: personSort,
        offset: personHistoryOffset,
      },
    ],
    queryFn: () =>
      api.searchItems({
        q: debouncedPersonHistoryQ || undefined,
        person_id: selectedPersonId || undefined,
        tag: selectedPersonId ? undefined : selectedPersonName || undefined,
        tag_type: selectedPersonId ? undefined : 'person',
        content_types: activePersonTypePill.contentTypes,
        source_platform: activePersonPlatform,
        date_from: activeDateFrom,
        date_to: activeDateTo,
        exclude_containers: true,
        has_text: true,
        include_preview: true,
        sort: personSort,
        offset: personHistoryOffset,
        limit: personHistoryLimit,
      }),
    enabled: browseMode === 'person' && Boolean(selectedPersonId || selectedPersonName),
  });

  const personHistoryItems = personHistory?.items ?? [];

  // Full-width Reader item detail query
  const {
    data: activeReadItem,
    isLoading: readItemLoading,
    isError: readItemError,
  } = useQuery({
    queryKey: ['item-detail', readingItemId],
    queryFn: () => api.getItem(readingItemId!),
    enabled: Boolean(readingItemId),
  });

  // Bulk triage mutation
  const bulkMutation = useMutation({
    mutationFn: () =>
      api.bulkTriage({
        item_ids: selectedIds,
        domain: bulkDomain || null,
        privacy_label: bulkPrivacy || null,
        add_tags: bulkTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .map((value) => ({ tag_type: 'keyword', value })),
      }),
    onSuccess: () => {
      setSelectedIds([]);
      setBulkDomain('');
      setBulkTags('');
      setBulkPrivacy('');
      qc.invalidateQueries({ queryKey: ['reader-items'] });
      qc.invalidateQueries({ queryKey: ['items-facets'] });
    },
  });

  const handleMatchCountChange = useCallback((count: number) => {
    setMatchCount(count);
    setActiveMatchIdx((prev) => (count === 0 ? 0 : Math.min(prev, count - 1)));
  }, []);

  const stepMatch = (delta: number) => {
    if (matchCount === 0) return;
    setActiveMatchIdx((prev) => (prev + delta + matchCount) % matchCount);
  };

  // Date helpers
  const applyDateParams = (
    params: URLSearchParams,
    mode: DateFilterMode,
    day: string,
    from: string,
    to: string,
  ) => {
    params.delete('date');
    params.delete('date_from');
    params.delete('date_to');
    if (mode === 'day' && day) {
      params.set('date', day);
    } else if (mode === 'range' && from) {
      params.set('date_from', from);
      params.set('date_to', to || from);
    }
  };

  const getDefaultAnchorDate = () => {
    const fromActive = activeReadItem?.primary_date?.slice(0, 10);
    if (fromActive && /^\d{4}-\d{2}-\d{2}$/.test(fromActive)) return fromActive;
    const fromFirst = feedItems[0]?.primary_date?.slice(0, 10);
    if (fromFirst && /^\d{4}-\d{2}-\d{2}$/.test(fromFirst)) return fromFirst;
    return getTodayIso();
  };

  const updateDateFilter = (nextMode: DateFilterMode, nextDay: string, nextFrom: string, nextTo: string) => {
    setDateFilterMode(nextMode);
    setSelectedDay(nextDay);
    setDateFrom(nextFrom);
    setDateTo(nextTo);
    if (nextMode !== 'all') {
      setYearFrom('');
      setYearTo('');
    }
    setOffset(0);
    setPersonHistoryOffset(0);
    const next = new URLSearchParams(searchParams);
    applyDateParams(next, nextMode, nextDay, nextFrom, nextTo);
    setSearchParams(next, { replace: true });
  };

  const clearDateFilter = () => {
    updateDateFilter('all', selectedDay, dateFrom, dateTo);
  };

  const selectDateMode = (target: DateFilterMode) => {
    if (target === 'all') {
      clearDateFilter();
      return;
    }
    if (target === 'day') {
      const anchor = selectedDay || dateTo || dateFrom || getDefaultAnchorDate();
      updateDateFilter('day', anchor, dateFrom, dateTo);
      return;
    }
    const anchor = dateTo || selectedDay || getDefaultAnchorDate();
    const start = dateFrom || shiftIsoDate(anchor, -6);
    updateDateFilter('range', selectedDay, start, anchor);
  };

  // Navigation actions
  const openFullReader = (
    itemId: string,
    returnTarget: 'all' | { personId: string; personName: string },
  ) => {
    setReadingItemId(itemId);
    setReadingReturnTo(returnTarget);
    setInspectId(null);
    const next = new URLSearchParams(searchParams);
    next.set('item', itemId);
    setSearchParams(next, { replace: true });
  };

  const closeFullReader = () => {
    setReadingItemId(null);
    setReadingReturnTo(null);
    const next = new URLSearchParams(searchParams);
    next.delete('item');
    setSearchParams(next, { replace: true });
  };

  const jumpToPersonUnified = (personId: string, personName: string) => {
    setBrowseMode('person');
    setSelectedPersonId(personId);
    setSelectedPersonName(personName);
    setReadingItemId(null);
    setReadingReturnTo(null);
    setInspectId(null);
    setPersonTypeId('all');
    setPersonSocialPlatform('');
    setPersonHistoryQuery('');
    setPersonHistoryOffset(0);
    setMobileShowPersonPane(true);
    const next = new URLSearchParams();
    next.set('mode', 'person');
    next.set('person_id', personId);
    next.set('person', personName);
    applyDateParams(next, dateFilterMode, selectedDay, dateFrom, dateTo);
    setSearchParams(next, { replace: true });
  };

  const switchBrowseMode = (mode: BrowseMode) => {
    setBrowseMode(mode);
    setReadingItemId(null);
    setReadingReturnTo(null);
    const next = new URLSearchParams();
    next.set('mode', mode);
    if (mode === 'person' && selectedPersonId) {
      next.set('person_id', selectedPersonId);
      if (selectedPersonDisplay) next.set('person', selectedPersonDisplay);
    }
    applyDateParams(next, dateFilterMode, selectedDay, dateFrom, dateTo);
    setSearchParams(next, { replace: true });
  };

  const handleAliasClick = (handle: string) => {
    const norm = handle.trim().toLowerCase();
    const bare = norm.replace(/^@/, '');
    const itemMatch = activeReadItem?.people?.find((p) => {
      const dn = p.display_name.trim().toLowerCase();
      return dn === norm || dn.replace(/^@/, '') === bare;
    });
    if (itemMatch) {
      jumpToPersonUnified(itemMatch.person_id, itemMatch.display_name);
      return;
    }
    const listMatch = peopleList.find((p) => {
      const pn = p.name.trim().toLowerCase();
      return pn === norm || pn.replace(/^@/, '') === bare;
    });
    if (listMatch) {
      jumpToPersonUnified(listMatch.person_id, listMatch.name);
      return;
    }
    setBrowseMode('all');
    setReadingItemId(null);
    setReadingReturnTo(null);
    setSearchInput(handle);
    setDebouncedQ(handle);
    setOffset(0);
  };

  const clearAllFilters = () => {
    setSearchInput('');
    setDebouncedQ('');
    setActiveTypeId('all');
    setFacetContentType('');
    setPlatform('');
    setSourceId('');
    setDomain('');
    setCountry('');
    setCity('');
    setYearFrom('');
    setYearTo('');
    setAvailability('');
    setExtractionStatus('');
    setTag('');
    setPersonFilter('');
    setPersonFilterName('');
    setConceptId('');
    setConceptLabel('');
    setUnclassifiedOnly(false);
    setOffset(0);
    clearDateFilter();
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllVisible = () => {
    if (feedItems.length > 0 && feedItems.every((it) => selectedIds.includes(it.id))) {
      setSelectedIds([]);
    } else {
      setSelectedIds(feedItems.map((it) => it.id));
    }
  };

  const selectedPersonRecord: PersonRecord | undefined = useMemo(
    () =>
      peopleList.find((p) =>
        selectedPersonId
          ? p.person_id === selectedPersonId
          : p.name.toLowerCase() === (selectedPersonName || '').toLowerCase(),
      ),
    [peopleList, selectedPersonId, selectedPersonName],
  );

  const selectedPersonDisplay = selectedPersonRecord?.name || selectedPersonName || null;

  const primaryItemPerson = useMemo(() => {
    if (!activeReadItem) return null;
    if (activeReadItem.people && activeReadItem.people.length > 0) {
      const nonPrimary = activeReadItem.people.find((p) => !p.is_primary_user);
      const chosen = nonPrimary || activeReadItem.people[0];
      return { id: chosen.person_id, name: chosen.display_name };
    }
    return null;
  }, [activeReadItem]);

  const canonicalDomains = facets?.canonical_domains || [];
  const sourceLabel = sourceId
    ? facets?.sources?.find((s) => String(s.value) === sourceId)?.label || sourceId
    : '';
  const resolvedPersonLabel =
    personFilterName ||
    peopleList.find((p) => p.person_id === personFilter)?.name ||
    facets?.top_people?.find((p) => p.person_id === personFilter)?.value ||
    personFilter;

  const activeFilterPills: { label: string; clear: () => void }[] = [];
  if (debouncedQ) activeFilterPills.push({ label: `Search: "${debouncedQ}"`, clear: () => { setSearchInput(''); setDebouncedQ(''); setOffset(0); } });
  if (sourceId) activeFilterPills.push({ label: `Source: ${sourceLabel}`, clear: () => { setSourceId(''); setOffset(0); } });
  if (domain) activeFilterPills.push({ label: `Domain: ${domain}`, clear: () => { setDomain(''); setOffset(0); } });
  if (unclassifiedOnly) activeFilterPills.push({ label: 'Unclassified / Misc', clear: () => { setUnclassifiedOnly(false); setOffset(0); } });
  if (facetContentType) activeFilterPills.push({ label: `Type: ${formatContentType(facetContentType)}`, clear: () => { setFacetContentType(''); setOffset(0); } });
  else if (activeTypeId !== 'all') activeFilterPills.push({ label: `Type: ${activeTypePill.label}`, clear: () => { setActiveTypeId('all'); setOffset(0); } });
  if (platform) activeFilterPills.push({ label: `Platform: ${formatSourcePlatform(platform)}`, clear: () => { setPlatform(''); setOffset(0); } });
  if (country) activeFilterPills.push({ label: `Country: ${country}`, clear: () => { setCountry(''); setOffset(0); } });
  if (city) activeFilterPills.push({ label: `City: ${city}`, clear: () => { setCity(''); setOffset(0); } });
  if (!hasDateFilter && (yearFrom || yearTo)) {
    const label = yearFrom === yearTo ? `Year: ${yearFrom}` : `Years: ${yearFrom || '…'}–${yearTo || '…'}`;
    activeFilterPills.push({ label, clear: () => { setYearFrom(''); setYearTo(''); setOffset(0); } });
  }
  if (availability) activeFilterPills.push({ label: `Status: ${formatAvailability(availability)}`, clear: () => { setAvailability(''); setOffset(0); } });
  if (extractionStatus) activeFilterPills.push({ label: `Extract: ${formatExtractionStatus(extractionStatus)}`, clear: () => { setExtractionStatus(''); setOffset(0); } });
  if (tag) activeFilterPills.push({ label: `Tag: ${tag}`, clear: () => { setTag(''); setOffset(0); } });
  if (personFilter) activeFilterPills.push({ label: `Person: ${resolvedPersonLabel}`, clear: () => { setPersonFilter(''); setPersonFilterName(''); setOffset(0); } });
  if (conceptId) activeFilterPills.push({ label: `Topic: ${conceptLabel || conceptId}`, clear: () => { setConceptId(''); setConceptLabel(''); setOffset(0); } });

  const sidebarFacetCount = [
    sourceId,
    domain,
    unclassifiedOnly ? '1' : '',
    facetContentType,
    country,
    city,
    !hasDateFilter ? yearFrom || yearTo : '',
    availability,
    extractionStatus,
    tag,
    conceptId,
  ].filter(Boolean).length;

  const isActiveItemChat =
    activeReadItem?.content_type === 'chat_log' || activeReadItem?.content_type === 'sms_log';
  const effectiveHighlight =
    inDocSearch.trim() || (browseMode === 'all' ? debouncedQ : debouncedPersonHistoryQ);

  // Navigable list for Prev/Next stepping while reading an individual item full-width
  const navigableItems = useMemo(() => {
    if (browseMode === 'person') return personHistoryItems;
    return feedItems.filter((it) => isReadableForFullView(it));
  }, [browseMode, personHistoryItems, feedItems]);

  const currentReadIdx = useMemo(
    () => (readingItemId ? navigableItems.findIndex((it) => it.id === readingItemId) : -1),
    [navigableItems, readingItemId],
  );
  const prevReadItem = currentReadIdx > 0 ? navigableItems[currentReadIdx - 1] : null;
  const nextReadItem =
    currentReadIdx >= 0 && currentReadIdx < navigableItems.length - 1 ? navigableItems[currentReadIdx + 1] : null;

  // Reusable Full-Width Reader Pane (used both in All Items drill-in and By Person Step 3)
  const renderFullReaderPane = (backLabel: string) => (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f7f6f2]">
      {/* Breadcrumb + Prev/Next item stepper bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-teal-200 bg-teal-50/90 px-4 py-2 text-xs">
        <button
          type="button"
          onClick={closeFullReader}
          className="inline-flex items-center gap-1.5 font-semibold text-teal-900 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {backLabel}
        </button>

        <div className="flex items-center gap-2">
          {currentReadIdx >= 0 && navigableItems.length > 1 ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!prevReadItem}
                onClick={() =>
                  prevReadItem &&
                  openFullReader(prevReadItem.id, readingReturnTo || 'all')
                }
                title={prevReadItem ? `Previous: ${prevReadItem.title}` : 'No previous item on this page'}
                className="inline-flex items-center gap-0.5 rounded-md border border-teal-300 bg-white px-2 py-0.5 font-medium text-teal-900 transition hover:bg-teal-100 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <span className="tabular-nums text-[11px] font-medium text-teal-800">
                {currentReadIdx + 1} / {navigableItems.length}
              </span>
              <button
                type="button"
                disabled={!nextReadItem}
                onClick={() =>
                  nextReadItem &&
                  openFullReader(nextReadItem.id, readingReturnTo || 'all')
                }
                title={nextReadItem ? `Next: ${nextReadItem.title}` : 'No next item on this page'}
                className="inline-flex items-center gap-0.5 rounded-md border border-teal-300 bg-white px-2 py-0.5 font-medium text-teal-900 transition hover:bg-teal-100 disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <span className="text-[11px] text-teal-700">Reading full item</span>
          )}
        </div>
      </div>

      {/* Sticky Reader Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-stone-200 bg-white px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-bold text-stone-900">
              {activeReadItem ? activeReadItem.title : readItemLoading ? 'Loading…' : 'Select an item'}
            </h2>
            {activeReadItem && (
              <span
                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                  getContentTypeBadge(activeReadItem.content_type, activeReadItem.source_platform).className
                }`}
              >
                {getContentTypeBadge(activeReadItem.content_type, activeReadItem.source_platform).label}
              </span>
            )}
          </div>
          {activeReadItem && (
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
              {activeReadItem.primary_date && <span>{formatShortDate(activeReadItem.primary_date)}</span>}
              {(() => {
                const age = computeAgeAtDate(activeReadItem.primary_date, profile?.birth_date);
                return age !== null ? (
                  <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                    Age {age}
                  </span>
                ) : null;
              })()}
              {activeReadItem.word_count > 0 && (
                <>
                  <span>·</span>
                  <span>{activeReadItem.word_count.toLocaleString()} words</span>
                </>
              )}
              {activeReadItem.source_name && (
                <>
                  <span>·</span>
                  <span className="truncate">{activeReadItem.source_name}</span>
                </>
              )}
            </div>
          )}
        </div>

        {activeReadItem && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Find in text */}
            <div className="flex items-center rounded-lg border border-stone-200 bg-stone-50 px-2 py-1">
              <Search className="mr-1.5 h-3 w-3 shrink-0 text-stone-400" />
              <input
                type="text"
                value={inDocSearch}
                onChange={(e) => {
                  setInDocSearch(e.target.value);
                  setActiveMatchIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    stepMatch(e.shiftKey ? -1 : 1);
                  }
                }}
                placeholder="Find in text..."
                className="w-28 bg-transparent text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none sm:w-36"
              />
              {inDocSearch && (
                <div className="ml-1 flex items-center gap-0.5 text-[10px] tabular-nums text-stone-500">
                  <span>{matchCount > 0 ? `${activeMatchIdx + 1}/${matchCount}` : '0'}</span>
                  <button
                    type="button"
                    onClick={() => stepMatch(-1)}
                    disabled={matchCount === 0}
                    className="rounded p-0.5 hover:bg-stone-200 disabled:opacity-30"
                    aria-label="Previous match"
                  >
                    <ChevronUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepMatch(1)}
                    disabled={matchCount === 0}
                    className="rounded p-0.5 hover:bg-stone-200 disabled:opacity-30"
                    aria-label="Next match"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setInDocSearch('')}
                    className="rounded p-0.5 hover:bg-stone-200"
                    aria-label="Clear find"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            {/* Slack | IRC | Raw OR Formatted | Raw */}
            <div className="inline-flex rounded-lg border border-stone-200 bg-stone-100/80 p-0.5 text-xs">
              {isActiveItemChat ? (
                (['slack', 'irc', 'raw'] as ChatViewMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setChatViewMode(mode)}
                    className={`rounded-md px-2.5 py-0.5 font-medium capitalize transition ${
                      chatViewMode === mode
                        ? 'bg-teal-700 text-white shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {mode === 'irc' ? 'IRC' : mode === 'slack' ? 'Slack' : 'Raw'}
                  </button>
                ))
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setChatViewMode('slack')}
                    className={`rounded-md px-2.5 py-0.5 font-medium transition ${
                      chatViewMode !== 'raw'
                        ? 'bg-teal-700 text-white shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    Formatted
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatViewMode('raw')}
                    className={`rounded-md px-2.5 py-0.5 font-medium transition ${
                      chatViewMode === 'raw'
                        ? 'bg-teal-700 text-white shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    Raw
                  </button>
                </>
              )}
            </div>

            {/* Jump to Person Unified History shortcut */}
            {browseMode === 'all' && primaryItemPerson && (
              <button
                type="button"
                onClick={() => jumpToPersonUnified(primaryItemPerson.id, primaryItemPerson.name)}
                className="hidden items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 transition hover:bg-teal-100 xl:inline-flex"
                title={`View all chats, emails, and notes with ${primaryItemPerson.name}`}
              >
                <Users className="h-3.5 w-3.5" />
                <span className="max-w-[130px] truncate">{primaryItemPerson.name}</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}

            {/* Open unchanged Details / Inspect Drawer */}
            <button
              type="button"
              onClick={() => setInspectId(activeReadItem.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-900"
            >
              <Info className="h-3.5 w-3.5 text-teal-700" />
              Details
            </button>
          </div>
        )}
      </header>

      {/* Scrollable Reader Canvas */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8">
        {readItemLoading ? (
          <div className="py-16 text-center text-sm text-stone-500">Loading content…</div>
        ) : readItemError ? (
          <div className="mx-auto max-w-lg rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            Could not load this item.
          </div>
        ) : activeReadItem ? (
          <ReaderContent
            item={activeReadItem}
            viewMode={chatViewMode}
            highlightQuery={effectiveHighlight}
            activeMatchIndex={activeMatchIdx}
            onMatchCountChange={handleMatchCountChange}
            dateFrom={activeDateFrom}
            dateTo={activeDateTo}
            onAliasClick={handleAliasClick}
          />
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="-m-4 sm:-m-6 flex h-[calc(100vh-3.5rem)] lg:h-screen flex-col overflow-hidden bg-[#f7f6f2]">
      {/* FULL-WIDTH TOP BAR */}
      <div className="shrink-0 border-b border-stone-200 bg-white">
        {/* Row 1: Title, Mode Switch, Facets Toggle, Shared Date Picker */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-teal-700" />
              <h1 className="text-sm font-bold tracking-tight text-stone-900">Reader</h1>
            </div>

            <div className="inline-flex rounded-lg border border-stone-200 bg-stone-100/80 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => switchBrowseMode('all')}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  browseMode === 'all'
                    ? 'bg-teal-700 text-white shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                All Items
              </button>
              <button
                type="button"
                onClick={() => switchBrowseMode('person')}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  browseMode === 'person'
                    ? 'bg-teal-700 text-white shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                By Person
              </button>
            </div>

            {browseMode === 'all' && !readingItemId && (
              <button
                type="button"
                onClick={() => setFacetsOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  facetsOpen
                    ? 'border-teal-200 bg-teal-50 text-teal-800'
                    : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Filters
                {sidebarFacetCount > 0 && (
                  <span className="rounded-full bg-teal-700 px-1.5 py-0.2 text-[10px] font-semibold text-white">
                    {sidebarFacetCount}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Shared Date Scope Controls */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 font-medium">
              <button
                type="button"
                onClick={() => selectDateMode('all')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  dateFilterMode === 'all' ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                All Time
              </button>
              <button
                type="button"
                onClick={() => selectDateMode('day')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  dateFilterMode === 'day' ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                Specific Day
              </button>
              <button
                type="button"
                onClick={() => selectDateMode('range')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  dateFilterMode === 'range' ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                Date Range
              </button>
            </div>

            {dateFilterMode !== 'all' && (
              <div className="flex items-center gap-1.5">
                <CalendarDatePicker
                  mode={dateFilterMode}
                  dateFrom={dateFilterMode === 'day' ? selectedDay : dateFrom}
                  dateTo={dateFilterMode === 'day' ? selectedDay : dateTo}
                  enableTime={false}
                  allowClear
                  popoverAlign="right"
                  onClear={clearDateFilter}
                  onChange={(next) => {
                    if (next.mode === 'day') {
                      updateDateFilter('day', next.dateFrom, dateFrom, dateTo);
                    } else {
                      updateDateFilter('range', selectedDay, next.dateFrom, next.dateTo);
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={clearDateFilter}
                  className="rounded-lg border border-stone-200 bg-stone-50 p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-800"
                  title="Clear date filter (All Time)"
                  aria-label="Clear date filter"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Row 2 (All Items feed mode): Search, Type, Social Platform, Person, Sort, Reset */}
        {browseMode === 'all' && !readingItemId && (
          <div className="flex flex-wrap items-center gap-2 border-t border-stone-100 bg-stone-50/60 px-4 py-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setDebouncedQ(searchInput.trim());
                setOffset(0);
              }}
              className="relative min-w-[200px] flex-1"
            >
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search chats, emails, documents, photos, people, locations, bookmarks, or notes..."
                className="w-full rounded-lg border border-stone-200 bg-white py-1.5 pl-8 pr-7 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedQ('');
                    setOffset(0);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </form>

            <select
              value={activeTypeId}
              onChange={(e) => {
                const nextType = e.target.value;
                setActiveTypeId(nextType);
                setFacetContentType('');
                if (nextType !== 'social' && SOCIAL_PLATFORM_KEYS.includes(platform as (typeof SOCIAL_PLATFORM_KEYS)[number])) {
                  setPlatform('');
                }
                setOffset(0);
              }}
              aria-label="Filter by type"
              className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-teal-600 focus:outline-none"
            >
              {TYPE_PILLS.map((pill) => (
                <option key={pill.id} value={pill.id}>
                  {pill.label}
                </option>
              ))}
            </select>

            {(activeTypeId === 'social' || facetContentType === 'social_post') && (
              <select
                value={platform}
                onChange={(e) => {
                  setPlatform(e.target.value);
                  setOffset(0);
                }}
                aria-label="Filter by social media platform"
                className="rounded-lg border border-teal-300 bg-teal-50/50 px-2.5 py-1.5 text-xs font-medium text-teal-900 focus:border-teal-600 focus:bg-white focus:outline-none"
              >
                <option value="">All Social Platforms</option>
                {availableSocialPlatforms.map((plat) => (
                  <option key={plat.value} value={plat.value}>
                    {plat.label}
                  </option>
                ))}
              </select>
            )}

            <select
              value={personFilter}
              onChange={(e) => {
                const pid = e.target.value;
                setPersonFilter(pid);
                const found = peopleList.find((p) => p.person_id === pid);
                setPersonFilterName(found ? found.name : '');
                setOffset(0);
              }}
              aria-label="Filter by person"
              className="max-w-[220px] rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-teal-600 focus:outline-none"
            >
              <option value="">All People</option>
              {[...peopleList]
                .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
                .map((p) => (
                  <option key={p.person_id} value={p.person_id}>
                    {p.name} ({p.item_count})
                  </option>
                ))}
            </select>

            <select
              value={effectiveSort}
              onChange={(e) => {
                const nextSort = e.target.value;
                setSort(nextSort);
                if (!debouncedQ && nextSort !== 'relevance') {
                  browseSortRef.current = nextSort;
                }
                setOffset(0);
              }}
              aria-label="Sort items"
              className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-teal-600 focus:outline-none"
            >
              {debouncedQ && <option value="relevance">Sort: Relevance</option>}
              <option value="date_desc">Event Date (Newest)</option>
              <option value="date_asc">Event Date (Oldest)</option>
              <option value="updated_desc">Recently Indexed</option>
              <option value="title_asc">Title (A–Z)</option>
              <option value="size_desc">Largest Files</option>
            </select>

            {(activeFilterPills.length > 0 || hasDateFilter) && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="rounded-lg px-2 py-1.5 text-xs font-medium text-teal-700 transition hover:bg-teal-50 hover:text-teal-900"
              >
                Reset
              </button>
            )}
          </div>
        )}
      </div>

      {/* MAIN WORKSPACE */}
      {browseMode === 'all' ? (
        readingItemId ? (
          /* OPTION B: FULL-WIDTH READER OVER ALL ITEMS */
          renderFullReaderPane('Back to All Items')
        ) : (
          /* EXPLORER FACETS + UPGRADED MAIN FEED */
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* Collapsible Left Facet Sidebar */}
            {facetsOpen && (
              <aside className="hidden w-64 shrink-0 space-y-3 overflow-y-auto border-r border-stone-200 bg-[#f7f6f2] p-3.5 lg:block xl:w-72">
                <FacetGroup
                  title="Life Domains"
                  items={facets?.domains || []}
                  active={domain}
                  onSelect={(v) => { setDomain(v === domain ? '' : v); setOffset(0); }}
                />
                <FacetGroup
                  title="Sources"
                  items={facets?.sources || []}
                  active={sourceId}
                  onSelect={(v) => { setSourceId(v === sourceId ? '' : v); setOffset(0); }}
                />
                <FacetGroup
                  title="Content Types"
                  items={(facets?.content_types || []).map((c) => ({ ...c, label: formatContentType(String(c.value)) }))}
                  active={facetContentType}
                  onSelect={(v) => {
                    setFacetContentType(v === facetContentType ? '' : v);
                    setActiveTypeId('all');
                    setOffset(0);
                  }}
                />
                <FacetGroup
                  title="Countries"
                  items={facets?.countries || []}
                  active={country}
                  onSelect={(v) => { setCountry(v === country ? '' : v); setOffset(0); }}
                />
                <FacetGroup
                  title="Event Years"
                  items={facets?.years || []}
                  active={!hasDateFilter && yearFrom && yearFrom === yearTo ? yearFrom : ''}
                  onSelect={(v) => {
                    const same = !hasDateFilter && yearFrom === v && yearTo === v;
                    if (hasDateFilter) clearDateFilter();
                    setYearFrom(same ? '' : v);
                    setYearTo(same ? '' : v);
                    setOffset(0);
                  }}
                />
                <FacetGroup
                  title="Source Platforms"
                  items={(facets?.source_platforms || []).map((p) => ({ ...p, label: formatSourcePlatform(String(p.value)) }))}
                  active={platform}
                  onSelect={(v) => { setPlatform(v === platform ? '' : v); setOffset(0); }}
                />
                <FacetGroup
                  title="Extraction & Availability"
                  items={[
                    ...(facets?.availability || []).map((a) => ({ ...a, label: formatAvailability(String(a.value)) })),
                    ...(facets?.extraction_statuses || []).map((s) => ({
                      value: `ex:${s.value}`,
                      label: formatExtractionStatus(String(s.value)),
                      count: s.count,
                    })),
                  ]}
                  active={availability || (extractionStatus ? `ex:${extractionStatus}` : '')}
                  onSelect={(v) => {
                    if (v.startsWith('ex:')) {
                      const raw = v.slice(3);
                      setExtractionStatus(raw === extractionStatus ? '' : raw);
                      setAvailability('');
                    } else {
                      setAvailability(v === availability ? '' : v);
                      setExtractionStatus('');
                    }
                    setOffset(0);
                  }}
                />
                {(facets?.top_people?.length || 0) > 0 && (
                  <div className="rounded-2xl border border-stone-200 bg-white p-3">
                    <div className="mb-2 text-xs font-semibold text-stone-800">Top People</div>
                    <div className="flex flex-wrap gap-1">
                      {facets!.top_people.slice(0, 20).map((p) => (
                        <button
                          key={p.person_id}
                          type="button"
                          onClick={() => {
                            if (personFilter === p.person_id) {
                              setPersonFilter('');
                              setPersonFilterName('');
                            } else {
                              setPersonFilter(p.person_id);
                              setPersonFilterName(p.value);
                            }
                            setOffset(0);
                          }}
                          className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                            personFilter === p.person_id
                              ? 'border-teal-600 bg-teal-700 text-white'
                              : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                          }`}
                        >
                          {p.value} <span className="opacity-60">({p.count})</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {(facets?.top_tags?.length || 0) > 0 && (
                  <div className="rounded-2xl border border-stone-200 bg-white p-3">
                    <div className="mb-2 text-xs font-semibold text-stone-800">Top Tags</div>
                    <div className="flex flex-wrap gap-1">
                      {facets!.top_tags.slice(0, 20).map((t) => (
                        <button
                          key={`${t.tag_type}-${t.value}`}
                          type="button"
                          onClick={() => { setTag(t.value === tag ? '' : t.value); setOffset(0); }}
                          className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                            tag === t.value
                              ? 'border-teal-600 bg-teal-700 text-white'
                              : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                          }`}
                        >
                          {t.value} <span className="opacity-60">({t.count})</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </aside>
            )}

            {/* Main Scrollable Feed */}
            <div ref={feedScrollRef} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
              <div className="mx-auto max-w-5xl space-y-3">
                {/* Active Filter Pills */}
                {activeFilterPills.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {activeFilterPills.map((f) => (
                      <button
                        key={f.label}
                        type="button"
                        onClick={f.clear}
                        className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-teal-900 hover:bg-teal-100"
                      >
                        <span>{f.label}</span>
                        <X className="h-3 w-3" />
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="px-2 text-stone-500 underline hover:text-stone-800"
                    >
                      Clear all
                    </button>
                  </div>
                )}

                {/* Bulk Triage Sticky Bar */}
                {selectedIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-teal-300 bg-teal-50 px-4 py-2.5 text-xs shadow-xs">
                    <span className="font-semibold text-teal-950">{selectedIds.length} selected</span>
                    <select
                      value={bulkDomain}
                      onChange={(e) => setBulkDomain(e.target.value)}
                      className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs"
                    >
                      <option value="">Set domain (manual lock)...</option>
                      {[...canonicalDomains]
                        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
                        .map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                    </select>
                    <input
                      type="text"
                      value={bulkTags}
                      onChange={(e) => setBulkTags(e.target.value)}
                      placeholder="Add tags (comma-separated)"
                      className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs"
                    />
                    <select
                      value={bulkPrivacy}
                      onChange={(e) => setBulkPrivacy(e.target.value)}
                      className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs"
                    >
                      <option value="">Privacy...</option>
                      <option value="private">Private</option>
                      <option value="publishable">Publishable</option>
                      <option value="restricted">Restricted</option>
                      <option value="shareable">Shareable</option>
                    </select>
                    <button
                      type="button"
                      disabled={bulkMutation.isPending || (!bulkDomain && !bulkTags.trim() && !bulkPrivacy)}
                      onClick={() => bulkMutation.mutate()}
                      className="rounded-lg bg-teal-700 px-3 py-1 font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      {bulkMutation.isPending ? 'Applying...' : 'Apply Triage'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="ml-auto text-stone-600 hover:text-stone-900"
                    >
                      Clear selection
                    </button>
                  </div>
                )}

                {/* Count & Top Pagination */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleSelectAllVisible}
                      className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-1 text-stone-700 hover:bg-stone-50"
                    >
                      {feedItems.length > 0 && feedItems.every((it) => selectedIds.includes(it.id)) ? (
                        <CheckSquare className="h-3.5 w-3.5 text-teal-700" />
                      ) : (
                        <Square className="h-3.5 w-3.5 text-stone-400" />
                      )}
                      Select page
                    </button>
                    <span>
                      {feedLoading
                        ? 'Searching archive…'
                        : `Showing ${feedItems.length > 0 ? offset + 1 : 0}–${Math.min(offset + limit, feedTotal)} of ${feedTotal.toLocaleString()} items`}
                    </span>
                  </div>
                  {feedTotal > limit && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={offset === 0}
                        onClick={() => setOffset(Math.max(0, offset - limit))}
                        className="inline-flex items-center gap-0.5 rounded-lg border border-stone-300 bg-white px-2.5 py-1 font-medium hover:bg-stone-50 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={offset + limit >= feedTotal}
                        onClick={() => setOffset(offset + limit)}
                        className="inline-flex items-center gap-0.5 rounded-lg border border-stone-300 bg-white px-2.5 py-1 font-medium hover:bg-stone-50 disabled:opacity-40"
                      >
                        Next
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Feed Cards */}
                {feedLoading ? (
                  <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
                    Searching archive…
                  </div>
                ) : feedItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center text-sm text-stone-500">
                    No matching items found. Try adjusting your filters or date range.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {feedItems.map((item) => {
                      const isPhoto = PHOTO_EXTS.has(item.extension.toLowerCase()) && item.availability === 'available';
                      const checked = selectedIds.includes(item.id);
                      const badge = getContentTypeBadge(item.content_type, item.source_platform);
                      const preview = cleanPreviewText(item.preview_text, item.content_type);
                      const readable = isReadableForFullView(item);

                      const handleCardOpen = () => {
                        if (readable) {
                          openFullReader(item.id, 'all');
                        } else {
                          setInspectId(item.id);
                        }
                      };

                      return (
                        <div
                          key={item.id}
                          className={`group flex items-start gap-3 rounded-2xl border bg-white p-3.5 transition-all hover:border-teal-300 hover:shadow-xs ${
                            checked ? 'border-teal-500 ring-1 ring-teal-200' : 'border-stone-200'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelect(item.id)}
                            className="mt-1 h-4 w-4 rounded border-stone-300 text-teal-700 focus:ring-teal-600"
                            aria-label={`Select ${item.title}`}
                          />

                          {/* Thumbnail or Type Icon */}
                          <button
                            type="button"
                            onClick={handleCardOpen}
                            className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-stone-200 bg-stone-50 text-stone-400"
                          >
                            {isPhoto ? (
                              <img
                                src={`/api/items/${item.id}/thumbnail`}
                                alt=""
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            ) : item.content_type === 'video' ? (
                              <Film className="h-5 w-5 text-sky-600" />
                            ) : item.content_type === 'photo' ? (
                              <ImageIcon className="h-5 w-5 text-amber-600" />
                            ) : item.parent_item_id ? (
                              <Layers className="h-5 w-5 text-violet-600" />
                            ) : (
                              <FileText className="h-5 w-5 text-stone-500" />
                            )}
                          </button>

                          {/* Main Card Content */}
                          <div className="min-w-0 flex-1 cursor-pointer" onClick={handleCardOpen}>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                              <span className="truncate text-sm font-semibold text-stone-900 group-hover:text-teal-800">
                                {item.title}
                              </span>
                              <DomainBadge domain={item.domain} source={item.domain_source} />
                              {item.extraction_status !== 'ready' && (
                                <ExtractionStatusBadge status={item.extraction_status} />
                              )}
                              {item.availability !== 'available' && (
                                <AvailabilityBadge status={item.availability} />
                              )}
                            </div>

                            {item.match_snippet ? (
                              <p className="mt-1.5 line-clamp-2 rounded-lg bg-amber-50/70 px-2.5 py-1 text-xs leading-relaxed text-stone-700">
                                {renderFtsSnippet(item.match_snippet)}
                              </p>
                            ) : preview ? (
                              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-stone-600">
                                {preview}
                              </p>
                            ) : null}

                            <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-stone-500">
                              {item.primary_date ? (
                                <span className="inline-flex items-center gap-1 text-stone-700">
                                  <Calendar className="h-3 w-3 text-teal-700" />
                                  {formatDateType(item.primary_date_type)}: <strong>{item.primary_date.slice(0, 10)}</strong>
                                  {(() => {
                                    const age = computeAgeAtDate(item.primary_date, profile?.birth_date);
                                    return age !== null ? (
                                      <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                                        Age {age}
                                      </span>
                                    ) : null;
                                  })()}
                                </span>
                              ) : (
                                <span className="text-stone-400">No event date</span>
                              )}
                              {item.places && item.places.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-stone-700">
                                  <MapPin className="h-3 w-3 text-sky-600" />
                                  {item.places.join(' · ')}
                                </span>
                              )}
                              {item.word_count > 0 && <span>{item.word_count.toLocaleString()} words</span>}
                              {item.duration_seconds != null && <span>{formatDuration(item.duration_seconds)}</span>}
                              {item.file_size > 0 && <span>{formatBytes(item.file_size)}</span>}
                            </div>

                            {item.tags && item.tags.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1">
                                {item.tags.slice(0, 8).map((t, idx) => (
                                  <span
                                    key={`${t.tag_type}-${t.value}-${idx}`}
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${
                                      t.source === 'manual'
                                        ? 'bg-indigo-50 text-indigo-800'
                                        : t.source === 'xmp_mwg_face'
                                          ? 'bg-amber-50 text-amber-800'
                                          : 'bg-stone-100 text-stone-600'
                                    }`}
                                  >
                                    <Tag className="h-2.5 w-2.5 opacity-60" />
                                    {t.value}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Quick Inspect Action */}
                          <div className="flex shrink-0 flex-col items-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInspectId(item.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-700 transition hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                              title="Inspect metadata, provenance, OCR & annotations"
                            >
                              <Info className="h-3 w-3 text-teal-700" />
                              Inspect
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Bottom Pagination */}
                {feedTotal > limit && (
                  <div className="flex items-center justify-between pt-2 text-xs text-stone-500">
                    <span>
                      Showing {offset + 1}–{Math.min(offset + limit, feedTotal)} of {feedTotal.toLocaleString()}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={offset === 0}
                        onClick={() => setOffset(Math.max(0, offset - limit))}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-3 py-1.5 font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={offset + limit >= feedTotal}
                        onClick={() => setOffset(offset + limit)}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-3 py-1.5 font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                      >
                        Next
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )
      ) : (
        /* BY PERSON MODE — 100% PRESERVED 3-STEP FLOW */
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Step 1: Left People List */}
          <section
            className={`${
              mobileShowPersonPane ? 'hidden md:flex' : 'flex'
            } min-h-0 w-full shrink-0 flex-col overflow-hidden border-r border-stone-200 bg-white md:w-80 lg:w-[340px]`}
          >
            <div className="border-b border-stone-200 p-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={personSearchInput}
                  onChange={(e) => setPersonSearchInput(e.target.value)}
                  placeholder="Filter people..."
                  className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-8 pr-7 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none"
                />
                {personSearchInput && (
                  <button
                    type="button"
                    onClick={() => setPersonSearchInput('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                    aria-label="Clear people search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-between border-b border-stone-100 bg-stone-50/70 px-3 py-1.5 text-[11px] text-stone-500">
              <span>
                {peopleLoading ? 'Loading…' : `${(peopleData?.total ?? 0).toLocaleString()} people`}
              </span>
            </div>

            <div className="min-h-0 flex-1 divide-y divide-stone-100 overflow-y-auto">
              {peopleList.length === 0 && !peopleLoading ? (
                <div className="p-6 text-center text-xs text-stone-500">
                  No people found for the active date range.
                </div>
              ) : (
                peopleList.map((person) => {
                  const isSelected = selectedPersonId === person.person_id;
                  const minYr = person.date_min ? person.date_min.slice(0, 4) : '';
                  const maxYr = person.date_max ? person.date_max.slice(0, 4) : '';
                  const span = minYr && maxYr ? (minYr === maxYr ? minYr : `${minYr} – ${maxYr}`) : '';
                  return (
                    <button
                      key={person.person_id}
                      type="button"
                      onClick={() => {
                        setSelectedPersonId(person.person_id);
                        setSelectedPersonName(person.name);
                        setReadingItemId(null);
                        setReadingReturnTo(null);
                        setPersonHistoryOffset(0);
                        setMobileShowPersonPane(true);
                        const next = new URLSearchParams();
                        next.set('mode', 'person');
                        next.set('person_id', person.person_id);
                        next.set('person', person.name);
                        applyDateParams(next, dateFilterMode, selectedDay, dateFrom, dateTo);
                        setSearchParams(next, { replace: true });
                      }}
                      className={`w-full border-l-2 p-3 text-left transition hover:bg-stone-50 ${
                        isSelected ? 'border-l-teal-700 bg-teal-50/50' : 'border-l-transparent'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 truncate text-xs font-semibold text-stone-900">
                          <User className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                          <span className="truncate">{person.name}</span>
                        </span>
                        {span && <span className="shrink-0 text-[11px] tabular-nums text-stone-400">{span}</span>}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {person.content_types.slice(0, 4).map((ct) => {
                          const b = getContentTypeBadge(ct.content_type);
                          return (
                            <span
                              key={ct.content_type}
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${b.className}`}
                            >
                              {b.label} ({ct.count})
                            </span>
                          );
                        })}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Step 2 & Step 3: Right Pane — Person Unified History OR Full Conversation Reader */}
          <section
            className={`${
              mobileShowPersonPane ? 'flex' : 'hidden md:flex'
            } min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#f7f6f2]`}
          >
            {readingItemId ? (
              renderFullReaderPane(
                readingReturnTo && readingReturnTo !== 'all'
                  ? `Back to ${readingReturnTo.personName} (Unified History)`
                  : `Back to ${selectedPersonDisplay || 'Unified History'}`,
              )
            ) : (
              <>
                <header className="shrink-0 space-y-2.5 border-b border-stone-200 bg-white px-5 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setMobileShowPersonPane(false)}
                        className="rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-700 md:hidden"
                      >
                        ← People
                      </button>
                      <div>
                        <h2 className="text-base font-bold text-stone-900">
                          {selectedPersonDisplay ? `${selectedPersonDisplay} — Unified History` : 'Select a person'}
                        </h2>
                        {selectedPersonDisplay && (
                          <div className="text-xs text-stone-500">
                            {(personHistory?.total ?? selectedPersonRecord?.item_count ?? 0).toLocaleString()} items
                            {selectedPersonRecord?.date_min && selectedPersonRecord?.date_max
                              ? ` · ${selectedPersonRecord.date_min.slice(0, 4)} – ${selectedPersonRecord.date_max.slice(0, 4)}`
                              : ''}
                          </div>
                        )}
                      </div>
                    </div>

                    {selectedPersonDisplay && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {PERSON_TYPE_PILLS.map((pill) => {
                          const active = personTypeId === pill.id;
                          return (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => {
                                setPersonTypeId(pill.id);
                                if (pill.id !== 'social') setPersonSocialPlatform('');
                                setPersonHistoryOffset(0);
                              }}
                              className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                                active
                                  ? 'border-teal-700 bg-teal-700 text-white'
                                  : 'border-stone-200 bg-stone-50 text-stone-600 hover:border-stone-300 hover:text-stone-900'
                              }`}
                            >
                              {pill.label}
                            </button>
                          );
                        })}
                        {personTypeId === 'social' && (
                          <select
                            value={personSocialPlatform}
                            onChange={(e) => {
                              setPersonSocialPlatform(e.target.value);
                              setPersonHistoryOffset(0);
                            }}
                            aria-label="Filter person social history by platform"
                            className="rounded-full border border-teal-300 bg-teal-50/70 px-2.5 py-0.5 text-xs font-medium text-teal-900 focus:border-teal-600 focus:bg-white focus:outline-none"
                          >
                            <option value="">All Social</option>
                            {availableSocialPlatforms.map((plat) => (
                              <option key={plat.value} value={plat.value}>
                                {plat.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}
                  </div>

                  {selectedPersonDisplay && (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-[200px] flex-1">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                        <input
                          type="text"
                          value={personHistoryQuery}
                          onChange={(e) => setPersonHistoryQuery(e.target.value)}
                          placeholder={`Search within ${selectedPersonDisplay}'s history...`}
                          className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-8 pr-7 text-xs text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none"
                        />
                        {personHistoryQuery && (
                          <button
                            type="button"
                            onClick={() => setPersonHistoryQuery('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <select
                        value={personSort}
                        onChange={(e) => {
                          setPersonSort(e.target.value as 'date_asc' | 'date_desc');
                          setPersonHistoryOffset(0);
                        }}
                        className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs text-stone-800 focus:border-teal-600 focus:bg-white focus:outline-none"
                      >
                        <option value="date_asc">Chronological (Oldest first)</option>
                        <option value="date_desc">Newest first</option>
                      </select>
                    </div>
                  )}
                </header>

                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8">
                  {!selectedPersonId && !selectedPersonName ? (
                    <div className="py-16 text-center text-sm text-stone-500">
                      Choose a person on the left to read their unified history across chats, emails, and notes.
                    </div>
                  ) : personHistoryLoading ? (
                    <div className="py-16 text-center text-sm text-stone-500">Loading timeline…</div>
                  ) : personHistoryItems.length === 0 ? (
                    <div className="py-16 text-center text-sm text-stone-500">
                      No items found for {selectedPersonDisplay} with the current filter.
                    </div>
                  ) : (
                    <div className="mx-auto max-w-3xl space-y-4">
                      {personHistoryItems.map((it: ItemSummary) => {
                        const badge = getContentTypeBadge(it.content_type, it.source_platform);
                        const preview = cleanPreviewText(it.preview_text, it.content_type);
                        const actionLabel = getActionLabel(it.content_type);
                        const personReturn = {
                          personId: selectedPersonId || '',
                          personName: selectedPersonDisplay || selectedPersonId || '',
                        };
                        return (
                          <article
                            key={it.id}
                            className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs transition hover:border-teal-300"
                          >
                            <button
                              type="button"
                              onClick={() => openFullReader(it.id, personReturn)}
                              className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-stone-100 bg-stone-50/70 px-4 py-2.5 text-left transition hover:bg-teal-50/40"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}
                                >
                                  {badge.label}
                                </span>
                                <span className="shrink-0 text-xs font-semibold text-stone-700">
                                  {formatShortDate(it.primary_date) || 'Undated'}
                                </span>
                                <span className="truncate text-xs text-stone-500">— {it.title}</span>
                              </div>
                              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-teal-700">
                                {actionLabel}
                                <ArrowRight className="h-3.5 w-3.5" />
                              </span>
                            </button>

                            <div className="px-4 py-3.5">
                              {it.match_snippet ? (
                                <p className="text-xs leading-relaxed text-stone-700">
                                  {renderFtsSnippet(it.match_snippet)}
                                </p>
                              ) : preview ? (
                                <p className="line-clamp-4 whitespace-pre-line text-xs leading-relaxed text-stone-700">
                                  {preview}
                                </p>
                              ) : (
                                <p className="text-xs italic text-stone-400">Click to open full content.</p>
                              )}

                              <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2 text-[11px] text-stone-400">
                                <span>
                                  {it.word_count.toLocaleString()} words · {it.source_platform}
                                </span>
                                <div className="flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => setInspectId(it.id)}
                                    className="text-stone-500 hover:text-stone-800 hover:underline"
                                  >
                                    Inspect
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openFullReader(it.id, personReturn)}
                                    className="font-medium text-teal-700 hover:underline"
                                  >
                                    {actionLabel} →
                                  </button>
                                </div>
                              </div>
                            </div>
                          </article>
                        );
                      })}

                      {personHistory && personHistory.total > personHistoryLimit && (
                        <div className="flex items-center justify-between pt-2 text-xs text-stone-500">
                          <span>
                            Showing {personHistoryOffset + 1}–
                            {Math.min(personHistoryOffset + personHistoryLimit, personHistory.total)} of{' '}
                            {personHistory.total.toLocaleString()}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={personHistoryOffset === 0}
                              onClick={() =>
                                setPersonHistoryOffset(Math.max(0, personHistoryOffset - personHistoryLimit))
                              }
                              className="rounded-lg border border-stone-200 bg-white px-3 py-1 hover:bg-stone-50 disabled:opacity-40"
                            >
                              Previous
                            </button>
                            <button
                              type="button"
                              disabled={personHistoryOffset + personHistoryLimit >= personHistory.total}
                              onClick={() => setPersonHistoryOffset(personHistoryOffset + personHistoryLimit)}
                              className="rounded-lg border border-stone-200 bg-white px-3 py-1 hover:bg-stone-50 disabled:opacity-40"
                            >
                              Next
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* UNCHANGED EXISTING INSPECT DRAWER */}
      <ItemInspectorDrawer
        itemId={inspectId}
        canonicalDomains={canonicalDomains}
        showOpenInReader={false}
        onClose={() => setInspectId(null)}
        onSelectItem={(id) => {
          setInspectId(null);
          openFullReader(id, browseMode === 'all' ? 'all' : { personId: selectedPersonId || '', personName: selectedPersonDisplay || '' });
        }}
      />
    </div>
  );
}

function FacetGroup({
  title,
  items,
  active,
  onSelect,
}: {
  title: string;
  items: { value: string | number; label?: string; count: number }[];
  active: string;
  onSelect: (val: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-3">
      <div className="mb-2 text-xs font-semibold text-stone-800">{title}</div>
      <div className="max-h-44 space-y-0.5 overflow-y-auto">
        {items.map((it) => {
          const valStr = String(it.value);
          const isSelected = active === valStr;
          return (
            <button
              key={valStr}
              type="button"
              onClick={() => onSelect(valStr)}
              className={`flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-xs transition-colors ${
                isSelected ? 'bg-teal-700 font-medium text-white' : 'text-stone-700 hover:bg-stone-100'
              }`}
            >
              <span className="truncate">{it.label || valStr}</span>
              <span className={`ml-2 text-[11px] ${isSelected ? 'text-teal-100' : 'text-stone-400'}`}>
                {it.count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
