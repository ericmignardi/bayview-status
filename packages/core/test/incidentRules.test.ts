import { describe, expect, it } from 'vitest';
import {
  assertCanAcknowledge,
  DEFAULT_RESOLVED_MESSAGE,
  impactOf,
  IncidentRuleError,
  joinNames,
  planManualIncident,
  planMonitorDown,
  planRecovery,
  planResolve,
  planUpdate,
  type MonitorDownInput,
  type RecoveryCandidate,
} from '../src/incidents/incidentRules.js';

const service = { id: 's1', name: 'Help Desk' };
const down = (patch: Partial<MonitorDownInput> = {}): MonitorDownInput => ({
  service,
  monitor: { name: 'osTicket web', message: 'connect ECONNREFUSED' },
  monitorStatuses: ['DOWN', 'UP'],
  openIncident: null,
  ...patch,
});

describe('planMonitorDown (US-09)', () => {
  it('opens an AUTO-style incident with both system updates when none is open', () => {
    expect(planMonitorDown(down())).toEqual({
      kind: 'open',
      title: 'Help Desk outage',
      impact: 'MINOR',
      status: 'INVESTIGATING',
      updates: [
        {
          status: 'INVESTIGATING',
          isPublic: false,
          message: 'Automated: osTicket web failing: connect ECONNREFUSED',
        },
        {
          status: 'INVESTIGATING',
          isPublic: true,
          message: "We're aware of a problem with Help Desk and are investigating.",
        },
      ],
    });
  });

  it('is MAJOR when every active monitor is down', () => {
    const plan = planMonitorDown(down({ monitorStatuses: ['DOWN', 'DOWN', 'PAUSED'] }));
    expect(plan).toMatchObject({ kind: 'open', impact: 'MAJOR' });
  });

  it('never puts the raw error in the public update', () => {
    const plan = planMonitorDown(down());
    if (plan.kind !== 'open') throw new Error('expected open');
    for (const u of plan.updates.filter((x) => x.isPublic)) {
      expect(u.message).not.toContain('ECONNREFUSED');
      expect(u.message).not.toContain('osTicket web');
    }
  });

  it('does not open a second incident: adds an internal update instead', () => {
    const plan = planMonitorDown(
      down({ openIncident: { id: 'i1', status: 'IDENTIFIED', source: 'AUTO' } }),
    );
    expect(plan).toEqual({
      kind: 'attach',
      incidentId: 'i1',
      newStatus: null,
      updates: [
        {
          status: 'IDENTIFIED',
          isPublic: false,
          message: 'Automated: osTicket web failing: connect ECONNREFUSED',
        },
      ],
    });
  });

  it('attaches to an open MANUAL incident without changing its status', () => {
    const plan = planMonitorDown(
      down({ openIncident: { id: 'i1', status: 'MONITORING', source: 'MANUAL' } }),
    );
    expect(plan).toMatchObject({ kind: 'attach', newStatus: null });
  });

  it('sends an AUTO incident in MONITORING back to INVESTIGATING (US-13 re-failure)', () => {
    const plan = planMonitorDown(
      down({ openIncident: { id: 'i1', status: 'MONITORING', source: 'AUTO' } }),
    );
    expect(plan).toMatchObject({ kind: 'attach', incidentId: 'i1', newStatus: 'INVESTIGATING' });
    if (plan.kind !== 'attach') throw new Error('expected attach');
    expect(plan.updates.map((u) => [u.status, u.isPublic])).toEqual([
      ['INVESTIGATING', false],
      ['INVESTIGATING', true],
    ]);
  });

  it('does nothing when the service is not in OUTAGE', () => {
    expect(planMonitorDown(down({ monitorStatuses: ['UP'] }))).toEqual({ kind: 'none' });
  });

  it('copes with an empty error message', () => {
    const plan = planMonitorDown(down({ monitor: { name: 'Ping', message: '' } }));
    if (plan.kind !== 'open') throw new Error('expected open');
    expect(plan.updates[0]?.message).toBe('Automated: Ping failing: no message');
  });
});

describe('impactOf', () => {
  it.each([
    [['DOWN'], 'MAJOR'],
    [['DOWN', 'UP'], 'MINOR'],
    [['DOWN', 'PENDING'], 'MINOR'],
    [['DOWN', 'PAUSED'], 'MAJOR'],
    [['PAUSED'], 'MINOR'],
  ] as const)('%j → %s', (statuses, impact) => {
    expect(impactOf(statuses)).toBe(impact);
  });
});

