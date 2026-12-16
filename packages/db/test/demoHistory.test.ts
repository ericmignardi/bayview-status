import { addDays, localDay } from '@bayview/core';
import { describe, expect, it } from 'vitest';
import {
  CHECKS_PER_DAY,
  DEMO_MONITORS,
  HISTORY_DAYS,
  buildDemoPlan,
} from '../src/seed/demoHistory.js';

const TZ = 'America/Toronto';
// 10:30 in Toronto on Dec 15, 2026.
const now = new Date('2026-12-15T15:30:00Z');
const plan = buildDemoPlan({ now, timeZone: TZ });
const today = '2026-12-15';

describe('buildDemoPlan: rollups', () => {
  it('has one row per monitor per day for the 90 days before today', () => {
    expect(plan.dailyUptime).toHaveLength(DEMO_MONITORS.length * HISTORY_DAYS);
    const keys = new Set(plan.dailyUptime.map((d) => `${d.monitorKey}|${d.day}`));
    expect(keys.size).toBe(plan.dailyUptime.length);
    const days = [...new Set(plan.dailyUptime.map((d) => d.day))].sort();
    expect(days[0]).toBe(addDays(today, -HISTORY_DAYS));
    expect(days.at(-1)).toBe(addDays(today, -1));
  });

  it('dips exactly on the days of the auto incidents, for the failing monitor only', () => {
    const row = (key: string, day: string) =>
      plan.dailyUptime.find((d) => d.monitorKey === key && d.day === day);
    // Help Desk: 38 minutes down five days ago.
    expect(row('osticket', addDays(today, -5))).toMatchObject({
      totalChecks: CHECKS_PER_DAY,
      okChecks: CHECKS_PER_DAY - 38,
    });
    expect(row('snipeit', addDays(today, -5))?.okChecks).toBe(CHECKS_PER_DAY);
    expect(row('fw01-wan', addDays(today, -23))?.okChecks).toBe(CHECKS_PER_DAY - 112);
    expect(row('opnsense', addDays(today, -23))?.okChecks).toBe(CHECKS_PER_DAY);
  });

  it('keeps every count and latency plausible', () => {
    for (const d of plan.dailyUptime) {
      expect(d.okChecks).toBeGreaterThanOrEqual(0);
      expect(d.okChecks).toBeLessThanOrEqual(d.totalChecks);
      expect(d.avgLatencyMs).toBeGreaterThan(0);
    }
    const perfectDays = plan.dailyUptime.filter((d) => d.okChecks === d.totalChecks).length;
    expect(perfectDays / plan.dailyUptime.length).toBeGreaterThan(0.98);
  });
});

describe('buildDemoPlan: raw results', () => {
  it('cover local midnight yesterday up to now, every 5 minutes, all OK', () => {
    const times = plan.results.map((r) => r.checkedAt.getTime());
    expect(Math.min(...times)).toBe(new Date('2026-12-14T05:00:00Z').getTime());
    expect(Math.max(...times)).toBeLessThanOrEqual(now.getTime());
    expect(plan.results.every((r) => r.ok)).toBe(true);
    const perMonitor = plan.results.filter((r) => r.monitorKey === 'ldaps').length;
    // 24 h yesterday (288) + 10.5 h today (126) + the 00:00 slot.
    expect(perMonitor).toBe(288 + 126 + 1);
  });

  it("make yesterday's rollup match what the retention job would compute", () => {
    const yesterday = addDays(today, -1);
    for (const m of DEMO_MONITORS) {
      const rows = plan.results.filter(
        (r) => r.monitorKey === m.key && localDay(r.checkedAt, TZ) === yesterday,
      );
      const avg = Math.round(rows.reduce((s, r) => s + r.latencyMs, 0) / rows.length);
      expect(plan.dailyUptime.find((d) => d.monitorKey === m.key && d.day === yesterday)).toEqual({
        monitorKey: m.key,
        day: yesterday,
        totalChecks: rows.length,
        okChecks: rows.length,
        avgLatencyMs: avg,
      });
    }
  });
});

describe('buildDemoPlan: incidents', () => {
  it('has three resolved incidents, one in the last 14 days for the status page', () => {
    expect(plan.incidents).toHaveLength(3);
    for (const i of plan.incidents) {
      expect(i.status).toBe('RESOLVED');
      expect(i.startedAt < i.acknowledgedAt).toBe(true);
      expect(i.acknowledgedAt < i.resolvedAt).toBe(true);
      expect(i.resolvedAt < now).toBe(true);
      expect(i.rootCause.length).toBeGreaterThanOrEqual(20);
      expect(i.updates.at(-1)?.status).toBe('RESOLVED');
      const times = i.updates.map((u) => u.at.getTime());
      expect(times).toEqual([...times].sort((a, b) => a - b));
    }
    const recent = plan.incidents.filter(
      (i) => i.startedAt.getTime() > now.getTime() - 14 * 86_400_000,
    );
    expect(recent).toHaveLength(1);
  });

  it('words the auto incident exactly like the live incident rules', () => {
    const helpDesk = plan.incidents.find((i) => i.service === 'Help Desk');
    expect(helpDesk).toMatchObject({ title: 'Help Desk outage', source: 'AUTO', impact: 'MAJOR' });
    const messages = helpDesk?.updates.map((u) => [u.isPublic, u.author, u.message]);
    expect(messages).toContainEqual([
      false,
      null,
      'Automated: osTicket login page failing: connect ECONNREFUSED 10.10.10.1:8080',
    ]);
    expect(messages).toContainEqual([
      true,
      null,
      "We're aware of a problem with Help Desk and are investigating.",
    ]);
    expect(messages).toContainEqual([
      true,
      null,
      "Help Desk has recovered. We're monitoring to make sure it stays stable.",
    ]);
  });

  it('marks the VPN outage MINOR (one of three monitors) and the manual one MANUAL', () => {
    const vpn = plan.incidents.find((i) => i.service === 'Remote Access (VPN)');
    expect(vpn).toMatchObject({ impact: 'MINOR', source: 'AUTO' });
    const manual = plan.incidents.find((i) => i.source === 'MANUAL');
    expect(manual).toMatchObject({ service: 'Sign-in & Accounts', createdBy: 'TECHNICIAN' });
    expect(manual?.updates[0]).toMatchObject({ isPublic: true, author: 'TECHNICIAN' });
  });

  it('keeps hostnames, IPs and monitor names out of public updates', () => {
    const publicText = plan.incidents
      .flatMap((i) => i.updates.filter((u) => u.isPublic).map((u) => u.message))
      .join('\n');
    for (const internal of ['DC01', 'FW01', '10.10.', 'bayview.internal', 'osTicket', 'ECONN']) {
      expect(publicText).not.toContain(internal);
    }
    for (const m of DEMO_MONITORS) expect(publicText).not.toContain(m.name);
  });

  it('records UP→DOWN→UP status events for each failing monitor', () => {
    expect(plan.statusEvents.map((e) => [e.monitorKey, e.from, e.to])).toEqual([
      ['osticket', 'UP', 'DOWN'],
      ['osticket', 'DOWN', 'UP'],
      ['fw01-wan', 'UP', 'DOWN'],
      ['fw01-wan', 'DOWN', 'UP'],
    ]);
    expect(plan.monitorState.osticket.lastStatusChangeAt).toEqual(plan.statusEvents[1]?.at);
  });
});

it('is deterministic for the same seed', () => {
  const again = buildDemoPlan({ now, timeZone: TZ });
  expect(again.dailyUptime).toEqual(plan.dailyUptime);
  expect(again.results).toEqual(plan.results);
});
