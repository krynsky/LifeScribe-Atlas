import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  BookOpen,
  Bot,
  Box,
  Calendar,
  CalendarRange,
  Camera,
  ChevronDown,
  ChevronUp,
  Compass,
  Crop,
  Dumbbell,
  ExternalLink,
  FileText,
  FolderSync,
  Footprints,
  Globe2,
  Landmark,
  Layers,
  MapPin,
  Moon,
  Navigation,
  Pause,
  Plane,
  Play,
  RotateCcw,
} from 'lucide-react';
import {
  api,
  type AnalyticsFilterParams,
  type MapDetailEvent,
  type MapPin as MapPinData,
  type MapTrip,
} from '../api/client';
import { AnalyticsFilterBar } from '../components/AnalyticsFilterBar';
import { CalendarDatePicker } from '../components/CalendarDatePicker';
import { FilteredItemsDrawer, type FilteredItemsDrawerRequest } from '../components/FilteredItemsDrawer';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { MapAnalyticsPanel } from '../components/MapAnalyticsPanel';
import { MapTripsPanel } from '../components/MapTripsPanel';
import { TimelineYearHeatmap } from '../components/TimelineYearHeatmap';
import { formatContentType, formatSourcePlatform } from '../lib/labels';
import { buildScopedUrl, parseAnalyticsFiltersFromParams } from '../lib/filterScope';
import {
  MAP_STYLES,
  buildGreatCircleSegments,
  escapeTooltipHtml,
  formatActivityLabel,
  formatDateShort,
  formatDateTimeShort,
  formatDistanceMeters,
  formatDwellDuration,
  formatLocationSource,
  formatPinDateRange,
  formatPlaceTitle,
  formatSemanticBadge,
  formatTimeShort,
  getSavedMapStyle,
  haversineKm,
  normalizeCountryKey,
  saveMapStyle,
  shiftIsoDate,
  timeGradientColor,
  type MapStyleId,
} from '../lib/mapLayers';
import { itemThumbnailUrl } from '../lib/mediaUrls';

type MapTab = 'explore' | 'trips' | 'analytics';
type RangeMode = 'all' | 'day' | 'range';
type PinColorMode = 'density' | 'recency' | 'type';

const OVERLAY_LAYER_IDS = [
  'ls-country-fill',
  'ls-country-outline',
  'ls-macro-heat',
  'ls-macro-flights',
  'ls-macro-pins',
  'ls-detail-heat',
  'ls-detail-activities',
  'ls-detail-routes',
  'ls-detail-route-labels',
  'ls-detail-points',
  'ls-playback-marker',
];

const OVERLAY_SOURCE_IDS = [
  'ls-country-src',
  'ls-macro-src',
  'ls-macro-flights-src',
  'ls-detail-points-src',
  'ls-detail-routes-src',
  'ls-detail-activities-src',
  'ls-playback-src',
];

function clearOverlayLayers(map: maplibregl.Map): void {
  for (const id of OVERLAY_LAYER_IDS) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  for (const id of OVERLAY_SOURCE_IDS) {
    if (map.getSource(id)) map.removeSource(id);
  }
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  return Math.round(n).toLocaleString();
}

