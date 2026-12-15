// Calendar days in Bayview's time zone (PRD §8: stored in UTC, shown in America/Toronto).
// A "day" is a "YYYY-MM-DD" string, so days compare with plain string comparison and need
// no Date maths across daylight-saving changes. Pure: the time zone is always passed in.

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    // hourCycle h23 gives "00" at midnight (en-CA with hour12: false can give "24").
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

function parts(at: Date, timeZone: string): { day: string; hour: number } {
  const p: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const { type, value } of formatterFor(timeZone).formatToParts(at)) p[type] = value;
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

/** The calendar day `at` falls on in `timeZone`, e.g. "2026-12-15". */
export function localDay(at: Date, timeZone: string): string {
  return parts(at, timeZone).day;
}

/** The hour (0–23) on the wall clock in `timeZone`. */
export function localHour(at: Date, timeZone: string): number {
  return parts(at, timeZone).hour;
}

/** `day` plus `n` calendar days (n may be negative). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** `count` consecutive days ending with `lastDay`, oldest first. */
export function dayRange(lastDay: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(lastDay, i - count + 1));
}
