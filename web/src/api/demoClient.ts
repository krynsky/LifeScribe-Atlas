/**
 * Static Demo Mode API engine (`VITE_DEMO_MODE=true`).
 *
 * Loads backend-exported JSON snapshots for Alicia Smith's fictional 10-year archive
 * and implements client-side search, filtering, sorting, date scoping, session-level
 * curation edits, and streamed cited Archive Chat responses with zero backend server.
 */

import { assetUrl } from '../lib/mediaUrls';
import type { ChatCitation, ChatToolCallRecord } from './client';

/* eslint-disable @typescript-eslint/no-explicit-any */

interface DemoItemsPayload {
  items_summary: any[];
  items_detail: Record<string, any>;
  people_detail: Record<string, any>;
  concepts_detail: Record<string, any>;
  chat_details: Record<string, any>;
}

let bundlePromise: Promise<Record<string, any>> | null = null;
let itemsPromise: Promise<DemoItemsPayload> | null = null;
let ledgerPromise: Promise<any> | null = null;
let worldGeoPromise: Promise<any> | null = null;

// Session-mutable overlays so visitors can test editing notes, domains, tags, and chat sessions
const sessionItemPatches = new Map<string, any>();
const sessionChatSessions = new Map<string, any>();
const deletedSessionIds = new Set<string>();

async function loadBundle(): Promise<Record<string, any>> {
  if (!bundlePromise) {
    bundlePromise = fetch(assetUrl('demo-data/bundle.json')).then((r) => {
      if (!r.ok) throw new Error(`Failed to load demo bundle (${r.status})`);
      return r.json();
    });
  }
  return bundlePromise;
}

async function loadItems(): Promise<DemoItemsPayload> {
  if (!itemsPromise) {
    itemsPromise = fetch(assetUrl('demo-data/items.json')).then((r) => {
      if (!r.ok) throw new Error(`Failed to load demo items (${r.status})`);
      return r.json();
    });
  }
  return itemsPromise;
}

async function loadFinanceLedger(): Promise<any> {
  if (!ledgerPromise) {
    ledgerPromise = fetch(assetUrl('demo-data/finance_ledger.json')).then((r) => {
      if (!r.ok) throw new Error(`Failed to load demo ledger (${r.status})`);
      return r.json();
    });
  }
  return ledgerPromise;
}

async function loadWorldGeo(): Promise<any> {
  if (!worldGeoPromise) {
    worldGeoPromise = fetch(assetUrl('demo-data/world.geojson')).then((r) => {
      if (!r.ok) throw new Error(`Failed to load world geojson (${r.status})`);
      return r.json();
    });
  }
  return worldGeoPromise;
}

function parseUrl(rawPath: string): { pathname: string; params: URLSearchParams } {
  const idx = rawPath.indexOf('?');
  if (idx === -1) return { pathname: rawPath, params: new URLSearchParams() };
  return {
    pathname: rawPath.slice(0, idx),
    params: new URLSearchParams(rawPath.slice(idx + 1)),
  };
}

function getEffectiveItemDetail(itemsData: DemoItemsPayload, id: string): any | null {
  const base = itemsData.items_detail[id];
  if (!base) return null;
  const patch = sessionItemPatches.get(id);
  return patch ? { ...base, ...patch } : base;
}

function getEffectiveSummaryList(itemsData: DemoItemsPayload): any[] {
  return itemsData.items_summary.map((it) => {
    const patch = sessionItemPatches.get(it.id);
    if (!patch) return it;
    return {
      ...it,
      domain: patch.domain ?? it.domain,
      domain_source: patch.domain_source ?? it.domain_source,
      privacy_label: patch.privacy_label ?? it.privacy_label,
      user_notes: patch.user_notes ?? it.user_notes,
    };
  });
}

function dateOf(item: any): string {
  return String(item?.primary_date || '').slice(0, 10);
}

function filterItems(itemsData: DemoItemsPayload, params: URLSearchParams): any[] {
  const q = (params.get('q') || '').trim().toLowerCase();
  const qTokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const domain = params.get('domain');
  const contentType = params.get('content_type');
  const contentTypesRaw = params.get('content_types');
  const contentTypesSet = contentTypesRaw
    ? new Set(contentTypesRaw.split(',').map((s) => s.trim()).filter(Boolean))
    : null;
  const sourcePlatform = params.get('source_platform');
  const extension = params.get('extension');
  const extractionStatus = params.get('extraction_status');
  const availability = params.get('availability');
  const sourceId = params.get('source_id');
  const privacyLabel = params.get('privacy_label');
  const yearFrom = params.get('year_from') ? Number(params.get('year_from')) : null;
  const yearTo = params.get('year_to') ? Number(params.get('year_to')) : null;
  const dateFrom = params.get('date_from');
  const dateTo = params.get('date_to');
  const monthDay = params.get('month_day');
  const country = params.get('country')?.toLowerCase();
  const city = params.get('city')?.toLowerCase();
  const tag = params.get('tag')?.toLowerCase();
  const personId = params.get('person_id');
  const conceptId = params.get('concept_id');
  const unclassifiedOnly = params.get('unclassified_only') === 'true';
  const hasNotes = params.get('has_notes') === 'true';
  const hasLocation = params.get('has_location') === 'true';

  const summaryList = getEffectiveSummaryList(itemsData);
  const scored: Array<{ item: any; score: number }> = [];

  for (const item of summaryList) {
    const detail = getEffectiveItemDetail(itemsData, item.id) || item;
    if (domain && item.domain !== domain) continue;
    if (contentType && item.content_type !== contentType) continue;
    if (contentTypesSet && !contentTypesSet.has(item.content_type)) continue;
    if (sourcePlatform && item.source_platform !== sourcePlatform) continue;
    if (extension && item.extension?.toLowerCase() !== extension.toLowerCase()) continue;
    if (extractionStatus && item.extraction_status !== extractionStatus) continue;
    if (availability && item.availability !== availability) continue;
    if (sourceId && item.source_id !== sourceId) continue;
    if (privacyLabel && item.privacy_label !== privacyLabel) continue;
    if (unclassifiedOnly && !['Unclassified', 'Misc'].includes(item.domain)) continue;
    if (hasNotes && !String(detail.user_notes || '').trim()) continue;
    if (hasLocation && !(detail.locations?.length || item.places?.length)) continue;

    const d = dateOf(item);
    const yr = d.length >= 4 ? Number(d.slice(0, 4)) : null;
    if (yearFrom !== null && (yr === null || yr < yearFrom)) continue;
    if (yearTo !== null && (yr === null || yr > yearTo)) continue;
    if (dateFrom && (!d || d < dateFrom.slice(0, 10))) continue;
    if (dateTo && (!d || d > dateTo.slice(0, 10))) continue;
    if (monthDay && (!d || d.slice(5, 10) !== monthDay)) continue;

    if (country) {
      const locs = detail.locations || [];
      if (!locs.some((l: any) => String(l.country || '').toLowerCase() === country)) continue;
    }
    if (city) {
      const locs = detail.locations || [];
      if (!locs.some((l: any) => String(l.city || '').toLowerCase() === city)) continue;
    }
    if (personId) {
      const peopleArr = detail.people || item.people || [];
      if (!peopleArr.some((p: any) => p.person_id === personId || p.id === personId)) continue;
    }
    if (conceptId) {
      const conceptsArr = detail.concepts || item.concepts || [];
      if (!conceptsArr.some((c: any) => c.concept_id === conceptId || c.id === conceptId)) continue;
    }
    if (tag) {
      const tagsArr = detail.tags || item.tags || [];
      const conceptsArr = detail.concepts || [];
      const peopleArr = detail.people || [];
      const hitTag =
        tagsArr.some((t: any) => String(t.value || t.normalized_value || '').toLowerCase().includes(tag)) ||
        conceptsArr.some((c: any) => String(c.pref_label || c.raw_label || '').toLowerCase().includes(tag)) ||
        peopleArr.some((p: any) => String(p.display_name || p.raw_label || '').toLowerCase().includes(tag));
      if (!hitTag) continue;
    }

    let score = 0;
    let snippet = item.snippet || '';
    if (qTokens.length > 0) {
      const titleLow = String(item.title || '').toLowerCase();
      const notesLow = String(detail.user_notes || '').toLowerCase();
      const chunksText = (detail.chunks || []).map((c: any) => String(c.text || '')).join('\n');
      const chunksLow = chunksText.toLowerCase();
      const metaBlob = [
        titleLow,
        notesLow,
        chunksLow,
        String(item.domain || '').toLowerCase(),
        String(item.content_type || '').toLowerCase(),
        ...(detail.tags || []).map((t: any) => String(t.value || '').toLowerCase()),
        ...(detail.people || []).map((p: any) => String(p.display_name || p.raw_label || '').toLowerCase()),
        ...(detail.locations || []).map((l: any) => `${l.place_label || ''} ${l.city || ''} ${l.country || ''}`.toLowerCase()),
      ].join(' ');

      if (!qTokens.every((tok) => metaBlob.includes(tok))) continue;
      for (const tok of qTokens) {
        if (titleLow.includes(tok)) score += 10;
        if (notesLow.includes(tok)) score += 4;
        if (chunksLow.includes(tok)) score += 3;
        score += 1;
      }
      // Build contextual snippet around first match
      const matchIdx = chunksLow.indexOf(qTokens[0]);
      if (matchIdx >= 0) {
        const start = Math.max(0, matchIdx - 60);
        const end = Math.min(chunksText.length, matchIdx + 180);
        snippet = (start > 0 ? '…' : '') + chunksText.slice(start, end).trim() + (end < chunksText.length ? '…' : '');
      }
    }

    scored.push({ item: snippet ? { ...item, snippet } : item, score });
  }

  const sort = params.get('sort') || (q ? 'relevance' : 'date_desc');
  scored.sort((a, b) => {
    if (sort === 'relevance' && q) {
      if (b.score !== a.score) return b.score - a.score;
    }
    if (sort === 'date_asc') {
      return String(a.item.primary_date || '9999').localeCompare(String(b.item.primary_date || '9999'));
    }
    if (sort === 'title_asc') {
      return String(a.item.title || '').localeCompare(String(b.item.title || ''));
    }
    if (sort === 'size_desc') {
      return Number(b.item.file_size || 0) - Number(a.item.file_size || 0);
    }
    if (sort === 'updated_desc') {
      return String(b.item.updated_at || '').localeCompare(String(a.item.updated_at || ''));
    }
    // default date_desc
    return String(b.item.primary_date || '').localeCompare(String(a.item.primary_date || ''));
  });

  return scored.map((s) => s.item);
}

