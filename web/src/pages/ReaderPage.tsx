import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  Bot,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileText,
  Film,
  GitFork,
  Globe2,
  HeartPulse,
  Image as ImageIcon,
  Info,
  Landmark,
  Layers,
  LayoutGrid,
  LayoutList,
  List,
  MapPin,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  StickyNote,
  Tag,
  User,
  Users,
  X,
} from 'lucide-react';
import { api, formatBytes, formatDuration, IS_DEMO_MODE, type ItemSummary, type PersonRecord } from '../api/client';
import { AvailabilityBadge, DomainBadge, ExtractionStatusBadge } from '../components/Badges';
import { CalendarDatePicker } from '../components/CalendarDatePicker';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { ReaderContent, type ChatViewMode } from '../components/ReaderContent';
import { ReaderConceptPicker, ReaderPersonPicker } from '../components/ReaderEntityPickers';
import { ReaderPersonHeader } from '../components/ReaderPersonHeader';
import { ReaderTimelineStrip } from '../components/ReaderTimelineStrip';
import {
  computeAgeAtDate,
  formatAvailability,
  formatContentType,
  formatDateType,
  formatExtractionStatus,
  formatPrivacyLabel,
  formatSourcePlatform,
  getTypeCategory,
  TYPE_CATEGORIES,
} from '../lib/labels';
import { shiftIsoDate } from '../lib/mapLayers';
import { cleanPreviewText, formatShortDate, getContentTypeBadge } from '../lib/readerParser';
import { itemThumbnailUrl } from '../lib/mediaUrls';

type BrowseMode = 'all' | 'person';
type DateFilterMode = 'all' | 'year' | 'day' | 'range';
type FeedViewMode = 'feed' | 'compact' | 'grid';
type SearchMode = 'lexical' | 'hybrid';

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
  'health_record',
  'financial_record',
  'bookmark',
  'audio',
  'spreadsheet',
  'presentation',
].join(',');

const READABLE_CONTENT_SET = new Set(ALL_READABLE_TYPES.split(','));

const LEGACY_TYPE_TO_CONTENT_TYPE: Record<string, string> = {
  audio: 'audio',
  chat: 'chat_log',
  email: 'email',
  finance: 'financial_record',
  genealogy: 'genealogy',
  health: 'health_record',
  social: 'social_post',
  sms: 'sms_log',
};

const LEGACY_TYPE_TO_CATEGORY: Record<string, string> = {
  bookmarks: 'social_web',
  calls: 'communications',
  posts: 'documents_notes',
  sheets: 'documents_notes',
};

const PERSON_TYPE_PILLS: { id: string; label: string; contentTypes: string; mediaOnly?: boolean }[] = [
  { id: 'all', label: 'All Types', contentTypes: '' },
  { id: 'email', label: 'Emails', contentTypes: 'email' },
  { id: 'chat', label: 'Chat Logs', contentTypes: 'chat_log' },
  { id: 'sms', label: 'SMS Logs', contentTypes: 'sms_log' },
  { id: 'calls', label: 'Calls & Voicemails', contentTypes: 'call_log,voicemail' },
  { id: 'media', label: 'Photos & Videos', contentTypes: 'photo,video', mediaOnly: true },
  { id: 'social', label: 'Social Posts', contentTypes: 'social_post' },
  { id: 'documents_notes', label: 'Documents & Notes', contentTypes: 'document,note,spreadsheet,presentation,transcript' },
];

const SOCIAL_PLATFORM_KEYS = [
  'twitter',
  'instagram',
  'facebook',
  'threads',
  'linkedin',
  'google_buzz',
  'google_plus',
  'posterous',
] as const;

const PERSON_RELATIONSHIPS = [
  { value: '', label: 'All Relationships' },
  { value: 'spouse', label: 'Spouse' },
  { value: 'partner', label: 'Partner' },
  { value: 'parent', label: 'Parent' },
  { value: 'child', label: 'Child' },
  { value: 'sibling', label: 'Sibling' },
  { value: 'family', label: 'Extended Family' },
  { value: 'friend', label: 'Friend' },
  { value: 'colleague', label: 'Colleague' },
  { value: 'acquaintance', label: 'Acquaintance' },
];

const DOMAIN_HUB_BANNERS: Record<
  string,
  { to: string; label: string; desc: string; icon: typeof Landmark; tone: string }
> = {
  Finance: {
    to: '/finance',
    label: 'Open Finance Hub',
    desc: 'View structured spending, income, and investment charts alongside raw records.',
    icon: Landmark,
    tone: 'border-emerald-200 bg-emerald-50/70 text-emerald-950',
  },
  Health: {
    to: '/health',
    label: 'Open Health Hub',
    desc: 'Explore biometrics, workouts, sleep trends, and structured clinical records.',
    icon: HeartPulse,
    tone: 'border-rose-200 bg-rose-50/70 text-rose-950',
  },
  Genealogy: {
    to: '/family',
    label: 'Open Family Hub',
    desc: 'Browse the interactive Family Tree, Family Milestones, Roots Map, and DNA Heritage.',
    icon: GitFork,
    tone: 'border-violet-200 bg-violet-50/70 text-violet-950',
  },
  'Travel & Places': {
    to: '/map',
    label: 'Open Travel Map',
    desc: 'Inspect GPS tracks, trips, flights, and location heatmaps on the interactive map.',
    icon: Globe2,
    tone: 'border-sky-200 bg-sky-50/70 text-sky-950',
  },
};

const VALID_SORTS = new Set(['relevance', 'date_desc', 'date_asc', 'updated_desc', 'title_asc', 'size_desc']);

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTodayMonthDay(): string {
  return getTodayIso().slice(5, 10);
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
  if (contentType === 'photo') return 'Open photo';
  if (contentType === 'video') return 'Open video';
  return 'Open full document';
}

function isViewableInFullReader(item: ItemSummary): boolean {
  if (item.content_type === 'photo' || item.content_type === 'video') return true;
  if (READABLE_CONTENT_SET.has(item.content_type)) return true;
  return item.word_count > 0;
}

