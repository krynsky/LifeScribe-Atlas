import type { StyleSpecification } from 'maplibre-gl';

export type MapStyleId = 'fiord' | 'dark' | 'liberty' | 'bright' | 'positron' | 'satellite' | 'topo';

export interface MapStyleConfig {
  id: MapStyleId;
  label: string;
  isDark: boolean;
  style: string | StyleSpecification;
}

function makeRasterStyle(
  tiles: string[],
  attribution: string,
  maxzoom = 18,
  overlayTiles?: string[],
): StyleSpecification {
  const sources: StyleSpecification['sources'] = {
    'raster-base': {
      type: 'raster',
      tiles,
      tileSize: 256,
      attribution,
      maxzoom,
    },
  };
  const layers: StyleSpecification['layers'] = [
    {
      id: 'raster-base-layer',
      type: 'raster',
      source: 'raster-base',
    },
  ];
  if (overlayTiles && overlayTiles.length > 0) {
    sources['raster-overlay'] = {
      type: 'raster',
      tiles: overlayTiles,
      tileSize: 256,
      maxzoom,
    };
    layers.push({
      id: 'raster-overlay-layer',
      type: 'raster',
      source: 'raster-overlay',
    });
  }
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources,
    layers,
  };
}

export const MAP_STYLES: MapStyleConfig[] = [
  {
    id: 'fiord',
    label: 'Dark Navy (Fiord Vector)',
    isDark: true,
    style: 'https://tiles.openfreemap.org/styles/fiord',
  },
  {
    id: 'dark',
    label: 'Dark (OpenFreeMap)',
    isDark: true,
    style: 'https://tiles.openfreemap.org/styles/dark',
  },
  {
    id: 'liberty',
    label: 'Liberty (Vector)',
    isDark: false,
    style: 'https://tiles.openfreemap.org/styles/liberty',
  },
  {
    id: 'bright',
    label: 'Bright Streets (Vector)',
    isDark: false,
    style: 'https://tiles.openfreemap.org/styles/bright',
  },
  {
    id: 'positron',
    label: 'Clean Light (Positron)',
    isDark: false,
    style: 'https://tiles.openfreemap.org/styles/positron',
  },
  {
    id: 'satellite',
    label: 'Satellite (Esri)',
    isDark: true,
    style: makeRasterStyle(
      ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      'Tiles &copy; Esri',
      18,
      ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
    ),
  },
  {
    id: 'topo',
    label: 'Terrain (OpenTopoMap)',
    isDark: false,
    style: makeRasterStyle(
      [
        'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
        'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
        'https://c.tile.opentopomap.org/{z}/{x}/{y}.png',
      ],
      'Map data: &copy; OpenStreetMap contributors, SRTM | Style: &copy; OpenTopoMap',
      17,
    ),
  },
];

const STORAGE_KEY = 'lifescribe_map_style_v4';

export function getSavedMapStyle(): MapStyleId {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY) as MapStyleId | null;
    if (val && MAP_STYLES.some((s) => s.id === val)) {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'fiord';
}

export function saveMapStyle(id: MapStyleId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

/** Smoothly interpolate a 0..1 progress value from warm amber -> magenta/teal -> vivid blue for chronological routes. */
export function timeGradientColor(t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const stops: [number, number, number][] = [
    [245, 158, 11], // amber
    [217, 70, 239], // fuchsia/purple
    [59, 130, 246], // blue
  ];
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const [r1, g1, b1] = stops[idx];
  const [r2, g2, b2] = stops[idx + 1];
  const r = Math.round(r1 + (r2 - r1) * frac);
  const g = Math.round(g1 + (g2 - g1) * frac);
  const b = Math.round(b1 + (b2 - b1) * frac);
  return `rgb(${r}, ${g}, ${b})`;
}

export function shiftIsoDate(isoDay: string, deltaDays: number): string {
  const parts = isoDay.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDay;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDwellDuration(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0) return '';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

export function formatDistanceMeters(meters: number | null | undefined): string {
  if (meters == null || meters <= 0) return '';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso || iso.length < 10) return iso || '';
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(d) || m < 1 || m > 12) {
    return iso.slice(0, 10);
  }
  return `${SHORT_MONTHS[m - 1]} ${d}, ${y}`;
}

export function formatDateTimeShort(
  iso: string | null | undefined,
  endIso?: string | null | undefined,
): string {
  if (!iso) return '';
  const datePart = formatDateShort(iso);
  const hasTime = iso.length >= 16 && (iso[10] === 'T' || iso[10] === ' ');
  const startTime = hasTime ? formatTimeShort(iso) : '';

  if (endIso && endIso !== iso) {
    const endHasTime = endIso.length >= 16 && (endIso[10] === 'T' || endIso[10] === ' ');
    const endTime = endHasTime ? formatTimeShort(endIso) : '';
    if (iso.slice(0, 10) === endIso.slice(0, 10)) {
      if (startTime && endTime && startTime !== endTime) {
        return `${datePart} · ${startTime} – ${endTime}`;
      }
      return startTime ? `${datePart} · ${startTime}` : datePart;
    }
    const endDatePart = formatDateShort(endIso);
    const left = startTime ? `${datePart} ${startTime}` : datePart;
    const right = endTime ? `${endDatePart} ${endTime}` : endDatePart;
    return `${left} – ${right}`;
  }
  return startTime ? `${datePart} · ${startTime}` : datePart;
}