function buildFacetsFromItems(items: any[], baseFacets: any): any {
  const countBy = (fn: (it: any) => string | null | undefined) => {
    const m = new Map<string, number>();
    for (const it of items) {
      const k = fn(it);
      if (k) m.set(k, (m.get(k) || 0) + 1);
    }
    return Array.from(m.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  };
  return {
    ...baseFacets,
    domains: countBy((it) => it.domain),
    content_types: countBy((it) => it.content_type),
    source_platforms: countBy((it) => it.source_platform),
    extraction_statuses: countBy((it) => it.extraction_status),
    availabilities: countBy((it) => it.availability),
  };
}

function buildHistogramFromItems(items: any[]): any {
  const buckets = new Map<string, number>();
  for (const it of items) {
    const d = dateOf(it);
    if (d.length >= 4) {
      const yr = d.slice(0, 4);
      buckets.set(yr, (buckets.get(yr) || 0) + 1);
    }
  }
  const years = Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year, count]) => ({ year: Number(year), label: year, count }));
  return {
    granularity: 'year',
    buckets: years,
    total_dated: items.filter((i) => Boolean(i.primary_date)).length,
    total_undated: items.filter((i) => !i.primary_date).length,
  };
}

function filterMapDetail(baseDetail: any, params: URLSearchParams): any {
  const domain = params.get('domain');
  const contentType = params.get('content_type');
  const sourcePlatform = params.get('source_platform');
  const country = params.get('country')?.toLowerCase();
  const yearFrom = params.get('year_from') ? Number(params.get('year_from')) : null;
  const yearTo = params.get('year_to') ? Number(params.get('year_to')) : null;
  const dateFrom = params.get('date_from');
  const dateTo = params.get('date_to');
  const tag = params.get('tag')?.toLowerCase();

  const matches = (ev: any): boolean => {
    if (domain && ev.domain !== domain) return false;
    if (contentType && ev.content_type !== contentType) return false;
    if (sourcePlatform && ev.source_platform !== sourcePlatform) return false;
    if (country && String(ev.country || '').toLowerCase() !== country) return false;
    const d = String(ev.date_day || ev.visited_at || '').slice(0, 10);
    const yr = d.length >= 4 ? Number(d.slice(0, 4)) : null;
    if (yearFrom !== null && (yr === null || yr < yearFrom)) return false;
    if (yearTo !== null && (yr === null || yr > yearTo)) return false;
    if (dateFrom && (!d || d < dateFrom.slice(0, 10))) return false;
    if (dateTo && (!d || d > dateTo.slice(0, 10))) return false;
    if (tag) {
      const blob = `${ev.place_label || ''} ${ev.city || ''} ${ev.title || ''}`.toLowerCase();
      if (!blob.includes(tag)) return false;
    }
    return true;
  };

  const events = (baseDetail.events || []).filter(matches);
  const matchingItemIds = new Set(events.map((e: any) => e.item_id));
  const tracks = (baseDetail.tracks || []).filter((tr: any) => {
    if (dateFrom && tr.date_day && tr.date_day < dateFrom.slice(0, 10)) return false;
    if (dateTo && tr.date_day && tr.date_day > dateTo.slice(0, 10)) return false;
    if (yearFrom !== null && tr.date_day && Number(tr.date_day.slice(0, 4)) < yearFrom) return false;
    if (yearTo !== null && tr.date_day && Number(tr.date_day.slice(0, 4)) > yearTo) return false;
    if (domain || contentType || sourcePlatform || country) {
      return matchingItemIds.has(tr.item_id);
    }
    return true;
  });

  return {
    ...baseDetail,
    events,
    tracks,
    total_events: events.length,
    total_tracks: tracks.length,
  };
}

