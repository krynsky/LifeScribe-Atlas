import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Link2 } from 'lucide-react';

export interface TocHeading {
  level: number;
  text: string;
  id: string;
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

export function slugifyHeading(text: string, seen: Map<string, number>): string {
  const base = stripInlineMarkdown(text)
    .toLowerCase()
    .replace(/&amp;/g, 'and')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-') || 'section';
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

export function extractToc(markdown: string): TocHeading[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const seen = new Map<string, number>();
  const headings: TocHeading[] = [];
  let inFence = false;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,4})\s+(.+?)\s*#*$/.exec(line);
    if (!match) continue;
    const level = match[1].length;
    const rawText = match[2].trim();
    const id = slugifyHeading(rawText, seen);
    if (level >= 2 && level <= 3) {
      headings.push({ level, text: stripInlineMarkdown(rawText), id });
    }
  }
  return headings;
}

function highlightText(text: string, query: string): ReactNode {
  const trimmed = query.trim();
  if (!trimmed || trimmed.length < 2) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="rounded bg-amber-200/80 px-0.5 text-stone-900">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

function renderInline(
  text: string,
  highlightQuery = '',
  onCitationClick?: (marker: string) => void,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|~~[^~]+~~|\[[^\]]+\]\([^)]+\)|\[S\d+\])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        <span key={`t-${keyIdx++}`}>
          {highlightText(text.slice(lastIndex, match.index), highlightQuery)}
        </span>,
      );
    }

    const token = match[0];
    if (/^\[S\d+\]$/.test(token)) {
      const marker = token.slice(1, -1);
      if (onCitationClick) {
        nodes.push(
          <button
            key={`cit-${keyIdx++}`}
            type="button"
            onClick={() => onCitationClick(marker)}
            className="mx-0.5 inline-flex items-center rounded bg-teal-100 px-1.5 py-0.2 align-baseline font-mono text-[11px] font-semibold text-teal-900 transition-colors hover:bg-teal-200 hover:text-teal-950"
            title={`Inspect source ${token}`}
          >
            {token}
          </button>,
        );
      } else {
        nodes.push(
          <span key={`cit-${keyIdx++}`} className="font-mono text-[0.88em] font-semibold text-teal-800">
            {token}
          </span>,
        );
      }
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const code = token.slice(1, -1);
      nodes.push(
        <code
          key={`c-${keyIdx++}`}
          className="rounded-md border border-stone-200/90 bg-stone-100 px-1.5 py-0.5 font-mono text-[0.84em] text-teal-900"
        >
          {highlightText(code, highlightQuery)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-stone-900">
          {renderInline(token.slice(2, -2), highlightQuery, onCitationClick)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={`i-${keyIdx++}`} className="italic text-stone-800">
          {renderInline(token.slice(1, -1), highlightQuery, onCitationClick)}
        </em>,
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <del key={`s-${keyIdx++}`} className="text-stone-500 line-through">
          {renderInline(token.slice(2, -2), highlightQuery, onCitationClick)}
        </del>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const label = linkMatch[1];
        const href = linkMatch[2].trim();
        if (href.startsWith('/')) {
          nodes.push(
            <Link
              key={`l-${keyIdx++}`}
              to={href}
              className="font-medium text-teal-700 underline decoration-teal-300 underline-offset-2 hover:text-teal-900 hover:decoration-teal-600"
            >
              {renderInline(label, highlightQuery, onCitationClick)}
            </Link>,
          );
        } else if (href.startsWith('#')) {
          nodes.push(
            <a
              key={`a-${keyIdx++}`}
              href={href}
              className="font-medium text-teal-700 underline decoration-teal-300 underline-offset-2 hover:text-teal-900 hover:decoration-teal-600"
            >
              {renderInline(label, highlightQuery, onCitationClick)}
            </a>,
          );
        } else {
          nodes.push(
            <a
              key={`e-${keyIdx++}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-teal-700 underline decoration-teal-300 underline-offset-2 hover:text-teal-900 hover:decoration-teal-600"
            >
              {renderInline(label, highlightQuery, onCitationClick)}
            </a>,
          );
        }
      }
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(
      <span key={`t-${keyIdx++}`}>
        {highlightText(text.slice(lastIndex), highlightQuery)}
      </span>,
    );
  }

  return nodes;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-stone-200 bg-stone-900 text-stone-100 shadow-2xs">
      <div className="flex items-center justify-between border-b border-stone-800 bg-stone-950/60 px-3.5 py-1.5 text-[11px] text-stone-400">
        <span className="font-mono uppercase tracking-wider">{lang || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-stone-300 transition-colors hover:bg-stone-800 hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-relaxed text-stone-100">
        <code>{code}</code>
      </pre>
    </div>
  );
}

interface ListItemNode {
  text: string;
  children: ListBlockNode[];
}

interface ListBlockNode {
  ordered: boolean;
  items: ListItemNode[];
}

function parseListBlock(
  lines: string[],
  startIndex: number,
  baseIndent: number,
): { list: ListBlockNode; nextIndex: number } {
  const firstLine = lines[startIndex];
  const ordered = /^\s*\d+\.\s+/.test(firstLine);
  const items: ListItemNode[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      // Allow a single blank line only if followed by another list item at same/deeper indent
      if (i + 1 < lines.length && /^\s*(?:[-*+]\s+|\d+\.\s+)/.test(lines[i + 1])) {
        const nextIndent = lines[i + 1].match(/^(\s*)/)?.[1].length ?? 0;
        if (nextIndent >= baseIndent) {
          i += 1;
          continue;
        }
      }
      break;
    }

    const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
    if (indent < baseIndent) break;

    const ulMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
    const olMatch = /^\s*\d+\.\s+(.*)$/.exec(line);
    const isListLine = Boolean(ulMatch || olMatch);

    if (indent > baseIndent && isListLine) {
      const sub = parseListBlock(lines, i, indent);
      if (items.length > 0) {
        items[items.length - 1].children.push(sub.list);
      } else {
        items.push({ text: '', children: [sub.list] });
      }
      i = sub.nextIndex;
      continue;
    }

    if (indent === baseIndent && isListLine) {
      const lineOrdered = Boolean(olMatch);
      if (lineOrdered !== ordered) break;
      const text = (olMatch ? olMatch[1] : ulMatch![1]).trim();
      items.push({ text, children: [] });
      i += 1;
      continue;
    }

    // Continuation line for the previous list item
    if (items.length > 0 && indent > baseIndent) {
      items[items.length - 1].text += ` ${line.trim()}`;
      i += 1;
      continue;
    }

    break;
  }

  return { list: { ordered, items }, nextIndex: i };
}

function renderList(
  list: ListBlockNode,
  keyPrefix: string,
  highlightQuery: string,
  onCitationClick?: (marker: string) => void,
  compact = false,
): ReactNode {
  const Tag = list.ordered ? 'ol' : 'ul';
  const sz = compact ? 'text-sm' : 'text-[15px]';
  const listClass = list.ordered
    ? `my-2 ml-5 list-decimal space-y-1 ${sz} leading-relaxed text-stone-700 marker:font-medium marker:text-stone-500`
    : `my-2 ml-5 list-disc space-y-1 ${sz} leading-relaxed text-stone-700 marker:text-teal-600`;

  return (
    <Tag key={keyPrefix} className={listClass}>
      {list.items.map((item, idx) => (
        <li key={`${keyPrefix}-${idx}`} className="pl-1">
          {item.text && <span>{renderInline(item.text, highlightQuery, onCitationClick)}</span>}
          {item.children.map((child, cIdx) =>
            renderList(child, `${keyPrefix}-${idx}-c${cIdx}`, highlightQuery, onCitationClick, compact),
          )}
        </li>
      ))}
    </Tag>
  );
}

function splitTableRow(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

export function MarkdownRenderer({
  content,
  highlightQuery = '',
  onCitationClick,
  compact = false,
}: {
  content: string;
  highlightQuery?: string;
  onCitationClick?: (marker: string) => void;
  compact?: boolean;
}) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const seenSlugs = new Map<string, number>();
  const elements: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^\s*```(\S*)\s*$/.exec(line);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      elements.push(<CodeBlock key={`code-${i}`} code={codeLines.join('\n')} lang={lang} />);
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      elements.push(<hr key={`hr-${i}`} className="my-7 border-stone-200" />);
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+?)\s*#*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawText = headingMatch[2].trim();
      const id = slugifyHeading(rawText, seenSlugs);

      if (level === 1) {
        elements.push(
          <h1
            key={`h1-${i}`}
            id={id}
            className={
              compact
                ? 'mt-3 mb-1.5 text-base font-bold tracking-tight text-stone-900 first:mt-0'
                : 'scroll-mt-20 text-2xl font-bold tracking-tight text-stone-900 sm:text-3xl'
            }
          >
            {renderInline(rawText, highlightQuery, onCitationClick)}
          </h1>,
        );
      } else if (level === 2) {
        elements.push(
          <h2
            key={`h2-${i}`}
            id={id}
            className={
              compact
                ? 'mt-4 mb-1.5 border-b border-stone-200 pb-1 text-[15px] font-bold tracking-tight text-stone-900 first:mt-0'
                : 'group mt-10 mb-3 flex scroll-mt-20 items-center gap-2 border-b border-stone-200 pb-2 text-xl font-bold tracking-tight text-stone-900'
            }
          >
            <span>{renderInline(rawText, highlightQuery, onCitationClick)}</span>
            {!compact && (
              <a
                href={`#${id}`}
                aria-label={`Link to ${stripInlineMarkdown(rawText)}`}
                className="text-stone-300 opacity-0 transition-opacity hover:text-teal-700 group-hover:opacity-100"
              >
                <Link2 className="h-4 w-4" />
              </a>
            )}
          </h2>,
        );
      } else if (level === 3) {
        elements.push(
          <h3
            key={`h3-${i}`}
            id={id}
            className={
              compact
                ? 'mt-3 mb-1 text-sm font-semibold text-stone-900 first:mt-0'
                : 'group mt-6 mb-2 flex scroll-mt-20 items-center gap-1.5 text-base font-semibold text-stone-900'
            }
          >
            <span>{renderInline(rawText, highlightQuery, onCitationClick)}</span>
            {!compact && (
              <a
                href={`#${id}`}
                aria-label={`Link to ${stripInlineMarkdown(rawText)}`}
                className="text-stone-300 opacity-0 transition-opacity hover:text-teal-700 group-hover:opacity-100"
              >
                <Link2 className="h-3.5 w-3.5" />
              </a>
            )}
          </h3>,
        );
      } else {
        elements.push(
          <h4
            key={`h4-${i}`}
            id={id}
            className="mt-3 mb-1 scroll-mt-20 text-xs font-semibold uppercase tracking-wide text-stone-700"
          >
            {renderInline(rawText, highlightQuery, onCitationClick)}
          </h4>,
        );
      }
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      elements.push(
        <blockquote
          key={`bq-${i}`}
          className="my-4 rounded-r-xl border-l-4 border-teal-600 bg-teal-50/70 px-4 py-3 text-sm leading-relaxed text-teal-950"
        >
          {quoteLines.map((ql, idx) => (
            <p key={idx} className={idx > 0 ? 'mt-1.5' : ''}>
              {renderInline(ql, highlightQuery, onCitationClick)}
            </p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const sepCells = splitTableRow(lines[i + 1]);
      const aligns = sepCells.map((cell) => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        if (left && right) return 'text-center';
        if (right) return 'text-right';
        return 'text-left';
      });
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }

      elements.push(
        <div
          key={`tbl-${i}`}
          className="my-4 overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-2xs"
        >
          <table className="min-w-full divide-y divide-stone-200 text-sm">
            <thead className="bg-stone-50">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className={`px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-stone-600 ${aligns[hIdx] || 'text-left'}`}
                  >
                    {renderInline(h, highlightQuery, onCitationClick)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-stone-50/70">
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className={`px-3.5 py-2.5 align-top text-stone-700 ${aligns[cIdx] || 'text-left'}`}
                    >
                      {renderInline(row[cIdx] || '', highlightQuery, onCitationClick)}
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

    // Lists
    if (/^\s*(?:[-*+]\s+|\d+\.\s+)/.test(line)) {
      const baseIndent = line.match(/^(\s*)/)?.[1].length ?? 0;
      const { list, nextIndex } = parseListBlock(lines, i, baseIndent);
      elements.push(renderList(list, `list-${i}`, highlightQuery, onCitationClick, compact));
      i = nextIndex;
      continue;
    }

    // Paragraph (collect contiguous plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*```/.test(lines[i]) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(lines[i]) &&
      !/^\s*(?:[-*+]\s+|\d+\.\s+)/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    elements.push(
      <p
        key={`p-${i}`}
        className={
          compact
            ? 'my-2 text-sm leading-relaxed text-stone-800 first:mt-0 last:mb-0'
            : 'my-3 text-[15px] leading-relaxed text-stone-700'
        }
      >
        {renderInline(paraLines.join(' '), highlightQuery, onCitationClick)}
      </p>,
    );
  }

  return <div className="markdown-body">{elements}</div>;
}
