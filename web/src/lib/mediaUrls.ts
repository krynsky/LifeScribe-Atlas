/**
 * Centralized URL helpers so both the local FastAPI app (`/` + `/api/...`)
 * and the static web demo (`VITE_DEMO_MODE=true`, e.g. `/atlas/demo/`) resolve
 * static assets, thumbnails, originals, audio, and genealogy portraits seamlessly.
 */

export const IS_DEMO_MODE: boolean = import.meta.env.VITE_DEMO_MODE === 'true';

export function assetUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${relativePath.replace(/^\/+/, '')}`;
}

export function itemThumbnailUrl(itemId: string): string {
  if (IS_DEMO_MODE) {
    return assetUrl(`demo-media/thumbs/${encodeURIComponent(itemId)}.jpg`);
  }
  return `/api/items/${encodeURIComponent(itemId)}/thumbnail`;
}

export function itemOriginalUrl(itemId: string): string {
  if (IS_DEMO_MODE) {
    return assetUrl(`demo-media/originals/${encodeURIComponent(itemId)}.jpg`);
  }
  return `/api/items/${encodeURIComponent(itemId)}/original`;
}

export function itemAudioUrl(itemId: string): string {
  if (IS_DEMO_MODE) {
    return assetUrl(`demo-media/audio/${encodeURIComponent(itemId)}.wav`);
  }
  return `/api/items/${encodeURIComponent(itemId)}/audio`;
}

export function itemMediaUrl(itemId: string, index: number): string {
  if (IS_DEMO_MODE) {
    return assetUrl(`demo-media/originals/${encodeURIComponent(itemId)}.jpg`);
  }
  return `/api/items/${encodeURIComponent(itemId)}/media/${index}`;
}

export function genealogyPhotoUrl(individualId: string): string {
  if (IS_DEMO_MODE) {
    return assetUrl(`demo-media/portraits/${encodeURIComponent(individualId)}.jpg`);
  }
  return `/api/genealogy/individuals/${encodeURIComponent(individualId)}/photo`;
}