describe('planRecovery (US-13)', () => {
  const candidate = (patch: Partial<RecoveryCandidate> = {}): RecoveryCandidate => ({
    id: 'i1',
    status: 'INVESTIGATING',
    source: 'AUTO',
    services: [{ ...service, monitorStatuses: ['UP', 'UP'] }],
    ...patch,
  });

  it('moves to MONITORING with the public recovered update', () => {
    expect(planRecovery(candidate())).toEqual({
      incidentId: 'i1',
      newStatus: 'MONITORING',
      updates: [
        {
          status: 'MONITORING',
          isPublic: true,
          message: "Help Desk has recovered. We're monitoring to make sure it stays stable.",
        },
      ],
    });
  });

  it('also recovers from IDENTIFIED, and ignores paused monitors', () => {
    expect(
      planRecovery(
        candidate({
          status: 'IDENTIFIED',
          services: [{ ...service, monitorStatuses: ['UP', 'PAUSED'] }],
        }),
      ),
    ).not.toBeNull();
  });

  it.each([
    ['a monitor is still down', { services: [{ ...service, monitorStatuses: ['UP', 'DOWN'] }] }],
    ['a monitor is pending', { services: [{ ...service, monitorStatuses: ['UP', 'PENDING'] }] }],
    [
      'another service of the incident is still down',
      {
        services: [
          { ...service, monitorStatuses: ['UP'] },
          { id: 's2', name: 'Asset Inventory', monitorStatuses: ['DOWN'] },
        ],
      },
    ],
    ['it is already MONITORING', { status: 'MONITORING' }],
    ['it is resolved', { status: 'RESOLVED' }],
    ['it is MANUAL', { source: 'MANUAL' }],
    ['it has no services', { services: [] }],
  ] as const)('does nothing when %s', (_, patch) => {
    expect(planRecovery(candidate(patch))).toBeNull();
  });

  it('names every service when several recovered', () => {
    const plan = planRecovery(
      candidate({
        services: [
          { ...service, monitorStatuses: ['UP'] },
          { id: 's2', name: 'Asset Inventory', monitorStatuses: ['UP'] },
        ],
      }),
    );
    expect(plan?.updates[0]?.message).toMatch(/^Help Desk and Asset Inventory have recovered\./);
  });
});

describe('joinNames', () => {
  it.each([
    [[], ''],
    [['A'], 'A'],
    [['A', 'B'], 'A and B'],
    [['A', 'B', 'C'], 'A, B and C'],
  ])('%j → %s', (names, text) => {
    expect(joinNames(names)).toBe(text);
  });
});

describe('planManualIncident (US-15)', () => {
  it('is MANUAL, INVESTIGATING, with a public first update', () => {
    expect(planManualIncident({ message: 'Printers are down' })).toEqual({
      status: 'INVESTIGATING',
      source: 'MANUAL',
      update: { status: 'INVESTIGATING', isPublic: true, message: 'Printers are down' },
    });
  });
});

describe('assertCanAcknowledge (US-11)', () => {
  it('allows an open, unacknowledged incident', () => {
    expect(() =>
      assertCanAcknowledge({ status: 'INVESTIGATING', acknowledgedAt: null }),
    ).not.toThrow();
  });

  it.each([
    ['already acknowledged', { status: 'INVESTIGATING', acknowledgedAt: new Date() }],
    ['resolved', { status: 'RESOLVED', acknowledgedAt: null }],
  ] as const)('refuses when %s', (_, incident) => {
    expect(() => assertCanAcknowledge(incident)).toThrow(IncidentRuleError);
  });
});

describe('planUpdate (US-12)', () => {
  it('changes the status when one is chosen', () => {
    expect(
      planUpdate(
        { status: 'INVESTIGATING' },
        { message: 'Found it', status: 'IDENTIFIED', isPublic: true },
      ),
    ).toEqual({
      newStatus: 'IDENTIFIED',
      statusChanged: true,
      update: { status: 'IDENTIFIED', isPublic: true, message: 'Found it' },
    });
  });

  it('keeps the current status when none is chosen', () => {
    expect(
      planUpdate({ status: 'IDENTIFIED' }, { message: 'Still working', isPublic: false }),
    ).toMatchObject({ newStatus: 'IDENTIFIED', statusChanged: false });
  });

  it('accepts internal notes on a resolved incident (US-14)', () => {
    expect(
      planUpdate({ status: 'RESOLVED' }, { message: 'Follow-up done', isPublic: false }),
    ).toMatchObject({ newStatus: 'RESOLVED', update: { isPublic: false } });
  });

  it.each([
    ['a public update', { message: 'x', isPublic: true }],
    ['a status change', { message: 'x', isPublic: false, status: 'INVESTIGATING' as const }],
  ])('refuses %s on a resolved incident', (_, request) => {
    expect(() => planUpdate({ status: 'RESOLVED' }, request)).toThrow(
      expect.objectContaining({ code: 'BAD_REQUEST' }),
    );
  });
});

describe('planResolve (US-14)', () => {
  const rootCause = 'DNS Server service stopped after Windows Update';

  it('records the root cause and a public closing update', () => {
    expect(
      planResolve(
        { status: 'MONITORING' },
        { rootCause: ` ${rootCause} `, publicMessage: 'Fixed.' },
      ),
    ).toEqual({
      rootCause,
      update: { status: 'RESOLVED', isPublic: true, message: 'Fixed.' },
    });
  });

  it('uses a default closing message when none is given', () => {
    expect(
      planResolve({ status: 'INVESTIGATING' }, { rootCause, publicMessage: '  ' }).update,
    ).toEqual({ status: 'RESOLVED', isPublic: true, message: DEFAULT_RESOLVED_MESSAGE });
  });

  it('needs at least 20 characters of root cause', () => {
    expect(() => planResolve({ status: 'MONITORING' }, { rootCause: 'too short' })).toThrow(
      expect.objectContaining({ code: 'BAD_REQUEST' }),
    );
    expect(() =>
      planResolve({ status: 'MONITORING' }, { rootCause: `   ${'x'.repeat(19)}   ` }),
    ).toThrow(IncidentRuleError);
  });

  it('refuses to resolve twice', () => {
    expect(() => planResolve({ status: 'RESOLVED' }, { rootCause })).toThrow(
      expect.objectContaining({ code: 'CONFLICT' }),
    );
  });
});
