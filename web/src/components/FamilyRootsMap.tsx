import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Box, Globe2, Layers, RotateCcw } from 'lucide-react';
import type { GenealogyPlace, GenealogyPlacesResponse } from '../api/client';
import { MAP_STYLES, getSavedMapStyle, saveMapStyle, type MapStyleId } from '../lib/mapLayers';

interface FamilyRootsMapProps {
  data?: GenealogyPlacesResponse;
  isLoading: boolean;
  onSelectIndividual: (individualId: string) => void;
}

export function FamilyRootsMap({ data, isLoading, onSelectIndividual }: FamilyRootsMapProps) {
  const [mapStyle, setMapStyle] = useState<MapStyleId>(() => getSavedMapStyle());
  const [styleReadyVersion, setStyleReadyVersion] = useState<number>(0);
  const [is3D, setIs3D] = useState<boolean>(false);
  const [showArcs, setShowArcs] = useState<boolean>(true);
  const [selectedPlace, setSelectedPlace] = useState<GenealogyPlace | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const placesByLabelRef = useRef<Map<string, GenealogyPlace>>(new Map());
  const appliedStyleIdRef = useRef<MapStyleId>(mapStyle);
  const hasFitBoundsRef = useRef<boolean>(false);

  const activeStyleConfig = useMemo(
    () => MAP_STYLES.find((s) => s.id === mapStyle) || MAP_STYLES[0],
    [mapStyle],
  );

  const places = data?.places || [];
  const migrationArcs = data?.migration_arcs || [];

  const fitAllPlaces = (map: maplibregl.Map, list: GenealogyPlace[]) => {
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

    map.on('style.load', () => {
      setStyleReadyVersion((v) => v + 1);
    });
    map.on('load', () => {
      setStyleReadyVersion((v) => v + 1);
    });

    map.on('mousemove', (e) => {
      if (!map.getLayer('ls-family-roots-pins')) {
        map.getCanvas().style.cursor = '';
        popup.remove();
        return;
      }
      const features = map.queryRenderedFeatures(e.point, { layers: ['ls-family-roots-pins'] });
      if (!features.length) {
        map.getCanvas().style.cursor = '';
        popup.remove();
        return;
      }
      map.getCanvas().style.cursor = 'pointer';
      const f = features[0];
      const lbl = String(f.properties?.label ?? '');
      const count = Number(f.properties?.event_count ?? 0);
      if (lbl) {
        popup
          .setLngLat(e.lngLat)
          .setHTML(
            `<div style="font-size:12px"><strong>${lbl}</strong><br/><span style="color:#b45309">${count} family ${count === 1 ? 'event' : 'events'}</span></div>`,
          )
          .addTo(map);
      }
    });

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(mapContainerRef.current);

    return () => {
      ro.disconnect();
      mapRef.current = null;
      popupRef.current = null;
      hasFitBoundsRef.current = false;
      try {
        popup.remove();
      } catch {
        // ignore if already detached
      }
      try {
        map.remove();
      } catch {
        // ignore if already removed
      }
    };
  }, [places.length > 0]);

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

  // Render Family Roots pins & migration arcs
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleReadyVersion === 0 || !map.isStyleLoaded()) return;

    const removeFamilyLayers = () => {
      if (mapRef.current !== map) return;
      try {
        if (!map.getStyle()) return;
        for (const lid of ['ls-family-roots-pins', 'ls-family-roots-arcs']) {
          if (map.getLayer(lid)) map.removeLayer(lid);
        }
        for (const sid of ['ls-family-roots-pins-src', 'ls-family-roots-arcs-src']) {
          if (map.getSource(sid)) map.removeSource(sid);
        }
      } catch {
        // Map may already be destroyed or switching styles during unmount
      }
    };

    removeFamilyLayers();
    if (!places.length) {
      setSelectedPlace(null);
      return;
    }

    placesByLabelRef.current.clear();
    for (const pl of places) {
      placesByLabelRef.current.set(pl.label, pl);
    }

    if (showArcs && migrationArcs.length > 0) {
      map.addSource('ls-family-roots-arcs-src', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: migrationArcs.map((a) => ({
            type: 'Feature',
            properties: { from: a.from_label, to: a.to_label, count: a.count },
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
          'line-width': 2,
          'line-opacity': 0.65,
          'line-dasharray': [3, 2],
        },
      });
    }

    map.addSource('ls-family-roots-pins-src', {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: places.map((pl) => ({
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
        'circle-opacity': 0.9,
      },
    });

    if (!hasFitBoundsRef.current) {
      hasFitBoundsRef.current = true;
      fitAllPlaces(map, places);
    }

    const onFamilyClick = (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      const lbl = String(f?.properties?.label ?? '');
      const hit = placesByLabelRef.current.get(lbl);
      if (hit) {
        setSelectedPlace(hit);
      }
    };
    map.on('click', 'ls-family-roots-pins', onFamilyClick);
    return () => {
      if (mapRef.current !== map) return;
      try {
        map.off('click', 'ls-family-roots-pins', onFamilyClick);
      } catch {
        // ignore if map already removed
      }
      removeFamilyLayers();
    };
  }, [places, migrationArcs, showArcs, styleReadyVersion]);

  const handleStyleChange = (next: MapStyleId) => {
    setMapStyle(next);
    saveMapStyle(next);
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-sm text-stone-500">
        Loading family roots map…
      </div>
    );
  }

  if (places.length === 0) {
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
      {/* Compact Map Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-xs shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-semibold text-stone-800">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            {places.length} ancestral {places.length === 1 ? 'place' : 'places'}
          </span>
          {migrationArcs.length > 0 && (
            <span className="text-stone-500">
              {migrationArcs.length} migration {migrationArcs.length === 1 ? 'path' : 'paths'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {migrationArcs.length > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-stone-700 hover:bg-stone-100">
              <input
                type="checkbox"
                checked={showArcs}
                onChange={(e) => setShowArcs(e.target.checked)}
                className="accent-amber-600"
              />
              Migration Arcs
            </label>
          )}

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
            onClick={() => mapRef.current && fitAllPlaces(mapRef.current, places)}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100"
            title="Reset map view to fit all ancestral places"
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

      {/* Interactive Map Canvas */}
      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs">
        <div ref={mapContainerRef} className="h-[560px] w-full" />
      </div>

      {/* Selected Family Roots Place Card */}
      {selectedPlace && (
        <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                <h3 className="text-sm font-bold text-stone-900">{selectedPlace.label}</h3>
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                  {selectedPlace.event_count} family {selectedPlace.event_count === 1 ? 'event' : 'events'}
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
    </div>
  );
}