export function formatPinDateRange(
  firstIso: string | null | undefined,
  lastIso: string | null | undefined,
): string {
  if (!firstIso) return '';
  if (!lastIso || firstIso === lastIso) {
    return formatDateTimeShort(firstIso);
  }
  if (firstIso.slice(0, 10) === lastIso.slice(0, 10)) {
    return formatDateTimeShort(firstIso, lastIso);
  }
  return `${formatDateShort(firstIso)} – ${formatDateShort(lastIso)}`;
}

export function formatTimeShort(iso: string | null | undefined): string {
  if (!iso) return '';
  if (iso.length >= 16 && (iso[10] === 'T' || iso[10] === ' ')) {
    const hh = Number(iso.slice(11, 13));
    const mm = iso.slice(14, 16);
    if (!Number.isNaN(hh)) {
      const ampm = hh >= 12 ? 'PM' : 'AM';
      const h12 = hh % 12 === 0 ? 12 : hh % 12;
      return `${h12}:${mm} ${ampm}`;
    }
  }
  return iso.slice(0, 10);
}

const LOCATION_SOURCE_LABELS: Record<string, string> = {
  google_timeline: 'Google Timeline',
  exif_gps: 'Photo EXIF GPS',
  xmp_gps: 'XMP GPS',
  quicktime_gps: 'Video GPS',
  kml: 'KML Track',
  kml_track: 'KML Track',
  gpx: 'GPX Track',
  gpx_track: 'GPX Track',
  export: 'Archive Export',
  manual: 'Manual Place',
};

export function escapeTooltipHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatLocationSource(source: string | null | undefined): string {
  if (!source) return 'Unknown Source';
  const key = source.trim().toLowerCase();
  if (LOCATION_SOURCE_LABELS[key]) return LOCATION_SOURCE_LABELS[key];
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatActivityLabel(raw: string | null | undefined): string {
  if (!raw || raw.toUpperCase() === 'UNKNOWN' || raw.toUpperCase() === 'UNKNOWN_ACTIVITY_TYPE') {
    return 'Movement';
  }
  return raw
    .replace(/^IN_/, '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const IGNORED_PLACE_LABELS = new Set(['UNKNOWN', 'UNKNOWN_ACTIVITY_TYPE', '']);

export function formatSemanticBadge(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  if (!upper || IGNORED_PLACE_LABELS.has(upper)) return null;
  return upper
    .replace(/^INFERRED_/, '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatPlaceTitle(ev: {
  location_kind?: string;
  activity_type?: string | null;
  place_label?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  title?: string | null;
}): string {
  if (ev.location_kind === 'activity') {
    return formatActivityLabel(ev.activity_type);
  }
  const rawLabel = (ev.place_label || '').trim();
  const upper = rawLabel.toUpperCase();
  const geoFallback = [ev.city, ev.region, ev.country].filter(Boolean).join(', ');
  if (rawLabel && !IGNORED_PLACE_LABELS.has(upper)) {
    // Format all-caps semantic labels like HOME / WORK / SEARCHED_ADDRESS cleanly
    if (upper === rawLabel && /^[A-Z_]+$/.test(upper)) {
      const friendly = formatSemanticBadge(upper);
      return geoFallback && friendly ? `${friendly} · ${geoFallback}` : friendly || geoFallback || ev.title || 'Location';
    }
    return rawLabel;
  }
  return geoFallback || ev.title || 'Location';
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371.0088;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Generate a smooth great-circle GeoJSON coordinate array (split cleanly at the antimeridian)
 * between two lat/lon points for flight arc rendering.
 */
export function buildGreatCircleSegments(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
  steps = 36,
): [number, number][][] {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;

  const lat1 = toRad(fromLat);
  const lon1 = toRad(fromLon);
  const lat2 = toRad(toLat);
  const lon2 = toRad(toLon);

  const x1 = Math.cos(lat1) * Math.cos(lon1);
  const y1 = Math.cos(lat1) * Math.sin(lon1);
  const z1 = Math.sin(lat1);

  const x2 = Math.cos(lat2) * Math.cos(lon2);
  const y2 = Math.cos(lat2) * Math.sin(lon2);
  const z2 = Math.sin(lat2);

  const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
  const omega = Math.acos(dot);

  const rawPts: [number, number][] = [];
  if (omega < 1e-4) {
    rawPts.push([fromLon, fromLat], [toLon, toLat]);
  } else {
    const sinOmega = Math.sin(omega);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = Math.sin((1 - t) * omega) / sinOmega;
      const b = Math.sin(t * omega) / sinOmega;
      const x = a * x1 + b * x2;
      const y = a * y1 + b * y2;
      const z = a * z1 + b * z2;
      const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
      const lon = toDeg(Math.atan2(y, x));
      rawPts.push([lon, lat]);
    }
  }

  // Split across antimeridian (|delta lon| > 180) so lines never stretch across the entire world map
  const segments: [number, number][][] = [[]];
  for (let i = 0; i < rawPts.length; i++) {
    const pt = rawPts[i];
    const cur = segments[segments.length - 1];
    if (cur.length > 0 && Math.abs(pt[0] - cur[cur.length - 1][0]) > 180) {
      segments.push([pt]);
    } else {
      cur.push(pt);
    }
  }
  return segments.filter((s) => s.length >= 2);
}

export function normalizeCountryKey(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .trim()
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/\s+/g, ' ');
}
