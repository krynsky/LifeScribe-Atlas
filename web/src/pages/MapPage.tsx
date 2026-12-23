import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Box,
  CalendarRange,
  Camera,
  ChevronDown,
  ChevronUp,
  Crop,
  ExternalLink,
  FileText,
  Globe2,
  Layers,
  MapPin,
  Navigation,
  RotateCcw,
} from 'lucide-react';
import {
  api,
  buildExplorerUrl,
  type AnalyticsFilterParams,
  type MapDetailEvent,
  type MapPin as MapPinData,
} from '../api/client';
import { AnalyticsFilterBar } from '../components/AnalyticsFilterBar';
import { CalendarDatePicker } from '../components/CalendarDatePicker';
import { FilteredItemsDrawer, type FilteredItemsDrawerRequest } from '../components/FilteredItemsDrawer';
import { ItemInspectorDrawer } from '../components/ItemInspectorDrawer';
import { formatContentType, formatSourcePlatform } from '../lib/labels';
import {
  MAP_STYLES,
  escapeTooltipHtml,
  formatActivityLabel,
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
  saveMapStyle,
  shiftIsoDate,
  timeGradientColor,
  type MapStyleId,
} from '../lib/mapLayers';

type RangeMode = 'all' | 'day' | 'range';

const OVERLAY_LAYER_IDS = [
  'ls-macro-heat',
  'ls-macro-pins',
  'ls-detail-heat',
  'ls-detail-activities',
  'ls-detail-routes',
  'ls-detail-route-labels',
  'ls-detail-points',
];

const OVERLAY_SOURCE_IDS = [
  'ls-macro-src',
  'ls-detail-points-src',
  'ls-detail-routes-src',
  'ls-detail-activities-src',
];

function clearOverlayLayers(map: maplibregl.Map): void {
  for (const id of OVERLAY_LAYER_IDS) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  for (const id of OVERLAY_SOURCE_IDS) {
    if (map.getSource(id)) map.removeSource(id);
  }
}