export function ReaderPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialMode: BrowseMode = searchParams.get('mode') === 'person' ? 'person' : 'all';
  const [browseMode, setBrowseMode] = useState<BrowseMode>(initialMode);

  // Shared Date Scope state (applies across All Items and By Person)
  const initialDate = searchParams.get('date') || '';
  const initialFrom = searchParams.get('date_from') || '';
  const initialTo = searchParams.get('date_to') || '';
  const initialYearFrom = searchParams.get('year_from') || searchParams.get('year') || '';
  const initialYearTo = searchParams.get('year_to') || searchParams.get('year') || '';
  const initialSingleYear =
    !initialFrom && !initialDate && initialYearFrom && initialYearFrom === initialYearTo && /^\d{4}$/.test(initialYearFrom)
      ? initialYearFrom
      : '';
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>(
    initialFrom ? 'range' : initialDate ? 'day' : initialSingleYear ? 'year' : 'all',
  );
  const [selectedYear, setSelectedYear] = useState<string>(initialSingleYear);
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
  const personDateFrom =
    dateFilterMode === 'year' && selectedYear ? `${selectedYear}-01-01` : activeDateFrom;
  const personDateTo =
    dateFilterMode === 'year' && selectedYear ? `${selectedYear}-12-31` : activeDateTo;
  const hasDateFilter = Boolean(activeDateFrom || activeDateTo || (dateFilterMode === 'year' && selectedYear));

  // All Items (Explorer + Reader) filters
  const [facetsOpen, setFacetsOpen] = useState(true);
  const [mobileFacetsOpen, setMobileFacetsOpen] = useState(false);
  const [feedViewMode, setFeedViewMode] = useState<FeedViewMode>('feed');
  const [histogramCollapsed, setHistogramCollapsed] = useState(false);
  const [includeSelfInTopPeople, setIncludeSelfInTopPeople] = useState(false);
  const [searchMode, setSearchMode] = useState<SearchMode>(
    searchParams.get('search_mode') === 'hybrid' ? 'hybrid' : 'lexical',
  );

  const rawTypeParam = searchParams.get('type') || '';
  const initialCategoryId = getTypeCategory(rawTypeParam)
    ? rawTypeParam
    : LEGACY_TYPE_TO_CATEGORY[rawTypeParam] || 'all';
  const initialFacetContentType =
    searchParams.get('content_type') || LEGACY_TYPE_TO_CONTENT_TYPE[rawTypeParam] || '';

  const [searchInput, setSearchInput] = useState(searchParams.get('q') || '');
  const [debouncedQ, setDebouncedQ] = useState(searchParams.get('q') || '');
  const [activeTypeId, setActiveTypeId] = useState<string>(initialCategoryId);
  const [facetContentType, setFacetContentType] = useState<string>(initialFacetContentType);
  const [platform, setPlatform] = useState<string>(searchParams.get('source_platform') || '');
  const [sourceId, setSourceId] = useState<string>(searchParams.get('source_id') || '');
  const [domain, setDomain] = useState<string>(searchParams.get('domain') || '');
  const [country, setCountry] = useState<string>(searchParams.get('country') || '');
  const [city, setCity] = useState<string>(searchParams.get('city') || '');
  const [yearFrom, setYearFrom] = useState<string>(searchParams.get('year_from') || searchParams.get('year') || '');
  const [yearTo, setYearTo] = useState<string>(searchParams.get('year_to') || searchParams.get('year') || '');
  const [monthDay, setMonthDay] = useState<string>(searchParams.get('month_day') || '');
  const [availability, setAvailability] = useState<string>(searchParams.get('availability') || '');
  const [extractionStatus, setExtractionStatus] = useState<string>(searchParams.get('extraction_status') || '');
  const [privacyLabel, setPrivacyLabel] = useState<string>(searchParams.get('privacy_label') || '');
  const [tag, setTag] = useState<string>(searchParams.get('tag') || '');
  const [personFilter, setPersonFilter] = useState<string>(searchParams.get('person_id') || '');
  const [personFilterName, setPersonFilterName] = useState<string>(searchParams.get('person_name') || '');
  const [conceptId, setConceptId] = useState<string>(searchParams.get('concept_id') || '');
  const [conceptLabel, setConceptLabel] = useState<string>(searchParams.get('concept_label') || '');
  const [unclassifiedOnly, setUnclassifiedOnly] = useState<boolean>(searchParams.get('unclassified_only') === 'true');
  const [hasNotesOnly, setHasNotesOnly] = useState<boolean>(searchParams.get('has_notes') === 'true');
  const [hasLocationOnly, setHasLocationOnly] = useState<boolean>(searchParams.get('has_location') === 'true');
  const [excludeContainers, setExcludeContainers] = useState<boolean>(
    searchParams.get('exclude_containers') === 'true',
  );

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
  const limit = feedViewMode === 'grid' ? 48 : 40;

  // Bulk triage state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDomain, setBulkDomain] = useState('');
  const [bulkTags, setBulkTags] = useState('');
  const [bulkPrivacy, setBulkPrivacy] = useState('');

  // By Person state (never auto-selects a person unless explicitly passed via URL)
  const [personSearchInput, setPersonSearchInput] = useState('');
  const [debouncedPersonQ, setDebouncedPersonQ] = useState('');
  const [personListSort, setPersonListSort] = useState<'count_desc' | 'recent_desc' | 'alpha_asc'>('count_desc');
  const [personRelFilter, setPersonRelFilter] = useState<string>('');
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
  const searchInputRef = useRef<HTMLInputElement>(null);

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

  // Sync All Items filter/search/sort state to URL so refresh & Back preserve context
  useEffect(() => {
    if (browseMode !== 'all') return;
    const next = new URLSearchParams();
    if (debouncedQ) next.set('q', debouncedQ);
    if (searchMode === 'hybrid') next.set('search_mode', 'hybrid');
    if (activeTypeId !== 'all') next.set('type', activeTypeId);
    if (facetContentType) next.set('content_type', facetContentType);
    if (platform) next.set('source_platform', platform);
    if (sourceId) next.set('source_id', sourceId);
    if (domain) next.set('domain', domain);
    if (country) next.set('country', country);
    if (city) next.set('city', city);
    if (dateFilterMode === 'year' && selectedYear) {
      next.set('year', selectedYear);
    } else if (!hasDateFilter) {
      if (yearFrom) next.set('year_from', yearFrom);
      if (yearTo) next.set('year_to', yearTo);
    }
    if (monthDay) next.set('month_day', monthDay);
    if (dateFilterMode === 'day' && selectedDay) next.set('date', selectedDay);
    if (dateFilterMode === 'range' && dateFrom) {
      next.set('date_from', dateFrom);
      next.set('date_to', dateTo || dateFrom);
    }
    if (availability) next.set('availability', availability);
    if (extractionStatus) next.set('extraction_status', extractionStatus);
    if (privacyLabel) next.set('privacy_label', privacyLabel);
    if (tag) next.set('tag', tag);
    if (personFilter) next.set('person_id', personFilter);
    if (personFilterName) next.set('person_name', personFilterName);
    if (conceptId) next.set('concept_id', conceptId);
    if (conceptLabel) next.set('concept_label', conceptLabel);
    if (unclassifiedOnly) next.set('unclassified_only', 'true');
    if (hasNotesOnly) next.set('has_notes', 'true');
    if (hasLocationOnly) next.set('has_location', 'true');
    if (excludeContainers) next.set('exclude_containers', 'true');
    if (sort && sort !== (debouncedQ ? 'relevance' : 'date_desc')) next.set('sort', sort);
    if (readingItemId) next.set('item', readingItemId);
    if (inspectId) next.set('inspect', inspectId);

    const nextStr = next.toString();
    const currStr = searchParams.toString();
    if (nextStr !== currStr) {
      setSearchParams(next, { replace: true });
    }
  }, [
    browseMode,
    debouncedQ,
    searchMode,
    activeTypeId,
    facetContentType,
    platform,
    sourceId,
    domain,
    country,
    city,
    hasDateFilter,
    yearFrom,
    yearTo,
    monthDay,
    dateFilterMode,
    selectedYear,
    selectedDay,
    dateFrom,
    dateTo,
    availability,
    extractionStatus,
    privacyLabel,
    tag,
    personFilter,
    personFilterName,
    conceptId,
    conceptLabel,
    unclassifiedOnly,
    hasNotesOnly,
    hasLocationOnly,
    excludeContainers,
    sort,
    readingItemId,
    inspectId,
    searchParams,
    setSearchParams,
  ]);

  // Global cached facets (for canonical domains, social platforms, and unfiltered baseline)
  const { data: globalFacets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
    staleTime: 30000,
  });

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: api.getProfile,
    staleTime: 60000,
  });

  const { data: embeddingsStatus } = useQuery({
    queryKey: ['embeddings-status'],
    queryFn: api.getEmbeddingsStatus,
    staleTime: 60000,
  });
  const semanticAvailable = Boolean(
    embeddingsStatus?.vec_available &&
      embeddingsStatus?.config?.provider !== 'none' &&
      (embeddingsStatus?.vector_count ?? 0) > 0,
  );

  // Resolve content_type / content_types for All Items query
  const activeCategory = getTypeCategory(activeTypeId);
  const activeCategoryContentTypes = activeCategory ? activeCategory.contentTypes.join(',') : '';
  const effectiveSort = sort === 'relevance' && !debouncedQ ? 'date_desc' : sort;

  const sharedFilterParams = useMemo(
    () => ({
      q: debouncedQ || undefined,
      source_id: sourceId || undefined,
      domain: domain || undefined,
      content_type: facetContentType || undefined,
      content_types: !facetContentType && activeCategoryContentTypes ? activeCategoryContentTypes : undefined,
      source_platform: platform || undefined,
      country: country || undefined,
      city: city || undefined,
      year_from:
        dateFilterMode === 'year' && selectedYear
          ? Number(selectedYear)
          : !hasDateFilter && yearFrom
            ? Number(yearFrom)
            : undefined,
      year_to:
        dateFilterMode === 'year' && selectedYear
          ? Number(selectedYear)
          : !hasDateFilter && yearTo
            ? Number(yearTo)
            : undefined,
      date_from: activeDateFrom,
      date_to: activeDateTo,
      month_day: monthDay || undefined,
      availability: availability || undefined,
      extraction_status: extractionStatus || undefined,
      privacy_label: privacyLabel || undefined,
      tag: tag || undefined,
      person_id: personFilter || undefined,
      concept_id: conceptId || undefined,
      unclassified_only: unclassifiedOnly || undefined,
      has_notes: hasNotesOnly || undefined,
      has_location: hasLocationOnly || undefined,
      exclude_containers: excludeContainers || undefined,
    }),
    [
      debouncedQ,
      sourceId,
      domain,
      facetContentType,
      activeCategoryContentTypes,
      platform,
      country,
      city,
      dateFilterMode,
      selectedYear,
      hasDateFilter,
      yearFrom,
      yearTo,
      activeDateFrom,
      activeDateTo,
      monthDay,
      availability,
      extractionStatus,
      privacyLabel,
      tag,
      personFilter,
      conceptId,
      unclassifiedOnly,
      hasNotesOnly,
      hasLocationOnly,
      excludeContainers,
    ],
  );

  const hasAnyActiveFilter = useMemo(
    () => Object.values(sharedFilterParams).some((v) => v !== undefined && v !== ''),
    [sharedFilterParams],
  );

  // Non-blocking filter-aware facets (deferred when facets drawer is collapsed or reading full-width)
  const { data: filteredFacets, isFetching: filteredFacetsFetching } = useQuery({
    queryKey: ['reader-filtered-facets', sharedFilterParams],
    queryFn: () => api.getFilteredFacets(sharedFilterParams),
    enabled: browseMode === 'all' && hasAnyActiveFilter && !readingItemId && (facetsOpen || mobileFacetsOpen),
    placeholderData: keepPreviousData,
    staleTime: 15000,
  });

  const facets = hasAnyActiveFilter && filteredFacets ? filteredFacets : globalFacets;

  // Filter-aware Results Over Time histogram
  const { data: histogramData, isFetching: histogramFetching } = useQuery({
    queryKey: ['reader-histogram', sharedFilterParams],
    queryFn: () => api.getItemsHistogram(sharedFilterParams),
    enabled: browseMode === 'all' && !readingItemId,
    placeholderData: keepPreviousData,
    staleTime: 20000,
  });

  // Main All Items feed query (keyed by effective mode & semantic readiness)
  const effectiveSearchMode = debouncedQ && searchMode === 'hybrid' && semanticAvailable ? 'hybrid' : 'lexical';
  const { data: feedResults, isLoading: feedLoading } = useQuery({
    queryKey: ['reader-items', sharedFilterParams, effectiveSort, offset, limit, effectiveSearchMode],
    queryFn: () =>
      api.searchItems({
        ...sharedFilterParams,
        include_preview: true,
        search_mode: effectiveSearchMode,
        sort: effectiveSort,
        offset,
        limit,
      }),
    enabled: browseMode === 'all',
    placeholderData: keepPreviousData,
    staleTime: 10000,
  });

  const feedItems = feedResults?.items ?? [];
  const feedTotal = feedResults?.total ?? 0;

  // People list for By Person mode (respects shared date filter, sort & relationship)
  const { data: peopleData, isLoading: peopleLoading } = useQuery({
    queryKey: ['reader-people', debouncedPersonQ, personDateFrom, personDateTo, personListSort, personRelFilter],
    queryFn: () =>
      api.listPeople({
        q: debouncedPersonQ || undefined,
        date_from: personDateFrom,
        date_to: personDateTo,
        relationship: personRelFilter || undefined,
        sort: personListSort,
        exclude_containers: true,
        has_text: false,
        limit: 200,
      }),
    enabled: browseMode === 'person',
    staleTime: 15000,
  });

  const peopleList = peopleData?.people ?? [];

  // Years available in the archive (newest first) for the top-bar Year selector
  const availableYears = useMemo(() => {
    return [...(globalFacets?.years || [])]
      .filter((y) => /^\d{4}$/.test(String(y.value)))
      .sort((a, b) => Number(b.value) - Number(a.value));
  }, [globalFacets?.years]);

  // Social platforms present in archive
  const availableSocialPlatforms = useMemo(() => {
    const socialSet = new Set<string>(SOCIAL_PLATFORM_KEYS);
    const fromFacets = (globalFacets?.source_platforms || [])
      .map((f) => String(f.value).toLowerCase())
      .filter((v) => socialSet.has(v));
    const ordered = fromFacets.length > 0 ? fromFacets : [...SOCIAL_PLATFORM_KEYS];
    return Array.from(new Set(ordered)).map((value) => ({
      value,
      label: formatSourcePlatform(value),
    }));
  }, [globalFacets?.source_platforms]);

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
        dateFrom: personDateFrom,
        dateTo: personDateTo,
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
        content_types: activePersonTypePill.contentTypes || undefined,
        source_platform: activePersonPlatform,
        date_from: personDateFrom,
        date_to: personDateTo,
        exclude_containers: true,
        has_text: activePersonTypePill.mediaOnly || personTypeId === 'all' ? false : true,
        include_preview: true,
        sort: personSort,
        offset: personHistoryOffset,
        limit: personHistoryLimit,
      }),
    enabled: browseMode === 'person' && Boolean(selectedPersonId || selectedPersonName),
  });

  const personHistoryItems = personHistory?.items ?? [];

  // Full-width Reader item detail query (centers chunk window on matched chunk when searching)
  const activeMatchChunkId = useMemo(() => {
    if (!readingItemId) return null;
    const hit =
      feedItems.find((it) => it.id === readingItemId) ||
      personHistoryItems.find((it) => it.id === readingItemId);
    return hit?.match_chunk_id ?? null;
  }, [readingItemId, feedItems, personHistoryItems]);

  const activeReadSearchQuery = browseMode === 'all' ? debouncedQ.trim() : personHistoryQuery.trim();

  const {
    data: fetchedReadItem,
    isLoading: readItemLoading,
    isError: readItemError,
  } = useQuery({
    queryKey: ['item-detail', readingItemId, activeMatchChunkId ?? null, activeReadSearchQuery || ''],
    queryFn: () =>
      api.getItem(readingItemId!, {
        around_chunk_id: activeMatchChunkId ?? undefined,
        q: activeReadSearchQuery || undefined,
      }),
    enabled: Boolean(readingItemId),
  });

  // Extra chunk window state for large (>200 chunk) documents
  const [loadedChunkWindow, setLoadedChunkWindow] = useState<{
    itemId: string;
    startOffset: number;
    endOffset: number;
    chunks: NonNullable<typeof fetchedReadItem>['chunks'];
    loadingMore: boolean;
  } | null>(null);

  useEffect(() => {
    setLoadedChunkWindow(null);
  }, [readingItemId, fetchedReadItem?.chunks_offset]);

  const activeReadItem = useMemo(() => {
    if (!fetchedReadItem) return undefined;
    if (loadedChunkWindow && loadedChunkWindow.itemId === fetchedReadItem.id) {
      const total = fetchedReadItem.chunks_total ?? loadedChunkWindow.chunks.length;
      return {
        ...fetchedReadItem,
        chunks: loadedChunkWindow.chunks,
        chunks_offset: loadedChunkWindow.startOffset,
        chunks_has_prev: loadedChunkWindow.startOffset > 0,
        chunks_has_more: loadedChunkWindow.endOffset < total,
      };
    }
    return fetchedReadItem;
  }, [fetchedReadItem, loadedChunkWindow]);

  const loadAdjacentChunks = useCallback(
    async (direction: 'prev' | 'next') => {
      if (!activeReadItem) return;
      const pageSize = 200;
      const curStart = activeReadItem.chunks_offset ?? 0;
      const curEnd = curStart + activeReadItem.chunks.length;
      const nextOffset = direction === 'prev' ? Math.max(0, curStart - pageSize) : curEnd;
      const nextLimit = direction === 'prev' ? curStart - nextOffset : pageSize;
      if (nextLimit <= 0) return;

      setLoadedChunkWindow({
        itemId: activeReadItem.id,
        startOffset: curStart,
        endOffset: curEnd,
        chunks: activeReadItem.chunks,
        loadingMore: true,
      });
      try {
        const res = await api.getItemChunks(activeReadItem.id, { offset: nextOffset, limit: nextLimit });
        const merged =
          direction === 'prev'
            ? [...res.chunks, ...activeReadItem.chunks]
            : [...activeReadItem.chunks, ...res.chunks];
        setLoadedChunkWindow({
          itemId: activeReadItem.id,
          startOffset: direction === 'prev' ? res.offset : curStart,
          endOffset: direction === 'prev' ? curEnd : res.offset + res.chunks.length,
          chunks: merged,
          loadingMore: false,
        });
      } catch {
        setLoadedChunkWindow((prev) => (prev ? { ...prev, loadingMore: false } : null));
      }
    },
    [activeReadItem],
  );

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
      qc.invalidateQueries({ queryKey: ['reader-filtered-facets'] });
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
    yr: string = selectedYear,
  ) => {
    params.delete('date');
    params.delete('date_from');
    params.delete('date_to');
    params.delete('year');
    params.delete('year_from');
    params.delete('year_to');
    if (mode === 'year' && yr) {
      params.set('year', yr);
    } else if (mode === 'day' && day) {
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

  const updateDateFilter = (
    nextMode: DateFilterMode,
    nextDay: string,
    nextFrom: string,
    nextTo: string,
    nextYear: string = selectedYear,
  ) => {
    setDateFilterMode(nextMode);
    setSelectedYear(nextMode === 'year' ? nextYear : '');
    setSelectedDay(nextDay);
    setDateFrom(nextFrom);
    setDateTo(nextTo);
    if (nextMode === 'year') {
      setYearFrom(nextYear);
      setYearTo(nextYear);
      setMonthDay('');
    } else {
      setYearFrom('');
      setYearTo('');
      if (nextMode !== 'all') {
        setMonthDay('');
      }
    }
    setOffset(0);
    setPersonHistoryOffset(0);
    if (browseMode === 'person') {
      const next = new URLSearchParams(searchParams);
      applyDateParams(next, nextMode, nextDay, nextFrom, nextTo, nextYear);
      setSearchParams(next, { replace: true });
    }
  };

  const selectYearFilter = (yrStr: string) => {
    if (!yrStr) {
      updateDateFilter('all', selectedDay, dateFrom, dateTo, '');
      return;
    }
    updateDateFilter('year', selectedDay, dateFrom, dateTo, yrStr);
  };

  const clearDateFilter = () => {
    updateDateFilter('all', selectedDay, dateFrom, dateTo, '');
  };

  const selectDateMode = (target: DateFilterMode) => {
    if (target === 'all') {
      clearDateFilter();
      return;
    }
    if (target === 'year') {
      const anchorYr =
        selectedYear ||
        (yearFrom && /^\d{4}$/.test(yearFrom) ? yearFrom : '') ||
        (selectedDay ? selectedDay.slice(0, 4) : '') ||
        (dateFrom ? dateFrom.slice(0, 4) : '') ||
        (availableYears[0] ? String(availableYears[0].value) : String(new Date().getFullYear()));
      selectYearFilter(anchorYr);
      return;
    }
    if (target === 'day') {
      const anchor = selectedDay || dateTo || dateFrom || getDefaultAnchorDate();
      updateDateFilter('day', anchor, dateFrom, dateTo, '');
      return;
    }
    const anchor = dateTo || selectedDay || getDefaultAnchorDate();
    const start = dateFrom || shiftIsoDate(anchor, -6);
    updateDateFilter('range', selectedDay, start, anchor, '');
  };

  // Navigation actions
  const openFullReader = useCallback(
    (itemId: string, returnTarget: 'all' | { personId: string; personName: string }) => {
      setReadingItemId(itemId);
      setReadingReturnTo(returnTarget);
      setInspectId(null);
      if (browseMode === 'person') {
        const next = new URLSearchParams(searchParams);
        next.set('item', itemId);
        setSearchParams(next, { replace: true });
      }
    },
    [browseMode, searchParams, setSearchParams],
  );

  const closeFullReader = useCallback(() => {
    setReadingItemId(null);
    setReadingReturnTo(null);
    if (browseMode === 'person') {
      const next = new URLSearchParams(searchParams);
      next.delete('item');
      setSearchParams(next, { replace: true });
    }
  }, [browseMode, searchParams, setSearchParams]);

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
    if (mode === 'person') {
      const next = new URLSearchParams();
      next.set('mode', 'person');
      if (selectedPersonId) {
        next.set('person_id', selectedPersonId);
        if (selectedPersonDisplay) next.set('person', selectedPersonDisplay);
      }
      applyDateParams(next, dateFilterMode, selectedDay, dateFrom, dateTo);
      setSearchParams(next, { replace: true });
    }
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
    setSearchMode('lexical');
    setActiveTypeId('all');
    setFacetContentType('');
    setPlatform('');
    setSourceId('');
    setDomain('');
    setCountry('');
    setCity('');
    setYearFrom('');
    setYearTo('');
    setMonthDay('');
    setAvailability('');
    setExtractionStatus('');
    setPrivacyLabel('');
    setTag('');
    setPersonFilter('');
    setPersonFilterName('');
    setConceptId('');
    setConceptLabel('');
    setUnclassifiedOnly(false);
    setHasNotesOnly(false);
    setHasLocationOnly(false);
    setExcludeContainers(false);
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

  const canonicalDomains = globalFacets?.canonical_domains || facets?.canonical_domains || [];
  const sourceLabel = sourceId
    ? globalFacets?.sources?.find((s) => String(s.value) === sourceId)?.label || sourceId
    : '';
  const resolvedPersonLabel =
    personFilterName ||
    globalFacets?.top_people?.find((p) => p.person_id === personFilter)?.value ||
    personFilter;
  const resolvedConceptLabel =
    conceptLabel ||
    globalFacets?.top_concepts?.find((c) => c.concept_id === conceptId)?.label ||
    conceptId;

  const activeFilterPills: { label: string; clear: () => void }[] = [];
  if (debouncedQ) {
    activeFilterPills.push({
      label: `${searchMode === 'hybrid' && semanticAvailable ? 'Semantic' : 'Search'}: "${debouncedQ}"`,
      clear: () => {
        setSearchInput('');
        setDebouncedQ('');
        setOffset(0);
      },
    });
  }
  if (sourceId) activeFilterPills.push({ label: `Source: ${sourceLabel}`, clear: () => { setSourceId(''); setOffset(0); } });
  if (domain) activeFilterPills.push({ label: `Domain: ${domain}`, clear: () => { setDomain(''); setOffset(0); } });
  if (unclassifiedOnly) activeFilterPills.push({ label: 'Unclassified / Misc', clear: () => { setUnclassifiedOnly(false); setOffset(0); } });
  if (hasNotesOnly) activeFilterPills.push({ label: 'Has Notes', clear: () => { setHasNotesOnly(false); setOffset(0); } });
  if (hasLocationOnly) activeFilterPills.push({ label: 'Has Location', clear: () => { setHasLocationOnly(false); setOffset(0); } });
  if (excludeContainers) activeFilterPills.push({ label: 'Hide Containers', clear: () => { setExcludeContainers(false); setOffset(0); } });
  if (monthDay) activeFilterPills.push({ label: `On This Day (${monthDay})`, clear: () => { setMonthDay(''); setOffset(0); } });
  if (facetContentType) activeFilterPills.push({ label: `Type: ${formatContentType(facetContentType)}`, clear: () => { setFacetContentType(''); setOffset(0); } });
  else if (activeCategory) activeFilterPills.push({ label: `Category: ${activeCategory.label}`, clear: () => { setActiveTypeId('all'); setOffset(0); } });
  if (platform) activeFilterPills.push({ label: `Platform: ${formatSourcePlatform(platform)}`, clear: () => { setPlatform(''); setOffset(0); } });
  if (country) activeFilterPills.push({ label: `Country: ${country}`, clear: () => { setCountry(''); setOffset(0); } });
  if (city) activeFilterPills.push({ label: `City: ${city}`, clear: () => { setCity(''); setOffset(0); } });
  if (dateFilterMode === 'year' && selectedYear) {
    activeFilterPills.push({ label: `Year: ${selectedYear}`, clear: () => clearDateFilter() });
  } else if (!hasDateFilter && (yearFrom || yearTo)) {
    const label = yearFrom === yearTo ? `Year: ${yearFrom}` : `Years: ${yearFrom || '…'}–${yearTo || '…'}`;
    activeFilterPills.push({ label, clear: () => { setYearFrom(''); setYearTo(''); setOffset(0); } });
  }
  if (availability) activeFilterPills.push({ label: `Status: ${formatAvailability(availability)}`, clear: () => { setAvailability(''); setOffset(0); } });
  if (extractionStatus) activeFilterPills.push({ label: `Extract: ${formatExtractionStatus(extractionStatus)}`, clear: () => { setExtractionStatus(''); setOffset(0); } });
  if (privacyLabel) activeFilterPills.push({ label: `Privacy: ${formatPrivacyLabel(privacyLabel)}`, clear: () => { setPrivacyLabel(''); setOffset(0); } });
  if (tag) activeFilterPills.push({ label: `Tag: ${tag}`, clear: () => { setTag(''); setOffset(0); } });
  if (personFilter) activeFilterPills.push({ label: `Person: ${resolvedPersonLabel}`, clear: () => { setPersonFilter(''); setPersonFilterName(''); setOffset(0); } });
  if (conceptId) activeFilterPills.push({ label: `Tag: ${resolvedConceptLabel}`, clear: () => { setConceptId(''); setConceptLabel(''); setOffset(0); } });

  const sidebarFacetCount = [
    domain,
    unclassifiedOnly ? '1' : '',
    hasNotesOnly ? '1' : '',
    hasLocationOnly ? '1' : '',
    excludeContainers ? '1' : '',
    facetContentType,
    platform,
    country,
    city,
    availability,
    extractionStatus,
    privacyLabel,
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
    return feedItems.filter((it) => isViewableInFullReader(it));
  }, [browseMode, personHistoryItems, feedItems]);

  const currentReadIdx = useMemo(
    () => (readingItemId ? navigableItems.findIndex((it) => it.id === readingItemId) : -1),
    [navigableItems, readingItemId],
  );
  const prevReadItem = currentReadIdx > 0 ? navigableItems[currentReadIdx - 1] : null;
  const nextReadItem =
    currentReadIdx >= 0 && currentReadIdx < navigableItems.length - 1 ? navigableItems[currentReadIdx + 1] : null;

  // Keyboard shortcuts: Left/Right (Prev/Next item), Esc (close reader/drawer), / (focus search), i (Details drawer)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (inspectId) {
          setInspectId(null);
          return;
        }
        if (mobileFacetsOpen) {
          setMobileFacetsOpen(false);
          return;
        }
        if (readingItemId) {
          closeFullReader();
          return;
        }
      }

      if (inInput) return;

      if (e.key === '/' && browseMode === 'all' && !readingItemId) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (readingItemId && !inspectId) {
        if (e.key === 'ArrowLeft' && prevReadItem) {
          e.preventDefault();
          openFullReader(prevReadItem.id, readingReturnTo || 'all');
        } else if (e.key === 'ArrowRight' && nextReadItem) {
          e.preventDefault();
          openFullReader(nextReadItem.id, readingReturnTo || 'all');
        } else if ((e.key === 'i' || e.key === 'I') && activeReadItem) {
          e.preventDefault();
          setInspectId(activeReadItem.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    browseMode,
    readingItemId,
    inspectId,
    mobileFacetsOpen,
    prevReadItem,
    nextReadItem,
    readingReturnTo,
    activeReadItem,
    closeFullReader,
    openFullReader,
  ]);

  const activeHubBanner = useMemo(() => {
    if (domain && DOMAIN_HUB_BANNERS[domain]) return DOMAIN_HUB_BANNERS[domain];
    if (activeTypeId === 'finance' || facetContentType === 'financial_record') return DOMAIN_HUB_BANNERS.Finance;
    if (activeTypeId === 'health' || facetContentType === 'health_record') return DOMAIN_HUB_BANNERS.Health;
    if (activeTypeId === 'genealogy' || facetContentType === 'genealogy') return DOMAIN_HUB_BANNERS.Genealogy;
    return null;
  }, [domain, activeTypeId, facetContentType]);

  const activeSingleYear =
    dateFilterMode === 'year' && /^\d{4}$/.test(selectedYear)
      ? Number(selectedYear)
      : !hasDateFilter && yearFrom && yearFrom === yearTo && /^\d{4}$/.test(yearFrom)
        ? Number(yearFrom)
        : null;

  const visibleTopPeople = useMemo(() => {
    const raw = facets?.top_people || [];
    return (includeSelfInTopPeople ? raw : raw.filter((p) => !p.is_primary_user)).slice(0, 20);
  }, [facets?.top_people, includeSelfInTopPeople]);

  const topConcepts = facets?.top_concepts || [];

  const handleAskAi = (promptText?: string) => {
    const qVal = (promptText ?? searchInput).trim();
    const params = new URLSearchParams({ from: 'reader' });
    if (qVal) params.set('q', qVal);
    if (domain) params.set('domain', domain);
    if (yearFrom) params.set('year_from', yearFrom);
    if (yearTo) params.set('year_to', yearTo);
    navigate(`/chat?${params.toString()}`);
  };

  // Facets Sidebar Content (reused for desktop aside and mobile slide-over drawer)
  const renderFacetSidebarContent = () => (
    <div className="space-y-3">
      {hasAnyActiveFilter && (
        <div className="flex items-center justify-between rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-[11px] text-teal-900">
          <span className="font-medium">
            {filteredFacetsFetching ? 'Updating counts…' : 'Counts filtered to active view'}
          </span>
          <button type="button" onClick={clearAllFilters} className="font-semibold underline hover:text-teal-700">
            Reset
          </button>
        </div>
      )}

      {/* Quick Boolean Filters */}
      <div className="rounded-2xl border border-stone-200 bg-white p-3">
        <div className="mb-2 text-xs font-semibold text-stone-800">Quick Filters</div>
        <div className="space-y-1.5 text-xs text-stone-700">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-stone-50">
            <input
              type="checkbox"
              checked={hasNotesOnly}
              onChange={(e) => { setHasNotesOnly(e.target.checked); setOffset(0); }}
              className="h-3.5 w-3.5 rounded border-stone-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Has personal notes</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-stone-50">
            <input
              type="checkbox"
              checked={hasLocationOnly}
              onChange={(e) => { setHasLocationOnly(e.target.checked); setOffset(0); }}
              className="h-3.5 w-3.5 rounded border-stone-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Has GPS / location</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-stone-50">
            <input
              type="checkbox"
              checked={unclassifiedOnly}
              onChange={(e) => { setUnclassifiedOnly(e.target.checked); setOffset(0); }}
              className="h-3.5 w-3.5 rounded border-stone-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Unclassified / Misc only</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-stone-50">
            <input
              type="checkbox"
              checked={excludeContainers}
              onChange={(e) => { setExcludeContainers(e.target.checked); setOffset(0); }}
              className="h-3.5 w-3.5 rounded border-stone-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Hide archive containers</span>
          </label>
        </div>
      </div>

      <FacetGroup
        title="Life Domains"
        items={facets?.domains || []}
        active={domain}
        onSelect={(v) => { setDomain(v === domain ? '' : v); setOffset(0); }}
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
        title="Source Platforms"
        items={(facets?.source_platforms || []).map((p) => ({ ...p, label: formatSourcePlatform(String(p.value)) }))}
        active={platform}
        onSelect={(v) => { setPlatform(v === platform ? '' : v); setOffset(0); }}
      />
      <FacetGroup
        title="Countries"
        items={facets?.countries || []}
        active={country}
        onSelect={(v) => { setCountry(v === country ? '' : v); setOffset(0); }}
      />
      {(facets?.privacy_labels?.length || 0) > 1 && (
        <FacetGroup
          title="Privacy"
          items={(facets?.privacy_labels || []).map((p) => ({ ...p, label: formatPrivacyLabel(String(p.value)) }))}
          active={privacyLabel}
          onSelect={(v) => { setPrivacyLabel(v === privacyLabel ? '' : v); setOffset(0); }}
        />
      )}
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

      {/* Top People (canonical, hides primary user by default with Show me toggle) */}
      {(facets?.top_people?.length || 0) > 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-800">Top People</span>
            <button
              type="button"
              onClick={() => setIncludeSelfInTopPeople((v) => !v)}
              className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] font-medium text-stone-600 hover:bg-stone-100"
            >
              {includeSelfInTopPeople ? 'Hide me' : 'Show me'}
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {visibleTopPeople.map((p) => (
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

      {/* Top Tags (Canonical Concepts, falling back to legacy top_tags if empty) */}
      {topConcepts.length > 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-3">
          <div className="mb-2 text-xs font-semibold text-stone-800">Top Tags</div>
          <div className="flex flex-wrap gap-1">
            {topConcepts.slice(0, 20).map((c) => (
              <button
                key={c.concept_id}
                type="button"
                onClick={() => {
                  if (conceptId === c.concept_id) {
                    setConceptId('');
                    setConceptLabel('');
                  } else {
                    setConceptId(c.concept_id);
                    setConceptLabel(c.label);
                  }
                  setOffset(0);
                }}
                className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                  conceptId === c.concept_id
                    ? 'border-violet-600 bg-violet-700 text-white'
                    : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-violet-50'
                }`}
                title={c.kind ? `${c.label} (${c.kind})` : c.label}
              >
                {c.label} <span className="opacity-60">({c.count})</span>
              </button>
            ))}
          </div>
        </div>
      ) : (facets?.top_tags?.length || 0) > 0 ? (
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
      ) : null}
    </div>
  );

  // Reusable Full-Width Reader Pane (used both in All Items drill-in and By Person Step 3)
  const renderFullReaderPane = (backLabel: string) => {
    const activeDayIso = activeReadItem?.primary_date?.slice(0, 10);
    const hasValidIsoDay = Boolean(activeDayIso && /^\d{4}-\d{2}-\d{2}$/.test(activeDayIso));
    const hasItemGeo = Boolean(activeReadItem?.locations?.some((l) => l.latitude != null && l.longitude != null));

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f6f8ff]">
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
                  title={prevReadItem ? `Previous (←): ${prevReadItem.title}` : 'No previous item on this page'}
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
                  title={nextReadItem ? `Next (→): ${nextReadItem.title}` : 'No next item on this page'}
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
        <header className="shrink-0 space-y-2 border-b border-stone-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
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

                {/* Ask AI about this item */}
                <button
                  type="button"
                  onClick={() =>
                    handleAskAi(
                      `Tell me about "${activeReadItem.title}"${activeDayIso ? ` from ${activeDayIso}` : ''}`,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-900 transition hover:bg-teal-100"
                  title="Ask AI Chat about this item"
                >
                  <Bot className="h-3.5 w-3.5 text-teal-700" />
                  <span className="hidden sm:inline">Ask AI</span>
                </button>

                {/* Open unchanged Details / Inspect Drawer */}
                <button
                  type="button"
                  onClick={() => setInspectId(activeReadItem.id)}
                  title="Details & Metadata (shortcut: i)"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-900"
                >
                  <Info className="h-3.5 w-3.5 text-teal-700" />
                  Details
                </button>
              </div>
            )}
          </div>

          {/* Cross-Page Context Bar: People chips + Timeline + Map bridges */}
          {activeReadItem &&
            ((activeReadItem.people && activeReadItem.people.length > 0) || hasValidIsoDay || hasItemGeo) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(activeReadItem.people || []).slice(0, 6).map((p) => (
                    <button
                      key={p.person_id}
                      type="button"
                      onClick={() => jumpToPersonUnified(p.person_id, p.display_name)}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50/80 px-2 py-0.5 font-medium text-amber-950 transition hover:bg-amber-100"
                      title={`View unified history with ${p.display_name}`}
                    >
                      <Users className="h-3 w-3 text-amber-600" />
                      {p.display_name}
                    </button>
                  ))}
                  {(activeReadItem.people?.length || 0) > 6 && (
                    <span className="text-stone-400">+{activeReadItem.people!.length - 6} more</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {hasValidIsoDay && (
                    <Link
                      to={`/timeline?date=${encodeURIComponent(activeDayIso!)}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                    >
                      <BarChart3 className="h-3 w-3 text-teal-700" />
                      Day on Timeline →
                    </Link>
                  )}
                  {(hasItemGeo || hasValidIsoDay) && (
                    <Link
                      to={hasValidIsoDay ? `/map?date=${encodeURIComponent(activeDayIso!)}` : '/map'}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-stone-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-900"
                    >
                      <Globe2 className="h-3 w-3 text-sky-600" />
                      View on Map →
                    </Link>
                  )}
                </div>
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
            <>
              {activeReadItem.chunks_has_prev && (
                <div className="mx-auto mb-3 flex max-w-3xl items-center justify-between rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-900">
                  <span>
                    Showing chunks {(activeReadItem.chunks_offset ?? 0) + 1}–
                    {(activeReadItem.chunks_offset ?? 0) + activeReadItem.chunks.length} of{' '}
                    {(activeReadItem.chunks_total ?? activeReadItem.chunks.length).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    disabled={loadedChunkWindow?.loadingMore}
                    onClick={() => loadAdjacentChunks('prev')}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                  >
                    {loadedChunkWindow?.loadingMore ? 'Loading…' : 'Load earlier sections'}
                  </button>
                </div>
              )}
              <ReaderContent
                item={activeReadItem}
                viewMode={chatViewMode}
                highlightQuery={effectiveHighlight}
                activeMatchIndex={activeMatchIdx}
                onMatchCountChange={handleMatchCountChange}
                dateFrom={activeDateFrom}
                dateTo={activeDateTo}
                onAliasClick={handleAliasClick}
                onPersonClick={(pid, pname) => jumpToPersonUnified(pid, pname)}
                onOpenItem={(childId) => openFullReader(childId, readingReturnTo || 'all')}
              />
              {activeReadItem.chunks_has_more && (
                <div className="mx-auto mt-4 flex max-w-3xl items-center justify-between rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs text-stone-700">
                  <span>
                    Showing chunks {(activeReadItem.chunks_offset ?? 0) + 1}–
                    {(activeReadItem.chunks_offset ?? 0) + activeReadItem.chunks.length} of{' '}
                    {(activeReadItem.chunks_total ?? activeReadItem.chunks.length).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    disabled={loadedChunkWindow?.loadingMore}
                    onClick={() => loadAdjacentChunks('next')}
                    className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-800 hover:bg-stone-100 disabled:opacity-50"
                  >
                    {loadedChunkWindow?.loadingMore ? 'Loading…' : 'Load more sections'}
                  </button>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="-m-4 sm:-m-6 flex h-[calc(100vh-3.5rem)] lg:h-screen flex-col overflow-hidden bg-[#f6f8ff]">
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
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (window.innerWidth < 1024) {
                      setMobileFacetsOpen((v) => !v);
                    } else {
                      setFacetsOpen((v) => !v);
                    }
                  }}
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

                {/* View Switcher: Feed | Compact | Media Grid */}
                <div className="inline-flex rounded-lg border border-stone-200 bg-stone-100/80 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFeedViewMode('feed')}
                    title="Feed cards"
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                      feedViewMode === 'feed'
                        ? 'bg-white text-stone-900 shadow-2xs'
                        : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    <LayoutList className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Feed</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedViewMode('compact')}
                    title="Compact list"
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                      feedViewMode === 'compact'
                        ? 'bg-white text-stone-900 shadow-2xs'
                        : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Compact</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedViewMode('grid')}
                    title="Media grid"
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                      feedViewMode === 'grid'
                        ? 'bg-white text-stone-900 shadow-2xs'
                        : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Grid</span>
                  </button>
                </div>
              </>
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
                onClick={() => selectDateMode('year')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  dateFilterMode === 'year' ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                Year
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

            {dateFilterMode === 'year' && (
              <div className="flex items-center gap-1.5">
                <select
                  value={selectedYear}
                  onChange={(e) => selectYearFilter(e.target.value)}
                  aria-label="Select year"
                  className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-800 focus:border-teal-600 focus:outline-none"
                >
                  {selectedYear && !availableYears.some((y) => String(y.value) === selectedYear) && (
                    <option value={selectedYear}>{selectedYear}</option>
                  )}
                  {availableYears.map((y) => (
                    <option key={String(y.value)} value={String(y.value)}>
                      {String(y.value)} ({y.count.toLocaleString()})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={clearDateFilter}
                  className="rounded-lg border border-stone-200 bg-stone-50 p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-800"
                  title="Clear year filter (All Time)"
                  aria-label="Clear year filter"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {(dateFilterMode === 'day' || dateFilterMode === 'range') && (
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

        {/* Row 2 (All Items feed mode): Search, Semantic Toggle, Ask AI, Type, Social Platform, Person, Tag, Sort, Reset */}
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
                ref={searchInputRef}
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

            {/* Optional Keyword | Semantic toggle when embeddings are available */}
            {semanticAvailable && (
              <div
                className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 text-[11px]"
                title="Switch between exact FTS5 keyword search and Hybrid semantic vector search"
              >
                <button
                  type="button"
                  onClick={() => { setSearchMode('lexical'); setOffset(0); }}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    searchMode === 'lexical'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Keyword
                </button>
                <button
                  type="button"
                  onClick={() => { setSearchMode('hybrid'); setOffset(0); }}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                    searchMode === 'hybrid'
                      ? 'bg-teal-700 text-white'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  Semantic
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => handleAskAi()}
              className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-900 transition hover:bg-teal-100"
              title="Ask AI Chat about this query"
            >
              <Bot className="h-3.5 w-3.5 text-teal-700" />
              <span className="hidden xl:inline">Ask AI</span>
            </button>

            <select
              value={facetContentType ? `ct:${facetContentType}` : activeTypeId !== 'all' ? `cat:${activeTypeId}` : ''}
              onChange={(e) => {
                const val = e.target.value;
                let nextCategory = 'all';
                let nextContentType = '';
                if (val.startsWith('cat:')) {
                  nextCategory = val.slice(4);
                } else if (val.startsWith('ct:')) {
                  nextContentType = val.slice(3);
                }
                setActiveTypeId(nextCategory);
                setFacetContentType(nextContentType);
                const keepsSocialPlatform = nextCategory === 'social_web' || nextContentType === 'social_post';
                if (!keepsSocialPlatform && SOCIAL_PLATFORM_KEYS.includes(platform as (typeof SOCIAL_PLATFORM_KEYS)[number])) {
                  setPlatform('');
                }
                setOffset(0);
              }}
              aria-label="Filter by category or content type"
              className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-teal-600 focus:outline-none"
            >
              <option value="">All Types</option>
              {TYPE_CATEGORIES.map((cat) =>
                cat.contentTypes.length > 1 ? (
                  <optgroup key={cat.key} label={cat.label}>
                    <option value={`cat:${cat.key}`}>All {cat.label}</option>
                    {cat.contentTypes.map((ct) => (
                      <option key={ct} value={`ct:${ct}`}>
                        {formatContentType(ct)}
                      </option>
                    ))}
                  </optgroup>
                ) : (
                  <option key={cat.key} value={`ct:${cat.contentTypes[0]}`}>
                    {formatContentType(cat.contentTypes[0])}
                  </option>
                ),
              )}
            </select>

            {(activeTypeId === 'social_web' || facetContentType === 'social_post') && (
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

            <ReaderPersonPicker
              personId={personFilter}
              personLabel={resolvedPersonLabel}
              onSelect={(pid, label) => {
                setPersonFilter(pid);
                setPersonFilterName(label);
                setOffset(0);
              }}
            />

            <ReaderConceptPicker
              conceptId={conceptId}
              conceptLabel={resolvedConceptLabel}
              onSelect={(cid, label) => {
                setConceptId(cid);
                setConceptLabel(label);
                setOffset(0);
              }}
            />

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
            {/* Desktop Collapsible Left Facet Sidebar */}
            {facetsOpen && (
              <aside className="hidden w-64 shrink-0 overflow-y-auto border-r border-stone-200 bg-[#f6f8ff] p-3.5 lg:block xl:w-72">
                {renderFacetSidebarContent()}
              </aside>
            )}

            {/* Mobile/Tablet Slide-Over Facet Drawer */}
            {mobileFacetsOpen && (
              <div
                className="fixed inset-0 z-40 flex bg-stone-900/30 backdrop-blur-[1px] lg:hidden"
                onClick={() => setMobileFacetsOpen(false)}
              >
                <aside
                  className="flex h-full w-80 max-w-[85vw] flex-col bg-[#f6f8ff] shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3">
                    <span className="text-xs font-semibold text-stone-900">Archive Filters</span>
                    <button
                      type="button"
                      onClick={() => setMobileFacetsOpen(false)}
                      className="rounded-lg p-1 text-stone-500 hover:bg-stone-100"
                      aria-label="Close filters"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
                    {renderFacetSidebarContent()}
                  </div>
                </aside>
              </div>
            )}

            {/* Main Scrollable Feed */}
            <div ref={feedScrollRef} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
              <div className="mx-auto max-w-5xl space-y-3">
                {/* Quick Lenses Discovery Strip (when no filters/search active) */}
                {!hasAnyActiveFilter && (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 text-xs shadow-2xs">
                    <span className="mr-1 inline-flex items-center gap-1 font-semibold text-stone-500">
                      <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                      Quick Lenses:
                    </span>
                    <button
                      type="button"
                      onClick={() => { setMonthDay(getTodayMonthDay()); setOffset(0); }}
                      className="rounded-full border border-amber-200 bg-amber-50/70 px-2.5 py-0.5 font-medium text-amber-900 hover:bg-amber-100"
                    >
                      On This Day
                    </button>
                    <button
                      type="button"
                      onClick={() => { setActiveTypeId('communications'); setFacetContentType(''); setOffset(0); }}
                      className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                    >
                      Communications
                    </button>
                    <button
                      type="button"
                      onClick={() => { setActiveTypeId('social_web'); setFacetContentType(''); setOffset(0); }}
                      className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                    >
                      Social, Blogs &amp; Web
                    </button>
                    <button
                      type="button"
                      onClick={() => { setActiveTypeId('documents_notes'); setFacetContentType(''); setOffset(0); }}
                      className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                    >
                      Documents &amp; Notes
                    </button>
                    <button
                      type="button"
                      onClick={() => { setActiveTypeId('media'); setFacetContentType(''); setFeedViewMode('grid'); setOffset(0); }}
                      className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                    >
                      Photos, Videos &amp; Audio
                    </button>
                    <button
                      type="button"
                      onClick={() => { setHasNotesOnly(true); setOffset(0); }}
                      className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                    >
                      Annotated (Has Notes)
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSort('updated_desc'); browseSortRef.current = 'updated_desc'; setOffset(0); }}
                      className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                    >
                      Recently Indexed
                    </button>
                    <button
                      type="button"
                      onClick={() => { setUnclassifiedOnly(true); setOffset(0); }}
                      className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 font-medium text-stone-700 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900"
                    >
                      Unclassified
                    </button>
                  </div>
                )}

                {/* Contextual Dedicated Hub Banner */}
                {activeHubBanner && (
                  <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-xs ${activeHubBanner.tone}`}>
                    <div className="flex items-center gap-2.5">
                      <activeHubBanner.icon className="h-4 w-4 shrink-0" />
                      <span>{activeHubBanner.desc}</span>
                    </div>
                    <Link
                      to={activeHubBanner.to}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/90 px-3 py-1 font-semibold shadow-2xs hover:bg-white"
                    >
                      {activeHubBanner.label}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}

                {/* Filter-Aware Results Over Time Sparkline */}
                <ReaderTimelineStrip
                  years={histogramData?.years || []}
                  isLoading={histogramFetching}
                  activeYear={activeSingleYear}
                  collapsed={histogramCollapsed}
                  onToggleCollapse={() => setHistogramCollapsed((v) => !v)}
                  onSelectYear={(yr) => {
                    const yrStr = String(yr);
                    const same = dateFilterMode === 'year' && selectedYear === yrStr;
                    if (same) {
                      clearDateFilter();
                    } else {
                      selectYearFilter(yrStr);
                    }
                  }}
                />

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
                {!IS_DEMO_MODE && selectedIds.length > 0 && (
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
                    {!IS_DEMO_MODE && (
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
                    )}
                    <span>
                      {feedLoading
                        ? 'Searching archive…'
                        : `Showing ${feedItems.length > 0 ? offset + 1 : 0}–${Math.min(offset + limit, feedTotal)} of ${feedTotal.toLocaleString()} items`}
                    </span>
                    {feedResults?.semantic_used && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                        <Sparkles className="h-2.5 w-2.5" />
                        Hybrid Semantic
                      </span>
                    )}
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

                {/* Results Display: Feed | Compact | Media Grid */}
                {feedLoading ? (
                  <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
                    Searching archive…
                  </div>
                ) : feedItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center text-sm text-stone-500">
                    No matching items found. Try adjusting your filters or date range.
                  </div>
                ) : feedViewMode === 'grid' ? (
                  /* MEDIA GRID VIEW */
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                    {feedItems.map((item) => {
                      const isPhoto = PHOTO_EXTS.has(item.extension.toLowerCase()) && item.availability === 'available';
                      const checked = selectedIds.includes(item.id);
                      const badge = getContentTypeBadge(item.content_type, item.source_platform);
                      const preview = cleanPreviewText(item.preview_text, item.content_type);
                      const handleCardOpen = () => openFullReader(item.id, 'all');

                      return (
                        <div
                          key={item.id}
                          className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-white transition hover:border-teal-300 hover:shadow-sm ${
                            checked ? 'border-teal-500 ring-1 ring-teal-200' : 'border-stone-200'
                          }`}
                        >
                          {!IS_DEMO_MODE && (
                            <div className="absolute left-2 top-2 z-10">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSelect(item.id)}
                                className="h-4 w-4 rounded border-stone-300 bg-white/90 text-teal-700 focus:ring-teal-600"
                                aria-label={`Select ${item.title}`}
                              />
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => setInspectId(item.id)}
                            className="absolute right-2 top-2 z-10 rounded-lg border border-stone-200/80 bg-white/90 p-1 text-stone-600 opacity-0 shadow-2xs transition group-hover:opacity-100 hover:text-teal-800"
                            title="Inspect"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={handleCardOpen}
                            className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-stone-100 text-left"
                          >
                            {isPhoto ? (
                              <img
                                src={itemThumbnailUrl(item.id)}
                                alt={item.title}
                                loading="lazy"
                                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                              />
                            ) : item.content_type === 'video' ? (
                              <div className="flex flex-col items-center gap-1 text-sky-700">
                                <Film className="h-8 w-8" />
                                {item.duration_seconds != null && (
                                  <span className="font-mono text-[10px]">{formatDuration(item.duration_seconds)}</span>
                                )}
                              </div>
                            ) : (
                              <div className="flex h-full w-full flex-col justify-between p-3">
                                <span className={`w-fit rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                                  {badge.label}
                                </span>
                                <p className="line-clamp-4 text-[11px] leading-snug text-stone-600">
                                  {preview || item.title}
                                </p>
                              </div>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={handleCardOpen}
                            className="flex flex-1 flex-col justify-between gap-1 p-2.5 text-left"
                          >
                            <div className="truncate text-xs font-semibold text-stone-900 group-hover:text-teal-800">
                              {item.title}
                            </div>
                            <div className="flex items-center justify-between gap-1 text-[10px] text-stone-500">
                              <span className="truncate">{item.places?.[0] || badge.label}</span>
                              <span className="shrink-0 font-mono">
                                {item.primary_date ? item.primary_date.slice(0, 10) : '—'}
                              </span>
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : feedViewMode === 'compact' ? (
                  /* COMPACT TRIAGE LIST VIEW */
                  <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white divide-y divide-stone-100">
                    {feedItems.map((item) => {
                      const checked = selectedIds.includes(item.id);
                      const badge = getContentTypeBadge(item.content_type, item.source_platform);
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center gap-2.5 px-3 py-2 text-xs transition hover:bg-stone-50 ${
                            checked ? 'bg-teal-50/50' : ''
                          }`}
                        >
                          {!IS_DEMO_MODE && (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelect(item.id)}
                              className="h-3.5 w-3.5 shrink-0 rounded border-stone-300 text-teal-700 focus:ring-teal-600"
                              aria-label={`Select ${item.title}`}
                            />
                          )}
                          <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                            {badge.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => openFullReader(item.id, 'all')}
                            className="min-w-0 flex-1 truncate text-left font-medium text-stone-900 hover:text-teal-800"
                          >
                            {item.title}
                          </button>
                          <span className="hidden shrink-0 sm:inline-flex">
                            <DomainBadge domain={item.domain} source={item.domain_source} />
                          </span>
                          <span className="w-20 shrink-0 text-right font-mono text-[11px] text-stone-500">
                            {item.primary_date ? item.primary_date.slice(0, 10) : '—'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setInspectId(item.id)}
                            className="shrink-0 rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                          >
                            Inspect
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  /* STANDARD FEED CARDS VIEW */
                  <div className="space-y-2.5">
                    {feedItems.map((item) => {
                      const isPhoto = PHOTO_EXTS.has(item.extension.toLowerCase()) && item.availability === 'available';
                      const checked = selectedIds.includes(item.id);
                      const badge = getContentTypeBadge(item.content_type, item.source_platform);
                      const preview = cleanPreviewText(item.preview_text, item.content_type);
                      const handleCardOpen = () => openFullReader(item.id, 'all');

                      return (
                        <div
                          key={item.id}
                          className={`group flex items-start gap-3 rounded-2xl border bg-white p-3.5 transition-all hover:border-teal-300 hover:shadow-xs ${
                            checked ? 'border-teal-500 ring-1 ring-teal-200' : 'border-stone-200'
                          }`}
                        >
                          {!IS_DEMO_MODE && (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelect(item.id)}
                              className="mt-1 h-4 w-4 rounded border-stone-300 text-teal-700 focus:ring-teal-600"
                              aria-label={`Select ${item.title}`}
                            />
                          )}

                          {/* Thumbnail or Type Icon */}
                          <button
                            type="button"
                            onClick={handleCardOpen}
                            className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-stone-200 bg-stone-50 text-stone-400"
                          >
                            {isPhoto ? (
                              <img
                                src={itemThumbnailUrl(item.id)}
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
                              {item.match_sources && item.match_sources.includes('semantic') && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                                  <Sparkles className="h-2.5 w-2.5" />
                                  {item.match_sources.includes('lexical') ? 'Hybrid' : 'Semantic'}
                                </span>
                              )}
                              {item.user_notes && item.user_notes.trim() && (
                                <span
                                  className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                                  title="Has personal notes"
                                >
                                  <StickyNote className="h-2.5 w-2.5" />
                                  Note
                                </span>
                              )}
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
        /* BY PERSON MODE — ENHANCED 3-STEP RELATIONSHIP READER */
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Step 1: Left People List */}
          <section
            className={`${
              mobileShowPersonPane ? 'hidden md:flex' : 'flex'
            } min-h-0 w-full shrink-0 flex-col overflow-hidden border-r border-stone-200 bg-white md:w-80 lg:w-[340px]`}
          >
            <div className="space-y-2 border-b border-stone-200 p-2.5">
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
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={personListSort}
                  onChange={(e) => setPersonListSort(e.target.value as 'count_desc' | 'recent_desc' | 'alpha_asc')}
                  aria-label="Sort people list"
                  className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] text-stone-700 focus:border-teal-600 focus:bg-white focus:outline-none"
                >
                  <option value="count_desc">Most Items</option>
                  <option value="recent_desc">Most Recent</option>
                  <option value="alpha_asc">Name (A–Z)</option>
                </select>
                <select
                  value={personRelFilter}
                  onChange={(e) => setPersonRelFilter(e.target.value)}
                  aria-label="Filter people by relationship"
                  className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] text-stone-700 focus:border-teal-600 focus:bg-white focus:outline-none"
                >
                  {PERSON_RELATIONSHIPS.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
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
                  No people found for the active filters.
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
                        <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold text-stone-900">
                          <User className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                          <span className="truncate">{person.name}</span>
                          {person.relationship && (
                            <span className="shrink-0 rounded bg-stone-100 px-1 py-0.2 text-[9px] font-medium capitalize text-stone-500">
                              {person.relationship}
                            </span>
                          )}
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

          {/* Step 2 & Step 3: Right Pane — Person Unified History OR Full Conversation/Media Reader */}
          <section
            className={`${
              mobileShowPersonPane ? 'flex' : 'hidden md:flex'
            } min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#f6f8ff]`}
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

                  {selectedPersonDisplay && selectedPersonId && (
                    <ReaderPersonHeader
                      personId={selectedPersonId}
                      personName={selectedPersonDisplay}
                      onSelectYear={(yr) => {
                        selectYearFilter(String(yr));
                      }}
                      onOpenItem={(itemId) => {
                        openFullReader(itemId, { personId: selectedPersonId, personName: selectedPersonDisplay });
                      }}
                    />
                  )}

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
                      Choose a person on the left to read their unified history across chats, emails, photos, and notes.
                    </div>
                  ) : personHistoryLoading ? (
                    <div className="py-16 text-center text-sm text-stone-500">Loading timeline…</div>
                  ) : personHistoryItems.length === 0 ? (
                    <div className="py-16 text-center text-sm text-stone-500">
                      No items found for {selectedPersonDisplay} with the current filter.
                    </div>
                  ) : (
                    <div className="mx-auto max-w-3xl space-y-4">
                      {personHistoryItems.map((it: ItemSummary, idx: number) => {
                        const badge = getContentTypeBadge(it.content_type, it.source_platform);
                        const preview = cleanPreviewText(it.preview_text, it.content_type);
                        const actionLabel = getActionLabel(it.content_type);
                        const isPhoto = PHOTO_EXTS.has(it.extension.toLowerCase()) && it.availability === 'available';
                        const personReturn = {
                          personId: selectedPersonId || '',
                          personName: selectedPersonDisplay || selectedPersonId || '',
                        };
                        const currYear = it.primary_date ? it.primary_date.slice(0, 4) : 'Undated';
                        const prevYear =
                          idx > 0
                            ? personHistoryItems[idx - 1].primary_date
                              ? personHistoryItems[idx - 1].primary_date!.slice(0, 4)
                              : 'Undated'
                            : null;
                        const showYearDivider = currYear !== prevYear;

                        return (
                          <div key={it.id} className="space-y-3">
                            {showYearDivider && (
                              <div className="sticky top-0 z-10 flex items-center gap-3 bg-[#f6f8ff]/95 py-1 backdrop-blur-[1px]">
                                <span className="rounded-full border border-stone-300 bg-white px-3 py-0.5 font-mono text-xs font-bold text-stone-800 shadow-2xs">
                                  {currYear}
                                </span>
                                <div className="h-px flex-1 bg-stone-200" />
                              </div>
                            )}

                            <article className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs transition hover:border-teal-300">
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
                                <div className="flex items-start gap-3">
                                  {isPhoto && (
                                    <button
                                      type="button"
                                      onClick={() => openFullReader(it.id, personReturn)}
                                      className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-stone-200 bg-stone-100"
                                    >
                                      <img
                                        src={itemThumbnailUrl(it.id)}
                                        alt={it.title}
                                        loading="lazy"
                                        className="h-full w-full object-cover"
                                      />
                                    </button>
                                  )}
                                  <div className="min-w-0 flex-1">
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
                                  </div>
                                </div>

                                <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2 text-[11px] text-stone-400">
                                  <span>
                                    {it.word_count > 0 ? `${it.word_count.toLocaleString()} words · ` : ''}
                                    {formatSourcePlatform(it.source_platform)}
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
                          </div>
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
          openFullReader(
            id,
            browseMode === 'all'
              ? 'all'
              : { personId: selectedPersonId || '', personName: selectedPersonDisplay || '' },
          );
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
  const [filterText, setFilterText] = useState('');
  if (!items.length) return null;

  const filtered = filterText.trim()
    ? items.filter((it) => {
        const lbl = (it.label || String(it.value)).toLowerCase();
        return lbl.includes(filterText.trim().toLowerCase());
      })
    : items;

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-stone-800">{title}</span>
        {items.length > 8 && (
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter…"
            className="w-24 rounded-md border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] text-stone-800 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none"
          />
        )}
      </div>
      <div className="max-h-44 space-y-0.5 overflow-y-auto">
        {filtered.map((it) => {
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
                {it.count.toLocaleString()}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