export async function demoApiFetch<T>(rawPath: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const { pathname, params } = parseUrl(rawPath);
  const [bundle, itemsData] = await Promise.all([loadBundle(), loadItems()]);

  // --- Auth & System ---
  if (pathname === '/api/auth/status') return bundle.auth_status as T;
  if (pathname === '/api/system/status') return bundle.system_status as T;
  if (pathname === '/api/system/fs') {
    return {
      current_path: '',
      parent_path: null,
      breadcrumbs: [],
      shortcuts: [],
      drives: [],
      folders: [],
      files: [],
      warning: 'Local folder browsing is disabled in the public web demo.',
    } as T;
  }
  if (pathname === '/api/system/browse') {
    return { path: null, cancelled: true } as T;
  }
  if (pathname === '/api/docs/user-guide') return bundle.user_guide as T;
  if (pathname === '/api/storage') return bundle.storage as T;
  if (pathname === '/api/storage/demo-status') {
    return { is_demo_active: true, demo_mode: true } as T;
  }
  if (pathname === '/api/profile') {
    if (method === 'PUT' && init?.body) {
      const patch = JSON.parse(String(init.body));
      bundle.profile = { ...bundle.profile, ...patch };
    }
    return bundle.profile as T;
  }
  if (pathname === '/api/profile/dismiss-onboarding') {
    bundle.profile = { ...bundle.profile, onboarding_dismissed: true };
    return bundle.profile as T;
  }

  // --- Sources & Jobs ---
  if (pathname === '/api/sources') return bundle.sources as T;
  if (pathname === '/api/sources/preview') {
    return {
      root_path: '',
      total_files: 0,
      total_size: 0,
      subfolders: [],
      extensions: [],
    } as T;
  }
  if (pathname === '/api/sources/watcher-status') return bundle.watcher_status as T;
  if (pathname === '/api/jobs') return bundle.jobs as T;

  // --- Items, Search, Facets, People ---
  if (pathname === '/api/items') {
    const filtered = filterItems(itemsData, params);
    const offset = Number(params.get('offset') || 0);
    const limit = Number(params.get('limit') || 50);
    return {
      total: filtered.length,
      offset,
      limit,
      semantic_used: false,
      items: filtered.slice(offset, offset + limit),
    } as T;
  }
  if (pathname === '/api/items/facets') {
    const hasFilters = Array.from(params.keys()).length > 0;
    if (!hasFilters) return bundle.facets as T;
    const filtered = filterItems(itemsData, params);
    return buildFacetsFromItems(filtered, bundle.facets) as T;
  }
  if (pathname === '/api/items/histogram') {
    const hasFilters = Array.from(params.keys()).length > 0;
    if (!hasFilters) return bundle.items_histogram as T;
    const filtered = filterItems(itemsData, params);
    return buildHistogramFromItems(filtered) as T;
  }
  if (pathname === '/api/items/people') {
    const q = (params.get('q') || '').trim().toLowerCase();
    const dateFrom = params.get('date_from');
    const dateTo = params.get('date_to');
    let people = [...(bundle.items_people?.people || [])];
    if (dateFrom || dateTo) {
      const filteredItems = filterItems(itemsData, params);
      const countByPerson = new Map<string, number>();
      for (const it of filteredItems) {
        const det = getEffectiveItemDetail(itemsData, it.id);
        for (const p of det?.people || []) {
          const pid = p.person_id || p.id;
          if (pid) countByPerson.set(pid, (countByPerson.get(pid) || 0) + 1);
        }
      }
      people = people
        .filter((p) => countByPerson.has(p.person_id || p.id))
        .map((p) => ({ ...p, item_count: countByPerson.get(p.person_id || p.id) || p.item_count }));
    }
    if (q) {
      people = people.filter((p) =>
        `${p.display_name || ''} ${p.name || ''} ${p.relationship || ''}`.toLowerCase().includes(q),
      );
    }
    return { ...bundle.items_people, people, total: people.length } as T;
  }
  if (pathname.startsWith('/api/items/')) {
    const rest = pathname.slice('/api/items/'.length);
    const [rawId, action] = rest.split('/');
    const itemId = decodeURIComponent(rawId);
    if (!action && method === 'GET') {
      const detail = getEffectiveItemDetail(itemsData, itemId);
      if (!detail) throw new Error(`Demo item not found: ${itemId}`);
      const allChunks = Array.isArray(detail.chunks) ? detail.chunks : [];
      const allChildren = Array.isArray(detail.children) ? detail.children : [];
      return {
        ...detail,
        chunks_total: detail.chunks_total ?? allChunks.length,
        chunks_offset: 0,
        chunks_has_prev: false,
        chunks_has_more: false,
        children_total: detail.children_total ?? allChildren.length,
        children_offset: 0,
        children_has_more: false,
      } as T;
    }
    if (action === 'chunks' && method === 'GET') {
      const detail = getEffectiveItemDetail(itemsData, itemId);
      if (!detail) throw new Error(`Demo item not found: ${itemId}`);
      const allChunks = Array.isArray(detail.chunks) ? detail.chunks : [];
      const off = Math.max(0, Number(params.get('offset') || 0));
      const lim = Math.max(1, Math.min(1000, Number(params.get('limit') || 200)));
      const sliced = allChunks.slice(off, off + lim);
      return {
        item_id: itemId,
        total: allChunks.length,
        offset: off,
        limit: lim,
        has_prev: off > 0,
        has_more: off + sliced.length < allChunks.length,
        matched_chunk_id: null,
        matched_chunk_index: null,
        chunks: sliced,
      } as T;
    }
    if (action === 'children' && method === 'GET') {
      const detail = getEffectiveItemDetail(itemsData, itemId);
      if (!detail) throw new Error(`Demo item not found: ${itemId}`);
      const allChildren = Array.isArray(detail.children) ? detail.children : [];
      const off = Math.max(0, Number(params.get('offset') || 0));
      const lim = Math.max(1, Math.min(1000, Number(params.get('limit') || 200)));
      const sliced = allChildren.slice(off, off + lim);
      return {
        item_id: itemId,
        total: allChildren.length,
        offset: off,
        limit: lim,
        has_more: off + sliced.length < allChildren.length,
        children: sliced,
      } as T;
    }
    if (!action && method === 'PATCH' && init?.body) {
      const body = JSON.parse(String(init.body));
      const existing = getEffectiveItemDetail(itemsData, itemId);
      if (!existing) throw new Error(`Demo item not found: ${itemId}`);
      const updated = {
        ...existing,
        domain: body.domain ?? existing.domain,
        domain_source: body.domain ? 'manual' : existing.domain_source,
        privacy_label: body.privacy_label ?? existing.privacy_label,
        user_notes: body.user_notes ?? existing.user_notes,
        tags: body.manual_tags
          ? [
              ...(existing.tags || []).filter((t: any) => t.source !== 'manual'),
              ...body.manual_tags.map((t: any) => ({
                tag_type: t.tag_type,
                value: t.value,
                normalized_value: String(t.value).toLowerCase(),
                source: 'manual',
                verified: true,
              })),
            ]
          : existing.tags,
      };
      sessionItemPatches.set(itemId, updated);
      return updated as T;
    }
    if (action === 'rescan') {
      return { status: 'updated', item: getEffectiveItemDetail(itemsData, itemId), item_id: itemId } as T;
    }
  }

  // --- Canonical People ---
  if (pathname === '/api/people') {
    const q = (params.get('q') || '').trim().toLowerCase();
    const status = params.get('status');
    const rel = params.get('relationship');
    let list = [...(bundle.people_directory?.people || [])];
    if (status && status !== 'all') list = list.filter((p) => p.status === status);
    if (rel && rel !== 'all') list = list.filter((p) => p.relationship === rel);
    if (q) {
      list = list.filter((p) =>
        `${p.display_name || ''} ${p.preferred_name || ''} ${p.relationship || ''}`.toLowerCase().includes(q),
      );
    }
    return { ...bundle.people_directory, people: list, total: list.length } as T;
  }
  if (pathname === '/api/people/duplicates') return bundle.people_duplicates as T;
  if (pathname.startsWith('/api/people/')) {
    const pid = decodeURIComponent(pathname.slice('/api/people/'.length).split('/')[0]);
    const detail = itemsData.people_detail[pid];
    if (detail) return detail as T;
  }

  // --- Taxonomy (Domains & Concepts) ---
  if (pathname === '/api/taxonomy/domains') return bundle.domains_tree as T;
  if (pathname === '/api/taxonomy/concepts') {
    const q = (params.get('q') || '').trim().toLowerCase();
    const status = params.get('status');
    const kind = params.get('concept_kind');
    let list = [...(bundle.concepts?.concepts || [])];
    if (status && status !== 'all') list = list.filter((c) => c.status === status);
    if (kind && kind !== 'all') list = list.filter((c) => c.concept_kind === kind);
    if (q) list = list.filter((c) => String(c.pref_label || '').toLowerCase().includes(q));
    return { ...bundle.concepts, concepts: list, total: list.length } as T;
  }
  if (pathname === '/api/taxonomy/concepts/tree') return bundle.concepts_tree as T;
  if (pathname === '/api/taxonomy/concepts/people-matches') return bundle.people_matching_concepts as T;
  if (pathname.startsWith('/api/taxonomy/concepts/')) {
    const cid = decodeURIComponent(pathname.slice('/api/taxonomy/concepts/'.length).split('/')[0]);
    if (itemsData.concepts_detail[cid]) return itemsData.concepts_detail[cid] as T;
  }

  // --- Analytics ---
  if (pathname === '/api/analytics/overview') return bundle.analytics_overview as T;
  if (pathname === '/api/analytics/timeline') {
    const g = params.get('granularity') || 'year';
    if (g === 'decade') return bundle.analytics_timeline_decade as T;
    if (g === 'month') return bundle.analytics_timeline_month as T;
    return bundle.analytics_timeline_year as T;
  }
  if (pathname === '/api/analytics/timeline/feed') {
    const base = bundle.analytics_timeline_feed;
    const dateFrom = params.get('date_from');
    const dateTo = params.get('date_to');
    const domain = params.get('domain');
    const sort = params.get('sort') || 'asc';
    const includeItems = params.get('include_items') !== 'false';
    const includeLocations = params.get('include_locations') !== 'false';
    const includeHealth = params.get('include_health') !== 'false';
    const includeFinance = params.get('include_finance') === 'true';
    const includeFamily = params.get('include_family') !== 'false';

    let entries = [...(base.entries || [])].filter((e: any) => {
      const k = e.kind || e.entry_type;
      if (k === 'item' && !includeItems) return false;
      if ((k === 'location' || k === 'visit') && !includeLocations) return false;
      if (k === 'health' && !includeHealth) return false;
      if (k === 'finance' && !includeFinance) return false;
      if (k === 'family' && !includeFamily) return false;
      if (domain && e.domain && e.domain !== domain) return false;
      const d = String(e.date_day || e.timestamp || '').slice(0, 10);
      if (dateFrom && (!d || d < dateFrom.slice(0, 10))) return false;
      if (dateTo && (!d || d > dateTo.slice(0, 10))) return false;
      return true;
    });
    entries.sort((a: any, b: any) => {
      const cmp = String(a.timestamp || a.date_day || '').localeCompare(String(b.timestamp || b.date_day || ''));
      return sort === 'desc' ? -cmp : cmp;
    });
    const limit = Number(params.get('limit') || 500);
    return { ...base, entries: entries.slice(0, limit), total: entries.length } as T;
  }
  if (pathname === '/api/analytics/timeline/activity') return bundle.analytics_timeline_activity as T;
  if (pathname === '/api/analytics/timeline/on-this-day') return bundle.analytics_timeline_on_this_day as T;
  if (pathname === '/api/analytics/timeline/year-review') {
    const yr = params.get('year') || '2025';
    return (bundle.timeline_year_reviews?.[yr] || bundle.timeline_year_reviews?.['2025'] || Object.values(bundle.timeline_year_reviews || {})[0]) as T;
  }
  if (pathname === '/api/analytics/timeline/gap-explain') {
    const year = Number(params.get('year') || '2020');
    const yrStr = String(year);
    const series = (bundle.analytics_timeline_year?.series || []) as Array<{ year_from: number; total: number }>;
    const countMap = new Map<number, number>(series.map((s) => [s.year_from, s.total]));
    const sortedCounts = [...countMap.values()].sort((a, b) => a - b);
    const median = sortedCounts.length ? sortedCounts[Math.floor(sortedCounts.length / 2)] : 0;
    const allItems = (itemsData.items_summary || []) as Array<any>;
    const yearCount = countMap.get(year) ?? 0;

    // Platform boundaries from demo items
    const platMap = new Map<string, { total: number; minY: number | null; maxY: number | null; yrCount: number }>();
    for (const it of allItems) {
      const p = String(it.source_platform || 'local_file');
      const d = String(it.primary_date || '');
      const y = d.length >= 4 && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null;
      const cur = platMap.get(p) || { total: 0, minY: null, maxY: null, yrCount: 0 };
      cur.total += 1;
      if (y !== null) {
        cur.minY = cur.minY === null ? y : Math.min(cur.minY, y);
        cur.maxY = cur.maxY === null ? y : Math.max(cur.maxY, y);
        if (y === year) cur.yrCount += 1;
      }
      platMap.set(p, cur);
    }
    const platforms_summary = [...platMap.entries()]
      .filter(([, v]) => v.minY !== null && v.maxY !== null)
      .map(([plat, v]) => {
        const status =
          v.minY! > year ? 'starts_after' : v.maxY! < year ? 'ended_before' : v.yrCount === 0 ? 'mid_span_gap' : 'active';
        return {
          source_platform: plat,
          total_items: v.total,
          min_year: v.minY,
          max_year: v.maxY,
          year_items: v.yrCount,
          status,
        };
      });

    const midGaps = platforms_summary.filter((p) => p.status === 'mid_span_gap');
    const startsAfter = platforms_summary.filter((p) => p.status === 'starts_after');
    const reasons: Array<any> = [];
    if (midGaps.length > 0) {
      reasons.push({
        code: 'platform_mid_span_gap',
        severity: 'lead',
        title: `${midGaps.length} platform(s) span across ${year} with 0 items in ${year}`,
        detail: `Platforms with records before and after ${year} have a gap in ${yrStr}. Check for a partial export or missing backup folder.`,
        action_kind: 'open_sources',
      });
    }
    if (startsAfter.length > 0) {
      reasons.push({
        code: 'platform_starts_after',
        severity: 'info',
        title: `${startsAfter.length} imported platform(s) begin after ${year}`,
        detail: `Earlier exports from those platforms are not indexed in this sample archive.`,
        action_kind: 'open_sources',
      });
    }
    if (reasons.length === 0) {
      reasons.push({
        code: 'genuinely_quiet',
        severity: 'info',
        title: `No missing-source or extraction anomalies detected for ${year}`,
        detail: `${year} has ${yearCount.toLocaleString()} items vs. the archive median of ${median.toLocaleString()}/yr.`,
        action_kind: 'open_sources',
      });
    }

    return {
      year,
      filtered_count: yearCount,
      unfiltered_count: yearCount,
      active_filter_hiding_count: 0,
      archive_median_per_year: median,
      archive_min_year: series[0]?.year_from ?? null,
      archive_max_year: series[series.length - 1]?.year_from ?? null,
      prev_year: { year: year - 1, count: countMap.get(year - 1) ?? 0 },
      next_year: { year: year + 1, count: countMap.get(year + 1) ?? 0 },
      sources_summary: [],
      platforms_summary: platforms_summary.slice(0, 15),
      offline_or_missing: { total_items: 0, year_items: 0, disabled_sources: 0, unscanned_sources: 0 },
      extraction_issues: {
        failed_in_year: 0,
        partial_or_unsupported_in_year: 0,
        total_failed_archive: 0,
        total_undated_archive: 0,
        undated_or_failed_mentioning_year: 0,
      },
      reasons,
    } as T;
  }
  if (pathname === '/api/analytics/map/facets') return bundle.analytics_map_facets as T;
  if (pathname === '/api/analytics/map') return bundle.analytics_map as T;
  if (pathname === '/api/analytics/map/detail') return filterMapDetail(bundle.analytics_map_detail, params) as T;
  if (pathname === '/api/analytics/map/trips') {
    const yr = params.get('year') ? Number(params.get('year')) : null;
    const base = bundle.analytics_map_trips;
    if (!yr) return base as T;
    const trips = (base.trips || []).filter((t: any) => String(t.start_date || '').startsWith(String(yr)));
    return { ...base, trips, total_trips: trips.length } as T;
  }
  if (pathname === '/api/analytics/map/trip-dossier') {
    const dateFrom = (params.get('date_from') || '').slice(0, 10);
    const dateTo = (params.get('date_to') || dateFrom).slice(0, 10);
    const title = params.get('title') || `Trip (${dateFrom} – ${dateTo})`;
    const places = (params.get('places') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const allItems = (itemsData.items_summary || []) as Array<any>;
    const inWindow = allItems.filter((it) => {
      const d = String(it.primary_date || '').slice(0, 10);
      return d && d >= dateFrom && d <= dateTo;
    });
    const bookingRe = /\b(flight|hotel|airbnb|itinerary|booking|reservation|receipt|boarding|ticket)\b/i;
    const bookings = inWindow
      .filter((it) => it.source_platform === 'ics_calendar' || bookingRe.test(String(it.title || '')))
      .map((it) => ({
        id: it.id,
        title: it.title,
        primary_date: it.primary_date,
        content_type: it.content_type,
        source_platform: it.source_platform,
        domain: it.domain,
        match_reason: it.source_platform === 'ics_calendar' ? 'Calendar itinerary' : 'Booking / receipt',
        is_pre_trip: false,
      }));
    const bookingIds = new Set(bookings.map((b) => b.id));
    const media = inWindow
      .filter((it) => !bookingIds.has(it.id) && (it.content_type === 'photo' || it.content_type === 'video'))
      .map((it) => ({
        id: it.id,
        title: it.title,
        primary_date: it.primary_date,
        content_type: it.content_type,
        source_platform: it.source_platform,
      }));
    const tracks = inWindow
      .filter((it) => it.content_type === 'location_history' || it.source_platform === 'gpx' || it.source_platform === 'google_timeline')
      .map((it) => ({
        id: it.id,
        title: it.title,
        primary_date: it.primary_date,
        content_type: it.content_type,
        source_platform: it.source_platform,
      }));
    const relatedItems = inWindow
      .filter(
        (it) =>
          !bookingIds.has(it.id) &&
          it.content_type !== 'photo' &&
          it.content_type !== 'video' &&
          it.content_type !== 'location_history' &&
          it.content_type !== 'financial_record',
      )
      .map((it) => ({
        id: it.id,
        title: it.title,
        primary_date: it.primary_date,
        content_type: it.content_type,
        source_platform: it.source_platform,
        domain: it.domain,
        word_count: Number(it.word_count || 0),
      }));
    const ledger = await loadFinanceLedger();
    const txs = ((ledger?.transactions || []) as Array<any>)
      .filter((tx) => {
        const d = String(tx.tx_date || '').slice(0, 10);
        return d && d >= dateFrom && d <= dateTo && !tx.is_transfer && !tx.is_investment;
      })
      .map((tx, idx) => ({
        id: Number(tx.id ?? idx + 1),
        item_id: String(tx.item_id || ''),
        tx_date: String(tx.tx_date || ''),
        account_name: String(tx.account_name || ''),
        payee: String(tx.payee || ''),
        category: String(tx.category || tx.top_category || ''),
        amount: Number(tx.amount || 0),
        is_pre_trip: false,
      }));
    const totalSpent = txs.reduce((acc, t) => (t.amount < 0 ? acc + Math.abs(t.amount) : acc), 0);
    const visits = ((bundle.analytics_map_detail?.events || []) as Array<any>)
      .filter((ev) => {
        const d = String(ev.visited_at || '').slice(0, 10);
        return d && d >= dateFrom && d <= dateTo;
      })
      .slice(0, 60)
      .map((ev) => ({
        item_id: String(ev.item_id || ''),
        visited_at: ev.visited_at || null,
        visited_end_at: ev.visited_end_at || null,
        place_label: String(ev.place_label || ev.city || ev.country || 'Visited place'),
        city: String(ev.city || ''),
        region: String(ev.region || ''),
        country: String(ev.country || ''),
        location_kind: String(ev.location_kind || 'visit'),
        activity_type: String(ev.activity_type || ''),
        distance_meters: ev.distance_meters ?? null,
        source: String(ev.source || 'google_timeline'),
      }));

    return {
      trip: { title, date_from: dateFrom, date_to: dateTo, days_count: 1, places },
      summary: {
        planned_bookings_count: bookings.length,
        planned_transactions_count: txs.length,
        planned_total_spent: Math.round(totalSpent * 100) / 100,
        recorded_visits_count: visits.length,
        recorded_tracks_count: tracks.length,
        recorded_media_count: media.length,
        related_items_count: relatedItems.length,
        companions_count: 0,
      },
      planned: { bookings, transactions: txs, total_spent: Math.round(totalSpent * 100) / 100 },
      recorded: { visits, tracks, media, total_media: media.length },
      related: { items: relatedItems, companions: [] },
    } as T;
  }
  if (pathname === '/api/analytics/world-geojson') return (await loadWorldGeo()) as T;
  if (pathname === '/api/analytics/domains') return bundle.analytics_domains as T;
  if (pathname === '/api/analytics/health') return bundle.analytics_health as T;
  if (pathname === '/api/analytics/mentions') return bundle.analytics_mentions as T;

  // --- Genealogy & DNA ---
  if (pathname === '/api/genealogy/overview') return bundle.genealogy_overview as T;
  if (pathname === '/api/genealogy/tree') return bundle.genealogy_tree as T;
  if (pathname === '/api/genealogy/places') return bundle.genealogy_places as T;
  if (pathname === '/api/genealogy/milestones') return bundle.genealogy_milestones as T;
  if (pathname === '/api/genealogy/heritage') return bundle.genealogy_heritage as T;

  // --- Career ---
  if (pathname === '/api/career/overview') {
    const scope = params.get('scope') || 'all';
    return (bundle.career_overview_by_scope?.[scope] || bundle.career_overview_by_scope?.all) as T;
  }
  if (pathname === '/api/career/company-link') {
    return {} as T;
  }

  // --- Finance ---
  if (pathname === '/api/finance/overview') {
    const scope = params.get('scope') || 'all';
    return (bundle.finance_overview_by_scope?.[scope] || bundle.finance_overview_by_scope?.all) as T;
  }
  if (pathname === '/api/finance/spending') {
    const scope = params.get('scope') || 'all';
    return (bundle.finance_spending_by_scope?.[scope] || bundle.finance_spending_by_scope?.all) as T;
  }
  if (pathname === '/api/finance/investing') {
    const base = bundle.finance_investing;
    const q = (params.get('q') || '').trim().toLowerCase();
    const kind = params.get('kind') || 'all';
    const account = params.get('account') || '';
    const year = params.get('year') ? Number(params.get('year')) : null;

    if (!q && (!kind || kind === 'all') && !account && year === null) {
      return base as T;
    }

    const filteredSecurities = (base.securities || [])
      .map((sec: any) => {
        if (kind && kind !== 'all' && sec.kind !== kind) return null;
        if (q) {
          const blob = `${sec.symbol || ''} ${sec.name || ''}`.toLowerCase();
          if (!blob.includes(q)) return null;
        }
        let trades = [...(sec.trades || [])];
        if (account) trades = trades.filter((tr: any) => tr.account === account);
        if (year !== null) trades = trades.filter((tr: any) => String(tr.date || '').startsWith(String(year)));
        if (trades.length === 0) return null;

        let buy_count = 0;
        let buy_total = 0;
        let sell_count = 0;
        let sell_total = 0;
        let div_count = 0;
        let div_total = 0;
        for (const tr of trades) {
          const act = String(tr.action || '').toLowerCase();
          const amt = Math.abs(Number(tr.amount || 0));
          if (act.includes('buy') || act.includes('reinvest')) {
            buy_count += 1;
            buy_total += amt;
          } else if (act.includes('sell')) {
            sell_count += 1;
            sell_total += amt;
          } else if (act.includes('div') || act.includes('interest')) {
            div_count += 1;
            div_total += amt;
          }
        }
        const dates = trades.map((tr: any) => String(tr.date || '')).filter(Boolean).sort();
        return {
          ...sec,
          trades,
          trade_count: trades.length,
          buy_count,
          buy_total: Math.round(buy_total * 100) / 100,
          sell_count,
          sell_total: Math.round(sell_total * 100) / 100,
          div_count,
          div_total: Math.round(div_total * 100) / 100,
          first_date: dates[0] || sec.first_date,
          last_date: dates[dates.length - 1] || sec.last_date,
        };
      })
      .filter(Boolean);

    const dividendsYearly =
      year !== null
        ? (base.dividends_yearly || []).filter((d: any) => Number(d.year) === year)
        : base.dividends_yearly || [];
    const activityYearly =
      year !== null
        ? (base.activity_yearly || []).filter((d: any) => Number(d.year) === year)
        : base.activity_yearly || [];

    return {
      ...base,
      securities: filteredSecurities,
      total_securities: filteredSecurities.length,
      company_count: filteredSecurities.filter((s: any) => s.kind === 'company').length,
      etf_count: filteredSecurities.filter((s: any) => s.kind === 'etf').length,
      total_dividends:
        Math.round(filteredSecurities.reduce((sum: number, s: any) => sum + Number(s.div_total || 0), 0) * 100) / 100,
      dividends_yearly: dividendsYearly,
      activity_yearly: activityYearly,
    } as T;
  }
  if (pathname === '/api/finance/ledger') {
    const ledger = await loadFinanceLedger();
    const scope = params.get('scope') || 'all';
    const flow = params.get('flow');
    const acctType = params.get('account_type');
    const acctName = params.get('account_name');
    const cat = params.get('category');
    const year = params.get('year') ? Number(params.get('year')) : null;
    const dateFrom = params.get('date_from');
    const dateTo = params.get('date_to');
    const q = (params.get('q') || '').trim().toLowerCase();
    const hideTransfers = params.get('hide_transfers') !== 'false';
    const sort = params.get('sort') || 'date_desc';
    const offset = Number(params.get('offset') || 0);
    const limit = Number(params.get('limit') || 50);

    let rows = [...(ledger.rows || [])].filter((r: any) => {
      if (scope === 'personal' && r.business_entity) return false;
      if (scope !== 'all' && scope !== 'personal' && r.business_entity !== scope) return false;
      if (hideTransfers && r.is_transfer) return false;
      if (flow === 'income' && r.amount <= 0) return false;
      if ((flow === 'expense' || flow === 'spending') && r.amount >= 0) return false;
      if (acctType && acctType !== 'all' && r.account_type !== acctType) return false;
      if (acctName && r.account_name !== acctName) return false;
      if (cat && r.top_category !== cat && r.category !== cat) return false;
      if (year !== null && r.tx_year !== year) return false;
      if (dateFrom && String(r.tx_date || '') < dateFrom.slice(0, 10)) return false;
      if (dateTo && String(r.tx_date || '') > dateTo.slice(0, 10)) return false;
      if (q) {
        const blob = `${r.payee || ''} ${r.category || ''} ${r.memo || ''} ${r.account_name || ''}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });

    rows.sort((a: any, b: any) => {
      if (sort === 'date_asc') return String(a.tx_date).localeCompare(String(b.tx_date));
      if (sort === 'amount_desc') return Number(b.amount) - Number(a.amount);
      if (sort === 'amount_asc') return Number(a.amount) - Number(b.amount);
      return String(b.tx_date).localeCompare(String(a.tx_date));
    });

    return {
      ...ledger,
      total: rows.length,
      offset,
      limit,
      rows: rows.slice(offset, offset + limit),
    } as T;
  }

  // --- Health ---
  if (pathname === '/api/health/overview') {
    const yr = params.get('year');
    if (yr && bundle.health_overview_by_year?.[yr]) {
      return bundle.health_overview_by_year[yr] as T;
    }
    return bundle.health_overview_all as T;
  }
  if (pathname === '/api/health/workouts') {
    const base = bundle.health_workouts;
    const yr = params.get('year') ? Number(params.get('year')) : null;
    const act = params.get('activity_type');
    const q = (params.get('q') || '').trim().toLowerCase();
    let list = [...(base.workouts || [])].filter((w: any) => {
      if (yr !== null && !String(w.date_day || '').startsWith(String(yr))) return false;
      if (act && w.activity_type !== act) return false;
      if (q && !`${w.activity_type || ''} ${w.date_day || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const offset = Number(params.get('offset') || 0);
    const limit = Number(params.get('limit') || 100);
    return { ...base, total: list.length, workouts: list.slice(offset, offset + limit) } as T;
  }
  if (pathname === '/api/health/clinical') {
    const base = bundle.health_clinical;
    const rtype = params.get('record_type');
    const abnormalOnly = params.get('abnormal_only') === 'true';
    const yr = params.get('year') ? Number(params.get('year')) : null;
    const q = (params.get('q') || '').trim().toLowerCase();
    let list = [...(base.records || [])].filter((r: any) => {
      if (rtype && r.record_type !== rtype) return false;
      if (abnormalOnly && !['high', 'low', 'abnormal', 'detected'].includes(String(r.abnormal_flag || '').toLowerCase())) return false;
      if (yr !== null && Number(r.year) !== yr) return false;
      if (q && !`${r.name || ''} ${r.value_text || ''} ${r.provider || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const offset = Number(params.get('offset') || 0);
    const limit = Number(params.get('limit') || 100);
    return { ...base, total: list.length, records: list.slice(offset, offset + limit) } as T;
  }
  if (pathname === '/api/health/day') {
    const day = params.get('date_day') || '2016-07-16';
    return (bundle.health_day_vitals?.[day] || { date_day: day, daily: null, workouts: [], clinical: [] }) as T;
  }

  // --- Rules, Settings, AI & Chat ---
  if (pathname === '/api/rules') return bundle.rules as T;
  if (pathname === '/api/rules/preview' || (pathname.startsWith('/api/rules/') && pathname.endsWith('/preview'))) {
    return {
      match_count: 0,
      would_update: 0,
      skipped_manual_domain: 0,
      sample_items: [],
    } as T;
  }
  if (pathname === '/api/ai-triage/suggestions') {
    const st = params.get('status') || 'pending';
    const list = (bundle.ai_suggestions || []).filter((s: any) => st === 'all' || s.status === st);
    return list as T;
  }
  if (pathname === '/api/settings') return bundle.settings as T;
  if (pathname === '/api/settings/tags') return bundle.tags_overview as T;
  if (pathname === '/api/embeddings/status') return bundle.embeddings_status as T;
  if (pathname === '/api/llm/config') return bundle.llm_config as T;
  if (pathname === '/api/llm/providers') return bundle.llm_providers as T;
  if (pathname.startsWith('/api/llm/providers/') && pathname.endsWith('/models')) {
    return { ok: true, models: ['qwen2.5:14b (Interactive Demo)'] } as T;
  }
  if (pathname === '/api/mcp/info') return bundle.mcp_info as T;
  if (pathname === '/api/enrichment/status') return bundle.enrichment_status as T;

  if (pathname === '/api/chat/sessions') {
    const merged = [
      ...Array.from(sessionChatSessions.values()).map((s) => ({
        id: s.id,
        title: s.title,
        provider_id: 'demo_local',
        model: 'Atlas Demo Assistant',
        message_count: (s.messages || []).length,
        created_at: s.created_at,
        updated_at: s.updated_at,
      })),
      ...(bundle.chat_sessions || []).filter((s: any) => !deletedSessionIds.has(s.id) && !sessionChatSessions.has(s.id)),
    ];
    return merged as T;
  }
  if (pathname.startsWith('/api/chat/sessions/')) {
    const sid = decodeURIComponent(pathname.slice('/api/chat/sessions/'.length));
    if (method === 'DELETE') {
      deletedSessionIds.add(sid);
      sessionChatSessions.delete(sid);
      return { deleted: true } as T;
    }
    if (method === 'PATCH' && init?.body) {
      const { title } = JSON.parse(String(init.body));
      const existing = sessionChatSessions.get(sid) || itemsData.chat_details[sid];
      if (existing) {
        const updated = { ...existing, title };
        sessionChatSessions.set(sid, updated);
        return updated as T;
      }
    }
    const detail = sessionChatSessions.get(sid) || itemsData.chat_details[sid];
    if (detail) return detail as T;
  }

  // Graceful no-op for write operations in read-only static demo
  if (method !== 'GET') {
    return {
      ok: true,
      demo_mode: true,
      message: 'Interactive Demo Mode — install LifeScribe Atlas locally to save persistent changes.',
    } as T;
  }

  console.warn('[DemoMode] Unhandled GET endpoint:', rawPath);
  return {} as T;
}

function buildCitation(detail: any, markerIndex: number, fallbackSnippet?: string): ChatCitation {
  return {
    marker: `[${markerIndex}]`,
    item_id: detail.id,
    chunk_id: detail.chunks?.[0]?.id ?? 0,
    title: detail.title,
    domain: detail.domain,
    primary_date: detail.primary_date || null,
    content_type: detail.content_type,
    locator: detail.chunks?.[0]?.locator || 'Record',
    snippet: fallbackSnippet || detail.chunks?.[0]?.text?.slice(0, 200) || detail.user_notes || '',
    resolved: true,
  };
}

export async function demoStreamChatMessage(
  payload: {
    message: string;
    session_id?: string | null;
    filters?: Record<string, unknown>;
    provider_id?: string | null;
    model?: string | null;
  },
  handlers: {
    onSession?: (data: { session_id: string; title: string }) => void;
    onToolCall?: (data: ChatToolCallRecord) => void;
    onRetrieval?: (data: { mode: string; sources: ChatCitation[] }) => void;
    onReasoning?: (delta: string) => void;
    onChunk?: (delta: string) => void;
    onCitations?: (data: { citations: ChatCitation[]; warning: string }) => void;
    onDone?: (data: { finish_reason: string; message_id: string }) => void;
    onError?: (detail: string) => void;
  },
  signal?: AbortSignal,
): Promise<void> {
  const itemsData = await loadItems();
  const q = payload.message.trim();
  const qLow = q.toLowerCase();
  const nowIso = new Date().toISOString();
  const sessionId = payload.session_id || `demo_chat_${Date.now().toString(36)}`;
  const sessionTitle = q.length > 52 ? `${q.slice(0, 49)}…` : q;

  handlers.onSession?.({ session_id: sessionId, title: sessionTitle });

  let answer = '';
  let citations: ChatCitation[] = [];
  let toolSummary = 'Searched Alicia Smith sample archive';

  const citeIds = (ids: string[]) =>
    ids
      .map((id) => getEffectiveItemDetail(itemsData, id))
      .filter(Boolean)
      .map((d, idx) => buildCitation(d, idx + 1));

  if (qLow.includes('ferry') || qLow.includes('bainbridge') || qLow.includes('2016') || qLow.includes('sam')) {
    citations = citeIds(['demo_sms_sam_ferry_2016', 'demo_timeline_bainbridge_2016', 'demo_photo_seattle_ferry', 'demo_blog_bainbridge_2016']);
    toolSummary = 'Matched 4 records across SMS, Google Timeline, Photos, and Blog on 2016-07-16';
    answer =
      "On **July 16, 2016**, you crossed Puget Sound on the Bainbridge Island ferry with **Sam Rivera**:\n\n" +
      "- **9:12 AM (SMS)**: Sam texted *\"Meet you by the ferry! Grabbing two oat cortados at the Colman Dock stand.\"* [1]\n" +
      "- **9:45 AM (Google Timeline)**: Your location track runs from **Colman Dock** across Elliott Bay to the **Bainbridge Island Ferry Terminal**, followed by lunch at **Harbour Public House** ($54.80) and an afternoon walk at **Bloedel Reserve Gardens** [2].\n" +
      "- **10:18 AM (Photo)**: You shot *Seattle Skyline from the Bainbridge Ferry Deck* from the upper deck railing [3], and later wrote a WordPress essay about how salt-water transit shapes Seattle's urban edge [4].";
  } else if (qLow.includes('kyoto') || qLow.includes('japan') || qLow.includes('tokyo') || qLow.includes('carlos')) {
    citations = citeIds(['demo_photo_kyoto_maple', 'demo_email_kyoto_carlos', 'demo_irc_kyoto_2018', 'demo_timeline_japan_2018']);
    toolSummary = 'Matched 4 records from the October 2018 Tokyo & Kyoto trip';
    answer =
      "You visited **Tokyo and Kyoto** in **October 2018** for an autumn architecture and timber-joinery trip:\n\n" +
      "- **Trip Companion**: You met architectural photographer **Carlos Mendez** at Kiyomizu-dera and a cedar joinery studio near Gion [2].\n" +
      "- **Highlights**: Your Google Timeline logs **Shibuya Crossing**, **Arashiyama Bamboo Grove**, **Kiyomizu-dera**, and **Hanamikoji Street (Gion)** [4], alongside your golden-hour autumn maple photograph [1].\n" +
      "- **Chats**: In `#design-crew` IRC on Oct 17–18, you messaged Sam Rivera about walking 19,000 steps and bringing back hojicha tea [3].";
  } else if (qLow.includes('family') || qLow.includes('abruzzo') || qLow.includes('italy') || qLow.includes('marco') || qLow.includes('dna') || qLow.includes('heritage')) {
    citations = citeIds(['demo_gedcom_tree', 'demo_23andme_percentages', 'demo_photo_abruzzo_hills', 'demo_journal_abruzzo_2024', 'demo_email_abruzzo_mom']);
    toolSummary = 'Matched GEDCOM tree, 23andMe DNA report, and April 2024 Abruzzo trip';
    answer =
      "Your **Genealogy & 23andMe DNA** records connect directly across four generations:\n\n" +
      "- **Ancestry Composition**: 23andMe reports **51.4% Southern European** (43.2% Italian with recent ancestor regions in **Abruzzo** and **Campania**) and **46.8% Northwestern European** (45.2% French & German, Bavaria) [2].\n" +
      "- **Documented Tree**: Your maternal grandfather **Marco Rossi** was born in **L'Aquila, Abruzzo** in 1931 and grandmother **Sofia Conti** in **Naples** in 1935; on your father's side, roots trace through **Chicago**, **Dublin**, and **Munich** [1].\n" +
      "- **2024 Heritage Trip**: In April 2024 you traveled with Mom (**Elena**), **Daniel**, and **Maya** to walk Nonno Marco's streets in L'Aquila and dine at Trattoria Gran Sasso [3][4][5].";
  } else if (qLow.includes('health') || qLow.includes('lab') || qLow.includes('ldl') || qLow.includes('cholesterol') || qLow.includes('sleep') || qLow.includes('vitamin')) {
    citations = citeIds(['demo_email_annual_labs', 'demo_health_clinical', 'demo_health_oura']);
    toolSummary = 'Queried 2021–2026 Pacific Medical labs & 1,200+ Oura Ring daily metrics';
    answer =
      "Your **Personal Health** metrics show steady 5-year improvement from **2021 to 2026**:\n\n" +
      "- **Cholesterol & Metabolic Labs**: **LDL** dropped from **118 mg/dL (2021)** → **86 mg/dL (2026)**, **HDL** rose from **56 → 71 mg/dL**, and **HbA1c** improved from **5.4% → 5.1%** [1][2].\n" +
      "- **Vitamin D**: Rose from **24 ng/mL (low in 2021)** to **51 ng/mL (2026)** after starting daily Vitamin D3 2000 IU [1][2].\n" +
      "- **Wearables (Oura & Google Health)**: Resting heart rate trended down from ~59.5 bpm toward ~55 bpm while HRV climbed and VO2max improved alongside regular running and Olympic Peninsula hikes [3].";
  } else if (qLow.includes('finance') || qLow.includes('spend') || qLow.includes('travel') || qLow.includes('studio') || qLow.includes('invest')) {
    citations = citeIds(['demo_fin_quicken', 'demo_fin_schwab', 'demo_email_studio_launch']);
    toolSummary = 'Queried 1,438 Quicken & Schwab transactions (2016–2026)';
    answer =
      "Across **11 years (2016–2026)** of Quicken and Schwab exports (**1,438 transactions**):\n\n" +
      "- **Career Transition**: In January 2021 you co-founded **Cascadia Spatial Studio** with Priya Patel [3], adding recurring municipal consulting retainers from Seattle Parks, Port of Tacoma, and Bellevue Urban Greenway alongside personal finances [1].\n" +
      "- **Investing**: Your Schwab Brokerage and Roth IRA track regular buys and quarterly dividends across **VTI, VXUS, SCHD, BND, AAPL, and MSFT** [2].\n" +
      "- **Tip**: Open the **Finance** page to filter by *Personal* vs. *Cascadia Spatial Studio* and compare travel or dining spending year by year.";
  } else if (qLow.includes('waterfront') || qLow.includes('priya') || qLow.includes('liam') || qLow.includes('pier 62')) {
    citations = citeIds(['demo_slack_waterfront_2025', 'demo_doc_waterfront_brief', 'demo_photo_waterfront_2025']);
    toolSummary = 'Matched Slack #waterfront-park logs, design brief, and site survey photo';
    answer =
      "Your **Seattle Waterfront Park (Pier 62)** project with **Priya Patel** and **Liam O'Malley** hit a major milestone in **June 2025**:\n\n" +
      "- **Approval**: In `#waterfront-park` Slack on June 11, 2025, Priya shared that City Parks approved your native kelp and rain-garden terrace concept, with Liam's bioswale calculations capturing 94% of peak November runoff [1].\n" +
      "- **Site Walk & Brief**: Your Ecological Design Brief specifies a 1.4 km terraced shoreline connecting Colman Dock to Pier 62 [2], documented in your June 12 morning light site survey [3].";
  } else {
    // Dynamic client-side lexical fallback over Alicia's entire archive!
    const matches = filterItems(itemsData, new URLSearchParams({ q, sort: 'relevance', limit: '5' }));
    if (matches.length > 0) {
      citations = matches
        .slice(0, 4)
        .map((m, idx) => buildCitation(getEffectiveItemDetail(itemsData, m.id) || m, idx + 1, m.snippet));
      toolSummary = `Found ${matches.length} matching records in Alicia Smith's sample archive`;
      const bullets = citations
        .map((c, idx) => `- **${c.title}** (${(c.primary_date || '').slice(0, 10) || 'Undated'}, *${c.domain}*): ${c.snippet.slice(0, 150)} [${idx + 1}]`)
        .join('\n');
      answer =
        `Here are the closest records in **Alicia Smith's sample archive** matching *"${q}"*:\n\n${bullets}\n\n` +
        "*(In the local app, Atlas connects to Ollama, LM Studio, or OpenAI to synthesize answers across tens of thousands of your own private files.)*";
    } else {
      citations = citeIds(['demo_photo_seattle_ferry', 'demo_gedcom_tree', 'demo_health_clinical']);
      toolSummary = 'No exact keyword match — showing suggested archive highlights';
      answer =
        `I didn't find an exact text match for *"${q}"* in Alicia Smith's compact sample dataset. Try asking one of these questions to see cross-source citations in action:\n\n` +
        "- *\"Who was on the Bainbridge Island ferry with me on July 16, 2016?\"*\n" +
        "- *\"What did I do on my 2018 Kyoto trip and who did I meet?\"*\n" +
        "- *\"How did my LDL cholesterol and Vitamin D change from 2021 to 2026?\"*\n" +
        "- *\"Where does my Italian family heritage come from?\"*\n" +
        "- *\"Summarize the Waterfront Park project with Priya and Liam.\"*";
    }
  }

  handlers.onToolCall?.({
    tool: 'search_archive',
    args: { query: q },
    result_summary: toolSummary,
  } as unknown as ChatToolCallRecord);
  handlers.onRetrieval?.({ mode: 'lexical', sources: citations });

  // Stream response smoothly word-by-word so visitors experience the real streaming UI
  const tokens = answer.split(/(\s+)/);
  for (let i = 0; i < tokens.length; i += 3) {
    if (signal?.aborted) return;
    const chunk = tokens.slice(i, i + 3).join('');
    handlers.onChunk?.(chunk);
    await new Promise((res) => setTimeout(res, 18));
  }

  const msgId = `demo_msg_${Date.now().toString(36)}`;
  handlers.onCitations?.({ citations, warning: '' });
  handlers.onDone?.({ finish_reason: 'stop', message_id: msgId });

  // Persist into session memory so switching chats keeps the conversation
  const existing = sessionChatSessions.get(sessionId) || itemsData.chat_details[sessionId] || {
    id: sessionId,
    title: sessionTitle,
    provider_id: 'demo_local',
    model: 'Atlas Demo Assistant',
    created_at: nowIso,
    updated_at: nowIso,
    messages: [],
  };
  sessionChatSessions.set(sessionId, {
    ...existing,
    updated_at: nowIso,
    messages: [
      ...(existing.messages || []),
      { id: `${msgId}_u`, role: 'user', content: q, citations: [], tool_calls: [], created_at: nowIso },
      { id: msgId, role: 'assistant', content: answer, citations, tool_calls: [], created_at: nowIso },
    ],
  });
}