function formatSleepMin(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

function dominantTypeColor(typeCounts?: Record<string, number>): string {
  if (!typeCounts) return '#7185e4';
  const entries = Object.entries(typeCounts);
  if (entries.length === 0) return '#7185e4';
  // Prefer non-location_history if meaningful, else fallback to top type
  const nonLoc = entries.filter(([k]) => k !== 'location_history').sort((a, b) => b[1] - a[1]);
  const top = nonLoc[0]?.[0] || entries[0][0];
  if (top === 'photo' || top === 'video') return '#f59e0b';
  if (top === 'social_post') return '#6366f1';
  if (top === 'blog_post' || top === 'web_archive') return '#10b981';
  if (top === 'email' || top === 'chat_log' || top === 'sms_log') return '#06b6d4';
  if (top === 'location_history') return '#d946ef';
  return '#7185e4';
}

export function MapPage() {
  const [searchParams] = useSearchParams();

  const initialDate = searchParams.get('date') || '';
  const initialFrom = searchParams.get('date_from') || '';
  const initialTo = searchParams.get('date_to') || '';
  const initialTab = (searchParams.get('tab') as MapTab | null) || 'explore';

  const [activeTab, setActiveTab] = useState<MapTab>(
    initialTab === 'trips' || initialTab === 'analytics' ? initialTab : 'explore',
  );
  const [sourcesExpanded, setSourcesExpanded] = useState<boolean>(false);
  const [filters, setFilters] = useState<AnalyticsFilterParams>(() =>
    parseAnalyticsFiltersFromParams(searchParams),
  );
  const [rangeMode, setRangeMode] = useState<RangeMode>(
    initialDate ? 'day' : initialFrom ? 'range' : 'all',
  );
  const [yearFrom, setYearFrom] = useState<number | null>(null);
  const [yearTo, setYearTo] = useState<number | null>(null);
  const [debouncedYearFrom, setDebouncedYearFrom] = useState<number | null>(null);
  const [debouncedYearTo, setDebouncedYearTo] = useState<number | null>(null);

  useEffect(() => {
    if (yearFrom === null && yearTo === null) {
      setDebouncedYearFrom(null);
      setDebouncedYearTo(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedYearFrom(yearFrom);
      setDebouncedYearTo(yearTo);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [yearFrom, yearTo]);

  const [selectedDay, setSelectedDay] = useState<string>(initialDate);
  const [dateFrom, setDateFrom] = useState<string>(initialFrom);
  const [dateTo, setDateTo] = useState<string>(initialTo || initialFrom);
  const [timeFrom, setTimeFrom] = useState<string>('');
  const [timeTo, setTimeTo] = useState<string>('');
  const [bbox, setBbox] = useState<string | null>(null);

  const [mapStyle, setMapStyle] = useState<MapStyleId>(() => getSavedMapStyle());
  const [styleReadyVersion, setStyleReadyVersion] = useState<number>(0);
  const [is3D, setIs3D] = useState<boolean>(false);
  const [showTracks, setShowTracks] = useState<boolean>(true);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(true);
  const [showFlights, setShowFlights] = useState<boolean>(true);
  const [showChoropleth, setShowChoropleth] = useState<boolean>(true);
  const [pinColorMode, setPinColorMode] = useState<PinColorMode>('density');
  const [showPhotoStrip, setShowPhotoStrip] = useState<boolean>(true);

  // Activity Calendar / Time Machine in Detail Mode
  const [heatmapYear, setHeatmapYear] = useState<number | null>(() => {
    const seed = initialDate || initialFrom;
    return seed && /^\d{4}/.test(seed) ? Number(seed.slice(0, 4)) : null;
  });
  const [heatmapCollapsed, setHeatmapCollapsed] = useState<boolean>(true);

  // Route Playback Scrubber in Detail Mode
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackIdx, setPlaybackIdx] = useState<number>(0);

  const [selectedPin, setSelectedPin] = useState<MapPinData | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<MapDetailEvent | null>(null);
  const [eventExpanded, setEventExpanded] = useState<boolean>(false);
  const [showRawMeta, setShowRawMeta] = useState<boolean>(false);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [filteredDrawer, setFilteredDrawer] = useState<FilteredItemsDrawerRequest | null>(null);

  const { data: facets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
    staleTime: 60000,
  });
  const canonicalDomains = facets?.canonical_domains || [];

  const { data: worldGeoJson } = useQuery({
    queryKey: ['world-geojson'],
    queryFn: api.getWorldGeoJson,
    staleTime: Infinity,
  });

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const pinsByIdRef = useRef<Map<string, MapPinData>>(new Map());
  const eventsByKeyRef = useRef<Map<string, MapDetailEvent>>(new Map());

  const isDetailMode = rangeMode === 'day' || rangeMode === 'range';
  const activeDateFrom =
    rangeMode === 'day' ? selectedDay || undefined : rangeMode === 'range' ? dateFrom || undefined : undefined;
  const activeDateTo =
    rangeMode === 'day' ? selectedDay || undefined : rangeMode === 'range' ? dateTo || dateFrom || undefined : undefined;

  const macroFilters: AnalyticsFilterParams = useMemo(
    () => ({
      ...filters,
      year_from: rangeMode === 'all' ? (debouncedYearFrom ?? undefined) : undefined,
      year_to: rangeMode === 'all' ? (debouncedYearTo ?? undefined) : undefined,
      bbox: bbox ?? undefined,
    }),
    [filters, rangeMode, debouncedYearFrom, debouncedYearTo, bbox],
  );

  const detailFilters: AnalyticsFilterParams = useMemo(
    () => ({
      ...filters,
      date_from: activeDateFrom,
      date_to: activeDateTo,
      time_from: timeFrom || undefined,
      time_to: timeTo || undefined,
      bbox: bbox ?? undefined,
    }),
    [filters, activeDateFrom, activeDateTo, timeFrom, timeTo, bbox],
  );

  const { data: mapData, isLoading: isMacroLoading } = useQuery({
    queryKey: ['analytics-map', macroFilters],
    queryFn: () => api.getAnalyticsMap(macroFilters),
    placeholderData: keepPreviousData,
  });

  const { data: detailData, isLoading: isDetailLoading } = useQuery({
    queryKey: ['analytics-map-detail', detailFilters, showTracks],
    queryFn: () => api.getAnalyticsMapDetail({ ...detailFilters, include_tracks: showTracks }),
    enabled: isDetailMode,
    placeholderData: keepPreviousData,
  });

  const { data: tripsData, isLoading: isTripsLoading } = useQuery({
    queryKey: ['analytics-map-trips'],
    queryFn: () => api.getAnalyticsMapTrips(),
    enabled: activeTab === 'trips',
    staleTime: 60000,
  });

  const { data: activityData, isLoading: isActivityLoading } = useQuery({
    queryKey: ['analytics-timeline-activity', heatmapYear, filters],
    queryFn: () => api.getAnalyticsTimelineActivity({ ...filters, year: heatmapYear ?? undefined }),
    enabled: isDetailMode && !heatmapCollapsed,
    placeholderData: keepPreviousData,
  });

  // Auto-seed day/range inputs from latest available date when entering Detail Mode
  useEffect(() => {
    const latest = mapData?.date_bounds?.max_date || detailData?.date_from || '';
    if (!latest) return;
    if (rangeMode === 'day' && !selectedDay) {
      setSelectedDay(latest);
    } else if (rangeMode === 'range' && !dateFrom) {
      setDateFrom(shiftIsoDate(latest, -6));
      setDateTo(latest);
    }
    if (heatmapYear === null && latest.length >= 4 && /^\d{4}/.test(latest)) {
      setHeatmapYear(Number(latest.slice(0, 4)));
    }
  }, [rangeMode, selectedDay, dateFrom, heatmapYear, mapData?.date_bounds?.max_date, detailData?.date_from]);

  // Resize MapLibre when returning to Explore Map tab
  useEffect(() => {
    if (activeTab === 'explore' && mapRef.current) {
      const id = window.setTimeout(() => mapRef.current?.resize(), 40);
      return () => window.clearTimeout(id);
    }
  }, [activeTab]);

  // Reset playback when detail data changes
  const playbackEvents = useMemo(
    () => (detailData?.events || []).filter((e) => e.location_kind !== 'activity'),
    [detailData?.events],
  );
  useEffect(() => {
    setIsPlaying(false);
    setPlaybackIdx(0);
  }, [detailData?.date_from, detailData?.date_to, rangeMode]);

  useEffect(() => {
    if (!isPlaying || playbackEvents.length === 0) return;
    const timer = window.setInterval(() => {
      setPlaybackIdx((prev) => {
        const next = prev + 1;
        if (next >= playbackEvents.length) {
          setIsPlaying(false);
          return prev;
        }
        return next;
      });
    }, 900);
    return () => window.clearInterval(timer);
  }, [isPlaying, playbackEvents.length]);

  // Sync playback marker on map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleReadyVersion === 0) return;
    const activeEv = isDetailMode && playbackEvents.length > 0 ? playbackEvents[playbackIdx] : null;
    try {
      if (map.getLayer('ls-playback-marker')) map.removeLayer('ls-playback-marker');
      if (map.getSource('ls-playback-src')) map.removeSource('ls-playback-src');
      if (!activeEv || (!isPlaying && playbackIdx === 0)) return;
      map.addSource('ls-playback-src', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [activeEv.longitude, activeEv.latitude] },
              properties: {},
            },
          ],
        },
      });
      map.addLayer({
        id: 'ls-playback-marker',
        type: 'circle',
        source: 'ls-playback-src',
        paint: {
          'circle-radius': 13,
          'circle-color': '#f59e0b',
          'circle-opacity': 0.35,
          'circle-stroke-width': 3,
          'circle-stroke-color': '#ffffff',
        },
      });
      if (isPlaying) {
        map.easeTo({ center: [activeEv.longitude, activeEv.latitude], duration: 600 });
      }
    } catch {
      // ignore style transition errors
    }
  }, [isDetailMode, isPlaying, playbackIdx, playbackEvents, styleReadyVersion]);

  const activeStyleConfig = useMemo(
    () => MAP_STYLES.find((s) => s.id === mapStyle) || MAP_STYLES[0],
    [mapStyle],
  );

  const minBound = mapData?.year_bounds.min_year ?? null;
  const maxBound = mapData?.year_bounds.max_year ?? null;
  const sliderMin = minBound ?? 1990;
  const sliderMax = maxBound ?? new Date().getFullYear();
  const activeFrom = yearFrom ?? sliderMin;
  const activeTo = yearTo ?? sliderMax;

  // Initialize MapLibre GL map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const initialStyle = (MAP_STYLES.find((s) => s.id === getSavedMapStyle()) || MAP_STYLES[0]).style;
    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: initialStyle,
      center: [10, 22],
      zoom: 2,
      minZoom: 1,
      maxZoom: 19,
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-left');

    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      className: 'lifescribe-map-popup',
    });
    popupRef.current = popup;
    mapRef.current = map;

    map.on('style.load', () => {
      setStyleReadyVersion((v) => v + 1);
    });
    map.on('load', () => {
      setStyleReadyVersion((v) => v + 1);
    });

    // Global click & hover handlers for interactive layers
    map.on('click', (e) => {
      const clickableLayers = [
        'ls-detail-points',
        'ls-detail-activities',
        'ls-macro-pins',
        'ls-macro-flights',
      ].filter((id) => map.getLayer(id));
      if (clickableLayers.length === 0) return;
      const features = map.queryRenderedFeatures(e.point, { layers: clickableLayers });
      if (!features.length) return;
      const f = features[0];
      const layerId = f.layer.id;
      if (layerId === 'ls-macro-pins') {
        const pin = pinsByIdRef.current.get(String(f.properties?.pin_id ?? ''));
        if (pin) {
          setSelectedEvent(null);
          setSelectedPin(pin);
        }
      } else if (layerId === 'ls-macro-flights') {
        const day = String(f.properties?.date_day ?? '');
        if (day) {
          setSelectedDay(day);
          setRangeMode('day');
          setSelectedPin(null);
          setSelectedEvent(null);
        }
      } else if (layerId === 'ls-detail-points' || layerId === 'ls-detail-activities') {
        const ev = eventsByKeyRef.current.get(String(f.properties?.event_key ?? ''));
        if (ev) {
          setSelectedPin(null);
          setEventExpanded(false);
          setShowRawMeta(false);
          setSelectedEvent(ev);
        }
      }
    });

    map.on('mousemove', (e) => {
      const hoverLayers = [
        'ls-detail-points',
        'ls-detail-activities',
        'ls-macro-pins',
        'ls-macro-flights',
      ].filter((id) => map.getLayer(id));
      if (hoverLayers.length === 0) {
        map.getCanvas().style.cursor = '';
        popup.remove();
        return;
      }
      const features = map.queryRenderedFeatures(e.point, { layers: hoverLayers });
      if (!features.length) {
        map.getCanvas().style.cursor = '';
        popup.remove();
        return;
      }
      map.getCanvas().style.cursor = 'pointer';
      const f = features[0];
      const html = String(f.properties?.tooltip_html ?? '');
      if (html) {
        popup.setLngLat(e.lngLat).setHTML(html).addTo(map);
      }
    });

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(mapContainerRef.current);

    return () => {
      ro.disconnect();
      popup.remove();
      map.remove();
      mapRef.current = null;
      popupRef.current = null;
    };
  }, []);

  // Switch MapLibre style when user picks a different map style
  const appliedStyleIdRef = useRef<MapStyleId>(mapStyle);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || appliedStyleIdRef.current === mapStyle) return;
    appliedStyleIdRef.current = mapStyle;
    map.setStyle(activeStyleConfig.style);
  }, [mapStyle, activeStyleConfig]);

  // 3D Pitch Toggle
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ pitch: is3D ? 48 : 0, bearing: is3D ? -12 : 0, duration: 450 });
  }, [is3D]);

  // Render Macro Mode OR Detail Mode GeoJSON layers whenever data or style reloads
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleReadyVersion === 0) return;

    try {
      clearOverlayLayers(map);
    } catch {
      return;
    }

    if (!isDetailMode) {
      const pins = mapData?.pins || [];
      const flights = mapData?.flights || [];
      pinsByIdRef.current = new Map(pins.map((p) => [p.id, p]));

      // 1. Visited Countries Choropleth ("Scratch Map") using offline Natural Earth GeoJSON
      if (showChoropleth && worldGeoJson && (mapData?.countries?.length || 0) > 0) {
        const visitedByKey = new Map<string, { days: number; points: number; country: string }>();
        let maxDays = 1;
        for (const c of mapData!.countries) {
          const days = c.days_count ?? c.item_count ?? 1;
          if (days > maxDays) maxDays = days;
          visitedByKey.set(normalizeCountryKey(c.country), {
            days,
            points: c.point_count,
            country: c.country,
          });
        }
        const matchedFeatures: GeoJSON.Feature[] = [];
        for (const feat of worldGeoJson.features) {
          const props = (feat.properties || {}) as Record<string, unknown>;
          const candidates = [props.ADMIN, props.NAME_EN, props.NAME]
            .filter((v): v is string => typeof v === 'string' && v.length > 0)
            .map(normalizeCountryKey);
          let hit: { days: number; points: number; country: string } | undefined;
          for (const key of candidates) {
            if (visitedByKey.has(key)) {
              hit = visitedByKey.get(key);
              break;
            }
          }
          if (hit) {
            const intensity = Math.min(1, Math.log10(hit.days + 1) / Math.max(1, Math.log10(maxDays + 1)));
            matchedFeatures.push({
              type: 'Feature',
              geometry: feat.geometry,
              properties: {
                country: hit.country,
                days: hit.days,
                intensity,
              },
            });
          }
        }
        if (matchedFeatures.length > 0) {
          map.addSource('ls-country-src', {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: matchedFeatures },
          });
          map.addLayer({
            id: 'ls-country-fill',
            type: 'fill',
            source: 'ls-country-src',
            paint: {
              'fill-color': [
                'interpolate',
                ['linear'],
                ['get', 'intensity'],
                0,
                activeStyleConfig.isDark ? 'rgba(113, 133, 228, 0.16)' : 'rgba(64, 84, 178, 0.12)',
                0.5,
                activeStyleConfig.isDark ? 'rgba(113, 133, 228, 0.28)' : 'rgba(64, 84, 178, 0.22)',
                1,
                activeStyleConfig.isDark ? 'rgba(145, 164, 255, 0.42)' : 'rgba(64, 84, 178, 0.34)',
              ],
            },
          });
          map.addLayer({
            id: 'ls-country-outline',
            type: 'line',
            source: 'ls-country-src',
            paint: {
              'line-color': activeStyleConfig.isDark ? 'rgba(145, 164, 255, 0.45)' : 'rgba(64, 84, 178, 0.4)',
              'line-width': 1,
            },
          });
        }
      }

      if (pins.length === 0 && flights.length === 0) return;

      const minY = minBound ?? 2010;
      const maxY = maxBound ?? new Date().getFullYear();
      const ySpan = Math.max(1, maxY - minY);

      const features: GeoJSON.Feature<GeoJSON.Point>[] = pins.map((pin) => {
        const when = formatPinDateRange(pin.first_visited_at, pin.last_visited_at);
        const topItem = (pin.visits || []).find((v) => v.content_type !== 'location_history' && v.title);
        const topPreviewRaw = topItem
          ? `${topItem.source_platform && topItem.source_platform !== 'local_file' ? `${formatSourcePlatform(topItem.source_platform)}: ` : ''}${topItem.title}`
          : '';
        const topPreview =
          topPreviewRaw.length > 72 ? `${topPreviewRaw.slice(0, 71).trimEnd()}…` : topPreviewRaw;

        let pinColor = '#7185e4';
        if (pinColorMode === 'recency') {
          const yr = pin.max_year ?? minY;
          pinColor = timeGradientColor((yr - minY) / ySpan);
        } else if (pinColorMode === 'type') {
          pinColor = dominantTypeColor(pin.type_counts);
        }

        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [pin.longitude, pin.latitude] },
          properties: {
            pin_id: pin.id,
            point_count: pin.point_count,
            color: pinColor,
            radius: Math.min(20, Math.max(6, 5 + Math.log2(pin.point_count + 1) * 3.0)),
            tooltip_html: `<div style="font-size:12px;max-width:260px"><strong>${escapeTooltipHtml(pin.label)}</strong>${when ? `<br/><span style="color:#475569">${escapeTooltipHtml(when)}</span>` : ''}${topPreview ? `<div style="margin-top:3px;color:#0f172a;font-size:11px;line-height:1.3">${escapeTooltipHtml(topPreview)}</div>` : ''}<div style="margin-top:2px;color:#64748b;font-size:11px">${pin.item_count} ${pin.item_count === 1 ? 'item' : 'items'} · ${pin.point_count.toLocaleString()} ${pin.point_count === 1 ? 'pt' : 'pts'}</div></div>`,
          },
        };
      });

      map.addSource('ls-macro-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features },
      });

      if (showHeatmap && features.length > 0) {
        map.addLayer({
          id: 'ls-macro-heat',
          type: 'heatmap',
          source: 'ls-macro-src',
          paint: {
            'heatmap-weight': ['interpolate', ['linear'], ['get', 'point_count'], 1, 0.3, 100, 1],
            'heatmap-radius': 24,
            'heatmap-opacity': 0.55,
            'heatmap-color': [
              'interpolate',
              ['linear'],
              ['heatmap-density'],
              0, 'rgba(113, 133, 228, 0)',
              0.3, 'rgba(56, 189, 248, 0.35)',
              0.65, 'rgba(217, 70, 239, 0.55)',
              1, 'rgba(245, 158, 11, 0.8)',
            ],
          },
        });
      }

      // 2. Curved Great-Circle Flight Arcs Layer
      if (showFlights && flights.length > 0) {
        const flightFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
        for (const fl of flights) {
          const segs = buildGreatCircleSegments(fl.from_lat, fl.from_lon, fl.to_lat, fl.to_lon, 32);
          const originLbl = [fl.from_city, fl.from_country].filter(Boolean).join(', ') || 'Flight';
          const dateLbl = fl.date_day ? formatDateShort(fl.date_day) : '';
          const durLbl = formatDwellDuration(fl.duration_seconds);
          const tip = `<div style="font-size:12px"><strong>✈ ${escapeTooltipHtml(originLbl)}</strong>${dateLbl ? `<br/><span style="color:#475569">${escapeTooltipHtml(dateLbl)}</span>` : ''}<div style="margin-top:2px;color:#0284c7;font-size:11px">${Math.round(fl.distance_km).toLocaleString()} km${durLbl ? ` · ${durLbl}` : ''} · Click to open day</div></div>`;
          for (const coords of segs) {
            flightFeatures.push({
              type: 'Feature',
              geometry: { type: 'LineString', coordinates: coords },
              properties: {
                flight_id: fl.id,
                date_day: fl.date_day || '',
                tooltip_html: tip,
              },
            });
          }
        }
        if (flightFeatures.length > 0) {
          map.addSource('ls-macro-flights-src', {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: flightFeatures },
          });
          map.addLayer({
            id: 'ls-macro-flights',
            type: 'line',
            source: 'ls-macro-flights-src',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': activeStyleConfig.isDark ? '#38bdf8' : '#0284c7',
              'line-width': 1.6,
              'line-opacity': 0.52,
              'line-dasharray': [2, 1.5],
            },
          });
        }
      }

      if (features.length > 0) {
        map.addLayer({
          id: 'ls-macro-pins',
          type: 'circle',
          source: 'ls-macro-src',
          paint: {
            'circle-radius': ['get', 'radius'],
            'circle-color': ['get', 'color'],
            'circle-opacity': 0.85,
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff',
          },
        });
      }

      if (!bbox && pins.length > 0) {
        if (pins.length === 1) {
          map.flyTo({ center: [pins[0].longitude, pins[0].latitude], zoom: 5, duration: 400 });
        } else {
          const b = new maplibregl.LngLatBounds();
          pins.forEach((p) => b.extend([p.longitude, p.latitude]));
          map.fitBounds(b, { padding: 48, maxZoom: 6, duration: 400 });
        }
      }
      return;
    }

    // DETAIL / ROUTE MODE
    const events = detailData?.events || [];
    const tracks = detailData?.tracks || [];
    eventsByKeyRef.current = new Map(events.map((ev) => [`${ev.item_id}-${ev.id}`, ev]));

    const allTs: number[] = [];
    tracks.forEach((t) =>
      t.points.forEach((p) => {
        if (p.recorded_ts != null) allTs.push(p.recorded_ts);
      }),
    );
    events.forEach((e) => {
      if (e.start_ts != null) allTs.push(e.start_ts);
    });
    const minTs = allTs.length > 0 ? Math.min(...allTs) : 0;
    const maxTs = allTs.length > 0 ? Math.max(...allTs) : 1;
    const tsSpan = Math.max(1, maxTs - minTs);

    const bounds = new maplibregl.LngLatBounds();
    let hasBounds = false;

    const routeFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
    if (showTracks) {
      if (tracks.length > 0) {
        tracks.forEach((track) => {
          const pts = track.points;
          pts.forEach((p) => {
            bounds.extend([p.lon, p.lat]);
            hasBounds = true;
          });
          for (let i = 0; i < pts.length - 1; i++) {
            const p1 = pts[i];
            const p2 = pts[i + 1];
            const progress = ((p1.recorded_ts ?? minTs) - minTs) / tsSpan;
            const gapSec =
              p1.recorded_ts != null && p2.recorded_ts != null && p2.recorded_ts > p1.recorded_ts
                ? p2.recorded_ts - p1.recorded_ts
                : 0;
            routeFeatures.push({
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [p1.lon, p1.lat],
                  [p2.lon, p2.lat],
                ],
              },
              properties: {
                color: timeGradientColor(progress),
                duration_label: gapSec >= 120 ? formatDwellDuration(gapSec) : '',
              },
            });
          }
        });
      } else {
        const stopPoints = events.filter((e) => e.location_kind !== 'activity');
        for (let i = 0; i < stopPoints.length - 1; i++) {
          const a = stopPoints[i];
          const b = stopPoints[i + 1];
          if (Math.abs(a.latitude - b.latitude) < 1e-5 && Math.abs(a.longitude - b.longitude) < 1e-5) {
            continue;
          }
          const progress =
            a.start_ts != null ? (a.start_ts - minTs) / tsSpan : i / Math.max(1, stopPoints.length - 1);
          const gapSec =
            a.start_ts != null && b.start_ts != null && b.start_ts >= a.start_ts ? b.start_ts - a.start_ts : 0;
          routeFeatures.push({
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [a.longitude, a.latitude],
                [b.longitude, b.latitude],
              ],
            },
            properties: {
              color: timeGradientColor(progress),
              duration_label: gapSec >= 60 ? formatDwellDuration(gapSec) : '',
            },
          });
        }
      }
    }

    const activityFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
    const pointFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];

    events.forEach((ev) => {
      const evKey = `${ev.item_id}-${ev.id}`;
      bounds.extend([ev.longitude, ev.latitude]);
      hasBounds = true;

      if (ev.location_kind === 'activity') {
        if (ev.end_latitude != null && ev.end_longitude != null) {
          bounds.extend([ev.end_longitude, ev.end_latitude]);
          const distStr = formatDistanceMeters(ev.distance_meters);
          const durStr = formatDwellDuration(ev.duration_seconds);
          const isFlight = (ev.activity_type || '').toUpperCase() === 'FLYING';
          const segments = isFlight
            ? buildGreatCircleSegments(ev.latitude, ev.longitude, ev.end_latitude, ev.end_longitude, 32)
            : [[[ev.longitude, ev.latitude], [ev.end_longitude, ev.end_latitude]] as [number, number][]];
          for (const coords of segments) {
            activityFeatures.push({
              type: 'Feature',
              geometry: { type: 'LineString', coordinates: coords },
              properties: {
                event_key: evKey,
                duration_label: durStr,
                tooltip_html: `<div style="font-size:12px"><strong>${formatActivityLabel(ev.activity_type)}</strong>${distStr ? ` · ${distStr}` : ''}${durStr ? ` · ${durStr}` : ''}<br/>${formatTimeShort(ev.visited_at)}${ev.visited_end_at ? ` – ${formatTimeShort(ev.visited_end_at)}` : ''}</div>`,
              },
            });
          }
        }
        return;
      }

      const isMedia = ev.content_type === 'photo' || ev.content_type === 'video';
      const isVisit = ev.location_kind === 'visit';
      const progress = ev.start_ts != null ? (ev.start_ts - minTs) / tsSpan : 0.5;
      const color = isMedia ? '#f59e0b' : isVisit ? '#d946ef' : timeGradientColor(progress);
      const dwellBoost = ev.duration_seconds ? Math.min(5, Math.log2(ev.duration_seconds / 60 + 1)) : 0;
      const radius = isMedia ? 6.5 : isVisit ? 7.5 + dwellBoost : 6;
      const dur = formatDwellDuration(ev.duration_seconds);
      const timeRange = `${formatTimeShort(ev.visited_at)}${ev.visited_end_at ? ` – ${formatTimeShort(ev.visited_end_at)}` : ''}`;
      const label = formatPlaceTitle(ev);

      pointFeatures.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [ev.longitude, ev.latitude] },
        properties: {
          event_key: evKey,
          color,
          radius,
          weight: isVisit ? 1 : 0.6,
          tooltip_html: `<div style="font-size:12px"><strong>${isMedia ? '📷 ' : ''}${escapeTooltipHtml(label)}</strong><br/>${escapeTooltipHtml(timeRange)}${dur ? ` · ${dur}` : ''}</div>`,
        },
      });
    });

    map.addSource('ls-detail-points-src', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: pointFeatures },
    });
    map.addSource('ls-detail-routes-src', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: routeFeatures },
    });
    map.addSource('ls-detail-activities-src', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: activityFeatures },
    });

    if (showHeatmap && pointFeatures.length > 0) {
      map.addLayer({
        id: 'ls-detail-heat',
        type: 'heatmap',
        source: 'ls-detail-points-src',
        paint: {
          'heatmap-weight': ['get', 'weight'],
          'heatmap-intensity': 0.9,
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 8, 18, 15, 30],
          'heatmap-opacity': 0.65,
          'heatmap-color': [
            'interpolate',
            ['linear'],
            ['heatmap-density'],
            0, 'rgba(56, 189, 248, 0)',
            0.25, 'rgba(56, 189, 248, 0.35)',
            0.55, 'rgba(168, 85, 247, 0.55)',
            0.85, 'rgba(236, 72, 153, 0.72)',
            1, 'rgba(245, 158, 11, 0.9)',
          ],
        },
      });
    }

    if (activityFeatures.length > 0) {
      map.addLayer({
        id: 'ls-detail-activities',
        type: 'line',
        source: 'ls-detail-activities-src',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#38bdf8',
          'line-width': 2.5,
          'line-dasharray': [2.5, 2],
          'line-opacity': 0.85,
        },
      });
    }

    if (routeFeatures.length > 0) {
      map.addLayer({
        id: 'ls-detail-routes',
        type: 'line',
        source: 'ls-detail-routes-src',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 3.2,
          'line-opacity': 0.88,
        },
      });
      map.addLayer({
        id: 'ls-detail-route-labels',
        type: 'symbol',
        source: 'ls-detail-routes-src',
        layout: {
          'symbol-placement': 'line-center',
          'text-field': ['get', 'duration_label'],
          'text-size': 11,
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': '#ffffff',
          'text-halo-color': '#0f172a',
          'text-halo-width': 2,
        },
      });
    }

    if (pointFeatures.length > 0) {
      map.addLayer({
        id: 'ls-detail-points',
        type: 'circle',
        source: 'ls-detail-points-src',
        paint: {
          'circle-radius': ['get', 'radius'],
          'circle-color': ['get', 'color'],
          'circle-opacity': 0.92,
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });
    }

    if (!bbox && hasBounds) {
      if (pointFeatures.length === 1 && routeFeatures.length === 0) {
        const [lon, lat] = pointFeatures[0].geometry.coordinates;
        map.flyTo({ center: [lon, lat], zoom: 13.5, duration: 400 });
      } else {
        map.fitBounds(bounds, { padding: 52, maxZoom: 14.5, duration: 450 });
      }
    }
  }, [
    isDetailMode,
    mapData?.pins,
    mapData?.flights,
    mapData?.countries,
    detailData,
    worldGeoJson,
    showTracks,
    showHeatmap,
    showFlights,
    showChoropleth,
    pinColorMode,
    activeStyleConfig.isDark,
    minBound,
    maxBound,
    bbox,
    styleReadyVersion,
  ]);

  const handleStyleChange = (next: MapStyleId) => {
    setMapStyle(next);
    saveMapStyle(next);
  };

  const handleApplyViewportBbox = () => {
    const map = mapRef.current;
    if (!map) return;
    const b = map.getBounds();
    const s = `${b.getSouth().toFixed(5)},${b.getWest().toFixed(5)},${b.getNorth().toFixed(5)},${b.getEast().toFixed(5)}`;
    setBbox(s);
  };

  const focusCoords = (lat: number | null | undefined, lon: number | null | undefined, zoom = 13) => {
    if (lat != null && lon != null && mapRef.current) {
      setActiveTab('explore');
      window.setTimeout(() => {
        mapRef.current?.resize();
        mapRef.current?.flyTo({ center: [lon, lat], zoom, duration: 550 });
      }, 60);
    }
  };

  const handleOpenTripOnMap = (trip: MapTrip) => {
    setBbox(null);
    setSelectedPin(null);
    setSelectedEvent(null);
    if (trip.date_from === trip.date_to) {
      setSelectedDay(trip.date_from);
      setRangeMode('day');
    } else {
      setDateFrom(trip.date_from);
      setDateTo(trip.date_to);
      setRangeMode('range');
    }
    setActiveTab('explore');
  };

  const handleOpenFlightDay = (dateDay: string) => {
    setBbox(null);
    setSelectedPin(null);
    setSelectedEvent(null);
    setSelectedDay(dateDay);
    setRangeMode('day');
    setActiveTab('explore');
  };

  const handleSelectAnalyticsYear = (yr: number) => {
    setRangeMode('all');
    setYearFrom(yr);
    setYearTo(yr);
    setActiveTab('explore');
  };

  const handleRandomActiveDay = () => {
    const days = activityData?.days || [];
    if (!days.length) return;
    const candidates = days.length > 1 ? days.filter((d) => d.date !== selectedDay) : days;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    if (pick) {
      setRangeMode('day');
      setSelectedDay(pick.date);
      setDateFrom(pick.date);
      setDateTo(pick.date);
    }
  };

  const isLoading = isDetailMode ? isDetailLoading : isMacroLoading;

  // Geotagged photos for the collapsible Photo Strip
  const photoStripItems = useMemo(() => {
    if (isDetailMode) {
      return (detailData?.events || [])
        .filter((e) => e.has_thumbnail && (e.content_type === 'photo' || e.content_type === 'video'))
        .slice(0, 48)
        .map((e) => ({
          item_id: e.item_id,
          title: e.title,
          date_day: e.date_day,
          caption: e.city || e.place_label || formatTimeShort(e.visited_at),
          latitude: e.latitude,
          longitude: e.longitude,
        }));
    }
    return (mapData?.media_items || []).map((m) => ({
      item_id: m.item_id,
      title: m.title,
      date_day: m.date_day,
      caption: [m.city, m.country].filter(Boolean).join(', ') || m.date_day || m.title,
      latitude: m.latitude,
      longitude: m.longitude,
    }));
  }, [isDetailMode, detailData?.events, mapData?.media_items]);

  // Nearby media for selected Detail stop
  const nearbyMedia = useMemo(() => {
    if (!selectedEvent || selectedEvent.content_type !== 'location_history' || !detailData?.events) {
      return [];
    }
    return detailData.events
      .filter((other) => {
        if (other.id === selectedEvent.id || other.content_type === 'location_history') return false;
        if (!other.has_thumbnail && other.content_type !== 'photo' && other.content_type !== 'video') return false;
        const distKm = haversineKm(selectedEvent.latitude, selectedEvent.longitude, other.latitude, other.longitude);
        const withinDist = distKm <= 0.6;
        const withinTime =
          selectedEvent.start_ts != null &&
          selectedEvent.end_ts != null &&
          other.start_ts != null &&
          other.start_ts >= selectedEvent.start_ts - 600 &&
          other.start_ts <= selectedEvent.end_ts + 600;
        return withinDist || withinTime;
      })
      .slice(0, 12);
  }, [selectedEvent, detailData?.events]);

  const kpi = mapData?.kpi_summary;
  const spanLabel =
    minBound && maxBound ? (minBound === maxBound ? String(minBound) : `${minBound}–${maxBound}`) : 'All Years';
  const earthLaps = kpi?.total_distance_km ? (kpi.total_distance_km / 40075).toFixed(1) : null;
  const dayCtx = detailData?.day_context;

  const timelineUrl =
    rangeMode === 'day' && (selectedDay || detailData?.date_from)
      ? buildScopedUrl('/timeline', { date: selectedDay || detailData!.date_from!, filters })
      : activeDateFrom
        ? buildScopedUrl('/timeline', { date_from: activeDateFrom, date_to: activeDateTo || activeDateFrom, filters })
        : buildScopedUrl('/timeline', { filters });

  const readerUrl =
    rangeMode === 'day' && (selectedDay || detailData?.date_from)
      ? buildScopedUrl('/reader', { date: selectedDay || detailData!.date_from!, filters })
      : activeDateFrom
        ? buildScopedUrl('/reader', { date_from: activeDateFrom, date_to: activeDateTo || activeDateFrom, filters })
        : buildScopedUrl('/reader', { filters });

  return (
    <div className="flex min-h-[calc(100vh-3rem)] flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-stone-200 pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-stone-900">Travel &amp; Geographic Map</h1>
            <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200/80">
              Archive Span: {spanLabel}
            </span>
          </div>
          <p className="mt-1 text-xs text-stone-500">
            Interactive travel atlas across Google Timeline, flight routes, photo/video GPS, and geotagged social posts.
          </p>
        </div>

        {/* Sub-Navigation Tabs + Ask Chat */}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/chat?q=${encodeURIComponent(
              filters.country
                ? `Summarize my visits and memories in ${filters.country}`
                : filters.year_from
                  ? `What places, countries, and cities did I visit in ${filters.year_from}?`
                  : 'Summarize my travel history, top countries, and memorable trips',
            )}&from=map${filters.country ? `&country=${encodeURIComponent(String(filters.country))}` : ''}${filters.year_from ? `&year_from=${encodeURIComponent(String(filters.year_from))}` : ''}${filters.year_to ? `&year_to=${encodeURIComponent(String(filters.year_to))}` : ''}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
          >
            <Bot className="h-3.5 w-3.5 text-teal-700" />
            Ask Chat
          </Link>
          <div className="inline-flex flex-wrap gap-1 rounded-xl border border-stone-200 bg-white p-1 text-xs font-medium shadow-2xs">
          {(
            [
              ['explore', 'Explore Map'],
              ['trips', 'Trips & Flights'],
              ['analytics', 'Places & Mobility'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`rounded-lg px-3.5 py-1.5 transition-colors ${
                activeTab === id
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
              }`}
            >
              {label}
            </button>
          ))}
          </div>
        </div>
      </div>

      {/* Expandable Imported Location Sources Banner */}
      {(mapData?.source_breakdown?.length || 0) > 0 && (
        <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs">
          <button
            type="button"
            onClick={() => setSourcesExpanded((v) => !v)}
            className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-xs hover:bg-stone-50"
          >
            <div className="flex flex-wrap items-center gap-2">
              <FolderSync className="h-3.5 w-3.5 text-teal-700" />
              <span className="font-semibold text-stone-800">Imported Location Sources</span>
              <span className="text-stone-500">
                {mapData!.source_breakdown!.length} sources · {(mapData?.total_points ?? 0).toLocaleString()} plotted points
              </span>
            </div>
            <div className="flex items-center gap-2 text-stone-500">
              <span>{sourcesExpanded ? 'Hide' : 'Details'}</span>
              {sourcesExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </div>
          </button>
          {sourcesExpanded && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 bg-stone-50/60 px-4 py-3 text-xs">
              <div className="flex flex-wrap gap-2">
                {mapData!.source_breakdown!.map((s) => (
                  <span
                    key={`${s.source_platform}-${s.source}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] text-stone-700"
                  >
                    <strong className="text-stone-900">{formatSourcePlatform(s.source_platform)}</strong>
                    <span className="text-stone-400">({formatLocationSource(s.source)})</span>
                    <span className="font-mono text-teal-800">{s.points.toLocaleString()} pts</span>
                  </span>
                ))}
              </div>
              <Link to="/sources" className="text-[11px] font-medium text-teal-700 hover:underline">
                Manage Imports →
              </Link>
            </div>
          )}
        </section>
      )}

      {/* Travel KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <button
          type="button"
          onClick={() => setActiveTab('analytics')}
          className="rounded-2xl border border-stone-200 bg-white p-3.5 text-left shadow-2xs transition hover:border-teal-300"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
            <span>Countries</span>
            <Globe2 className="h-3.5 w-3.5 text-teal-700" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-stone-900">
            {(mapData?.countries_count ?? 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-stone-500">
            {kpi?.us_states_count ? `${kpi.us_states_count} US states` : `${kpi?.regions_count ?? 0} regions`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('analytics')}
          className="rounded-2xl border border-stone-200 bg-white p-3.5 text-left shadow-2xs transition hover:border-teal-300"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
            <span>Cities</span>
            <MapPin className="h-3.5 w-3.5 text-fuchsia-600" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-stone-900">
            {(mapData?.cities_count ?? 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-stone-500">
            {(kpi?.regions_count ?? 0).toLocaleString()} states &amp; regions
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('analytics')}
          className="rounded-2xl border border-stone-200 bg-white p-3.5 text-left shadow-2xs transition hover:border-sky-300"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
            <span>Total Distance</span>
            <Navigation className="h-3.5 w-3.5 text-sky-600" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-stone-900">
            {kpi?.total_distance_km ? `${formatCompact(kpi.total_distance_km)} km` : '—'}
          </div>
          <div className="text-[11px] text-stone-500">
            {earthLaps ? `${earthLaps}× around Earth` : 'Logged travel'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('trips')}
          className="rounded-2xl border border-stone-200 bg-white p-3.5 text-left shadow-2xs transition hover:border-sky-300"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
            <span>Flights</span>
            <Plane className="h-3.5 w-3.5 text-sky-600" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-stone-900">
            {(kpi?.flights_count ?? 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-stone-500">
            {kpi?.flights_km ? `${formatCompact(kpi.flights_km)} km flown` : 'View trips & flights'}
          </div>
        </button>

        <div className="rounded-2xl border border-stone-200 bg-white p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
            <span>Tracked Days</span>
            <Calendar className="h-3.5 w-3.5 text-emerald-600" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-stone-900">
            {(kpi?.tracked_days ?? 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-stone-500">
            {kpi?.track_points_count ? `${formatCompact(kpi.track_points_count)} GPS pts` : spanLabel}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setActiveTab('explore');
            setShowPhotoStrip(true);
          }}
          className="rounded-2xl border border-stone-200 bg-white p-3.5 text-left shadow-2xs transition hover:border-amber-300"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
            <span>Memories</span>
            <Camera className="h-3.5 w-3.5 text-amber-600" />
          </div>
          <div className="mt-1 text-lg font-bold tracking-tight text-stone-900">
            {((kpi?.photos_videos_count ?? 0) + (kpi?.social_posts_count ?? 0)).toLocaleString()}
          </div>
          <div className="text-[11px] text-stone-500">
            {(kpi?.photos_videos_count ?? 0).toLocaleString()} media · {(kpi?.social_posts_count ?? 0).toLocaleString()} posts
          </div>
        </button>
      </div>

      {/* Metadata Filters (shown on Explore & Analytics tabs; includes Platform, People, Tags) */}
      {activeTab !== 'trips' && (
        <AnalyticsFilterBar
          filters={filters}
          onChange={setFilters}
          hideYearInputs
          geotaggedOnly
          showEntityPickers
        />
      )}

      {/* TAB 2: Trips & Flights */}
      {activeTab === 'trips' && (
        <MapTripsPanel
          tripsData={tripsData}
          isLoading={isTripsLoading}
          flights={mapData?.flights || []}
          onOpenTripOnMap={handleOpenTripOnMap}
          onOpenFlightDay={handleOpenFlightDay}
          onInspectItem={(id) => setInspectItemId(id)}
        />
      )}

      {/* TAB 3: Places & Mobility Analytics */}
      {activeTab === 'analytics' && (
        <MapAnalyticsPanel
          mapData={mapData}
          onSelectYear={handleSelectAnalyticsYear}
          onFlyTo={focusCoords}
          onInspectLocation={({ title, subtitle, country, city }) =>
            setFilteredDrawer({
              title,
              subtitle,
              filters: {
                ...macroFilters,
                country,
                city,
              },
            })
          }
        />
      )}

      {/* TAB 1: Explore Map (kept mounted with hidden class so WebGL canvas stays hot) */}
      <div className={activeTab === 'explore' ? 'flex flex-1 flex-col gap-3' : 'hidden'}>
        {/* Date/Time Range & Map Style Controls */}
        <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-2xs">
          <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 font-medium">
            {(
              [
                { id: 'all', label: 'All Time / Years' },
                { id: 'day', label: 'Specific Day' },
                { id: 'range', label: 'Date Range' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setRangeMode(m.id);
                  setSelectedPin(null);
                  setSelectedEvent(null);
                }}
                className={`rounded-lg px-2.5 py-1.5 transition ${
                  rangeMode === m.id ? 'bg-teal-700 text-white shadow-2xs' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {isDetailMode && (
            <CalendarDatePicker
              mode={rangeMode === 'range' ? 'range' : 'day'}
              dateFrom={rangeMode === 'day' ? selectedDay : dateFrom}
              dateTo={rangeMode === 'day' ? selectedDay : dateTo}
              timeFrom={timeFrom}
              timeTo={timeTo}
              onChange={(next) => {
                setRangeMode(next.mode);
                if (next.mode === 'day') {
                  setSelectedDay(next.dateFrom);
                } else {
                  setDateFrom(next.dateFrom);
                  setDateTo(next.dateTo);
                }
                setTimeFrom(next.timeFrom);
                setTimeTo(next.timeTo);
              }}
            />
          )}

          {/* Map Layer & Style Controls */}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {!isDetailMode && (
              <>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-stone-700 hover:bg-stone-100">
                  <input
                    type="checkbox"
                    checked={showChoropleth}
                    onChange={(e) => setShowChoropleth(e.target.checked)}
                    className="accent-teal-700"
                  />
                  Countries
                </label>

                {(mapData?.flights?.length || 0) > 0 && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-stone-700 hover:bg-stone-100">
                    <input
                      type="checkbox"
                      checked={showFlights}
                      onChange={(e) => setShowFlights(e.target.checked)}
                      className="accent-sky-600"
                    />
                    Flights
                  </label>
                )}

                <select
                  value={pinColorMode}
                  onChange={(e) => setPinColorMode(e.target.value as PinColorMode)}
                  className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-xs font-medium text-stone-700 focus:outline-none"
                  aria-label="Pin color mode"
                >
                  <option value="density">Color: Density</option>
                  <option value="recency">Color: Recency</option>
                  <option value="type">Color: Type</option>
                </select>
              </>
            )}

            {isDetailMode && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-stone-700 hover:bg-stone-100">
                <input
                  type="checkbox"
                  checked={showTracks}
                  onChange={(e) => setShowTracks(e.target.checked)}
                  className="accent-teal-700"
                />
                Routes
              </label>
            )}

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-stone-700 hover:bg-stone-100">
              <input
                type="checkbox"
                checked={showHeatmap}
                onChange={(e) => setShowHeatmap(e.target.checked)}
                className="accent-teal-700"
              />
              Glow
            </label>

            <button
              type="button"
              onClick={() => setIs3D((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-medium transition ${
                is3D
                  ? 'border-teal-600 bg-teal-50 text-teal-800'
                  : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
              }`}
              title="Toggle 3D tilt perspective"
            >
              <Box className="h-3.5 w-3.5" />
              3D
            </button>

            <button
              type="button"
              onClick={bbox ? () => setBbox(null) : handleApplyViewportBbox}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-medium transition ${
                bbox
                  ? 'border-teal-600 bg-teal-50 text-teal-800'
                  : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
              }`}
              title="Filter pins and routes to the current map viewport"
            >
              <Crop className="h-3.5 w-3.5" />
              {bbox ? 'Clear Area' : 'Filter Area'}
            </button>

            <div className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50/70 px-2 py-1">
              <Layers className="h-3.5 w-3.5 text-teal-700" />
              <select
                value={mapStyle}
                onChange={(e) => handleStyleChange(e.target.value as MapStyleId)}
                className="bg-transparent text-xs font-medium text-stone-800 focus:outline-none"
                aria-label="Map style"
              >
                {MAP_STYLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Year Range Slider (Macro Mode only) */}
        {!isDetailMode && minBound !== null && maxBound !== null && minBound < maxBound && (
          <div className="relative z-10 flex flex-wrap items-center gap-4 rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-xs shadow-2xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-stone-800">
              <CalendarRange className="h-4 w-4 text-teal-700" />
              Year Range: <span className="font-mono text-teal-800">{activeFrom} – {activeTo}</span>
            </span>
            <div className="flex flex-1 flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-stone-600">
                From
                <input
                  type="range"
                  min={sliderMin}
                  max={sliderMax}
                  value={activeFrom}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setYearFrom(v);
                    if (yearTo !== null && v > yearTo) setYearTo(v);
                  }}
                  className="w-32 accent-teal-700 sm:w-44"
                />
              </label>
              <label className="flex items-center gap-2 text-stone-600">
                To
                <input
                  type="range"
                  min={sliderMin}
                  max={sliderMax}
                  value={activeTo}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setYearTo(v);
                    if (yearFrom !== null && v < yearFrom) setYearFrom(v);
                  }}
                  className="w-32 accent-teal-700 sm:w-44"
                />
              </label>
            </div>
            {(yearFrom !== null || yearTo !== null) && (
              <button
                type="button"
                onClick={() => {
                  setYearFrom(null);
                  setYearTo(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1 text-stone-700 hover:bg-stone-200"
              >
                <RotateCcw className="h-3 w-3" /> Reset Years
              </button>
            )}
          </div>
        )}

        {/* Detail Mode: Collapsible Activity Calendar / Time Machine + Cross-Domain Day Context Strip */}
        {isDetailMode && (
          <>
            <TimelineYearHeatmap
              data={activityData}
              isLoading={isActivityLoading}
              selectedYear={heatmapYear}
              selectedDateFrom={activeDateFrom}
              selectedDateTo={activeDateTo}
              collapsed={heatmapCollapsed}
              onToggleCollapse={() => setHeatmapCollapsed((c) => !c)}
              onSelectYear={(yr) => setHeatmapYear(yr)}
              onSelectDay={(isoDay) => {
                setRangeMode('day');
                setSelectedDay(isoDay);
                setDateFrom(isoDay);
                setDateTo(isoDay);
              }}
              onRandomDay={handleRandomActiveDay}
            />

            {detailData && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-xs shadow-2xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg bg-fuchsia-50 px-2 py-1 font-medium text-fuchsia-900">
                    <MapPin className="mr-1 inline h-3 w-3 text-fuchsia-600" />
                    <strong>{detailData.summary.visits}</strong> visits ·{' '}
                    <strong>{detailData.summary.activities}</strong> trips
                  </span>
                  {(detailData.summary.total_distance_km ?? 0) > 0 && (
                    <span className="rounded-lg bg-sky-50 px-2 py-1 font-mono font-medium text-sky-900">
                      <Navigation className="mr-1 inline h-3 w-3 text-sky-600" />
                      {detailData.summary.total_distance_km!.toLocaleString()} km
                    </span>
                  )}
                  {(dayCtx?.health.total_steps ?? 0) > 0 && (
                    <span className="rounded-lg bg-emerald-50 px-2 py-1 font-medium text-emerald-900">
                      <Footprints className="mr-1 inline h-3 w-3 text-emerald-600" />
                      {dayCtx!.health.total_steps.toLocaleString()} steps
                    </span>
                  )}
                  {dayCtx?.health.avg_sleep_min != null && (
                    <span className="rounded-lg bg-indigo-50 px-2 py-1 font-medium text-indigo-900">
                      <Moon className="mr-1 inline h-3 w-3 text-indigo-600" />
                      {formatSleepMin(dayCtx.health.avg_sleep_min)} sleep
                    </span>
                  )}
                  {(dayCtx?.health.workouts_count ?? 0) > 0 && (
                    <span className="rounded-lg bg-rose-50 px-2 py-1 font-medium text-rose-900">
                      <Dumbbell className="mr-1 inline h-3 w-3 text-rose-600" />
                      {dayCtx!.health.workouts_count} {dayCtx!.health.workouts_count === 1 ? 'workout' : 'workouts'}
                    </span>
                  )}
                  {(dayCtx?.finance.tx_count ?? 0) > 0 && (
                    <span className="rounded-lg bg-amber-50 px-2 py-1 font-mono font-medium text-amber-900">
                      <Landmark className="mr-1 inline h-3 w-3 text-amber-600" />
                      ${Math.round(dayCtx!.finance.total_spend).toLocaleString()} ({dayCtx!.finance.tx_count} tx)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <Link
                    to={timelineUrl}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                  >
                    <Compass className="h-3 w-3 text-teal-700" />
                    Open in Timeline
                  </Link>
                  <Link
                    to={readerUrl}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-medium text-stone-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900"
                  >
                    <BookOpen className="h-3 w-3 text-teal-700" />
                    Open in Reader
                  </Link>
                </div>
              </div>
            )}
          </>
        )}

        {/* Map Canvas + Overlays */}
        <div className="relative flex flex-1 flex-col overflow-hidden rounded-2xl border border-stone-200 bg-slate-900 shadow-xs">
          <div ref={mapContainerRef} className="min-h-[560px] w-full flex-1" />

          {isLoading && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-slate-950/35 text-xs font-medium text-white">
              Loading map data...
            </div>
          )}

          {/* Detail Mode Timestamp Gradient Legend + Route Playback Scrubber */}
          {isDetailMode && detailData?.summary.earliest_at && (
            <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-stone-200/90 bg-white/95 px-3.5 py-1.5 text-[11px] text-stone-800 shadow-md backdrop-blur-xs">
              {playbackEvents.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (isPlaying) {
                      setIsPlaying(false);
                    } else {
                      if (playbackIdx >= playbackEvents.length - 1) setPlaybackIdx(0);
                      setIsPlaying(true);
                    }
                  }}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-teal-700 text-white hover:bg-teal-800"
                  title={isPlaying ? 'Pause route playback' : 'Play route chronology'}
                >
                  {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                </button>
              )}
              <span className="font-mono">{formatTimeShort(detailData.summary.earliest_at)}</span>
              {playbackEvents.length > 1 ? (
                <input
                  type="range"
                  min={0}
                  max={playbackEvents.length - 1}
                  value={Math.min(playbackIdx, playbackEvents.length - 1)}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setIsPlaying(false);
                    setPlaybackIdx(idx);
                    const ev = playbackEvents[idx];
                    if (ev) {
                      setSelectedEvent(ev);
                      focusCoords(ev.latitude, ev.longitude, 14);
                    }
                  }}
                  className="h-2 w-28 accent-teal-700 sm:w-44"
                  aria-label="Route playback position"
                />
              ) : (
                <span
                  className="h-2 w-28 rounded-full sm:w-40"
                  style={{ background: 'linear-gradient(90deg, #f59e0b 0%, #d946ef 50%, #3b82f6 100%)' }}
                />
              )}
              <span className="font-mono">{formatTimeShort(detailData.summary.latest_at)}</span>
            </div>
          )}

          {/* Macro Cluster Inspector */}
          {!isDetailMode && selectedPin && (() => {
            const pinDateSummary = formatPinDateRange(selectedPin.first_visited_at, selectedPin.last_visited_at);
            const pinVisits = selectedPin.visits || [];
            const typeEntries = Object.entries(selectedPin.type_counts || {});
            const cityLower = (selectedPin.city || '').toLowerCase();
            const labelLower = selectedPin.label.toLowerCase();

            const contentBadgeClass = (ct: string, kind: string) => {
              if (ct === 'photo' || ct === 'video') return 'bg-amber-100 text-amber-900';
              if (ct === 'social_post') return 'bg-indigo-100 text-indigo-900';
              if (ct === 'blog_post' || ct === 'web_archive') return 'bg-emerald-100 text-emerald-900';
              if (ct === 'email' || ct === 'chat_log' || ct === 'sms_log') return 'bg-cyan-100 text-cyan-900';
              if (ct === 'location_history') {
                return kind === 'activity' ? 'bg-sky-100 text-sky-900' : 'bg-fuchsia-100 text-fuchsia-900';
              }
              return 'bg-stone-200 text-stone-800';
            };

            return (
              <div className="absolute bottom-4 left-4 right-4 z-30 max-w-lg rounded-2xl border border-stone-200 bg-white/95 p-4 text-xs shadow-xl backdrop-blur-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-stone-900">{selectedPin.label}</div>
                    <div className="mt-0.5 text-stone-500">
                      {selectedPin.item_count} {selectedPin.item_count === 1 ? 'item' : 'items'} · {selectedPin.point_count.toLocaleString()} {selectedPin.point_count === 1 ? 'point' : 'points'}
                      {pinDateSummary ? (
                        <> · {pinDateSummary}</>
                      ) : (
                        selectedPin.min_year && (
                          <> · {selectedPin.min_year === selectedPin.max_year ? selectedPin.min_year : `${selectedPin.min_year}–${selectedPin.max_year}`}</>
                        )
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedPin(null)}
                    className="rounded px-1.5 py-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-800"
                  >
                    ✕
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {typeEntries.map(([ct, cnt]) => (
                    <span
                      key={ct}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${contentBadgeClass(ct, 'visit')}`}
                    >
                      {cnt.toLocaleString()} {formatContentType(ct)}
                    </span>
                  ))}
                  {selectedPin.sources.map((s) => (
                    <span key={s} className="rounded bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-600">
                      {formatLocationSource(s)}
                    </span>
                  ))}
                </div>
                {pinVisits.length > 0 ? (
                  <div className="mt-2.5 max-h-60 overflow-y-auto rounded-xl border border-stone-200/80 bg-stone-50/70 divide-y divide-stone-200/60">
                    {pinVisits.map((v, idx) => {
                      const whenStr = formatDateTimeShort(v.visited_at, v.visited_end_at) || 'Date unknown';
                      const isLocationHistory = v.content_type === 'location_history';
                      const primaryBadge = isLocationHistory
                        ? v.location_kind === 'activity'
                          ? formatActivityLabel(v.activity_type)
                          : v.location_kind === 'visit'
                            ? 'Visit'
                            : 'Point'
                        : formatContentType(v.content_type) || 'Item';
                      const platformLabel =
                        !isLocationHistory &&
                        v.source_platform &&
                        v.source_platform !== 'local_file' &&
                        v.source_platform !== 'camera_exif'
                          ? formatSourcePlatform(v.source_platform)
                          : '';
                      const placeTrim = (v.place_label || '').trim();
                      const showVenue =
                        Boolean(placeTrim) &&
                        placeTrim.toLowerCase() !== cityLower &&
                        placeTrim.toLowerCase() !== labelLower &&
                        !/^(UNKNOWN|UNKNOWN_ACTIVITY_TYPE|WALKING|IN_PASSENGER_VEHICLE|CYCLING|RUNNING|FLYING)$/i.test(
                          placeTrim,
                        );
                      const titleTrim = (v.title || '').trim();
                      const snippetTrim = (v.snippet || '').trim();
                      const showSnippet =
                        !isLocationHistory &&
                        Boolean(snippetTrim) &&
                        snippetTrim.toLowerCase() !== titleTrim.toLowerCase() &&
                        !snippetTrim.toLowerCase().startsWith(titleTrim.toLowerCase().slice(0, 60));

                      return (
                        <div
                          key={`${v.item_id}-${v.visited_at ?? idx}-${idx}`}
                          className="flex items-start gap-2.5 px-2.5 py-2 text-[11px] transition hover:bg-white/80"
                        >
                          {v.has_thumbnail && (
                            <button
                              type="button"
                              onClick={() => setInspectItemId(v.item_id)}
                              className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-stone-200 bg-stone-100"
                              title={`Inspect ${v.title}`}
                            >
                              <img
                                src={itemThumbnailUrl(v.item_id)}
                                alt={v.title}
                                className="h-full w-full object-cover"
                              />
                            </button>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.25 text-[10px] font-medium ${contentBadgeClass(
                                  v.content_type,
                                  v.location_kind,
                                )}`}
                              >
                                {primaryBadge}
                              </span>
                              {platformLabel && (
                                <span className="rounded bg-stone-200/80 px-1.5 py-0.25 text-[10px] font-medium text-stone-700">
                                  {platformLabel}
                                </span>
                              )}
                              <span className="font-mono text-[10px] text-stone-500">{whenStr}</span>
                            </div>
                            {!isLocationHistory ? (
                              <button
                                type="button"
                                onClick={() => setInspectItemId(v.item_id)}
                                className="mt-1 block w-full text-left font-medium text-stone-900 hover:text-teal-800 hover:underline line-clamp-2"
                              >
                                {titleTrim || 'Untitled item'}
                              </button>
                            ) : (
                              showVenue && (
                                <div className="mt-1 truncate font-medium text-stone-800">{placeTrim}</div>
                              )
                            )}
                            {!isLocationHistory && showVenue && (
                              <div className="mt-0.5 truncate text-[10px] text-stone-500">
                                📍 {placeTrim}
                              </div>
                            )}
                            {showSnippet && (
                              <p className="mt-0.5 text-[11px] leading-snug text-stone-600 line-clamp-2">
                                {snippetTrim}
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            {!isLocationHistory && (
                              <button
                                type="button"
                                onClick={() => setInspectItemId(v.item_id)}
                                className="rounded border border-stone-200 bg-white px-2 py-0.5 text-[10px] font-medium text-stone-700 hover:border-teal-500 hover:text-teal-800"
                              >
                                View
                              </button>
                            )}
                            {v.date_day && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedDay(v.date_day!);
                                  setRangeMode('day');
                                  setSelectedPin(null);
                                  setSelectedEvent(null);
                                }}
                                className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-800 hover:bg-teal-100"
                                title={`Open ${v.date_day} in Specific Day view`}
                              >
                                Day →
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {selectedPin.point_count > pinVisits.length && (
                      <div className="px-2.5 py-1.5 text-center text-[10px] text-stone-400">
                        Showing latest {pinVisits.length} of {selectedPin.point_count.toLocaleString()} points
                      </div>
                    )}
                  </div>
                ) : (
                  selectedPin.sample_titles.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-[11px] text-stone-600">
                      {selectedPin.sample_titles.map((t) => (
                        <li key={t} className="truncate">• {t}</li>
                      ))}
                    </ul>
                  )
                )}
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      setFilteredDrawer({
                        title: selectedPin.label || selectedPin.city || selectedPin.country || 'Location Items',
                        subtitle: `${selectedPin.item_count.toLocaleString()} items at this location`,
                        filters: {
                          ...macroFilters,
                          country: selectedPin.country || undefined,
                          city: selectedPin.city || undefined,
                        },
                      })
                    }
                    className="rounded-lg bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-800"
                  >
                    Inspect Items
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Detail Event Inspector (In-Place, stays on Map) */}
          {isDetailMode && selectedEvent && (() => {
            const isLocationHistory = selectedEvent.content_type === 'location_history';
            const semBadge = formatSemanticBadge(selectedEvent.metadata?.semantic_type);
            const placeId = typeof selectedEvent.metadata?.place_id === 'string' ? selectedEvent.metadata.place_id : null;
            const probability =
              typeof selectedEvent.metadata?.probability === 'number' ? selectedEvent.metadata.probability : null;
            const utcOffset =
              typeof selectedEvent.metadata?.utc_offset_minutes === 'number'
                ? selectedEvent.metadata.utc_offset_minutes
                : null;
            const googleMapsUrl = placeId
              ? `https://www.google.com/maps/search/?api=1&query=${selectedEvent.latitude},${selectedEvent.longitude}&query_place_id=${encodeURIComponent(placeId)}`
              : `https://www.google.com/maps/search/?api=1&query=${selectedEvent.latitude},${selectedEvent.longitude}`;

            return (
              <div className="absolute bottom-14 left-4 right-4 z-30 max-w-md rounded-2xl border border-stone-200 bg-white/96 p-4 text-xs shadow-xl backdrop-blur-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase text-teal-800">
                        {selectedEvent.location_kind}
                      </span>
                      {semBadge && (
                        <span className="rounded bg-fuchsia-50 px-1.5 py-0.5 text-[10px] font-medium text-fuchsia-800">
                          {semBadge}
                        </span>
                      )}
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                        {formatContentType(selectedEvent.content_type)}
                      </span>
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600">
                        {formatLocationSource(selectedEvent.source)}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-sm font-semibold text-stone-900">
                      {formatPlaceTitle(selectedEvent)}
                    </div>
                    <div className="mt-0.5 text-stone-500">
                      {selectedEvent.date_day}
                      {selectedEvent.visited_at && <> · {formatTimeShort(selectedEvent.visited_at)}</>}
                      {selectedEvent.visited_end_at && <> – {formatTimeShort(selectedEvent.visited_end_at)}</>}
                      {selectedEvent.duration_seconds != null && (
                        <> · <strong>{formatDwellDuration(selectedEvent.duration_seconds)}</strong></>
                      )}
                      {selectedEvent.distance_meters != null && (
                        <> · <strong>{formatDistanceMeters(selectedEvent.distance_meters)}</strong></>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEvent(null);
                      setEventExpanded(false);
                    }}
                    className="rounded px-1.5 py-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-800"
                  >
                    ✕
                  </button>
                </div>

                {selectedEvent.has_thumbnail && (
                  <button
                    type="button"
                    onClick={() => setInspectItemId(selectedEvent.item_id)}
                    className="mt-2.5 block w-full overflow-hidden rounded-xl border border-stone-200 bg-stone-100 text-left"
                    title="Open full photo & EXIF details"
                  >
                    <img
                      src={itemThumbnailUrl(selectedEvent.item_id)}
                      alt={selectedEvent.title}
                      className="max-h-44 w-full object-cover transition hover:opacity-95"
                    />
                  </button>
                )}

                <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-lg bg-stone-50 p-2 font-mono text-[10px] text-stone-600">
                  <div>
                    Coords: {selectedEvent.latitude.toFixed(5)}, {selectedEvent.longitude.toFixed(5)}
                  </div>
                  <div className="truncate text-right">
                    {[selectedEvent.city, selectedEvent.region, selectedEvent.country].filter(Boolean).join(', ') || '—'}
                  </div>
                </div>

                {nearbyMedia.length > 0 && (
                  <div className="mt-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-stone-700">
                      <span className="inline-flex items-center gap-1">
                        <Camera className="h-3 w-3 text-amber-600" />
                        Nearby Media ({nearbyMedia.length})
                      </span>
                      <span className="text-[10px] font-normal text-stone-400">Click to inspect</span>
                    </div>
                    <div className="flex gap-1.5 overflow-x-auto pb-1">
                      {nearbyMedia.map((m) => (
                        <button
                          key={`${m.item_id}-${m.id}`}
                          type="button"
                          onClick={() => setInspectItemId(m.item_id)}
                          className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-stone-200 bg-stone-100"
                          title={`${m.title} (${formatTimeShort(m.visited_at)})`}
                        >
                          {m.has_thumbnail ? (
                            <img
                              src={itemThumbnailUrl(m.item_id)}
                              alt={m.title}
                              className="h-full w-full object-cover transition group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[10px] text-stone-500">
                              {formatContentType(m.content_type)}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {eventExpanded && (
                  <div className="mt-2.5 space-y-2 rounded-xl border border-stone-200 bg-stone-50/70 p-2.5 text-[11px]">
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-stone-600">
                      <div>
                        Confidence:{' '}
                        <strong className="text-stone-800">
                          {probability != null ? `${Math.round(probability * 100)}%` : '—'}
                        </strong>
                      </div>
                      <div>
                        Timezone:{' '}
                        <strong className="font-mono text-stone-800">
                          {utcOffset != null
                            ? `UTC${utcOffset >= 0 ? '+' : ''}${(utcOffset / 60).toFixed(utcOffset % 60 === 0 ? 0 : 1)}`
                            : '—'}
                        </strong>
                      </div>
                      {selectedEvent.activity_type && (
                        <div className="col-span-2">
                          Activity:{' '}
                          <strong className="text-stone-800">{formatActivityLabel(selectedEvent.activity_type)}</strong>
                        </div>
                      )}
                      {placeId && (
                        <div className="col-span-2 truncate font-mono text-[10px] text-stone-500">
                          Place ID: {placeId}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <a
                        href={googleMapsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Open in Google Maps
                      </a>
                      {isLocationHistory && (
                        <button
                          type="button"
                          onClick={() => setInspectItemId(selectedEvent.item_id)}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                        >
                          <FileText className="h-3 w-3" />
                          Source File
                        </button>
                      )}
                      {Object.keys(selectedEvent.metadata || {}).length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowRawMeta((v) => !v)}
                          className="ml-auto text-[11px] font-medium text-teal-700 hover:underline"
                        >
                          {showRawMeta ? 'Hide JSON' : 'Raw JSON'}
                        </button>
                      )}
                    </div>

                    {showRawMeta && Object.keys(selectedEvent.metadata || {}).length > 0 && (
                      <pre className="max-h-28 overflow-auto rounded-lg bg-stone-900 p-2 font-mono text-[10px] text-stone-100">
                        {JSON.stringify(selectedEvent.metadata, null, 2)}
                      </pre>
                    )}
                  </div>
                )}

                <div className="mt-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setEventExpanded((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-medium text-stone-700 hover:bg-stone-100"
                  >
                    {eventExpanded ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5" /> Less Details
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5" /> More Details
                      </>
                    )}
                  </button>

                  {!isLocationHistory && (
                    <button
                      type="button"
                      onClick={() => setInspectItemId(selectedEvent.item_id)}
                      className="rounded-lg bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-800"
                    >
                      Inspect Item
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Collapsible Geotagged Photo Strip */}
        {photoStripItems.length > 0 && (
          <section className="rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <Camera className="h-4 w-4 text-amber-600" />
                <span className="font-semibold text-stone-900">
                  Geotagged Photos ({photoStripItems.length})
                </span>
                <span className="text-stone-500">Click a photo to inspect · click pin icon to fly on map</span>
              </div>
              <button
                type="button"
                onClick={() => setShowPhotoStrip((v) => !v)}
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                {showPhotoStrip ? 'Hide' : 'Show'}
              </button>
            </div>
            {showPhotoStrip && (
              <div className="mt-2.5 flex gap-2.5 overflow-x-auto pb-1">
                {photoStripItems.map((p) => (
                  <div
                    key={p.item_id}
                    className="group relative h-24 w-32 shrink-0 overflow-hidden rounded-xl border border-stone-200 bg-stone-100"
                  >
                    <button
                      type="button"
                      onClick={() => setInspectItemId(p.item_id)}
                      className="block h-full w-full text-left"
                      title={p.title}
                    >
                      <img
                        src={itemThumbnailUrl(p.item_id)}
                        alt={p.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent px-2 py-1 text-[10px] text-white">
                        <div className="truncate font-medium">{p.caption}</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        focusCoords(p.latitude, p.longitude, 13);
                      }}
                      className="absolute top-1.5 right-1.5 rounded-full bg-black/55 p-1 text-white opacity-0 transition hover:bg-teal-700 group-hover:opacity-100"
                      title="Fly to photo location"
                    >
                      <MapPin className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        <p className="text-[11px] text-stone-500">
          Displaying free {activeStyleConfig.label} tiles via MapLibre GL (no API key required). All coordinates, routes, and archive metadata remain 100% local.
        </p>

        {/* Bottom Section: Detail Chronological Table OR Macro Country/City Summary Tables */}
        {isDetailMode ? (
          <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-stone-900">
                Locations &amp; Media ({detailData?.events.length ?? 0})
              </h2>
              <span className="text-xs text-stone-500">Click any row to fly to that point</span>
            </div>
            {(detailData?.events.length ?? 0) === 0 ? (
              <div className="py-8 text-center text-xs text-stone-400">
                No geolocated visits, activities, or media found for this date/time range.
              </div>
            ) : (
              <div className="max-h-[220px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                    <tr>
                      <th className="px-2.5 py-2">Time</th>
                      <th className="px-2.5 py-2">Type</th>
                      <th className="px-2.5 py-2">Place / Item</th>
                      <th className="px-2.5 py-2">Duration / Dist</th>
                      <th className="px-2.5 py-2 text-right">Coords</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {detailData!.events.map((ev) => (
                      <tr
                        key={`${ev.item_id}-${ev.id}`}
                        onClick={() => {
                          setSelectedEvent(ev);
                          setShowRawMeta(false);
                          focusCoords(ev.latitude, ev.longitude, 14.5);
                        }}
                        className="cursor-pointer hover:bg-teal-50/50"
                      >
                        <td className="whitespace-nowrap px-2.5 py-2 font-mono text-stone-600">
                          {rangeMode === 'range' && ev.date_day ? `${ev.date_day.slice(5)} ` : ''}
                          {formatTimeShort(ev.visited_at)}
                        </td>
                        <td className="px-2.5 py-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              ev.content_type === 'photo' || ev.content_type === 'video'
                                ? 'bg-amber-100 text-amber-900'
                                : ev.location_kind === 'activity'
                                  ? 'bg-sky-100 text-sky-900'
                                  : 'bg-fuchsia-100 text-fuchsia-900'
                            }`}
                          >
                            {ev.location_kind === 'activity' && <Navigation className="h-2.5 w-2.5" />}
                            {ev.content_type === 'photo' ? 'Photo' : formatContentType(ev.location_kind)}
                          </span>
                        </td>
                        <td className="max-w-xs truncate px-2.5 py-2 font-medium text-stone-900">
                          {formatPlaceTitle(ev)}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2 font-mono text-stone-500">
                          {[formatDwellDuration(ev.duration_seconds), formatDistanceMeters(ev.distance_meters)]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2 text-right font-mono text-[11px] text-stone-400">
                          {ev.latitude.toFixed(4)}, {ev.longitude.toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : (
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-stone-900">
                  Countries ({mapData?.countries.length ?? 0})
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('analytics')}
                  className="text-xs font-medium text-teal-700 hover:underline"
                >
                  States &amp; Stats →
                </button>
              </div>
              {(mapData?.countries.length ?? 0) === 0 ? (
                <div className="py-6 text-center text-xs text-stone-400">No countries recorded yet.</div>
              ) : (
                <div className="max-h-[210px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                      <tr>
                        <th className="px-2.5 py-2">Country</th>
                        <th className="px-2.5 py-2">Days</th>
                        <th className="px-2.5 py-2">Items</th>
                        <th className="px-2.5 py-2">Years</th>
                        <th className="px-2.5 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {mapData!.countries.map((c) => (
                        <tr key={c.country} className="hover:bg-stone-50/70">
                          <td className="px-2.5 py-2 font-medium text-stone-900">
                            <button
                              type="button"
                              onClick={() => focusCoords(c.latitude, c.longitude, 5)}
                              className="text-left hover:text-teal-700 hover:underline"
                            >
                              {c.country}
                            </button>
                          </td>
                          <td className="px-2.5 py-2 font-mono text-stone-700">
                            {(c.days_count ?? 0).toLocaleString()}
                          </td>
                          <td className="px-2.5 py-2 font-mono text-stone-500">{c.item_count.toLocaleString()}</td>
                          <td className="px-2.5 py-2 font-mono text-stone-500">
                            {c.min_year ? (c.min_year === c.max_year ? c.min_year : `${c.min_year}–${c.max_year}`) : '—'}
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setFilteredDrawer({
                                  title: c.country,
                                  subtitle: `${(c.days_count ?? 0).toLocaleString()} days · ${c.item_count.toLocaleString()} items`,
                                  filters: {
                                    ...macroFilters,
                                    country: c.country,
                                  },
                                })
                              }
                              className="font-medium text-teal-700 hover:underline"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-stone-900">
                  Cities ({mapData?.cities.length ?? 0})
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('analytics')}
                  className="text-xs font-medium text-teal-700 hover:underline"
                >
                  All Places →
                </button>
              </div>
              {(mapData?.cities.length ?? 0) === 0 ? (
                <div className="py-6 text-center text-xs text-stone-400">No cities resolved yet.</div>
              ) : (
                <div className="max-h-[210px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                      <tr>
                        <th className="px-2.5 py-2">City</th>
                        <th className="px-2.5 py-2">Country</th>
                        <th className="px-2.5 py-2">Days</th>
                        <th className="px-2.5 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {mapData!.cities.map((c) => (
                        <tr key={`${c.city}-${c.region}-${c.country}`} className="hover:bg-stone-50/70">
                          <td className="px-2.5 py-2 font-medium text-stone-900">
                            <button
                              type="button"
                              onClick={() => focusCoords(c.latitude, c.longitude, 10)}
                              className="text-left hover:text-teal-700 hover:underline"
                            >
                              {c.city}
                              {c.region ? `, ${c.region}` : ''}
                            </button>
                          </td>
                          <td className="px-2.5 py-2 text-stone-600">{c.country || '—'}</td>
                          <td className="px-2.5 py-2 font-mono text-stone-700">
                            {(c.days_count ?? 0).toLocaleString()}
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setFilteredDrawer({
                                  title: `${c.city}${c.region ? `, ${c.region}` : ''}`,
                                  subtitle: c.country
                                    ? `${c.country} · ${(c.days_count ?? 0).toLocaleString()} days · ${c.item_count} items`
                                    : `${c.item_count} items`,
                                  filters: {
                                    ...macroFilters,
                                    country: c.country || undefined,
                                    city: c.city,
                                  },
                                })
                              }
                              className="font-medium text-teal-700 hover:underline"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      <FilteredItemsDrawer
        request={filteredDrawer}
        canonicalDomains={canonicalDomains}
        onClose={() => setFilteredDrawer(null)}
      />

      {/* In-Place Item Inspector Drawer (never navigates away from Map) */}
      <ItemInspectorDrawer
        itemId={inspectItemId}
        canonicalDomains={canonicalDomains}
        onClose={() => setInspectItemId(null)}
        onSelectItem={(id) => setInspectItemId(id)}
      />
    </div>
  );
}
