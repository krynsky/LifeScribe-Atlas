/** Human-friendly display labels for internal database enum keys. */

const CONTENT_TYPE_LABELS: Record<string, string> = {
  document: 'Document',
  spreadsheet: 'Spreadsheet',
  presentation: 'Presentation',
  note: 'Note',
  blog_post: 'Blog Post',
  email: 'Email',
  chat_log: 'Chat Log',
  sms_log: 'SMS Log',
  call_log: 'Call Log',
  voicemail: 'Voicemail',
  bookmark: 'Bookmark',
  location_history: 'Location History',
  health_record: 'Health Record',
  financial_record: 'Financial Record',
  genealogy: 'Genealogy',
  social_post: 'Social Post',
  photo: 'Photo',
  video: 'Video',
  audio: 'Audio',
  transcript: 'Transcript',
  web_archive: 'Web Archive',
  other: 'Other',
};

const SOURCE_PLATFORM_LABELS: Record<string, string> = {
  wordpress: 'WordPress',
  google_timeline: 'Google Timeline',
  facebook: 'Facebook',
  instagram: 'Instagram',
  threads: 'Threads',
  twitter: 'Twitter / X',
  google_buzz: 'Google Buzz',
  google_plus: 'Google+',
  posterous: 'Posterous',
  outlook: 'Outlook',
  icq: 'ICQ',
  trillian: 'Trillian',
  digsby: 'Digsby',
  sms_backup: 'SMS Backup',
  google_voice: 'Google Voice',
  quicken: 'Quicken',
  mint: 'Mint',
  simplifi: 'Simplifi',
  schwab: 'Charles Schwab',
  vanguard: 'Vanguard',
  kaiser: 'Kaiser Permanente',
  followmyhealth: 'FollowMyHealth',
  google_health: 'Google Health',
  oura: 'Oura Ring',
  withings: 'Withings',
  wyze: 'Wyze Scale',
  '23andme': '23andMe',
  myheritage: 'MyHeritage',
  ancestry: 'Ancestry',
  geni: 'Geni',
  familysearch: 'FamilySearch',
  workflowy: 'WorkFlowy',
  firefox: 'Firefox',
  delicious: 'Delicious',
  camera_exif: 'Camera (EXIF)',
  local_file: 'Local File',
  gmail: 'Gmail',
  apple_photos: 'Apple Photos',
  google_photos: 'Google Photos',
  whatsapp: 'WhatsApp',
  imessage: 'iMessage',
};

const AVAILABILITY_LABELS: Record<string, string> = {
  available: 'Available',
  missing: 'Missing',
  offline: 'Offline Drive',
};

const EXTRACTION_STATUS_LABELS: Record<string, string> = {
  ready: 'Ready',
  partial: 'Partial',
  metadata_only: 'Metadata Only',
  unsupported: 'Unsupported',
  failed: 'Failed',
};

const PRIVACY_LABELS: Record<string, string> = {
  private: 'Private',
  shareable: 'Shareable',
  publishable: 'Publishable',
  restricted: 'Restricted',
};

function titleizeKey(raw: string): string {
  return raw
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatContentType(value: string | null | undefined): string {
  if (!value) return '';
  return CONTENT_TYPE_LABELS[value] || titleizeKey(value);
}

export function formatSourcePlatform(value: string | null | undefined): string {
  if (!value) return '';
  return SOURCE_PLATFORM_LABELS[value] || titleizeKey(value);
}

export function formatAvailability(value: string | null | undefined): string {
  if (!value) return '';
  return AVAILABILITY_LABELS[value] || titleizeKey(value);
}

export function formatExtractionStatus(value: string | null | undefined): string {
  if (!value) return '';
  return EXTRACTION_STATUS_LABELS[value] || titleizeKey(value);
}

export function formatPrivacyLabel(value: string | null | undefined): string {
  if (!value) return '';
  return PRIVACY_LABELS[value] || titleizeKey(value);
}

const DATE_TYPE_LABELS: Record<string, string> = {
  captured: 'Captured',
  published: 'Published',
  created: 'Created',
  document_date: 'Document Date',
  inferred: 'Inferred',
  trip_start: 'Trip Start',
  trip_end: 'Trip End',
};

export function formatDateType(value: string | null | undefined): string {
  if (!value) return 'Date';
  return DATE_TYPE_LABELS[value] || titleizeKey(value);
}

const LOCATION_KIND_LABELS: Record<string, string> = {
  visit: 'Visit',
  activity: 'Activity',
  point: 'Location',
  trip: 'Trip',
  checkin: 'Check-In',
  residence: 'Residence',
};

export function formatLocationKind(value: string | null | undefined): string {
  if (!value) return 'Visit';
  return LOCATION_KIND_LABELS[value.toLowerCase()] || titleizeKey(value);
}

/**
 * Compute whole-year age at a given ISO date string (YYYY, YYYY-MM, or YYYY-MM-DD...)
 * relative to a birth date (YYYY-MM-DD). Returns null if invalid or before birth.
 */
export function computeAgeAtDate(
  eventDate: string | null | undefined,
  birthDate: string | null | undefined,
): number | null {
  if (!eventDate || !birthDate) return null;
  const bm = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate.trim());
  const em = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(eventDate.trim());
  if (!bm || !em) return null;

  const by = Number(bm[1]);
  const bmo = Number(bm[2]);
  const bd = Number(bm[3]);
  const ey = Number(em[1]);
  const emo = em[2] ? Number(em[2]) : null;
  const ed = em[3] ? Number(em[3]) : null;

  if (ey < by) return null;
  let age = ey - by;
  if (emo !== null) {
    if (emo < bmo || (emo === bmo && ed !== null && ed < bd)) {
      age -= 1;
    }
  }
  return age >= 0 && age <= 130 ? age : null;
}
