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

/** "just now", "12 s ago", "4 min ago", "3 h ago", "2 d ago"; "Never" for null. */
export function formatAgo(iso: string | null, now: number = Date.now()): string {
  if (!iso) return 'Never';
  const sec = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (sec < 5) return 'just now';
  if (sec < 60) return `${sec} s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

/** "38 ms", "1.24 s"; "—" when there's no value. */
export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2).replace(/\.?0+$/, '')} s`;
}

/** "100%", "99.95%", "75%"; "—" when there were no checks. */
export function formatUptime(pct: number | null | undefined): string {
  if (pct === null || pct === undefined) return '—';
  return `${Number(pct.toFixed(2))}%`;
}

/** "2:41 PM" in Toronto time. */
export function formatTime(iso: string): string {
  return time.format(new Date(iso));
}

/**
 * A length of time for incidents: "< 1 min", "3 min", "5 h 9 min", "2 d 4 h"; "—" for null
 * (design: Incidents → Duration, MTTA/MTTR).
 */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  const totalMin = Math.floor(Math.max(0, ms) / 60_000);
  if (totalMin < 1) return '< 1 min';
  if (totalMin < 60) return `${totalMin} min`;
  const totalH = Math.floor(totalMin / 60);
  if (totalH < 24) return totalMin % 60 ? `${totalH} h ${totalMin % 60} min` : `${totalH} h`;
  const d = Math.floor(totalH / 24);
  return totalH % 24 ? `${d} d ${totalH % 24} h` : `${d} d`;
}
