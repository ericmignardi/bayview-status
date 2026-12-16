import {
  addDays,
  dayRange,
  localDay,
  localTimeToUtc,
  planManualIncident,
  planMonitorDown,
  planRecovery,
  planResolve,
  type PlannedUpdate,
} from '@bayview/core';
import type {
  IncidentImpact,
  IncidentSource,
  IncidentStatus,
  MonitorStatus,
  Role,
} from '@bayview/shared';

// The demo's history (US-21), worked out without touching the database so it can be
// unit tested: 90 days of daily rollups with a few dips, the last two days of raw results,
// and three past incidents whose timelines use the same wording as live ones (they're
// built with the real incident rules from packages/core).

/** A simulated monitor, named like the real lab check it stands in for. */
export interface DemoMonitorSpec {
  key: string;
  name: string;
  service: string;
  /** Plausible average latency range in ms. */
  latency: readonly [number, number];
}

export const DEMO_MONITORS = [
  { key: 'ldaps', name: 'LDAPS bind on DC01', service: 'Sign-in & Accounts', latency: [9, 18] },
  {
    key: 'gc',
    name: 'Global catalog (TCP 3269) on DC01',
    service: 'Sign-in & Accounts',
    latency: [2, 6],
  },
  {
    key: 'dns-dc01',
    name: 'DNS dc01.bayview.internal on DC01',
    service: 'Network & DNS',
    latency: [3, 9],
  },
  {
    key: 'dns-helpdesk',
    name: 'DNS helpdesk.bayview.internal on DC01',
    service: 'Network & DNS',
    latency: [3, 9],
  },
  { key: 'osticket', name: 'osTicket login page', service: 'Help Desk', latency: [60, 140] },
  { key: 'snipeit', name: 'Snipe-IT login page', service: 'Asset Management', latency: [90, 190] },
  { key: 'fw01-wan', name: 'Ping FW01 WAN', service: 'Remote Access (VPN)', latency: [1, 4] },
  {
    key: 'opnsense',
    name: 'OPNsense web UI on FW01',
    service: 'Remote Access (VPN)',
    latency: [25, 60],
  },
  {
    key: 'openvpn',
    name: 'OpenVPN TCP 1194 on FW01',
    service: 'Remote Access (VPN)',
    latency: [2, 7],
  },
] as const satisfies readonly DemoMonitorSpec[];

export type DemoMonitorKey = (typeof DEMO_MONITORS)[number]['key'];

/** Historical rollups assume the default 60 s interval: 1,440 checks a day. */
export const CHECKS_PER_DAY = 1440;
/** Raw results for yesterday and today, one every 5 minutes (enough for the sparklines). */
export const RAW_SPACING_MIN = 5;
/** Days of rollups, so the 90-day bar is full (today comes from raw results). */
export const HISTORY_DAYS = 90;

export interface DemoDailyUptime {
  monitorKey: DemoMonitorKey;
  day: string;
  totalChecks: number;
  okChecks: number;
  avgLatencyMs: number;
}

