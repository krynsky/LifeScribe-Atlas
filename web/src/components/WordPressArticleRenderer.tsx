import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  AudioLines,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Film,
  Globe,
  ImageOff,
  Link2,
  MessageSquare,
  Play,
  Share2,
  Tag,
  User,
  X,
  ZoomIn,
} from 'lucide-react';
import type { ItemDetail, WordPressComment } from '../api/client';
import { itemMediaUrl } from '../lib/mediaUrls';
import { formatReadableDate } from '../lib/readerParser';

interface Props {
  item: ItemDetail;
  highlightQuery: string;
  onOpenItem?: (itemId: string) => void;
}

interface LightboxImage {
  src: string;
  fullSrc: string;
  alt: string;
  caption: string;
}

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)$/i;
const AUDIO_EXT_RE = /\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|gif|webp|svg|bmp|avif|heic)$/i;
const INTERNAL_WP_MD_RE = /-\s*(\d+)\.md(?:[#?].*)?$/i;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function HighlightSpan({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;
  const regex = new RegExp(`(${escapeRegExp(trimmed)})`, 'gi');
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, idx) =>
        part.toLowerCase() === trimmed.toLowerCase() ? (
          <mark
            key={idx}
            data-reader-match="true"
            className="rounded bg-amber-200/90 px-0.5 text-stone-950"
          >
            {part}
          </mark>
        ) : (
          <Fragment key={idx}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/** Normalize a vault-relative or note-relative asset path to match metadata.media_uris entries. */
function resolveAssetIndex(rawHref: string, mediaUris: string[]): number {
  let decoded = rawHref.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw
  }
  const clean = decoded.split('#')[0].split('?')[0].replace(/\\/g, '/');
  // Strip leading ../ segments to get Assets/...
  const assetsIdx = clean.toLowerCase().indexOf('assets/');
  const candidate = assetsIdx >= 0 ? clean.slice(assetsIdx) : clean.replace(/^\/+/, '');
  const candLower = candidate.toLowerCase();

  for (let i = 0; i < mediaUris.length; i++) {
    const uriNorm = mediaUris[i].replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    if (uriNorm === candLower || uriNorm.endsWith(`/${candLower}`) || candLower.endsWith(`/${uriNorm}`)) {
      return i;
    }
  }
  // Fallback: match by exact filename if unique
  const fname = candLower.split('/').pop() || '';
  if (fname) {
    const idx = mediaUris.findIndex((u) => (u.split('/').pop() || '').toLowerCase() === fname);
    if (idx >= 0) return idx;
  }
  return -1;
}

function parseYouTubeUrl(urlStr: string): { videoId: string; list?: string; start?: number; originalUrl: string } | null {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
    } else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') {
        videoId = u.searchParams.get('v') || '';
      } else if (u.pathname.startsWith('/embed/') || u.pathname.startsWith('/shorts/') || u.pathname.startsWith('/v/')) {
        videoId = u.pathname.split('/')[2] || '';
      }
    }
    if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) return null;
    const list = u.searchParams.get('list') || undefined;
    const rawT = u.searchParams.get('t') || u.searchParams.get('start') || '';
    let start: number | undefined;
    if (/^\d+s?$/.test(rawT)) {
      start = Number(rawT.replace(/s$/, ''));
    }
    return { videoId, list, start, originalUrl: urlStr };
  } catch {
    return null;
  }
}

function parseXStatusUrl(urlStr: string): { handle: string; statusId: string; originalUrl: string } | null {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'twitter.com' && host !== 'x.com' && host !== 'mobile.twitter.com') return null;
    const m = /^\/([A-Za-z0-9_]{1,30})\/status\/(\d+)/.exec(u.pathname);
    if (!m) return null;
    return { handle: m[1], statusId: m[2], originalUrl: urlStr };
  } catch {
    return null;
  }
}

function parseVimeoUrl(urlStr: string): { videoId: string; originalUrl: string } | null {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'vimeo.com' && host !== 'player.vimeo.com') return null;
    const m = /\/(\d{5,15})/.exec(u.pathname);
    if (!m) return null;
    return { videoId: m[1], originalUrl: urlStr };
  } catch {
    return null;
  }
}

/** Safely parse untrusted WordPress comment HTML into plain text + safe clickable links. */
function renderSafeCommentHtml(html: string): ReactNode {
  if (!html) return null;
  // Decode basic HTML entities and split on safe <a href="...">...</a> tags
  const normalized = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<\/?(?:p|div|blockquote|ul|ol|li|strong|em|b|i|code|pre|span)[^>]*>/gi, '');

  const linkRe = /<a\s+[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const parts: ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let k = 0;

  const decodeEntities = (s: string) =>
    s
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#039;|&#39;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ');

  while ((match = linkRe.exec(normalized)) !== null) {
    if (match.index > lastIdx) {
      parts.push(<Fragment key={k++}>{decodeEntities(normalized.slice(lastIdx, match.index))}</Fragment>);
    }
    const href = match[1];
    const label = decodeEntities(match[2]) || href;
    parts.push(
      <a
        key={k++}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-teal-700 underline decoration-teal-400/70 underline-offset-2 hover:text-teal-900"
      >
        {label}
      </a>,
    );
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < normalized.length) {
    parts.push(<Fragment key={k++}>{decodeEntities(normalized.slice(lastIdx))}</Fragment>);
  }
  return <span className="whitespace-pre-line break-words">{parts}</span>;
}