export function MapPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialDate = searchParams.get('date') || '';
  const initialFrom = searchParams.get('date_from') || '';
  const initialTo = searchParams.get('date_to') || '';

  const [filters, setFilters] = useState<AnalyticsFilterParams>({});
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
  const [selectedPin, setSelectedPin] = useState<MapPinData | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<MapDetailEvent | null>(null);
  const [eventExpanded, setEventExpanded] = useState<boolean>(false);
  const [showRawMeta, setShowRawMeta] = useState<boolean>(false);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [filteredDrawer, setFilteredDrawer] = useState<FilteredItemsDrawerRequest | null>(null);

  const { data: facets } = useQuery({
    queryKey: ['items-facets'],
    queryFn: api.getFacets,
  });
  const canonicalDomains = facets?.canonical_domains || [];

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
  }, [rangeMode, selectedDay, dateFrom, mapData?.date_bounds?.max_date, detailData?.date_from]);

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
      const clickableLayers = ['ls-detail-points', 'ls-detail-activities', 'ls-macro-pins'].filter((id) =>
        map.getLayer(id),
      );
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
      const hoverLayers = ['ls-detail-points', 'ls-detail-activities', 'ls-macro-pins'].filter((id) =>
        map.getLayer(id),
      );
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
      pinsByIdRef.current = new Map(pins.map((p) => [p.id, p]));
      if (pins.length === 0) return;

      const features: GeoJSON.Feature<GeoJSON.Point>[] = pins.map((pin) => {
        const when = formatPinDateRange(pin.first_visited_at, pin.last_visited_at);
        const topItem = (pin.visits || []).find((v) => v.content_type !== 'location_history' && v.title);
        const topPreviewRaw = topItem
          ? `${topItem.source_platform && topItem.source_platform !== 'local_file' ? `${formatSourcePlatform(topItem.source_platform)}: ` : ''}${topItem.title}`
          : '';
        const topPreview =
          topPreviewRaw.length > 72 ? `${topPreviewRaw.slice(0, 71).trimEnd()}…` : topPreviewRaw;
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [pin.longitude, pin.latitude] },
          properties: {
            pin_id: pin.id,
            point_count: pin.point_count,
            radius: Math.min(20, Math.max(6, 5 + Math.log2(pin.point_count + 1) * 3.0)),
            tooltip_html: `<div style="font-size:12px;max-width:260px"><strong>${escapeTooltipHtml(pin.label)}</strong>${when ? `<br/><span style="color:#475569">${escapeTooltipHtml(when)}</span>` : ''}${topPreview ? `<div style="margin-top:3px;color:#0f172a;font-size:11px;line-height:1.3">${escapeTooltipHtml(topPreview)}</div>` : ''}<div style="margin-top:2px;color:#64748b;font-size:11px">${pin.item_count} ${pin.item_count === 1 ? 'item' : 'items'} · ${pin.point_count} ${pin.point_count === 1 ? 'pt' : 'pts'}</div></div>`,
          },
        };
      });

      map.addSource('ls-macro-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features },
      });

      if (showHeatmap) {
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
              0, 'rgba(20, 184, 166, 0)',
              0.3, 'rgba(56, 189, 248, 0.35)',
              0.65, 'rgba(217, 70, 239, 0.55)',
              1, 'rgba(245, 158, 11, 0.8)',
            ],
          },
        });
      }

      map.addLayer({
        id: 'ls-macro-pins',
        type: 'circle',
        source: 'ls-macro-src',
        paint: {
          'circle-radius': ['get', 'radius'],
          'circle-color': '#14b8a6',
          'circle-opacity': 0.82,
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });

      if (!bbox) {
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

    // 1. Build route line features (from track_points if available, else chronological stops/photos)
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

    // 2. Build activity leg features & point features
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
          activityFeatures.push({
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [ev.longitude, ev.latitude],
                [ev.end_longitude, ev.end_latitude],
              ],
            },
            properties: {
              event_key: evKey,
              duration_label: durStr,
              tooltip_html: `<div style="font-size:12px"><strong>${formatActivityLabel(ev.activity_type)}</strong>${distStr ? ` · ${distStr}` : ''}${durStr ? ` · ${durStr}` : ''}<br/>${formatTimeShort(ev.visited_at)}${ev.visited_end_at ? ` – ${formatTimeShort(ev.visited_end_at)}` : ''}</div>`,
            },
          });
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
          tooltip_html: `<div style="font-size:12px"><strong>${isMedia ? '📷 ' : ''}${label}</strong><br/>${timeRange}${dur ? ` · ${dur}` : ''}</div>`,
        },
      });
    });

    // Attach GeoJSON sources & layers in visual stacking order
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

    // Soft glow/heatmap underneath points (Timelinize-style spatial density glow)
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

    // Activity dashed legs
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
          'line-opacity': 0.8,
        },
      });
    }

    // Chronological route lines + inline duration labels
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

    // Crisp event points on top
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
  }, [isDetailMode, mapData?.pins, detailData, showTracks, showHeatmap, bbox, styleReadyVersion]);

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

  const focusCoords = (lat: number | null, lon: number | null, zoom = 13) => {
    if (lat != null && lon != null && mapRef.current) {
      mapRef.current.flyTo({ center: [lon, lat], zoom, duration: 500 });
    }
  };

  const isLoading = isDetailMode ? isDetailLoading : isMacroLoading;

  // Find photos/videos from the same day/range taken near or during the currently selected location stop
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

  return (
    <div className="flex min-h-[calc(100vh-3rem)] flex-col gap-3">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-stone-900">Travel & Geographic Map</h1>
          <p className="mt-1 text-sm text-stone-600">
            Unified WebGL vector map across photo/video GPS, Google Location History, KML tracks, and manual places.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!isDetailMode ? (
            <>
              <span className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-medium text-stone-700">
                <Globe2 className="mr-1.5 inline h-3.5 w-3.5 text-teal-700" />
                <strong>{mapData?.countries_count ?? 0}</strong> countries · <strong>{mapData?.cities_count ?? 0}</strong> cities
              </span>
              <span className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-medium text-stone-700">
                <MapPin className="mr-1.5 inline h-3.5 w-3.5 text-sky-600" />
                <strong>{(mapData?.total_points ?? 0).toLocaleString()}</strong> points ({mapData?.geotagged_items ?? 0} items)
              </span>
            </>
          ) : (
            <>
              <span className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-medium text-stone-700">
                <MapPin className="mr-1.5 inline h-3.5 w-3.5 text-fuchsia-600" />
                <strong>{detailData?.summary.visits ?? 0}</strong> visits ·{' '}
                <strong>{detailData?.summary.activities ?? 0}</strong> activities
              </span>
              <span className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-medium text-stone-700">
                <Camera className="mr-1.5 inline h-3.5 w-3.5 text-amber-600" />
                <strong>{detailData?.summary.media_points ?? 0}</strong> media ·{' '}
                <strong>{(detailData?.summary.track_points ?? 0).toLocaleString()}</strong> track pts
              </span>
            </>
          )}
        </div>
      </div>

      {/* Metadata Filters */}
      <AnalyticsFilterBar filters={filters} onChange={setFilters} hideYearInputs geotaggedOnly />

      {/* Date/Time Range & Map Style Controls */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-2xs">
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

        {/* Map Controls (right-aligned) */}
        <div className="ml-auto flex flex-wrap items-center gap-2">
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
        <div className="relative z-10 flex flex-wrap items-center gap-4 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-2xs">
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

      {/* Map Canvas + Overlays */}
      <div className="relative flex flex-1 flex-col overflow-hidden rounded-2xl border border-stone-200 bg-slate-900 shadow-xs">
        <div ref={mapContainerRef} className="min-h-[560px] w-full flex-1" />

        {isLoading && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-slate-950/35 text-xs font-medium text-white">
            Loading map data...
          </div>
        )}

        {/* Detail Mode Timestamp Gradient Legend */}
        {isDetailMode && detailData?.summary.earliest_at && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full border border-stone-200/90 bg-white/95 px-4 py-1.5 text-[11px] text-stone-800 shadow-md backdrop-blur-xs">
            <span className="font-mono">{formatTimeShort(detailData.summary.earliest_at)}</span>
            <span
              className="h-2 w-28 rounded-full sm:w-40"
              style={{ background: 'linear-gradient(90deg, #f59e0b 0%, #d946ef 50%, #3b82f6 100%)' }}
            />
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
                    {selectedPin.item_count} {selectedPin.item_count === 1 ? 'item' : 'items'} · {selectedPin.point_count} {selectedPin.point_count === 1 ? 'point' : 'points'}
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
                              src={`/api/items/${v.item_id}/thumbnail`}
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
                    src={`/api/items/${selectedEvent.item_id}/thumbnail`}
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

              {/* Nearby Photos & Videos taken at/near this stop */}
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
                            src={`/api/items/${m.item_id}/thumbnail`}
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

              {/* Expanded In-Place Stop Details */}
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

      <p className="text-[11px] text-stone-500">
        Displaying free {activeStyleConfig.label} tiles via MapLibre GL (no API key required). All coordinates, routes, and archive metadata remain 100% local.
      </p>

      {/* Bottom Section: Detail Chronological Table OR Macro Country/City Summary Tables */}
      {isDetailMode ? (
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900">
              Locations & Media ({detailData?.events.length ?? 0})
            </h2>
            <span className="text-xs text-stone-500">Click any row to fly to that point</span>
          </div>
          {(detailData?.events.length ?? 0) === 0 ? (
            <div className="py-8 text-center text-xs text-stone-400">
              No geolocated visits, activities, or media found for this date/time range.
            </div>
          ) : (
            <div className="max-h-[208px] overflow-y-auto">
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
                          {ev.content_type === 'photo' ? 'photo' : ev.location_kind}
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
            <h2 className="mb-3 text-sm font-semibold text-stone-900">
              Countries ({mapData?.countries.length ?? 0})
            </h2>
            {(mapData?.countries.length ?? 0) === 0 ? (
              <div className="py-6 text-center text-xs text-stone-400">No countries recorded yet.</div>
            ) : (
              <div className="max-h-[198px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                    <tr>
                      <th className="px-2.5 py-2">Country</th>
                      <th className="px-2.5 py-2">Items</th>
                      <th className="px-2.5 py-2">Years</th>
                      <th className="px-2.5 py-2 text-right">Explorer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {mapData!.countries.map((c) => (
                      <tr key={c.country} className="hover:bg-stone-50/70">
                        <td className="px-2.5 py-2 font-medium text-stone-900">{c.country}</td>
                        <td className="px-2.5 py-2 font-mono text-stone-600">{c.item_count}</td>
                        <td className="px-2.5 py-2 font-mono text-stone-500">
                          {c.min_year ? (c.min_year === c.max_year ? c.min_year : `${c.min_year}–${c.max_year}`) : '—'}
                        </td>
                        <td className="px-2.5 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => navigate(buildExplorerUrl({ ...macroFilters, country: c.country }))}
                            className="font-medium text-teal-700 hover:underline"
                          >
                            Filter →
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
            <h2 className="mb-3 text-sm font-semibold text-stone-900">
              Cities ({mapData?.cities.length ?? 0})
            </h2>
            {(mapData?.cities.length ?? 0) === 0 ? (
              <div className="py-6 text-center text-xs text-stone-400">No cities resolved yet.</div>
            ) : (
              <div className="max-h-[198px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-stone-50 text-[11px] uppercase text-stone-500">
                    <tr>
                      <th className="px-2.5 py-2">City</th>
                      <th className="px-2.5 py-2">Country</th>
                      <th className="px-2.5 py-2">Items</th>
                      <th className="px-2.5 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {mapData!.cities.map((c) => (
                      <tr key={`${c.city}-${c.country}`} className="hover:bg-stone-50/70">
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
                        <td className="px-2.5 py-2 font-mono text-stone-600">{c.item_count}</td>
                        <td className="px-2.5 py-2 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setFilteredDrawer({
                                title: `${c.city}${c.region ? `, ${c.region}` : ''}`,
                                subtitle: c.country ? `${c.country} · ${c.item_count} items` : `${c.item_count} items`,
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
