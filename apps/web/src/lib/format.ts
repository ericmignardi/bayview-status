/** Every time in the UI is shown in Bayview's time zone (PRD §8), whatever the browser's. */
export const DISPLAY_TIME_ZONE = 'America/Toronto';

const dayKey = new Intl.DateTimeFormat('en-CA', {
  timeZone: DISPLAY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const time = new Intl.DateTimeFormat('en-US', {
  timeZone: DISPLAY_TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
});
const timeWithSeconds = new Intl.DateTimeFormat('en-US', {
  timeZone: DISPLAY_TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
});
const monthDay = new Intl.DateTimeFormat('en-US', {
  timeZone: DISPLAY_TIME_ZONE,
  month: 'short',
  day: 'numeric',
});
const full = new Intl.DateTimeFormat('en-US', {
  timeZone: DISPLAY_TIME_ZONE,
  dateStyle: 'medium',
  timeStyle: 'long',
});

const sameDay = (a: Date, b: Date) => dayKey.format(a) === dayKey.format(b);

/** "Today 1:58 PM" or "Dec 14 · 3:40 PM" (design: Users → Last sign-in). */
export function formatDateTime(iso: string | null, now = new Date()): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  return sameDay(date, now)
    ? `Today ${time.format(date)}`
    : `${monthDay.format(date)} · ${time.format(date)}`;
}

/** "2:41:07 PM" today, otherwise "Dec 14 · 4:02 PM" (design: Audit log → Time). */
export function formatLogTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return sameDay(date, now)
    ? timeWithSeconds.format(date)
    : `${monthDay.format(date)} · ${time.format(date)}`;
}

/** Full timestamp for tooltips, e.g. "Dec 15, 2026, 1:58:40 PM EST". */
export function formatFull(iso: string): string {
  return full.format(new Date(iso));
}

/** "Eric Mignardi" → "EM"; "tess" → "TE". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    parts.length >= 2
      ? (parts[0]?.[0] ?? '') + (parts[parts.length - 1]?.[0] ?? '')
      : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}
