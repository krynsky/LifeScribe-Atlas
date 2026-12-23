import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Calendar, Folder, Mail, Paperclip } from 'lucide-react';
import type { ItemDetail } from '../api/client';
import {
  formatReadableDate,
  formatShortDate,
  parseChatMessages,
  parseEmailContent,
  type ParsedChatMessage,
} from '../lib/readerParser';

export type ChatViewMode = 'slack' | 'irc' | 'raw';

interface Props {
  item: ItemDetail;
  viewMode: ChatViewMode;
  highlightQuery: string;
  activeMatchIndex: number;
  onMatchCountChange?: (count: number) => void;
  dateFrom?: string;
  dateTo?: string;
  onAliasClick?: (handle: string) => void;
}

const SPEAKER_PALETTES = [
  // 0 = self / owner
  {
    avatar: 'bg-teal-100 text-teal-800 border-teal-200',
    name: 'text-teal-700',
    pill: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  // 1 = primary contact
  {
    avatar: 'bg-sky-100 text-sky-800 border-sky-200',
    name: 'text-sky-700',
    pill: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  // 2
  {
    avatar: 'bg-violet-100 text-violet-800 border-violet-200',
    name: 'text-violet-700',
    pill: 'bg-violet-50 text-violet-800 border-violet-200',
  },
  // 3
  {
    avatar: 'bg-amber-100 text-amber-800 border-amber-200',
    name: 'text-amber-700',
    pill: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  // 4
  {
    avatar: 'bg-rose-100 text-rose-800 border-rose-200',
    name: 'text-rose-700',
    pill: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  // 5
  {
    avatar: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    name: 'text-emerald-700',
    pill: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
];

function getSpeakerPalette(colorIndex: number) {
  return SPEAKER_PALETTES[colorIndex % SPEAKER_PALETTES.length];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Matches http(s):// URLs or @handle mentions (excluding email addresses via leading boundary)
const TOKEN_RE = /(https?:\/\/[^\s<>()]+)|(^|[\s([{"'`])(@[A-Za-z0-9_][A-Za-z0-9_.-]{0,38})/g;
const TRAILING_PUNCT_RE = /[.,;:!?'"\])}>]+$/;

function HighlightMatchesOnly({ text, query }: { text: string; query: string }) {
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

function HighlightedText({
  text,
  query,
  onAliasClick,
  linkify = true,
}: {
  text: string;
  query: string;
  onAliasClick?: (handle: string) => void;
  linkify?: boolean;
}) {
  if (!linkify) {
    return <HighlightMatchesOnly text={text} query={query} />;
  }

  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let keyIdx = 0;
  TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(text)) !== null) {
    const matchStart = match.index;
    const rawUrl = match[1];
    const aliasPrefix = match[2] ?? '';
    const rawAlias = match[3];

    if (matchStart > lastIndex) {
      nodes.push(
        <HighlightMatchesOnly key={`t-${keyIdx++}`} text={text.slice(lastIndex, matchStart)} query={query} />,
      );
    }

    if (rawUrl) {
      const trailingMatch = TRAILING_PUNCT_RE.exec(rawUrl);
      const trailing = trailingMatch ? trailingMatch[0] : '';
      const cleanUrl = trailing ? rawUrl.slice(0, -trailing.length) : rawUrl;
      nodes.push(
        <a
          key={`u-${keyIdx++}`}
          href={cleanUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all text-teal-700 underline decoration-teal-700/40 underline-offset-2 transition hover:text-teal-900 hover:decoration-teal-900"
        >
          <HighlightMatchesOnly text={cleanUrl} query={query} />
        </a>,
      );
      if (trailing) {
        nodes.push(<HighlightMatchesOnly key={`p-${keyIdx++}`} text={trailing} query={query} />);
      }
    } else if (rawAlias) {
      if (aliasPrefix) {
        nodes.push(<HighlightMatchesOnly key={`ap-${keyIdx++}`} text={aliasPrefix} query={query} />);
      }
      const trailingAliasPunct = /[.,;:!?]+$/.exec(rawAlias);
      const aliasTrailing = trailingAliasPunct ? trailingAliasPunct[0] : '';
      const cleanAlias = aliasTrailing ? rawAlias.slice(0, -aliasTrailing.length) : rawAlias;
      if (onAliasClick && cleanAlias.length > 1) {
        nodes.push(
          <button
            key={`a-${keyIdx++}`}
            type="button"
            onClick={() => onAliasClick(cleanAlias)}
            title={`Open or search ${cleanAlias}`}
            className="inline cursor-pointer font-medium text-sky-700 underline decoration-sky-700/35 underline-offset-2 transition hover:text-sky-900 hover:decoration-sky-900"
          >
            <HighlightMatchesOnly text={cleanAlias} query={query} />
          </button>,
        );
      } else {
        nodes.push(<HighlightMatchesOnly key={`a-${keyIdx++}`} text={cleanAlias} query={query} />);
      }
      if (aliasTrailing) {
        nodes.push(<HighlightMatchesOnly key={`at-${keyIdx++}`} text={aliasTrailing} query={query} />);
      }
    }

    lastIndex = matchStart + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(<HighlightMatchesOnly key={`t-${keyIdx++}`} text={text.slice(lastIndex)} query={query} />);
  }

  return <>{nodes}</>;
}

export function ReaderContent({
  item,
  viewMode,
  highlightQuery,
  activeMatchIndex,
  onMatchCountChange,
  dateFrom,
  dateTo,
  onAliasClick,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [showFullThread, setShowFullThread] = useState(false);

  // Reset full-thread override when switching items or changing the active date filter
  useEffect(() => {
    setShowFullThread(false);
  }, [item.id, dateFrom, dateTo]);

  const isChatType = item.content_type === 'chat_log' || item.content_type === 'sms_log';
  const isEmailType = item.content_type === 'email';
  const hasPlayableAudio =
    !item.parent_item_id &&
    item.availability === 'available' &&
    (item.content_type === 'audio' || Boolean(item.metadata?.paired_audio_file));
  const audioLabel =
    typeof item.metadata?.paired_audio_file === 'string'
      ? item.metadata.paired_audio_file
      : item.title;

  const parsedChat = useMemo(() => (isChatType ? parseChatMessages(item) : null), [item, isChatType]);
  const parsedEmail = useMemo(() => (isEmailType ? parseEmailContent(item) : null), [item, isEmailType]);

  const chatDateSlice = useMemo(() => {
    if (!parsedChat?.isStructured) return null;
    const effFrom = dateFrom?.trim().slice(0, 10) || '';
    const effTo = (dateTo?.trim().slice(0, 10) || '') || effFrom;
    if (!effFrom && !effTo) return null;
    const matching = parsedChat.messages.filter((m) => {
      if (!m.date) return false;
      if (effFrom && m.date < effFrom) return false;
      if (effTo && m.date > effTo) return false;
      return true;
    });
    const isSubset = matching.length > 0 && matching.length < parsedChat.messages.length;
    const firstMatchingDate = matching.find((m) => m.date)?.date || null;
    const label =
      effFrom && effTo && effFrom !== effTo
        ? `${formatShortDate(effFrom)} – ${formatShortDate(effTo)}`
        : formatShortDate(effFrom || effTo);
    return { matching, isSubset, firstMatchingDate, label, totalCount: parsedChat.messages.length };
  }, [parsedChat, dateFrom, dateTo]);

  // When expanding from filtered slice to full thread, jump directly to the first matching date
  useEffect(() => {
    if (!showFullThread || !chatDateSlice?.firstMatchingDate) return;
    const target = chatDateSlice.firstMatchingDate;
    const frame = requestAnimationFrame(() => {
      const el = containerRef.current?.querySelector(`[data-chat-date="${target}"]`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [showFullThread, chatDateSlice?.firstMatchingDate]);

  // Count matches and highlight the active match
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const marks = Array.from(el.querySelectorAll<HTMLElement>('mark[data-reader-match="true"]'));
    onMatchCountChange?.(marks.length);

    marks.forEach((m, idx) => {
      if (idx === activeMatchIndex) {
        m.classList.add('ring-2', 'ring-teal-600', 'bg-amber-300');
      } else {
        m.classList.remove('ring-2', 'ring-teal-600', 'bg-amber-300');
      }
    });

    if (marks.length > 0 && activeMatchIndex >= 0 && activeMatchIndex < marks.length) {
      marks[activeMatchIndex].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightQuery, activeMatchIndex, viewMode, item.id, showFullThread, chatDateSlice, onMatchCountChange]);

  const scrollToDate = (dateStr: string) => {
    const el = containerRef.current?.querySelector(`[data-chat-date="${dateStr}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (!item.chunks || item.chunks.length === 0) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        {hasPlayableAudio && (
          <div className="rounded-2xl border border-teal-200 bg-teal-50/50 p-4">
            <div className="mb-2 text-xs font-semibold text-teal-900">Audio Recording — {audioLabel}</div>
            <audio
              key={item.id}
              controls
              preload="metadata"
              src={`/api/items/${item.id}/audio`}
              className="h-10 w-full"
            />
          </div>
        )}
        <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center">
          <div className="text-sm font-medium text-stone-700">No readable text indexed for this item.</div>
          <p className="mt-1 text-xs text-stone-500">
            Open <strong>Details</strong> in the top right to view file metadata, tags, or run OCR / transcription.
          </p>
        </div>
      </div>
    );
  }

  // RAW VIEW (available for all types)
  if (viewMode === 'raw') {
    return (
      <div ref={containerRef} className="mx-auto max-w-3xl space-y-3">
        <div className="flex items-center justify-between text-xs text-stone-500">
          <span>Raw Indexed Chunks &amp; Transcripts ({item.chunks.length})</span>
          <span className="font-mono text-[11px]">{item.word_count.toLocaleString()} words</span>
        </div>
        {item.chunks.map((ch) => (
          <div key={ch.id} className="rounded-xl border border-stone-200 bg-white p-4 shadow-2xs">
            <div className="mb-2 flex items-center justify-between border-b border-stone-100 pb-1.5 text-[11px] font-medium text-stone-500">
              <span>{ch.locator}</span>
              <span className="font-mono text-[10px] text-stone-400">#{ch.chunk_index + 1}</span>
            </div>
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-stone-800">
              <HighlightedText text={ch.text} query={highlightQuery} onAliasClick={onAliasClick} />
            </pre>
          </div>
        ))}
      </div>
    );
  }

  // CHAT / SMS VIEW (Slack default or IRC compact)
  if (isChatType && parsedChat?.isStructured) {
    const isDateFiltered = Boolean(chatDateSlice?.isSubset && !showFullThread);
    const visibleMessages = isDateFiltered && chatDateSlice ? chatDateSlice.matching : parsedChat.messages;
    const visibleDates = isDateFiltered
      ? Array.from(new Set(visibleMessages.map((m) => m.date).filter((d): d is string => Boolean(d))))
      : parsedChat.dates;

    return (
      <div ref={containerRef} className="space-y-5">
        {/* Date-filter banner for multi-day chat/SMS threads */}
        {chatDateSlice?.isSubset && (
          <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/90 px-3.5 py-2.5 text-xs shadow-2xs">
            <div className="flex items-center gap-2 text-teal-900">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-teal-700" />
              {isDateFiltered ? (
                <span>
                  Showing <strong>{chatDateSlice.matching.length.toLocaleString()}</strong> of{' '}
                  <strong>{chatDateSlice.totalCount.toLocaleString()}</strong> messages for{' '}
                  <strong>{chatDateSlice.label}</strong>
                </span>
              ) : (
                <span>
                  Showing full thread (<strong>{chatDateSlice.totalCount.toLocaleString()}</strong> messages) · jumped
                  to <strong>{chatDateSlice.label}</strong>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowFullThread((v) => !v)}
              className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 transition hover:bg-teal-100"
            >
              {isDateFiltered ? 'Show full thread' : 'Filter to active dates'}
            </button>
          </div>
        )}

        {/* Jump to date bar when visible messages span multiple dates */}
        {visibleDates.length > 1 && (
          <div className="mx-auto w-full max-w-3xl rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 shadow-2xs">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="mr-1 inline-flex shrink-0 items-center gap-1 font-medium text-stone-500">
                <Calendar className="h-3.5 w-3.5 text-teal-700" />
                Jump to date:
              </span>
              {visibleDates.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => scrollToDate(d)}
                  className="shrink-0 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 font-mono text-[11px] text-stone-700 transition hover:border-teal-400 hover:bg-teal-50 hover:text-teal-900"
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        )}

        {viewMode === 'irc' ? (
          /* IRC-STYLE ULTRA-COMPACT TRANSCRIPT */
          <div className="mx-auto w-full max-w-3xl rounded-2xl border border-stone-200 bg-white p-3 shadow-2xs sm:p-4">
            <div className="space-y-0.5">
              {visibleMessages.map((m) => (
                <IrcRow key={m.id} msg={m} query={highlightQuery} onAliasClick={onAliasClick} />
              ))}
            </div>
          </div>
        ) : (
          /* SLACK-STYLE TRANSCRIPT (DEFAULT) */
          <div className="mx-auto w-full max-w-3xl space-y-1">
            {visibleMessages.map((m) => (
              <SlackRow key={m.id} msg={m} query={highlightQuery} onAliasClick={onAliasClick} />
            ))}
          </div>
        )}
      </div>
    );
  }

  // EMAIL VIEW
  if (isEmailType && parsedEmail) {
    return (
      <div ref={containerRef} className="mx-auto max-w-3xl">
        <article className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs">
          <div className="space-y-2 border-b border-stone-200 bg-stone-50/70 px-6 py-4">
            <h2 className="text-lg font-bold tracking-tight text-stone-900">
              <HighlightedText text={parsedEmail.subject} query={highlightQuery} />
            </h2>
            <div className="space-y-1 text-xs text-stone-600">
              {parsedEmail.from && (
                <div className="flex flex-wrap items-baseline gap-1.5">
                  <span className="w-12 shrink-0 font-medium text-stone-400">From</span>
                  <span className="font-medium text-stone-900">
                    <HighlightedText text={parsedEmail.from} query={highlightQuery} />
                  </span>
                </div>
              )}
              {parsedEmail.to && (
                <div className="flex flex-wrap items-baseline gap-1.5">
                  <span className="w-12 shrink-0 font-medium text-stone-400">To</span>
                  <span className="text-stone-700">
                    <HighlightedText text={parsedEmail.to} query={highlightQuery} />
                  </span>
                </div>
              )}
              {parsedEmail.cc && (
                <div className="flex flex-wrap items-baseline gap-1.5">
                  <span className="w-12 shrink-0 font-medium text-stone-400">Cc</span>
                  <span className="text-stone-700">{parsedEmail.cc}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-stone-500">
                {parsedEmail.date && (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="h-3 w-3 text-sky-600" />
                    {formatReadableDate(parsedEmail.date) || parsedEmail.date}
                  </span>
                )}
                {parsedEmail.folder && (
                  <span className="inline-flex items-center gap-1 rounded bg-stone-100 px-1.5 py-0.5 text-stone-600">
                    <Folder className="h-3 w-3" />
                    {parsedEmail.folder}
                  </span>
                )}
              </div>
              {parsedEmail.attachments.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                  <Paperclip className="h-3.5 w-3.5 text-stone-400" />
                  {parsedEmail.attachments.map((att, i) => (
                    <span
                      key={i}
                      className="rounded-md border border-stone-200 bg-white px-2 py-0.5 text-[11px] text-stone-700"
                    >
                      {att}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="px-6 py-5 text-[14.5px] leading-7 whitespace-pre-wrap break-words text-stone-800">
            <HighlightedText text={parsedEmail.body} query={highlightQuery} onAliasClick={onAliasClick} />
          </div>
        </article>
      </div>
    );
  }

  // ARTICLE / BLOG POST / NOTE / DOCUMENT / SOCIAL POST VIEW
  const linkedMediaUris: string[] = Array.isArray(item.metadata?.media_uris)
    ? (item.metadata.media_uris as unknown[]).filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    : [];

  const fullText = item.chunks.map((c) => c.text).join('\n\n');
  const rawParagraphs = fullText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // When inline media is rendered, strip redundant "Media: filename.webp" / "Video: filename.mp4" lines
  const paragraphs = linkedMediaUris.length > 0
    ? rawParagraphs
        .map((p) =>
          p
            .split('\n')
            .filter((ln) => !/^(?:Media(?:\s*\(\d+\))?|Video):\s+\S+/i.test(ln.trim()))
            .join('\n')
            .trim(),
        )
        .filter((p) => p && p !== item.title)
    : rawParagraphs;

  const isVideoUri = (uri: string) => /\.(mp4|mov|m4v|webm|mkv)$/i.test(uri);

  return (
    <div ref={containerRef} className="mx-auto max-w-3xl space-y-4">
      {hasPlayableAudio && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50/50 p-4 shadow-2xs">
          <div className="mb-2 text-xs font-semibold text-teal-900">Audio Recording — {audioLabel}</div>
          <audio
            key={item.id}
            controls
            preload="metadata"
            src={`/api/items/${item.id}/audio`}
            className="h-10 w-full"
          />
        </div>
      )}
      <article className="rounded-2xl border border-stone-200 bg-white px-6 py-7 shadow-2xs sm:px-9">
        <header className="mb-6 border-b border-stone-100 pb-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
            {item.primary_date && <span>{formatReadableDate(item.primary_date)}</span>}
            {item.source_name && (
              <>
                <span>·</span>
                <span>{item.source_name}</span>
              </>
            )}
            <span>·</span>
            <span>{item.word_count.toLocaleString()} words</span>
          </div>
          <h1 className="mt-1.5 text-xl font-bold tracking-tight text-stone-900">
            <HighlightedText text={item.title} query={highlightQuery} onAliasClick={onAliasClick} />
          </h1>
        </header>

        {linkedMediaUris.length > 0 && (
          <div className={`mb-6 grid gap-3 ${linkedMediaUris.length > 1 ? 'sm:grid-cols-2' : ''}`}>
            {linkedMediaUris.map((uri, idx) => {
              const mediaUrl = `/api/items/${item.id}/media/${idx}`;
              const filename = uri.split('/').pop() || `Media ${idx + 1}`;
              return isVideoUri(uri) ? (
                <div key={idx} className="overflow-hidden rounded-xl border border-stone-200 bg-black">
                  <video
                    key={`${item.id}-vid-${idx}`}
                    controls
                    preload="metadata"
                    src={mediaUrl}
                    className="max-h-[540px] w-full object-contain"
                  />
                </div>
              ) : (
                <a
                  key={idx}
                  href={mediaUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="block overflow-hidden rounded-xl border border-stone-200 bg-stone-50"
                  title={`Open full size: ${filename}`}
                >
                  <img
                    src={mediaUrl}
                    alt={item.title || filename}
                    loading="lazy"
                    className="mx-auto max-h-[540px] w-auto object-contain"
                  />
                </a>
              );
            })}
          </div>
        )}

        {paragraphs.length > 0 && (
          <div className="space-y-4 text-[15px] leading-7 text-stone-800">
            {paragraphs.map((p, idx) => (
              <p key={idx} className="whitespace-pre-line break-words">
                <HighlightedText text={p} query={highlightQuery} onAliasClick={onAliasClick} />
              </p>
            ))}
          </div>
        )}
      </article>
    </div>
  );
}

function SlackRow({
  msg,
  query,
  onAliasClick,
}: {
  msg: ParsedChatMessage;
  query: string;
  onAliasClick?: (handle: string) => void;
}) {
  const palette = getSpeakerPalette(msg.colorIndex);
  return (
    <>
      {msg.dateLabel && (
        <div
          data-chat-date={msg.date || undefined}
          className="flex items-center gap-3 pb-2 pt-4 first:pt-0"
        >
          <span className="rounded-full border border-stone-200 bg-white px-3 py-0.5 text-xs font-semibold text-stone-700 shadow-2xs">
            {msg.dateLabel}
          </span>
          <div className="h-px flex-1 bg-stone-200/80" />
        </div>
      )}

      {msg.isSystem ? (
        <div className="flex items-baseline gap-2.5 rounded-lg bg-stone-100/80 px-3 py-1.5 text-xs italic text-stone-500">
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-stone-400">{msg.time}</span>
          <span className="break-words">
            <HighlightedText text={msg.text} query={query} onAliasClick={onAliasClick} />
          </span>
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-white hover:shadow-2xs">
          <div
            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-[11px] font-bold ${palette.avatar}`}
          >
            {msg.initials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className={`text-xs font-semibold ${palette.name}`}>
                {msg.sender}
                {msg.isMe ? ' (You)' : ''}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-stone-400">{msg.time}</span>
            </div>
            <div className="mt-0.5 whitespace-pre-line break-words text-[14px] leading-relaxed text-stone-800">
              <HighlightedText text={msg.text} query={query} onAliasClick={onAliasClick} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function IrcRow({
  msg,
  query,
  onAliasClick,
}: {
  msg: ParsedChatMessage;
  query: string;
  onAliasClick?: (handle: string) => void;
}) {
  const palette = getSpeakerPalette(msg.colorIndex);
  const inlineText = msg.text.replace(/\n/g, ' ↵ ');
  return (
    <>
      {msg.dateLabel && (
        <div
          data-chat-date={msg.date || undefined}
          className="mb-1 border-b border-stone-200 pb-1 pt-3 text-xs font-semibold text-stone-500 first:pt-0"
        >
          — {msg.dateLabel}
        </div>
      )}
      {msg.isSystem ? (
        <div className="flex items-baseline gap-2 px-1.5 py-0.5 text-xs italic text-stone-500">
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-stone-400">{msg.time}</span>
          <span className="break-words">
            * <HighlightedText text={inlineText} query={query} onAliasClick={onAliasClick} />
          </span>
        </div>
      ) : (
        <div className="flex items-baseline gap-2 rounded px-1.5 py-1 text-[13px] leading-snug hover:bg-stone-50">
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-stone-400">{msg.time}</span>
          <span
            className={`w-28 shrink-0 truncate rounded border px-1.5 py-0.2 text-center text-[11px] font-semibold ${palette.pill}`}
            title={msg.isMe ? `${msg.sender} (You)` : msg.sender}
          >
            {msg.sender}
          </span>
          <span className="min-w-0 flex-1 break-words text-stone-800">
            <HighlightedText text={inlineText} query={query} onAliasClick={onAliasClick} />
          </span>
        </div>
      )}
    </>
  );
}
