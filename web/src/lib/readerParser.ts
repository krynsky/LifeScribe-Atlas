import type { ItemDetail } from '../api/client';
import { formatContentType, formatSourcePlatform } from './labels';

export interface ParsedChatMessage {
  id: string;
  date: string | null; // YYYY-MM-DD
  dateLabel: string | null;
  time: string; // HH:MM or HH:MM:SS
  sender: string;
  initials: string;
  isMe: boolean;
  isSystem: boolean;
  colorIndex: number;
  text: string;
}

export interface ParsedChatResult {
  isStructured: boolean;
  messages: ParsedChatMessage[];
  dates: string[]; // unique YYYY-MM-DD dates in order
  speakers: string[];
}

export interface ParsedEmailResult {
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: string;
  folder: string;
  attachments: string[];
  body: string;
}

// Matches ICQ / generic timestamped chat lines:
//   [1998-03-10 15:22] Calif-male: whats up mark
//   [1998-03-10 15:22:05] Calif-male: whats up mark
//   1998-03-10 15:22 - Calif-male: whats up mark
//   [03/10/1998, 15:22] Calif-male: whats up mark
const CHAT_LINE_RE =
  /^(?:\[(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\]|(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*[-–]\s*)\s*([^:\n]{1,64}):\s*(.*)$/;

const SYSTEM_PREFIX_RE =
  /^\[(Added to Contact List|File Transfer|URL|Chat Request|Auth Request|Auth Granted|Auth Denied|System Message|Contacts|Web Pager|Email Express)\]/i;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function formatReadableDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return isoDate;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return isoDate;
  const dt = new Date(Date.UTC(year, month - 1, day));
  const weekday = WEEKDAY_NAMES[dt.getUTCDay()];
  return `${weekday}, ${MONTH_NAMES[month - 1]} ${day}, ${year}`;
}

export function formatShortDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return isoDate.slice(0, 10);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12) return isoDate.slice(0, 10);
  return `${MONTH_NAMES[month - 1].slice(0, 3)} ${day}, ${year}`;
}

