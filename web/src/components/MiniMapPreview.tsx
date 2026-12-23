import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MAP_STYLES, getSavedMapStyle } from '../lib/mapLayers';

interface Props {
  latitude: number;
  longitude: number;
  endLatitude?: number | null;
  endLongitude?: number | null;
  label?: string;
  heightClass?: string;
}

/** Compact interactive MapLibre GL mini-map for Timeline cards. */
export function MiniMapPreview({
  latitude,
  longitude,
  endLatitude,
  endLongitude,
  heightClass = 'h-44',
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const savedId = getSavedMapStyle();
    const styleCfg = MAP_STYLES.find((s) => s.id === savedId) || MAP_STYLES[0];
    const hasEnd = endLatitude != null && endLongitude != null;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleCfg.style,
      center: [longitude, latitude],
      zoom: 13,
      attributionControl: false,
      scrollZoom: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');

    map.on('load', () => {
      const pointFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [longitude, latitude] },
          properties: { kind: 'start' },
        },
      ];
      if (hasEnd) {
        pointFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [endLongitude, endLatitude] },
          properties: { kind: 'end' },
        });
        map.addSource('mini-line', {
          type: 'geojson',
          data: {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [longitude, latitude],
                [endLongitude, endLatitude],
              ],
            },
            properties: {},
          },
        });
        map.addLayer({
          id: 'mini-line-layer',
          type: 'line',
          source: 'mini-line',
          paint: {
            'line-color': '#38bdf8',
            'line-width': 3,
            'line-dasharray': [2, 1.5],
          },
        });
      }

      map.addSource('mini-points', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: pointFeatures },
      });
      map.addLayer({
        id: 'mini-points-layer',
        type: 'circle',
        source: 'mini-points',
        paint: {
          'circle-radius': 6,
          'circle-color': ['match', ['get', 'kind'], 'end', '#3b82f6', '#d946ef'],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });

      if (hasEnd) {
        const bounds = new maplibregl.LngLatBounds([longitude, latitude], [longitude, latitude]);
        bounds.extend([endLongitude, endLatitude]);
        map.fitBounds(bounds, { padding: 32, maxZoom: 14, duration: 0 });
      }
    });

    return () => {
      map.remove();
    };
  }, [latitude, longitude, endLatitude, endLongitude]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-stone-200 bg-slate-900">
      <div ref={containerRef} className={`${heightClass} w-full`} />
      <div className="pointer-events-none absolute bottom-1.5 right-2 z-10 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-white/90">
        {latitude.toFixed(4)}, {longitude.toFixed(4)}
      </div>
    </div>
  );
}
