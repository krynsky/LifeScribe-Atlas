import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Box, Globe2, Layers, List, MapPin, RotateCcw } from 'lucide-react';
import type {
  GenealogyLivedPlace,
  GenealogyPlace,
  GenealogyPlacesResponse,
} from '../api/client';
import type { FilteredItemsDrawerRequest } from './FilteredItemsDrawer';
import { MAP_STYLES, getSavedMapStyle, saveMapStyle, type MapStyleId } from '../lib/mapLayers';

type EventTypeFilter = 'all' | 'birth' | 'marriage' | 'residence' | 'death';
type EraFilter = 'all' | 'pre1900' | '1900_1950' | 'post1950';

interface FamilyRootsMapProps {
  data?: GenealogyPlacesResponse;
  isLoading: boolean;
  onSelectIndividual: (individualId: string) => void;
  onOpenDrawer: (req: FilteredItemsDrawerRequest) => void;
}

function matchesEra(yr: number | null | undefined, era: EraFilter): boolean {
  if (era === 'all') return true;
  if (yr == null) return false;
  if (era === 'pre1900') return yr < 1900;
  if (era === '1900_1950') return yr >= 1900 && yr <= 1950;
  return yr > 1950;
}

export function FamilyRootsMap({
  data,
  isLoading,
  onSelectIndividual,
  onOpenDrawer,
}: FamilyRootsMapProps) {
  const [mapStyle, setMapStyle] = useState<MapStyleId>(() => getSavedMapStyle());
  const [styleReadyVersion, setStyleReadyVersion] = useState<number>(0);
  const [is3D, setIs3D] = useState<boolean>(false);
  const [showArcs, setShowArcs] = useState<boolean>(true);
  const [showLivedLayer, setShowLivedLayer] = useState<boolean>(false);
  const [showPlacesPanel, setShowPlacesPanel] = useState<boolean>(false);
  const [eventFilter, setEventFilter] = useState<EventTypeFilter>('all');
  const [eraFilter, setEraFilter] = useState<EraFilter>('all');
  const [selectedPlace, setSelectedPlace] = useState<GenealogyPlace | null>(null);
  const [selectedLived, setSelectedLived] = useState<GenealogyLivedPlace | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const placesByLabelRef = useRef<Map<string, GenealogyPlace>>(new Map());
  const livedByLabelRef = useRef<Map<string, GenealogyLivedPlace>>(new Map());
  const appliedStyleIdRef = useRef<MapStyleId>(mapStyle);
  const hasFitBoundsRef = useRef<boolean>(false);

  const activeStyleConfig = useMemo(
    () => MAP_STYLES.find((s) => s.id === mapStyle) || MAP_STYLES[0],
    [mapStyle],
  );

  const allPlaces = data?.places || [];
  const allArcs = data?.migration_arcs || [];
  const livedPlaces = data?.lived_places || [];
  const unmappedPlaces = data?.unmapped_places || [];

  const filteredPlaces = useMemo(() => {
    if (eventFilter === 'all' && eraFilter === 'all') return allPlaces;
    const out: GenealogyPlace[] = [];
    for (const pl of allPlaces) {
      const evs = pl.events.filter((ev) => {
        if (eventFilter !== 'all' && ev.event_type !== eventFilter) return false;
        const yr = ev.year_num ?? (ev.year && /^\d{4}/.test(ev.year) ? Number(ev.year.slice(0, 4)) : null);
        if (!matchesEra(yr, eraFilter)) return false;
        return true;
      });
      if (evs.length > 0) {
        out.push({ ...pl, event_count: evs.length, events: evs });
      }
    }
    return out;
  }, [allPlaces, eventFilter, eraFilter]);

  const filteredArcs = useMemo(() => {
    if (eraFilter === 'all') return allArcs;
    return allArcs.filter((a) => matchesEra(a.max_year ?? a.min_year, eraFilter));
  }, [allArcs, eraFilter]);

  const fitAllPlaces = (map: maplibregl.Map, list: Array<{ lat: number; lon: number }>) => {
    if (!list.length) return;
    if (list.length === 1) {
      map.easeTo({ center: [list[0].lon, list[0].lat], zoom: 6, duration: 500 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const pl of list) {
      bounds.extend([pl.lon, pl.lat]);
    }
    map.fitBounds(bounds, { padding: 60, maxZoom: 7, duration: 500 });
  };

  // Initialize MapLibre instance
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

    map.on('style.load', () => setStyleReadyVersion((v) => v + 1));
    map.on('load', () => setStyleReadyVersion((v) => v + 1));

    map.on('mousemove', (e) => {
      const hoverLayers = ['ls-family-roots-pins', 'ls-family-lived-pins', 'ls-family-roots-arcs'].filter((id) =>
        Boolean(map.getLayer(id)),
      );
      if (!hoverLayers.length) {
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
      const layerId = f.layer.id;
      if (layerId === 'ls-family-roots-pins') {
        const lbl = String(f.properties?.label ?? '');
        const count = Number(f.properties?.event_count ?? 0);
        popup
          .setLngLat(e.lngLat)
          .setHTML(
            `<div style="font-size:12px"><strong>${lbl}</strong><br/><span style="color:#b45309">${count} ancestral ${count === 1 ? 'event' : 'events'}</span></div>`,
          )
          .addTo(map);
      } else if (layerId === 'ls-family-lived-pins') {
        const lbl = String(f.properties?.label ?? '');
        const count = Number(f.properties?.item_count ?? 0);
        popup
          .setLngLat(e.lngLat)
          .setHTML(
            `<div style="font-size:12px"><strong>${lbl}</strong><br/><span style="color:#4054b2">${count.toLocaleString()} family archive ${count === 1 ? 'item' : 'items'}</span></div>`,
          )
          .addTo(map);
      } else if (layerId === 'ls-family-roots-arcs') {
        const from = String(f.properties?.from ?? '');
        const to = String(f.properties?.to ?? '');
        const count = Number(f.properties?.count ?? 0);
        const people = String(f.properties?.people ?? '');
        popup
          .setLngLat(e.lngLat)
          .setHTML(
            `<div style="font-size:12px"><strong>${from} &rarr; ${to}</strong><br/><span style="color:#b45309">${count} generational ${count === 1 ? 'move' : 'moves'}</span>${people ? `<br/><span style="color:#4b5574;font-size:11px">${people}</span>` : ''}</div>`,
          )
          .addTo(map);
      }
    });

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(mapContainerRef.current);

    return () => {
      ro.disconnect();
      mapRef.current = null;
      popupRef.current = null;
      hasFitBoundsRef.current = false;
      try {
        popup.remove();
      } catch {
        // ignore
      }
      try {
        map.remove();
      } catch {
        // ignore
      }
    };
  }, [allPlaces.length > 0 || livedPlaces.length > 0]);

  // Switch basemap style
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

  // Render Family Roots pins, arcs, and optional Lived Family Archive layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleReadyVersion === 0 || !map.isStyleLoaded()) return;

    const removeFamilyLayers = () => {
      if (mapRef.current !== map) return;
      try {
        if (!map.getStyle()) return;
        for (const lid of ['ls-family-roots-pins', 'ls-family-lived-pins', 'ls-family-roots-arcs']) {
          if (map.getLayer(lid)) map.removeLayer(lid);
        }
        for (const sid of ['ls-family-roots-pins-src', 'ls-family-lived-pins-src', 'ls-family-roots-arcs-src']) {
          if (map.getSource(sid)) map.removeSource(sid);
        }
      } catch {
        // ignore
      }
    };

    removeFamilyLayers();
    placesByLabelRef.current.clear();
    for (const pl of filteredPlaces) placesByLabelRef.current.set(pl.label, pl);
    livedByLabelRef.current.clear();
    for (const lp of livedPlaces) livedByLabelRef.current.set(lp.label, lp);

    if (showArcs && filteredArcs.length > 0) {
      map.addSource('ls-family-roots-arcs-src', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: filteredArcs.map((a) => ({
            type: 'Feature',
            properties: {
              from: a.from_label,
              to: a.to_label,
              count: a.count,
              people: (a.people || []).join(', '),
            },
            geometry: {
              type: 'LineString',
              coordinates: [
                [a.from_lon, a.from_lat],
                [a.to_lon, a.to_lat],
              ],
            },
          })),
        },
      });
      map.addLayer({
        id: 'ls-family-roots-arcs',
        type: 'line',
        source: 'ls-family-roots-arcs-src',
        paint: {
          'line-color': '#d97706',
          'line-width': 2.2,
          'line-opacity': 0.65,
          'line-dasharray': [3, 2],
        },
      });
    }

    if (showLivedLayer && livedPlaces.length > 0) {
      map.addSource('ls-family-lived-pins-src', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: livedPlaces.map((lp) => ({
            type: 'Feature',
            properties: {
              label: lp.label,
              item_count: lp.item_count,
              radius: Math.min(13, 5 + Math.sqrt(lp.item_count) * 1.3),
            },
            geometry: { type: 'Point', coordinates: [lp.lon, lp.lat] },
          })),
        },
      });
      map.addLayer({
        id: 'ls-family-lived-pins',
        type: 'circle',
        source: 'ls-family-lived-pins-src',
        paint: {
          'circle-radius': ['get', 'radius'],
          'circle-color': '#4054b2',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
          'circle-opacity': 0.85,
        },
      });
    }

    if (filteredPlaces.length > 0) {
      map.addSource('ls-family-roots-pins-src', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: filteredPlaces.map((pl) => ({
            type: 'Feature',
            properties: {
              label: pl.label,
              event_count: pl.event_count,
              radius: Math.min(14, 6 + Math.sqrt(pl.event_count) * 1.8),
            },
            geometry: { type: 'Point', coordinates: [pl.lon, pl.lat] },
          })),
        },
      });
      map.addLayer({
        id: 'ls-family-roots-pins',
        type: 'circle',
        source: 'ls-family-roots-pins-src',
        paint: {
          'circle-radius': ['get', 'radius'],
          'circle-color': '#d97706',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
          'circle-opacity': 0.92,
        },
      });
    }

    if (!hasFitBoundsRef.current && (filteredPlaces.length > 0 || livedPlaces.length > 0)) {
      hasFitBoundsRef.current = true;
      fitAllPlaces(map, filteredPlaces.length > 0 ? filteredPlaces : livedPlaces);
    }

    const onFamilyClick = (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      const lbl = String(f?.properties?.label ?? '');
      const hit = placesByLabelRef.current.get(lbl);
      if (hit) {
        setSelectedLived(null);
        setSelectedPlace(hit);
      }
    };
    const onLivedClick = (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      const lbl = String(f?.properties?.label ?? '');
      const hit = livedByLabelRef.current.get(lbl);
      if (hit) {
        setSelectedPlace(null);
        setSelectedLived(hit);
      }
    };

    if (map.getLayer('ls-family-roots-pins')) map.on('click', 'ls-family-roots-pins', onFamilyClick);
    if (map.getLayer('ls-family-lived-pins')) map.on('click', 'ls-family-lived-pins', onLivedClick);

    return () => {
      if (mapRef.current !== map) return;
      try {
        map.off('click', 'ls-family-roots-pins', onFamilyClick);
        map.off('click', 'ls-family-lived-pins', onLivedClick);
      } catch {
        // ignore
      }
      removeFamilyLayers();
    };
  }, [filteredPlaces, filteredArcs, livedPlaces, showArcs, showLivedLayer, styleReadyVersion]);

  const handleStyleChange = (next: MapStyleId) => {
    setMapStyle(next);
    saveMapStyle(next);
  };

  const flyToPlace = (pl: GenealogyPlace) => {
    setSelectedLived(null);
    setSelectedPlace(pl);
    mapRef.current?.easeTo({ center: [pl.lon, pl.lat], zoom: 7, duration: 550 });
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
        Loading family roots map…
      </div>
    );
  }

  if (allPlaces.length === 0 && livedPlaces.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center">
        <Globe2 className="mx-auto h-8 w-8 text-stone-400" />
        <p className="mt-2 text-sm font-semibold text-stone-800">No Family Roots places recorded yet</p>
        <p className="mt-1 text-xs text-stone-500">
          Import a GEDCOM (.ged) family tree with birth, marriage, or residence locations to map your ancestral roots.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact Map Controls & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-xs shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-semibold text-stone-800">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            {filteredPlaces.length} ancestral {filteredPlaces.length === 1 ? 'place' : 'places'}
          </span>
          {filteredArcs.length > 0 && (
            <span className="text-stone-500">
              {filteredArcs.length} migration {filteredArcs.length === 1 ? 'path' : 'paths'}
            </span>
          )}
          <select
            value={eventFilter}
            onChange={(e) => setEventFilter(e.target.value as EventTypeFilter)}
            className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-xs font-medium text-stone-700"
            aria-label="Filter by event type"
          >
            <option value="all">All Events</option>
            <option value="birth">Births</option>
            <option value="marriage">Marriages</option>
            <option value="residence">Residences</option>
            <option value="death">Passings</option>
          </select>
          <select
            value={eraFilter}
            onChange={(e) => setEraFilter(e.target.value as EraFilter)}
            className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-xs font-medium text-stone-700"
            aria-label="Filter by era"
          >
            <option value="all">All Eras</option>
            <option value="pre1900">Pre-1900</option>
            <option value="1900_1950">1900–1950</option>
            <option value="post1950">1950–Present</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {livedPlaces.length > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/70 px-2.5 py-1 text-teal-900 hover:bg-teal-100/70">
              <input
                type="checkbox"
                checked={showLivedLayer}
                onChange={(e) => setShowLivedLayer(e.target.checked)}
                className="accent-teal-700"
              />
              <span className="h-2 w-2 rounded-full bg-teal-700" />
              Lived Archive ({livedPlaces.length})
            </label>
          )}

          {allArcs.length > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-stone-700 hover:bg-stone-100">
              <input
                type="checkbox"
                checked={showArcs}
                onChange={(e) => setShowArcs(e.target.checked)}
                className="accent-amber-600"
              />
              Arcs
            </label>
          )}

          <button
            type="button"
            onClick={() => setShowPlacesPanel((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-medium transition ${
              showPlacesPanel
                ? 'border-teal-600 bg-teal-50 text-teal-800'
                : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
            }`}
          >
            <List className="h-3.5 w-3.5" />
            Places
          </button>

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
            onClick={() =>
              mapRef.current &&
              fitAllPlaces(mapRef.current, [
                ...filteredPlaces,
                ...(showLivedLayer ? livedPlaces : []),
              ])
            }
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100"
            title="Reset map view to fit all places"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Fit All
          </button>

          <div className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50/70 px-2 py-1">
            <Layers className="h-3.5 w-3.5 text-teal-700" />
            <select
              value={mapStyle}
              onChange={(e) => handleStyleChange(e.target.value as MapStyleId)}
              className="bg-transparent text-xs font-medium text-stone-700 focus:outline-none"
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

      {/* Interactive Map Canvas + Optional Ranked Places Sidebar */}
      <div className={`grid gap-4 ${showPlacesPanel ? 'lg:grid-cols-12' : ''}`}>
        <div
          className={`overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs ${
            showPlacesPanel ? 'lg:col-span-8' : ''
          }`}
        >
          <div ref={mapContainerRef} className="h-[560px] w-full" />
        </div>

        {showPlacesPanel && (
          <div className="flex max-h-[560px] flex-col rounded-2xl border border-stone-200 bg-white shadow-xs lg:col-span-4">
            <div className="border-b border-stone-100 px-4 py-3">
              <div className="text-xs font-bold text-stone-900">
                Ancestral Places ({filteredPlaces.length})
              </div>
              <div className="text-[11px] text-stone-500">Click any place to fly there</div>
            </div>
            <div className="flex-1 divide-y divide-stone-100 overflow-y-auto">
              {filteredPlaces.map((pl) => (
                <button
                  key={pl.label}
                  type="button"
                  onClick={() => flyToPlace(pl)}
                  className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs transition hover:bg-stone-50 ${
                    selectedPlace?.label === pl.label ? 'bg-amber-50/60' : ''
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2 font-medium text-stone-800">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span className="truncate">{pl.label}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                    {pl.event_count}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Selected Ancestral Place Card */}
      {selectedPlace && (
        <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                <h3 className="text-sm font-bold text-stone-900">{selectedPlace.label}</h3>
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                  {selectedPlace.event_count} ancestral {selectedPlace.event_count === 1 ? 'event' : 'events'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selectedPlace.events.map((ev, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onSelectIndividual(ev.individual_id)}
                    className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] text-stone-700 hover:border-teal-400 hover:bg-teal-50"
                  >
                    <strong>{ev.person_name}</strong> ({ev.event_type}
                    {ev.year ? ` ${ev.year}` : ''})
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedPlace(null)}
              className="text-xs text-stone-400 hover:text-stone-700"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Selected Lived Family Archive Place Card */}
      {selectedLived && (
        <div className="rounded-2xl border border-teal-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-teal-700" />
              <h3 className="text-sm font-bold text-stone-900">{selectedLived.label}</h3>
              <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-800">
                {selectedLived.item_count.toLocaleString()} family archive {selectedLived.item_count === 1 ? 'item' : 'items'}
              </span>
              {selectedLived.min_year && (
                <span className="font-mono text-[11px] text-stone-500">
                  {selectedLived.min_year}
                  {selectedLived.max_year && selectedLived.max_year !== selectedLived.min_year
                    ? `–${selectedLived.max_year}`
                    : ''}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  onOpenDrawer({
                    title: selectedLived.label,
                    subtitle: 'Geotagged archive items from this location',
                    filters: {
                      ...(selectedLived.country ? { country: selectedLived.country } : {}),
                      ...(selectedLived.city ? { city: selectedLived.city } : {}),
                    },
                  })
                }
                className="rounded-lg bg-teal-700 px-3 py-1 text-xs font-medium text-white hover:bg-teal-800"
              >
                Browse Archive Items
              </button>
              <button
                type="button"
                onClick={() => setSelectedLived(null)}
                className="text-xs text-stone-400 hover:text-stone-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unmapped GEDCOM Places Notice (if any) */}
      {unmappedPlaces.length > 0 && (
        <div className="rounded-xl border border-stone-200 bg-stone-50 px-4 py-2.5 text-[11px] text-stone-600">
          <strong className="text-stone-800">Unmapped GEDCOM places ({unmappedPlaces.length}):</strong>{' '}
          {unmappedPlaces.map((u) => `${u.raw_place} (${u.count})`).join(' · ')}
        </div>
      )}
    </div>
  );
}