function getInitials(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\s-]/g, '').trim();
  if (!cleaned) return '??';
  const parts = cleaned.split(/[\s-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function parseChatMessages(item: ItemDetail): ParsedChatResult {
  const rawJoined = item.chunks.map((c) => c.text).join('\n');
  if (!rawJoined.trim()) {
    return { isStructured: false, messages: [], dates: [], speakers: [] };
  }

  const meta = item.metadata || {};
  const ownerCandidates = new Set<string>();
  for (const key of ['owner_nick', 'owner_name', 'self_name', 'account_nick']) {
    const val = meta[key];
    if (typeof val === 'string' && val.trim()) {
      ownerCandidates.add(val.trim().toLowerCase());
    }
  }
  ownerCandidates.add('me');
  ownerCandidates.add('you');

  const lines = rawJoined.split(/\r?\n/);
  const messages: ParsedChatMessage[] = [];
  const dateSet = new Set<string>();
  const speakerColorMap = new Map<string, number>();
  let nextColor = 0;

  let currentMsg: ParsedChatMessage | null = null;
  let lastDate: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = CHAT_LINE_RE.exec(line);
    if (match) {
      const dateStr = match[1] || match[3] || null;
      const timeStr = (match[2] || match[4] || '').slice(0, 5);
      const sender = (match[5] || '').trim();
      const body = match[6] || '';

      const senderLower = sender.toLowerCase();
      const isMe = ownerCandidates.has(senderLower);
      const isSystem = SYSTEM_PREFIX_RE.test(body.trim()) || senderLower === 'icq server' || senderLower === 'system';

      if (!speakerColorMap.has(senderLower)) {
        speakerColorMap.set(senderLower, isMe ? 0 : ++nextColor);
      }

      let dateLabel: string | null = null;
      if (dateStr && dateStr !== lastDate) {
        dateLabel = formatReadableDate(dateStr);
        lastDate = dateStr;
        dateSet.add(dateStr);
      }

      currentMsg = {
        id: `msg-${i}`,
        date: dateStr,
        dateLabel,
        time: timeStr,
        sender,
        initials: getInitials(sender),
        isMe,
        isSystem,
        colorIndex: speakerColorMap.get(senderLower) ?? 1,
        text: body,
      };
      messages.push(currentMsg);
    } else if (currentMsg) {
      // Continuation line of previous message
      if (line.trim() !== '' || currentMsg.text.trim() !== '') {
        currentMsg.text = currentMsg.text ? `${currentMsg.text}\n${line}` : line;
      }
    }
  }

  // Consider it structured if we parsed at least 1 timestamped chat line
  const isStructured = messages.length > 0;
  return {
    isStructured,
    messages,
    dates: Array.from(dateSet),
    speakers: Array.from(speakerColorMap.keys()),
  };
}

const EMAIL_HEADER_RE = /^(Folder|From|To|Cc|Bcc|Date|Subject|Attachments(?:\s*\(\d+\))?):\s*(.*)$/i;

export function parseEmailContent(item: ItemDetail): ParsedEmailResult {
  const meta = item.metadata || {};
  const rawJoined = item.chunks.map((c) => c.text).join('\n\n');

  let from = typeof meta.from === 'string' ? meta.from : '';
  let to = typeof meta.to === 'string' ? meta.to : '';
  let cc = typeof meta.cc === 'string' ? meta.cc : '';
  let folder = typeof meta.folder === 'string' ? meta.folder : '';
  let date = item.primary_date || '';
  let subject = item.title || '';
  const attachments: string[] = [];

  if (Array.isArray(meta.attachments)) {
    for (const a of meta.attachments) {
      if (typeof a === 'string') attachments.push(a);
      else if (a && typeof a === 'object' && 'name' in a && typeof (a as { name: unknown }).name === 'string') {
        attachments.push((a as { name: string }).name);
      }
    }
  }

  // Strip leading header lines from raw text if present (as emitted by outlook_pst.py)
  const lines = rawJoined.split(/\r?\n/);
  let bodyStart = 0;
  let foundHeaders = 0;

  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      if (foundHeaders > 0) {
        bodyStart = i + 1;
        break;
      }
      continue;
    }
    const m = EMAIL_HEADER_RE.exec(trimmed);
    if (m) {
      foundHeaders++;
      const key = m[1].toLowerCase();
      const val = m[2].trim();
      if (key === 'from' && !from) from = val;
      else if (key === 'to' && !to) to = val;
      else if (key === 'cc' && !cc) cc = val;
      else if (key === 'folder' && !folder) folder = val;
      else if (key === 'date' && !date) date = val;
      else if (key === 'subject' && !subject) subject = val;
      else if (key.startsWith('attachments') && attachments.length === 0 && val) {
        val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((s) => attachments.push(s));
      }
      bodyStart = i + 1;
    } else {
      break;
    }
  }

  const body = lines.slice(bodyStart).join('\n').trim();
  return {
    subject,
    from,
    to,
    cc,
    date,
    folder,
    attachments,
    body: body || rawJoined.trim(),
  };
}

export function cleanPreviewText(raw: string | null | undefined, contentType?: string): string {
  if (!raw) return '';
  let text = raw.trim();
  if (contentType === 'email') {
    const lines = text.split(/\r?\n/);
    const filtered = lines.filter((l) => !EMAIL_HEADER_RE.test(l.trim()));
    const joined = filtered.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) text = joined;
  }
  return text.replace(/\s+/g, ' ').slice(0, 220);
}

