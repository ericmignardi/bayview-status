import { describe, expect, it } from 'vitest';
import { isRetentionDue, retentionCutoffDay } from '../src/retention/retention.js';

const TZ = 'America/Toronto';
// Toronto is UTC−5 in December: 02:00 local = 07:00Z.
const at = (iso: string) => new Date(iso);

describe('isRetentionDue', () => {
  it('runs when it has never run', () => {
    expect(isRetentionDue(null, at('2026-12-15T15:00:00Z'), TZ)).toBe(true);
  });

  it.each([
    // [last run, now, due?]
    ['2026-12-15T07:00:00Z', '2026-12-15T20:00:00Z', false], // ran at 02:00 today
    ['2026-12-15T07:00:00Z', '2026-12-16T06:59:00Z', false], // 01:59 the next night
    ['2026-12-15T07:00:00Z', '2026-12-16T07:00:00Z', true], // 02:00 the next night
    ['2026-12-15T06:30:00Z', '2026-12-15T07:00:00Z', true], // last run 01:30, before 02:00
    // Machine was off at 02:00: it catches up as soon as it starts, any time of day.
    ['2026-12-13T07:00:00Z', '2026-12-15T15:00:00Z', true],
    // Started at 15:00, ran then, so tonight's run is the next one.
    ['2026-12-15T20:00:00Z', '2026-12-16T06:00:00Z', false],
    ['2026-12-15T20:00:00Z', '2026-12-16T07:05:00Z', true],
  ])('last run %s, now %s → %s', (last, now, due) => {
    expect(isRetentionDue(at(last), at(now), TZ)).toBe(due);
  });

  it('follows local time across the spring DST change', () => {
    // 8 Mar 2026: clocks go from 02:00 to 03:00 EDT (UTC−4). 03:00 EDT = 07:00Z.
    expect(isRetentionDue(at('2026-03-07T07:00:00Z'), at('2026-03-08T07:00:00Z'), TZ)).toBe(true);
    // 01:59 EST on the 8th is still the night of the 7th.
    expect(isRetentionDue(at('2026-03-07T07:00:00Z'), at('2026-03-08T06:59:00Z'), TZ)).toBe(false);
  });

  it('accepts another run hour', () => {
    expect(isRetentionDue(at('2026-12-15T07:00:00Z'), at('2026-12-15T09:00:00Z'), TZ, 4)).toBe(
      true,
    );
  });
});

describe('retentionCutoffDay', () => {
  it('keeps today plus RETENTION_DAYS full days', () => {
    expect(retentionCutoffDay(at('2026-12-15T15:00:00Z'), 14, TZ)).toBe('2026-12-01');
  });

  it('uses the local day, not the UTC one', () => {
    // 9 PM on Dec 15 in Toronto is Dec 16 in UTC.
    expect(retentionCutoffDay(at('2026-12-16T02:00:00Z'), 1, TZ)).toBe('2026-12-14');
  });
});