export interface DemoResult {
  monitorKey: DemoMonitorKey;
  checkedAt: Date;
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface DemoStatusEvent {
  monitorKey: DemoMonitorKey;
  from: MonitorStatus;
  to: MonitorStatus;
  at: Date;
}

export interface DemoUpdate extends PlannedUpdate {
  /** null = written by the system, like the worker's own updates. */
  author: Role | null;
  at: Date;
}

export interface DemoIncident {
  title: string;
  service: string;
  impact: IncidentImpact;
  source: IncidentSource;
  status: IncidentStatus;
  startedAt: Date;
  acknowledgedAt: Date;
  acknowledgedBy: Role;
  createdBy: Role | null;
  resolvedAt: Date;
  rootCause: string;
  /** Oldest first. */
  updates: DemoUpdate[];
}

export interface DemoPlan {
  dailyUptime: DemoDailyUptime[];
  results: DemoResult[];
  statusEvents: DemoStatusEvent[];
  incidents: DemoIncident[];
  /** When each monitor last checked and last changed status (for its row on the dashboard). */
  monitorState: Record<DemoMonitorKey, { lastCheckedAt: Date; lastStatusChangeAt: Date }>;
}

/** Small deterministic PRNG (mulberry32), so the same `seed` always gives the same history. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (random: () => number, [min, max]: readonly [number, number]) =>
  min + Math.floor(random() * (max - min + 1));

const minutes = (date: Date, n: number) => new Date(date.getTime() + n * 60_000);

/** A past incident's script, in minutes after it started. */
interface IncidentScript {
  daysAgo: number;
  /** Local start time, minutes after midnight. */
  startMinute: number;
  service: string;
  /** Monitors that fail, how long for, and the error they report. Empty for MANUAL. */
  failing: { keys: readonly DemoMonitorKey[]; durationMin: number; message: string } | null;
  manual?: { title: string; impact: IncidentImpact; createdBy: Role; message: string };
  ack: { afterMin: number; by: Role };
  human: {
    afterMin: number;
    by: Role;
    status: IncidentStatus;
    isPublic: boolean;
    message: string;
  }[];
  resolve: { afterMin: number; by: Role; rootCause: string; publicMessage: string };
}

const SCRIPTS: readonly IncidentScript[] = [
  {
    daysAgo: 5,
    startMinute: 9 * 60 + 12,
    service: 'Help Desk',
    failing: {
      keys: ['osticket'],
      durationMin: 38,
      message: 'connect ECONNREFUSED 10.10.10.1:8080',
    },
    ack: { afterMin: 4, by: 'TECHNICIAN' },
    human: [
      {
        afterMin: 9,
        by: 'TECHNICIAN',
        status: 'IDENTIFIED',
        isPublic: false,
        message:
          'osticket container is Exited (0) since 09:11. Docker Desktop restarted for an update. Starting it again.',
      },
      {
        afterMin: 11,
        by: 'TECHNICIAN',
        status: 'IDENTIFIED',
        isPublic: true,
        message:
          "We've found the cause: the help desk server stopped after an update. We're bringing it back now.",
      },
    ],
    resolve: {
      afterMin: 75,
      by: 'TECHNICIAN',
      rootCause:
        'The osTicket container stopped when Docker Desktop restarted for an update, and it had no restart policy. Added restart: unless-stopped to its compose file.',
      publicMessage:
        'The help desk portal is working normally again. If a ticket you sent this morning is missing, please send it again.',
    },
  },
  {
    daysAgo: 23,
    startMinute: 17 * 60 + 40,
    service: 'Remote Access (VPN)',
    failing: { keys: ['fw01-wan'], durationMin: 112, message: 'Request timed out' },
    ack: { afterMin: 11, by: 'ADMIN' },
    human: [
      {
        afterMin: 20,
        by: 'ADMIN',
        status: 'IDENTIFIED',
        isPublic: false,
        message:
          "FW01 LAN side and web UI fine, WAN gateway doesn't answer. ISP status page lists an outage in our area.",
      },
      {
        afterMin: 24,
        by: 'ADMIN',
        status: 'IDENTIFIED',
        isPublic: true,
        message:
          "Our internet provider has an outage in the Hamilton area. Working from home over VPN may drop; systems in the office aren't affected.",
      },
    ],
    resolve: {
      afterMin: 150,
      by: 'ADMIN',
      rootCause:
        "The ISP had a fibre cut in the area, which took FW01's WAN link down. Nothing to fix on our side; signed up for the ISP's outage notifications.",
      publicMessage: 'Our internet connection is back and remote access is working normally.',
    },
  },
  {
    daysAgo: 61,
    startMinute: 8 * 60 + 5,
    service: 'Sign-in & Accounts',
    failing: null,
    manual: {
      title: "Some staff can't open shared drives",
      impact: 'MINOR',
      createdBy: 'TECHNICIAN',
      message:
        "Some staff get a password error when they open shared drives. We're looking into it.",
    },
    ack: { afterMin: 1, by: 'TECHNICIAN' },
    human: [
      {
        afterMin: 25,
        by: 'TECHNICIAN',
        status: 'IDENTIFIED',
        isPublic: false,
        message:
          "DC01's clock is 7 minutes ahead after the VMware host woke from sleep. Kerberos only allows 5, so tickets are rejected. LDAPS checks still pass because a simple bind doesn't use Kerberos.",
      },
      {
        afterMin: 40,
        by: 'TECHNICIAN',
        status: 'MONITORING',
        isPublic: true,
        message:
          "We've fixed the cause. If you still see the error, sign out of Windows and sign back in.",
      },
    ],
    resolve: {
      afterMin: 120,
      by: 'ADMIN',
      rootCause:
        "DC01's clock drifted 7 minutes after the VMware host resumed from sleep, past Kerberos's 5-minute limit. Resynced the time and set DC01 to sync from an external NTP source.",
      publicMessage: 'Shared drives are working normally again.',
    },
  },
];

/** A few single-check blips (not enough to change status): monitor, days ago, failed checks. */
const BLIPS: readonly [DemoMonitorKey, number, number][] = [
  ['snipeit', 9, 1],
  ['dns-helpdesk', 33, 1],
  ['opnsense', 47, 1],
  ['osticket', 70, 1],
  ['ldaps', 82, 1],
];

function buildIncident(
  script: IncidentScript,
  startedAt: Date,
): { incident: DemoIncident; statusEvents: DemoStatusEvent[] } {
  const statusEvents: DemoStatusEvent[] = [];
  const updates: DemoUpdate[] = [];
  const service = { id: 'demo', name: script.service };
  let status: IncidentStatus = 'INVESTIGATING';
  let title: string;
  let impact: IncidentImpact;
  const source: IncidentSource = script.failing ? 'AUTO' : 'MANUAL';

  if (script.failing) {
    const failing = script.failing;
    const servicesMonitors = DEMO_MONITORS.filter((m) => m.service === script.service);
    const statuses = servicesMonitors.map((m) =>
      (failing.keys as readonly string[]).includes(m.key) ? 'DOWN' : 'UP',
    );
    // With failureThreshold 2 at a 60 s interval, DOWN comes one interval after the first failure.
    const downAt = minutes(startedAt, 1);
    const first = servicesMonitors.find((m) => m.key === failing.keys[0]);
    const plan = planMonitorDown({
      service,
      monitor: { name: first?.name ?? '', message: failing.message },
      monitorStatuses: statuses,
      openIncident: null,
    });
    if (plan.kind !== 'open') throw new Error(`demo script for ${script.service} opens nothing`);
    title = plan.title;
    impact = plan.impact;
    for (const u of plan.updates) updates.push({ ...u, author: null, at: downAt });
    for (const key of failing.keys) {
      statusEvents.push({ monitorKey: key, from: 'UP', to: 'DOWN', at: downAt });
      statusEvents.push({
        monitorKey: key,
        from: 'DOWN',
        to: 'UP',
        at: minutes(startedAt, failing.durationMin + 1),
      });
    }
  } else {
    const manual = script.manual;
    if (!manual) throw new Error('a demo script needs either failing monitors or manual');
    title = manual.title;
    impact = manual.impact;
    const plan = planManualIncident({ message: manual.message });
    updates.push({ ...plan.update, author: manual.createdBy, at: startedAt });
  }

  for (const h of script.human) {
    status = h.status;
    updates.push({
      status: h.status,
      isPublic: h.isPublic,
      message: h.message,
      author: h.by,
      at: minutes(startedAt, h.afterMin),
    });
  }

  if (script.failing) {
    const recovery = planRecovery({
      id: 'demo',
      status,
      source,
      services: [{ ...service, monitorStatuses: ['UP'] }],
    });
    if (recovery) {
      status = recovery.newStatus;
      const at = minutes(startedAt, script.failing.durationMin + 1);
      for (const u of recovery.updates) updates.push({ ...u, author: null, at });
    }
  }

  const resolvedAt = minutes(startedAt, script.resolve.afterMin);
  const resolved = planResolve({ status }, script.resolve);
  updates.push({ ...resolved.update, author: script.resolve.by, at: resolvedAt });
  updates.sort((a, b) => a.at.getTime() - b.at.getTime());

  return {
    incident: {
      title,
      service: script.service,
      impact,
      source,
      status: 'RESOLVED',
      startedAt,
      acknowledgedAt: minutes(startedAt, script.ack.afterMin),
      acknowledgedBy: script.ack.by,
      createdBy: script.manual?.createdBy ?? null,
      resolvedAt,
      rootCause: resolved.rootCause,
      updates,
    },
    statusEvents,
  };
}

/**
 * The whole demo history relative to `now`. Rollups cover the 89 days before yesterday;
 * yesterday and today get raw results instead, and yesterday's rollup is computed from
 * those, exactly as the retention job would, so a retention run changes nothing.
 */
export function buildDemoPlan(opts: { now: Date; timeZone: string; seed?: number }): DemoPlan {
  const { now, timeZone } = opts;
  const random = prng(opts.seed ?? 20261215);
  const today = localDay(now, timeZone);
  const yesterday = addDays(today, -1);

  // Failed checks per monitor per day, from the incidents and blips.
  const failedChecks = new Map<string, number>();
  const addFailures = (key: string, day: string, n: number) => {
    const k = `${key}|${day}`;
    failedChecks.set(k, (failedChecks.get(k) ?? 0) + n);
  };

  const incidents: DemoIncident[] = [];
  const statusEvents: DemoStatusEvent[] = [];
  for (const script of SCRIPTS) {
    const day = addDays(today, -script.daysAgo);
    const startedAt = localTimeToUtc(day, script.startMinute, timeZone);
    const built = buildIncident(script, startedAt);
    incidents.push(built.incident);
    statusEvents.push(...built.statusEvents);
    for (const key of script.failing?.keys ?? []) {
      addFailures(key, day, script.failing?.durationMin ?? 0);
    }
  }
  for (const [key, daysAgo, n] of BLIPS) addFailures(key, addDays(today, -daysAgo), n);
  incidents.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());

