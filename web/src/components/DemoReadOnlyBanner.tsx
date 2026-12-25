import { Lock } from 'lucide-react';
import { IS_DEMO_MODE } from '../lib/mediaUrls';

interface Props {
  section?: string;
  message?: string;
  compact?: boolean;
}

export function DemoReadOnlyBanner({
  section,
  message,
  compact = false,
}: Props) {
  if (!IS_DEMO_MODE) return null;
  const text =
    message ??
    (section
      ? `Interactive Web Demo — ${section} is read-only here. Browsing, search, filters, and inspection remain fully interactive.`
      : 'Interactive Web Demo — browsing, search, and filtering are enabled; editing and local file operations are disabled.');
  return (
    <div
      className={`flex items-center gap-2 rounded-xl border border-amber-200/90 bg-amber-50/80 text-amber-900 ${
        compact ? 'px-3 py-1.5 text-[11px]' : 'px-3.5 py-2.5 text-xs'
      }`}
    >
      <Lock className="h-3.5 w-3.5 shrink-0 text-amber-700" />
      <span>{text}</span>
    </div>
  );
}