export function getContentTypeBadge(contentType: string, sourcePlatform?: string): {
  label: string;
  className: string;
} {
  const plat = (sourcePlatform || '').toLowerCase();
  if (contentType === 'chat_log') {
    if (plat === 'instagram') {
      return { label: 'Instagram DM', className: 'bg-pink-50 text-pink-800 border-pink-200' };
    }
    if (plat === 'facebook') {
      return { label: 'Messenger', className: 'bg-indigo-50 text-indigo-800 border-indigo-200' };
    }
    if (plat === 'icq') {
      return { label: 'ICQ', className: 'bg-lime-50 text-lime-800 border-lime-300' };
    }
    if (plat === 'whatsapp') {
      return { label: 'WhatsApp', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    }
    if (plat === 'trillian') {
      return { label: 'Trillian', className: 'bg-purple-50 text-purple-800 border-purple-200' };
    }
    if (plat === 'digsby') {
      return { label: 'Digsby', className: 'bg-cyan-50 text-cyan-800 border-cyan-200' };
    }
    if (plat === 'imessage') {
      return { label: 'iMessage', className: 'bg-blue-50 text-blue-700 border-blue-200' };
    }
    const label = plat && plat !== 'local_file' ? formatSourcePlatform(plat) : 'Chat';
    return { label, className: 'bg-teal-50 text-teal-800 border-teal-200' };
  }
  if (contentType === 'sms_log') {
    if (plat === 'google_voice') {
      return { label: 'Google Voice', className: 'bg-teal-50 text-teal-800 border-teal-300' };
    }
    return { label: 'SMS', className: 'bg-violet-50 text-violet-800 border-violet-200' };
  }
  if (contentType === 'voicemail') {
    return { label: 'Voicemail', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  }
  if (contentType === 'call_log') {
    return { label: 'Call', className: 'bg-cyan-50 text-cyan-800 border-cyan-200' };
  }
  if (contentType === 'email') {
    if (plat === 'outlook') {
      return { label: 'Outlook', className: 'bg-blue-50 text-blue-900 border-blue-300' };
    }
    if (plat === 'gmail') {
      return { label: 'Gmail', className: 'bg-red-50 text-red-800 border-red-200' };
    }
    return { label: 'Email', className: 'bg-sky-50 text-sky-800 border-sky-200' };
  }
  if (contentType === 'blog_post') {
    if (plat === 'wordpress') {
      return { label: 'WordPress', className: 'bg-amber-50 text-amber-900 border-amber-300' };
    }
    return { label: 'Blog', className: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  if (contentType === 'note') {
    return { label: 'Note', className: 'bg-yellow-50 text-yellow-900 border-yellow-200' };
  }
  if (contentType === 'social_post') {
    if (plat === 'twitter') {
      return { label: 'Twitter / X', className: 'bg-sky-50 text-sky-800 border-sky-300' };
    }
    if (plat === 'instagram') {
      return { label: 'Instagram', className: 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200' };
    }
    if (plat === 'facebook') {
      return { label: 'Facebook', className: 'bg-blue-50 text-blue-800 border-blue-200' };
    }
    if (plat === 'threads') {
      return { label: 'Threads', className: 'bg-zinc-100 text-zinc-800 border-zinc-300' };
    }
    if (plat === 'google_buzz') {
      return { label: 'Google Buzz', className: 'bg-orange-50 text-orange-800 border-orange-200' };
    }
    if (plat === 'google_plus') {
      return { label: 'Google+', className: 'bg-red-50 text-red-800 border-red-200' };
    }
    if (plat === 'posterous') {
      return { label: 'Posterous', className: 'bg-amber-50 text-amber-800 border-amber-200' };
    }
    const label = plat && plat !== 'local_file' ? formatSourcePlatform(plat) : 'Social';
    return { label, className: 'bg-rose-50 text-rose-800 border-rose-200' };
  }
  if (contentType === 'financial_record') {
    const label = plat && plat !== 'local_file' ? formatSourcePlatform(plat) : 'Financial Record';
    return { label, className: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  }
  if (contentType === 'health_record') {
    const label = plat && plat !== 'local_file' ? formatSourcePlatform(plat) : 'Health Record';
    return { label, className: 'bg-rose-50 text-rose-800 border-rose-200' };
  }
  if (contentType === 'transcript') {
    return { label: 'Transcript', className: 'bg-indigo-50 text-indigo-800 border-indigo-200' };
  }
  if (contentType === 'video' || contentType === 'photo') {
    const suffix = contentType === 'video' ? 'Video' : 'Photo';
    if (plat === 'twitter') {
      return { label: `Twitter / X ${suffix}`, className: 'bg-sky-50 text-sky-800 border-sky-300' };
    }
    if (plat === 'instagram') {
      return { label: `Instagram ${suffix}`, className: 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200' };
    }
    if (plat === 'facebook') {
      return { label: `Facebook ${suffix}`, className: 'bg-blue-50 text-blue-800 border-blue-200' };
    }
    if (plat === 'threads') {
      return { label: `Threads ${suffix}`, className: 'bg-zinc-100 text-zinc-800 border-zinc-300' };
    }
    if (plat === 'google_photos') {
      return { label: `Google Photos ${suffix}`, className: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    }
    if (plat === 'apple_photos') {
      return { label: `Apple ${suffix}`, className: 'bg-rose-50 text-rose-800 border-rose-200' };
    }
    return contentType === 'video'
      ? { label: 'Video', className: 'bg-sky-50 text-sky-800 border-sky-200' }
      : { label: 'Photo', className: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  return { label: formatContentType(contentType), className: 'bg-stone-100 text-stone-700 border-stone-200' };
}