  const dailyUptime: DemoDailyUptime[] = [];
  for (const day of dayRange(addDays(today, -2), HISTORY_DAYS - 1)) {
    for (const m of DEMO_MONITORS) {
      const failed = failedChecks.get(`${m.key}|${day}`) ?? 0;
      dailyUptime.push({
        monitorKey: m.key,
        day,
        totalChecks: CHECKS_PER_DAY,
        okChecks: CHECKS_PER_DAY - failed,
        avgLatencyMs: between(random, m.latency),
      });
    }
  }

  // Raw results from local midnight yesterday up to now.
  const results: DemoResult[] = [];
  const from = localTimeToUtc(yesterday, 0, timeZone).getTime();
  const step = RAW_SPACING_MIN * 60_000;
  for (let t = from; t <= now.getTime(); t += step) {
    for (const m of DEMO_MONITORS) {
      results.push({
        monitorKey: m.key,
        checkedAt: new Date(t),
        ok: true,
        latencyMs: between(random, m.latency),
        message: 'Simulated OK',
      });
    }
  }

  // Yesterday's rollup, the same sums the retention job's SQL makes.
  for (const m of DEMO_MONITORS) {
    const rows = results.filter(
      (r) => r.monitorKey === m.key && localDay(r.checkedAt, timeZone) === yesterday,
    );
    const ok = rows.filter((r) => r.ok);
    const avg = ok.length ? ok.reduce((s, r) => s + r.latencyMs, 0) / ok.length : 0;
    dailyUptime.push({
      monitorKey: m.key,
      day: yesterday,
      totalChecks: rows.length,
      okChecks: ok.length,
      avgLatencyMs: Math.round(avg),
    });
  }

  const lastResult = results.at(-1)?.checkedAt ?? now;
  const historyStart = localTimeToUtc(addDays(today, -HISTORY_DAYS), 0, timeZone);
  const monitorState = Object.fromEntries(
    DEMO_MONITORS.map((m) => {
      const lastChange = statusEvents
        .filter((e) => e.monitorKey === m.key)
        .reduce<Date>((latest, e) => (e.at > latest ? e.at : latest), historyStart);
      return [m.key, { lastCheckedAt: lastResult, lastStatusChangeAt: lastChange }];
    }),
  ) as DemoPlan['monitorState'];

  return { dailyUptime, results, statusEvents, incidents, monitorState };
}
