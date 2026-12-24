import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { OverviewTravelPin } from '../api/client';
import { escapeTooltipHtml, getSavedMapStyle, MAP_STYLES } from '../lib/mapLayers';

interface Props {
  pins: OverviewTravelPin[];
  onSelectPlace?: (place: { country?: string; city?: string }) => void;
}

export function OverviewTravelMap({ pins, onSelectPlace }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onSelectRef = useRef(onSelectPlace);
  onSelectRef.current = onSelectPlace;

  useEffect(() => {
    if (!containerRef.current || pins.length === 0) return;
    const savedId = getSavedMapStyle();
    const styleCfg = MAP_STYLES.find((s) => s.id === savedId) || MAP_STYLES[0];

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleCfg.style,
      center: [pins[0].lon, pins[0].lat],
      zoom: 1.5,
      attributionControl: false,
      scrollZoom: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      className: 'lifescribe-mini-popup',
    });

    map.on('load', () => {
      const features: GeoJSON.Feature<GeoJSON.Point>[] = pins.map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: {
          count: p.count,
          country: p.country,
          city: p.city,
        },
      }));

      map.addSource('overview-travel-pins', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features },
      });

      map.addLayer({
        id: 'overview-travel-halo',
        type: 'circle',
        source: 'overview-travel-pins',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['ln', ['+', ['get', 'count'], 1]], 0, 7, 10, 18],
          'circle-color': styleCfg.isDark ? '#91a4ff' : '#4054b2',
          'circle-opacity': styleCfg.isDark ? 0.25 : 0.2,
          'circle-blur': 0.45,
        },
      });

      map.addLayer({
        id: 'overview-travel-dots',
        type: 'circle',
        source: 'overview-travel-pins',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['ln', ['+', ['get', 'count'], 1]], 0, 3.5, 10, 8],
          'circle-color': styleCfg.isDark ? '#7185e4' : '#4054b2',
          'circle-stroke-width': 1.5,
          'circle-stroke-color': styleCfg.isDark ? '#0f172a' : '#ffffff',
        },
      });

      const bounds = new maplibregl.LngLatBounds();
      for (const p of pins) {
        bounds.extend([p.lon, p.lat]);
      }
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: 36, maxZoom: 4.5, duration: 0 });
      }

      map.on('mouseenter', 'overview-travel-dots', (e) => {
        map.getCanvas().style.cursor = 'pointer';
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== 'Point') return;
        const coords = feat.geometry.coordinates as [number, number];
        const props = feat.properties || {};
        const city = String(props.city || '');
        const country = String(props.country || '');
        const count = Number(props.count || 0);
        const label = [city, country].filter(Boolean).join(', ') || 'Visited Location';
        popup
          .setLngLat(coords)
          .setHTML(
            `<div style="font-size:11px;line-height:1.3;color:#171f43;"><strong>${escapeTooltipHtml(label)}</strong><br/><span style="color:#4b5574;">${count.toLocaleString()} location${count === 1 ? '' : 's'}</span></div>`,
          )
          .addTo(map);
      });

      map.on('mouseleave', 'overview-travel-dots', () => {
        map.getCanvas().style.cursor = '';
        popup.remove();
      });

      map.on('click', 'overview-travel-dots', (e) => {
        const feat = e.features?.[0];
        if (!feat) return;
        const props = feat.properties || {};
        const country = String(props.country || '') || undefined;
        const city = String(props.city || '') || undefined;
        if ((country || city) && onSelectRef.current) {
          onSelectRef.current({ country, city });
        }
      });
    });

    return () => {
      popup.remove();
      map.remove();
    };
  }, [pins]);

  return (
    <div
      ref={containerRef}
      className="h-56 w-full overflow-hidden rounded-xl border border-stone-200 bg-stone-100"
    />
  );
}