function YouTubeEmbedCard({
  videoId,
  list,
  start,
  originalUrl,
}: {
  videoId: string;
  list?: string;
  start?: number;
  originalUrl: string;
}) {
  const [loaded, setLoaded] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);

  const embedSrc = useMemo(() => {
    const params = new URLSearchParams({ autoplay: '1', rel: '0' });
    if (list) params.set('list', list);
    if (start && start > 0) params.set('start', String(start));
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
  }, [videoId, list, start]);

  const thumbUrl = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;

  if (loaded) {
    return (
      <figure className="my-5 overflow-hidden rounded-xl border border-stone-200 bg-black shadow-xs">
        <div className="relative aspect-video w-full">
          <iframe
            src={embedSrc}
            title={`YouTube video ${videoId}`}
            className="h-full w-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
        <figcaption className="flex items-center justify-between bg-stone-900 px-3 py-1.5 text-[11px] text-stone-300">
          <span>YouTube Embed</span>
          <a
            href={originalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-teal-300 hover:underline"
          >
            Watch on YouTube <ExternalLink className="h-3 w-3" />
          </a>
        </figcaption>
      </figure>
    );
  }

  return (
    <div className="my-5 overflow-hidden rounded-xl border border-stone-200 bg-stone-900 text-white shadow-xs">
      <div
        onClick={() => setLoaded(true)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setLoaded(true);
          }
        }}
        className="group relative flex aspect-video w-full cursor-pointer items-center justify-center overflow-hidden bg-stone-900"
      >
        {!thumbFailed && (
          <img
            src={thumbUrl}
            alt={`YouTube thumbnail for ${videoId}`}
            loading="lazy"
            onError={() => setThumbFailed(true)}
            className="h-full w-full object-cover opacity-85 transition duration-200 group-hover:scale-[1.02] group-hover:opacity-95"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-black/20" />
        <div className="relative z-10 flex flex-col items-center gap-2.5 px-4 text-center">
          <span className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-red-600/95 text-white shadow-lg transition group-hover:scale-110 group-hover:bg-red-500">
            <Play className="ml-1 h-7 w-7 fill-current" />
          </span>
          <span className="rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-white backdrop-blur-xs">
            Click to load YouTube player
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 bg-stone-900 px-3.5 py-2 text-xs">
        <span className="text-stone-300">
          YouTube · <span className="font-mono text-[11px] text-stone-400">{videoId}</span>
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLoaded(true)}
            className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-900 transition hover:bg-stone-100"
          >
            <Play className="h-3 w-3 fill-current" />
            Load Player
          </button>
          <a
            href={originalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-stone-600 px-2.5 py-1 text-[11px] font-medium text-stone-200 transition hover:bg-stone-800"
          >
            Watch on YouTube
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  );
}

function XEmbedCard({
  handle,
  statusId,
  originalUrl,
  archivedText,
}: {
  handle: string;
  statusId: string;
  originalUrl: string;
  archivedText?: string;
}) {
  const [showLive, setShowLive] = useState(false);

  return (
    <div className="my-5 rounded-xl border border-stone-200 bg-stone-50/90 p-4 shadow-2xs">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-stone-900 text-[11px] font-bold text-white">
            X
          </span>
          <span className="font-semibold text-stone-900">@{handle}</span>
          <span className="rounded bg-stone-200/80 px-1.5 py-0.5 text-[10px] font-medium text-stone-600">
            Archived Post
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLive((v) => !v)}
            className="rounded-md border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-medium text-stone-700 transition hover:bg-stone-100"
          >
            {showLive ? 'Show Archived Text' : 'Load Live Embed'}
          </button>
          <a
            href={originalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
          >
            Open on X <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {showLive ? (
        <div className="mt-2 overflow-hidden rounded-lg border border-stone-200 bg-white">
          <iframe
            src={`https://platform.twitter.com/embed/Tweet.html?id=${encodeURIComponent(statusId)}&dnt=true`}
            title={`X post by @${handle}`}
            className="h-[340px] w-full border-0"
            loading="lazy"
          />
        </div>
      ) : archivedText ? (
        <p className="whitespace-pre-line text-sm leading-6 text-stone-800">{archivedText}</p>
      ) : (
        <p className="text-xs italic text-stone-500">
          Archived text unavailable for this post. Use &ldquo;Open on X&rdquo; or &ldquo;Load Live Embed&rdquo; to check live availability.
        </p>
      )}
    </div>
  );
}

function ImageWithFallback({
  src,
  alt,
  onClick,
  className,
}: {
  src: string;
  alt: string;
  onClick?: () => void;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-stone-300 bg-stone-50 px-4 py-8 text-center text-xs text-stone-500">
        <ImageOff className="h-5 w-5 text-stone-400" />
        <span>Image unavailable offline{alt ? `: ${alt}` : ''}</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative block w-full overflow-hidden rounded-xl border border-stone-200 bg-stone-100/60 text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
    >
      <img
        src={src}
        alt={alt}
        loading="lazy"
        onError={() => setFailed(true)}
        className={className || 'mx-auto max-h-[540px] w-auto max-w-full object-contain transition duration-200 group-hover:opacity-95'}
      />
      <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-stone-900/70 px-1.5 py-0.5 text-[10px] font-medium text-white opacity-0 transition group-hover:opacity-100">
        <ZoomIn className="h-3 w-3" /> Enlarge
      </span>
    </button>
  );
}

interface ParsedImageToken {
  alt: string;
  imgHref: string;
  linkHref?: string;
}

function parseSingleImageLine(line: string): ParsedImageToken | null {
  const t = line.trim();
  // Linked image: [![alt](imgHref)](linkHref)
  const linked = /^\[!\[([^\]]*)\]\(([^)]+)\)\]\(([^)]+)\)$/.exec(t);
  if (linked) {
    return { alt: linked[1], imgHref: linked[2].trim(), linkHref: linked[3].trim() };
  }
  // Plain image/embed: ![alt](imgHref)
  const plain = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(t);
  if (plain) {
    return { alt: plain[1], imgHref: plain[2].trim() };
  }
  return null;
}

function isItalicCaptionLine(line: string): string | null {
  const t = line.trim();
  if (!t) return null;
  if (/^\*[^*].*[^*]\*$/.test(t) || /^_[^_].*[^_]_$/.test(t)) {
    return t.slice(1, -1).trim();
  }
  return null;
}

function parseRedundantHelperLink(line: string): string | null {
  const m = /^\[(Watch on YouTube|Open video|Open audio|Original post on X)\]\(([^)]+)\)$/i.exec(line.trim());
  return m ? m[2].trim() : null;
}

export function WordPressArticleRenderer({ item, highlightQuery, onOpenItem }: Props) {
  const ab = item.article_body;
  const meta = item.metadata || {};
  const mediaUris = useMemo(
    () =>
      Array.isArray(meta.media_uris)
        ? (meta.media_uris as unknown[]).filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        : [],
    [meta.media_uris],
  );

  const resolvedLinks = ab?.resolved_links || {};
  const embedsMeta = ab?.embeds || [];
  const comments = ab?.comments || [];

  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [pingsOpen, setPingsOpen] = useState(false);

  // Build X archived text lookup from manifest embeds
  const embedTextByUrl = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of embedsMeta) {
      const url = String(e.url || e.original_url || '').trim();
      const txt = String(e.text || e.excerpt || e.archived_text || '').trim();
      if (url && txt) map.set(url, txt);
      const sid = String(e.id || '').trim();
      if (sid && txt) map.set(sid, txt);
    }
    return map;
  }, [embedsMeta]);

  // Helper to resolve any local asset path to /api/items/{id}/media/{idx}
  const toMediaUrl = (href: string): string | null => {
    const idx = resolveAssetIndex(href, mediaUris);
    return idx >= 0 ? itemMediaUrl(item.id, idx) : null;
  };

  // Render inline markdown (bold, italic, code, links with internal WP link resolution)
  const renderInline = (text: string): ReactNode => {
    if (!text) return null;
    const tokenRe =
      /(`[^`]+`|\*\*_[^_]+_\*\*|_\*\*[^*]+\*\*_|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|~~[^~]+~~|\[([^\]]+)\]\(([^)]+)\))/g;
    const out: ReactNode[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    let k = 0;

    while ((m = tokenRe.exec(text)) !== null) {
      if (m.index > last) {
        out.push(<HighlightSpan key={k++} text={text.slice(last, m.index)} query={highlightQuery} />);
      }
      const tok = m[0];
      if (tok.startsWith('`') && tok.endsWith('`')) {
        out.push(
          <code key={k++} className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[0.88em] text-stone-800">
            <HighlightSpan text={tok.slice(1, -1)} query={highlightQuery} />
          </code>,
        );
      } else if ((tok.startsWith('**_') && tok.endsWith('_**')) || (tok.startsWith('_**') && tok.endsWith('**_'))) {
        out.push(
          <strong key={k++} className="font-semibold italic text-stone-900">
            <HighlightSpan text={tok.slice(3, -3)} query={highlightQuery} />
          </strong>,
        );
      } else if ((tok.startsWith('**') && tok.endsWith('**')) || (tok.startsWith('__') && tok.endsWith('__'))) {
        out.push(
          <strong key={k++} className="font-semibold text-stone-900">
            {renderInline(tok.slice(2, -2))}
          </strong>,
        );
      } else if ((tok.startsWith('*') && tok.endsWith('*')) || (tok.startsWith('_') && tok.endsWith('_'))) {
        out.push(
          <em key={k++} className="italic">
            {renderInline(tok.slice(1, -1))}
          </em>,
        );
      } else if (tok.startsWith('~~') && tok.endsWith('~~')) {
        out.push(
          <del key={k++} className="text-stone-400 line-through">
            <HighlightSpan text={tok.slice(2, -2)} query={highlightQuery} />
          </del>,
        );
      } else if (m[2] !== undefined && m[3] !== undefined) {
        const label = m[2];
        const href = m[3].trim();
        const internalMatch = INTERNAL_WP_MD_RE.exec(href);
        const resolved = internalMatch ? resolvedLinks[internalMatch[1]] : undefined;
        if (resolved && onOpenItem) {
          out.push(
            <button
              key={k++}
              type="button"
              onClick={() => onOpenItem(resolved.item_id)}
              title={`Open in Atlas Reader: ${resolved.title}`}
              className="inline-flex items-baseline gap-0.5 font-medium text-teal-700 underline decoration-teal-400/80 underline-offset-2 hover:text-teal-900"
            >
              <HighlightSpan text={label} query={highlightQuery} />
              <Link2 className="inline h-3 w-3 shrink-0 self-center text-teal-600" />
            </button>,
          );
        } else if (/^https?:\/\//i.test(href)) {
          out.push(
            <a
              key={k++}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-teal-700 underline decoration-teal-400/70 underline-offset-2 hover:text-teal-900"
            >
              <HighlightSpan text={label} query={highlightQuery} />
            </a>,
          );
        } else {
          const localMedia = toMediaUrl(href);
          if (localMedia) {
            out.push(
              <a
                key={k++}
                href={localMedia}
                target="_blank"
                rel="noopener noreferrer"
                className="text-teal-700 underline decoration-teal-400/70 underline-offset-2 hover:text-teal-900"
              >
                <HighlightSpan text={label} query={highlightQuery} />
              </a>,
            );
          } else {
            out.push(<HighlightSpan key={k++} text={label} query={highlightQuery} />);
          }
        }
      }
      last = m.index + tok.length;
    }
    if (last < text.length) {
      out.push(<HighlightSpan key={k++} text={text.slice(last)} query={highlightQuery} />);
    }
    return out;
  };

  // Parse Markdown body into structured blocks & collect lightbox images
  const { blocks, lightboxImages, firstBodyImagePath } = useMemo(() => {
    const md = ab?.markdown_body || '';
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    const collectedImages: LightboxImage[] = [];
    const nodes: ReactNode[] = [];
    let firstImg = '';
    let i = 0;
    let keyCounter = 0;

    const pushLightbox = (img: LightboxImage): number => {
      const idx = collectedImages.length;
      collectedImages.push(img);
      return idx;
    };

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // Fenced code block
      if (trimmed.startsWith('```')) {
        const lang = trimmed.slice(3).trim();
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        nodes.push(
          <pre
            key={keyCounter++}
            className="my-4 overflow-x-auto rounded-xl border border-stone-200 bg-stone-900 p-4 font-mono text-xs leading-relaxed text-stone-100"
          >
            {lang && <div className="mb-2 text-[10px] uppercase tracking-wider text-stone-400">{lang}</div>}
            <code>{codeLines.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      // Horizontal rule
      if (/^([-*_])\1{2,}$/.test(trimmed)) {
        nodes.push(<hr key={keyCounter++} className="my-6 border-stone-200" />);
        i++;
        continue;
      }

      // Heading
      const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const hText = headingMatch[2].trim();
        const hClasses =
          level === 1
            ? 'mt-7 mb-3 text-2xl font-bold tracking-tight text-stone-900'
            : level === 2
              ? 'mt-6 mb-2.5 text-xl font-bold tracking-tight text-stone-900'
              : level === 3
                ? 'mt-5 mb-2 text-lg font-semibold text-stone-900'
                : 'mt-4 mb-1.5 text-base font-semibold text-stone-800';
        nodes.push(
          <div key={keyCounter++} role="heading" aria-level={level} className={hClasses}>
            {renderInline(hText)}
          </div>,
        );
        i++;
        continue;
      }

      // Single or consecutive image / embed / media lines
      const imgTok = parseSingleImageLine(trimmed);
      if (imgTok) {
        // 1. YouTube embed
        const yt = parseYouTubeUrl(imgTok.imgHref);
        if (yt) {
          i++;
          // Absorb optional blank line + [Watch on YouTube](...) helper link (preserving list/t params)
          let look = i;
          while (look < lines.length && !lines[look].trim()) look++;
          let bestYt = yt;
          if (look < lines.length) {
            const helperUrl = parseRedundantHelperLink(lines[look]);
            if (helperUrl) {
              const parsedHelper = parseYouTubeUrl(helperUrl);
              if (parsedHelper && parsedHelper.videoId === yt.videoId) {
                bestYt = parsedHelper;
              }
              i = look + 1;
            }
          }
          nodes.push(
            <YouTubeEmbedCard
              key={keyCounter++}
              videoId={bestYt.videoId}
              list={bestYt.list}
              start={bestYt.start}
              originalUrl={bestYt.originalUrl}
            />,
          );
          continue;
        }

        // 2. X / Twitter embed
        const xPost = parseXStatusUrl(imgTok.imgHref);
        if (xPost) {
          i++;
          // Absorb optional blank line + > **Archived excerpt** ... blockquote so text is never duplicated
          let look = i;
          while (look < lines.length && !lines[look].trim()) look++;
          let archivedExcerpt = embedTextByUrl.get(xPost.originalUrl) || embedTextByUrl.get(xPost.statusId) || '';
          if (look < lines.length && lines[look].trim().startsWith('>')) {
            const bqLines: string[] = [];
            while (look < lines.length && lines[look].trim().startsWith('>')) {
              bqLines.push(lines[look].trim().replace(/^>\s?/, ''));
              look++;
            }
            const joined = bqLines.join('\n').trim();
            if (/Archived excerpt/i.test(joined) || /Original post on X/i.test(joined)) {
              const cleaned = joined
                .replace(/^\*\*Archived excerpt\*\*\s*·?\s*/i, '')
                .replace(/\[Original post on X\]\([^)]+\)/gi, '')
                .trim();
              if (cleaned) archivedExcerpt = cleaned;
              i = look;
            }
          }
          nodes.push(
            <XEmbedCard
              key={keyCounter++}
              handle={xPost.handle}
              statusId={xPost.statusId}
              originalUrl={xPost.originalUrl}
              archivedText={archivedExcerpt}
            />,
          );
          continue;
        }

        // 3. Vimeo or other external embed
        const vimeo = parseVimeoUrl(imgTok.imgHref);
        if (vimeo) {
          i++;
          nodes.push(
            <div key={keyCounter++} className="my-4 flex items-center justify-between rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-xs">
              <div className="flex items-center gap-2 font-medium text-stone-800">
                <Film className="h-4 w-4 text-sky-600" />
                Vimeo Video ({vimeo.videoId})
              </div>
              <a
                href={vimeo.originalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
              >
                Open on Vimeo <ExternalLink className="h-3 w-3" />
              </a>
            </div>,
          );
          continue;
        }

        // 4. Local Video
        if (VIDEO_EXT_RE.test(imgTok.imgHref)) {
          const mediaSrc = toMediaUrl(imgTok.imgHref);
          const fname = decodeURIComponent(imgTok.imgHref.split('/').pop() || 'Video');
          i++;
          // Absorb optional [Open video](...) line
          let look = i;
          while (look < lines.length && !lines[look].trim()) look++;
          if (look < lines.length && parseRedundantHelperLink(lines[look])) {
            i = look + 1;
          }
          nodes.push(
            <figure key={keyCounter++} className="my-5 overflow-hidden rounded-xl border border-stone-200 bg-black shadow-xs">
              {mediaSrc ? (
                <video
                  controls
                  preload="metadata"
                  src={mediaSrc}
                  className="mx-auto max-h-[520px] w-full"
                />
              ) : (
                <div className="px-4 py-8 text-center text-xs text-stone-400">
                  Local video unavailable: {fname}
                </div>
              )}
              <figcaption className="flex items-center justify-between bg-stone-900 px-3 py-1.5 text-[11px] text-stone-300">
                <span className="truncate font-mono">{fname}</span>
                {mediaSrc && (
                  <a href={mediaSrc} target="_blank" rel="noopener noreferrer" className="text-teal-300 hover:underline">
                    Open video
                  </a>
                )}
              </figcaption>
            </figure>,
          );
          continue;
        }

        // 5. Local Audio
        if (AUDIO_EXT_RE.test(imgTok.imgHref)) {
          const mediaSrc = toMediaUrl(imgTok.imgHref);
          const fname = decodeURIComponent(imgTok.imgHref.split('/').pop() || 'Audio');
          i++;
          let look = i;
          while (look < lines.length && !lines[look].trim()) look++;
          if (look < lines.length && parseRedundantHelperLink(lines[look])) {
            i = look + 1;
          }
          nodes.push(
            <figure key={keyCounter++} className="my-5 rounded-xl border border-stone-200 bg-stone-50 p-4 shadow-2xs">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-medium text-stone-800">
                  <AudioLines className="h-4 w-4 text-teal-600" />
                  <span className="truncate">{fname}</span>
                </div>
                {mediaSrc && (
                  <a href={mediaSrc} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline">
                    Download
                  </a>
                )}
              </div>
              {mediaSrc ? (
                <audio controls preload="metadata" src={mediaSrc} className="w-full" />
              ) : (
                <div className="text-xs italic text-stone-500">Local audio file unavailable offline.</div>
              )}
            </figure>,
          );
          continue;
        }

        // 6. Local or external Image(s) — group consecutive image lines into a gallery!
        const group: ParsedImageToken[] = [imgTok];
        i++;
        while (i < lines.length) {
          const nextImg = parseSingleImageLine(lines[i].trim());
          if (
            nextImg &&
            !parseYouTubeUrl(nextImg.imgHref) &&
            !parseXStatusUrl(nextImg.imgHref) &&
            !parseVimeoUrl(nextImg.imgHref) &&
            !VIDEO_EXT_RE.test(nextImg.imgHref) &&
            !AUDIO_EXT_RE.test(nextImg.imgHref)
          ) {
            group.push(nextImg);
            i++;
          } else {
            break;
          }
        }

        // Check for italic caption paragraph immediately following the image(s)
        let captionText = '';
        let look = i;
        while (look < lines.length && !lines[look].trim()) look++;
        if (look < lines.length) {
          const cap = isItalicCaptionLine(lines[look]);
          if (cap) {
            captionText = cap;
            i = look + 1;
          }
        }

        if (!firstImg && group[0]) {
          firstImg = group[0].imgHref;
        }

        const gridCols =
          group.length >= 3 ? 'sm:grid-cols-3' : group.length === 2 ? 'sm:grid-cols-2' : 'grid-cols-1';

        nodes.push(
          <figure key={keyCounter++} className="my-5">
            <div className={`grid gap-3 ${gridCols}`}>
              {group.map((g, gIdx) => {
                const resolvedSrc = /^https?:\/\//i.test(g.imgHref)
                  ? g.imgHref
                  : toMediaUrl(g.imgHref) || '';
                const resolvedFull = g.linkHref
                  ? /^https?:\/\//i.test(g.linkHref)
                    ? g.linkHref
                    : toMediaUrl(g.linkHref) || resolvedSrc
                  : resolvedSrc;
                const lbIdx = resolvedSrc
                  ? pushLightbox({
                      src: resolvedSrc,
                      fullSrc: resolvedFull,
                      alt: g.alt,
                      caption: captionText || g.alt,
                    })
                  : -1;
                const isExternalUnarchived = /^https?:\/\//i.test(g.imgHref) && !IMAGE_EXT_RE.test(g.imgHref);
                if (isExternalUnarchived) {
                  return (
                    <a
                      key={gIdx}
                      href={g.imgHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-xs text-teal-700 hover:bg-stone-100"
                    >
                      <span className="truncate">{g.alt || g.imgHref}</span>
                      <ExternalLink className="ml-2 h-3.5 w-3.5 shrink-0" />
                    </a>
                  );
                }
                return (
                  <ImageWithFallback
                    key={gIdx}
                    src={resolvedSrc}
                    alt={g.alt}
                    onClick={lbIdx >= 0 ? () => setLightboxIdx(lbIdx) : undefined}
                    className={
                      group.length > 1
                        ? 'h-64 w-full object-cover transition duration-200 group-hover:scale-[1.01]'
                        : 'mx-auto max-h-[540px] w-auto max-w-full object-contain transition duration-200 group-hover:opacity-95'
                    }
                  />
                );
              })}
            </div>
            {captionText && (
              <figcaption className="mt-2 text-center text-xs italic text-stone-500">
                {renderInline(captionText)}
              </figcaption>
            )}
          </figure>,
        );
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('>')) {
        const bqLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          bqLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        nodes.push(
          <blockquote
            key={keyCounter++}
            className="my-4 border-l-4 border-teal-400 bg-teal-50/40 px-4 py-2.5 text-[15px] italic leading-7 text-stone-700"
          >
            {bqLines.map((bl, bi) => (
              <Fragment key={bi}>
                {renderInline(bl)}
                {bi < bqLines.length - 1 && <br />}
              </Fragment>
            ))}
          </blockquote>,
        );
        continue;
      }

      // Markdown table
      if (trimmed.includes('|') && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]+$/.test(lines[i + 1].trim())) {
        const splitRow = (r: string) =>
          r
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
        const headers = splitRow(trimmed);
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          bodyRows.push(splitRow(lines[i]));
          i++;
        }
        nodes.push(
          <div key={keyCounter++} className="my-5 overflow-x-auto rounded-xl border border-stone-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-stone-200 bg-stone-50 font-semibold text-stone-700">
                <tr>
                  {headers.map((h, hi) => (
                    <th key={hi} className="px-3 py-2">
                      {renderInline(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {bodyRows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-3 py-2 text-stone-700">
                        {renderInline(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Unordered list
      if (/^[-*+]\s+/.test(trimmed)) {
        const listItems: string[] = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          listItems.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
          i++;
        }
        nodes.push(
          <ul key={keyCounter++} className="my-4 list-disc space-y-1.5 pl-6 text-[15.5px] leading-7 text-stone-800">
            {listItems.map((li, liIdx) => (
              <li key={liIdx}>{renderInline(li)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const listItems: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          listItems.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i++;
        }
        nodes.push(
          <ol key={keyCounter++} className="my-4 list-decimal space-y-1.5 pl-6 text-[15.5px] leading-7 text-stone-800">
            {listItems.map((li, liIdx) => (
              <li key={liIdx}>{renderInline(li)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      // Paragraph (preserving Markdown two-space trailing hard line breaks for poetry!)
      const pLines: { text: string; hardBreak: boolean }[] = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curT = cur.trim();
        if (
          !curT ||
          curT.startsWith('```') ||
          /^#{1,6}\s+/.test(curT) ||
          curT.startsWith('>') ||
          /^[-*+]\s+/.test(curT) ||
          /^\d+\.\s+/.test(curT) ||
          /^([-*_])\1{2,}$/.test(curT) ||
          parseSingleImageLine(curT) !== null
        ) {
          break;
        }
        pLines.push({ text: curT, hardBreak: /  $/.test(cur) });
        i++;
      }

      if (pLines.length > 0) {
        nodes.push(
          <p key={keyCounter++} className="my-4 text-[15.5px] leading-[1.8] text-stone-800">
            {pLines.map((pl, pi) => (
              <Fragment key={pi}>
                {renderInline(pl.text)}
                {pi < pLines.length - 1 && (pl.hardBreak ? <br /> : ' ')}
              </Fragment>
            ))}
          </p>,
        );
      }
    }

    return { blocks: nodes, lightboxImages: collectedImages, firstBodyImagePath: firstImg };
  }, [ab?.markdown_body, mediaUris, resolvedLinks, highlightQuery, embedTextByUrl, item.id]);

  // Keyboard navigation for lightbox
  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null);
      else if (e.key === 'ArrowLeft') setLightboxIdx((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
      else if (e.key === 'ArrowRight')
        setLightboxIdx((prev) => (prev !== null && prev < lightboxImages.length - 1 ? prev + 1 : prev));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIdx, lightboxImages.length]);

  // Featured image deduplication: skip hero if the article already starts with the same image
  const featuredRel = typeof meta.featured_image === 'string' ? meta.featured_image : '';
  const featuredIdx = typeof meta.featured_image_index === 'number' ? meta.featured_image_index : -1;
  const featuredStem = featuredRel.split('/').pop()?.replace(/-[a-f0-9]{8,}\.[^.]+$/i, '').toLowerCase() || '';
  const firstStem = firstBodyImagePath.split('/').pop()?.replace(/-[a-f0-9]{8,}\.[^.]+$/i, '').toLowerCase() || '';
  const showFeaturedHero =
    featuredIdx >= 0 &&
    featuredRel &&
    !(firstBodyImagePath && (firstBodyImagePath.toLowerCase().includes(featuredRel.toLowerCase()) || (featuredStem && firstStem && (firstStem.startsWith(featuredStem) || featuredStem.startsWith(firstStem)))));

  const featuredUrl = showFeaturedHero ? itemMediaUrl(item.id, featuredIdx) : '';

  // Metadata display values
  const siteName = typeof meta.site_name === 'string' ? meta.site_name : '';
  const author = typeof meta.author === 'string' ? meta.author : '';
  const originalLink = typeof meta.link === 'string' ? meta.link : '';
  const wpStatus = typeof meta.wp_status === 'string' ? meta.wp_status : 'publish';
  const wpPublic = meta.wp_public !== false;
  const modifiedDate = typeof meta.modified === 'string' ? meta.modified : '';
  const categories = Array.isArray(meta.categories) ? (meta.categories as string[]) : [];
  const normChip = (s: string) => s.toLowerCase().replace(/[-_\s]+/g, ' ').trim();
  const categoryNormSet = new Set(categories.map(normChip));
  const tags = (Array.isArray(meta.tags) ? (meta.tags as string[]) : []).filter(
    (tg) => !categoryNormSet.has(normChip(tg)),
  );
  const readMins = Math.max(1, Math.round((item.word_count || 0) / 220));

  // Separate human comments vs pingbacks/trackbacks, and build thread tree
  const { rootComments, repliesByParent, pings } = useMemo(() => {
    const human: WordPressComment[] = [];
    const pingList: WordPressComment[] = [];
    for (const c of comments) {
      const t = (c.type || 'comment').toLowerCase();
      if (t === 'pingback' || t === 'trackback') pingList.push(c);
      else human.push(c);
    }
    const byId = new Set(human.map((c) => c.id));
    const replies = new Map<string, WordPressComment[]>();
    const roots: WordPressComment[] = [];
    for (const c of human) {
      if (c.parent && c.parent !== '0' && byId.has(c.parent)) {
        const list = replies.get(c.parent) || [];
        list.push(c);
        replies.set(c.parent, list);
      } else {
        roots.push(c);
      }
    }
    return { rootComments: roots, repliesByParent: replies, pings: pingList };
  }, [comments]);

  const renderCommentNode = (c: WordPressComment, depth = 0): ReactNode => {
    const children = repliesByParent.get(c.id) || [];
    return (
      <div key={c.id || `${c.author}-${c.date}`} className={depth > 0 ? 'ml-5 border-l-2 border-stone-200 pl-4' : ''}>
        <div className="rounded-xl border border-stone-200/80 bg-stone-50/60 p-3.5">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              {c.author_url && /^https?:\/\//i.test(c.author_url) ? (
                <a
                  href={c.author_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-teal-800 hover:underline"
                >
                  {c.author}
                </a>
              ) : (
                <span className="font-semibold text-stone-900">{c.author}</span>
              )}
              {c.approved !== '1' && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                  {c.approved === '0' ? 'Pending' : c.approved}
                </span>
              )}
            </div>
            {c.date && <span className="text-[11px] text-stone-500">{c.date}</span>}
          </div>
          <div className="text-sm leading-6 text-stone-700">{renderSafeCommentHtml(c.content)}</div>
        </div>
        {children.length > 0 && (
          <div className="mt-2.5 space-y-2.5">{children.map((ch) => renderCommentNode(ch, Math.min(depth + 1, 4)))}</div>
        )}
      </div>
    );
  };

  const activeLightbox = lightboxIdx !== null ? lightboxImages[lightboxIdx] : null;

  return (
    <div className="mx-auto max-w-3xl px-5 py-6">
      <article className="rounded-2xl border border-stone-200/90 bg-white px-6 py-7 shadow-xs sm:px-9 sm:py-9">
        {/* Article Header */}
        <header className="mb-6 border-b border-stone-100 pb-5">
          <div className="mb-2.5 flex flex-wrap items-center gap-2 text-[11px] font-medium">
            <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 text-teal-800">
              <Globe className="h-3 w-3" />
              {siteName || 'WordPress'}
            </span>
            {wpStatus !== 'publish' && (
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 font-semibold uppercase tracking-wide text-amber-800">
                {wpStatus}
              </span>
            )}
            {wpStatus === 'publish' && !wpPublic && (
              <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 font-semibold text-rose-800">
                Private
              </span>
            )}
            {ab?.local_checksum_mismatch && (
              <span
                title="On-disk Markdown file differs from manifest.json checksum"
                className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800"
              >
                <AlertTriangle className="h-3 w-3" />
                Checksum drift
              </span>
            )}
          </div>

          <h1 className="text-2xl font-bold leading-snug tracking-tight text-stone-900 sm:text-3xl">
            <HighlightSpan text={item.title} query={highlightQuery} />
          </h1>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-stone-500">
            {item.primary_date && (
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5" />
                {formatReadableDate(item.primary_date)}
              </span>
            )}
            {modifiedDate && modifiedDate.slice(0, 10) !== (item.primary_date || '').slice(0, 10) && (
              <span className="text-stone-400">Updated {formatReadableDate(modifiedDate)}</span>
            )}
            {author && (
              <span className="inline-flex items-center gap-1">
                <User className="h-3.5 w-3.5" />
                {author}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              {readMins} min read ({item.word_count.toLocaleString()} words)
            </span>
            {originalLink && (
              <a
                href={originalLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
              >
                Original post <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>

          {(categories.length > 0 || tags.length > 0) && (
            <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
              {categories.map((cat) => (
                <span
                  key={`cat-${cat}`}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200/80 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-medium text-indigo-800"
                >
                  <BookOpen className="h-2.5 w-2.5" />
                  {cat}
                </span>
              ))}
              {tags.slice(0, 12).map((tg) => (
                <span
                  key={`tag-${tg}`}
                  className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-600"
                >
                  <Tag className="h-2.5 w-2.5 text-stone-400" />
                  {tg}
                </span>
              ))}
              {tags.length > 12 && (
                <span className="text-[11px] text-stone-400">+{tags.length - 12} more</span>
              )}
            </div>
          )}
        </header>

        {/* Featured Image Hero (deduplicated against first inline image) */}
        {featuredUrl && (
          <div className="mb-6">
            <ImageWithFallback
              src={featuredUrl}
              alt={item.title}
              onClick={() => {
                const idx = lightboxImages.findIndex((img) => img.src === featuredUrl);
                if (idx >= 0) setLightboxIdx(idx);
              }}
              className="mx-auto max-h-[460px] w-full rounded-xl object-cover"
            />
          </div>
        )}

        {/* Rich Markdown Article Body */}
        <div className="prose-atlas">
          {blocks.length > 0 ? (
            blocks
          ) : (
            <p className="text-sm italic text-stone-500">This post has no body text.</p>
          )}
        </div>

        {/* Related / Internal Links Summary (if any resolved) */}
        {Object.keys(resolvedLinks).length > 0 && onOpenItem && (
          <div className="mt-8 rounded-xl border border-stone-200/80 bg-stone-50/70 p-4">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-stone-700">
              <Link2 className="h-3.5 w-3.5 text-teal-600" />
              Referenced Articles in This Archive
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(resolvedLinks).map(([wpId, target]) => (
                <button
                  key={wpId}
                  type="button"
                  onClick={() => onOpenItem(target.item_id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-teal-800 transition hover:border-teal-300 hover:bg-teal-50"
                >
                  <BookOpen className="h-3 w-3 text-teal-600" />
                  <span>{target.title}</span>
                  {target.primary_date && (
                    <span className="text-[10px] text-stone-400">({target.primary_date.slice(0, 4)})</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Expandable Comments & Pingbacks Section */}
        {comments.length > 0 && (
          <section className="mt-8 border-t border-stone-200 pt-5">
            <button
              type="button"
              onClick={() => setCommentsOpen((v) => !v)}
              className="flex w-full items-center justify-between rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-left transition hover:bg-stone-100/80"
            >
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-stone-800">
                <MessageSquare className="h-4 w-4 text-teal-600" />
                Comments ({rootComments.length + (comments.length - rootComments.length - pings.length)})
                {pings.length > 0 && (
                  <span className="text-xs font-normal text-stone-500">· {pings.length} pingbacks/trackbacks</span>
                )}
              </span>
              <ChevronDown
                className={`h-4 w-4 text-stone-500 transition-transform ${commentsOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {commentsOpen && (
              <div className="mt-4 space-y-3">
                {rootComments.length > 0 ? (
                  rootComments.map((c) => renderCommentNode(c, 0))
                ) : (
                  <p className="text-xs italic text-stone-500">No reader comments; only pingbacks/trackbacks below.</p>
                )}

                {pings.length > 0 && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => setPingsOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500 hover:text-stone-800"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      {pingsOpen ? 'Hide' : 'Show'} {pings.length} Pingbacks &amp; Trackbacks
                    </button>
                    {pingsOpen && (
                      <div className="mt-2 space-y-2">
                        {pings.map((p) => (
                          <div key={p.id || `${p.author}-${p.date}`} className="rounded-lg border border-stone-200/70 bg-stone-50/50 px-3 py-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-stone-700">
                                <span className="mr-1.5 rounded bg-stone-200 px-1 py-0.5 text-[10px] uppercase text-stone-600">
                                  {p.type}
                                </span>
                                {p.author_url && /^https?:\/\//i.test(p.author_url) ? (
                                  <a href={p.author_url} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline">
                                    {p.author}
                                  </a>
                                ) : (
                                  p.author
                                )}
                              </span>
                              <span className="text-[10px] text-stone-400">{p.date}</span>
                            </div>
                            {p.content && <div className="mt-1 text-stone-600">{renderSafeCommentHtml(p.content)}</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </article>

      {/* Click-to-Enlarge Image Lightbox */}
      {activeLightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
          onClick={() => setLightboxIdx(null)}
        >
          <div
            className="relative flex max-h-[92vh] max-w-[92vw] flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxIdx(null)}
              className="absolute -top-10 right-0 inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/20"
              aria-label="Close lightbox"
            >
              <X className="h-4 w-4" /> Close
            </button>

            <img
              src={activeLightbox.fullSrc || activeLightbox.src}
              alt={activeLightbox.alt}
              className="max-h-[80vh] max-w-[88vw] rounded-lg object-contain shadow-2xl"
            />

            <div className="mt-3 flex flex-wrap items-center justify-center gap-4 text-xs text-stone-200">
              {activeLightbox.caption && <span className="italic">{activeLightbox.caption}</span>}
              {lightboxImages.length > 1 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={lightboxIdx === 0}
                    onClick={() => setLightboxIdx((prev) => (prev !== null && prev > 0 ? prev - 1 : prev))}
                    className="rounded-md bg-white/10 p-1 text-white hover:bg-white/20 disabled:opacity-30"
                    aria-label="Previous image"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="font-mono">
                    {(lightboxIdx ?? 0) + 1} / {lightboxImages.length}
                  </span>
                  <button
                    type="button"
                    disabled={lightboxIdx === lightboxImages.length - 1}
                    onClick={() =>
                      setLightboxIdx((prev) =>
                        prev !== null && prev < lightboxImages.length - 1 ? prev + 1 : prev,
                      )
                    }
                    className="rounded-md bg-white/10 p-1 text-white hover:bg-white/20 disabled:opacity-30"
                    aria-label="Next image"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
              <a
                href={activeLightbox.fullSrc || activeLightbox.src}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-teal-300 hover:underline"
              >
                Full resolution <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
