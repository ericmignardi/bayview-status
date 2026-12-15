import type { IncidentImpact, IncidentStatus, ServiceStatus } from '@bayview/shared';
import { describe, expect, it } from 'vitest';
import { overallStatus } from '../src/status/overallStatus.js';

const inc = (status: IncidentStatus, impact: IncidentImpact) => ({ status, impact });

describe('overallStatus', () => {
  it.each<[string, ServiceStatus[], ReturnType<typeof inc>[], string]>([
    ['everything up', ['OPERATIONAL', 'OPERATIONAL'], [], 'OPERATIONAL'],
    ['up, one still pending', ['OPERATIONAL', 'UNKNOWN'], [], 'OPERATIONAL'],
    ['first run', ['UNKNOWN', 'UNKNOWN'], [], 'NO_DATA'],
    ['no public services', [], [], 'NO_DATA'],
    [
      'one of two down',
      ['OUTAGE', 'OPERATIONAL'],
      [inc('INVESTIGATING', 'MINOR')],
      'PARTIAL_OUTAGE',
    ],
    ['every service with data down', ['OUTAGE', 'OUTAGE', 'UNKNOWN'], [], 'MAJOR_OUTAGE'],
    [
      'major-impact incident',
      ['OUTAGE', 'OPERATIONAL'],
      [inc('IDENTIFIED', 'MAJOR')],
      'MAJOR_OUTAGE',
    ],
    // A manual incident ("printers not printing") while every check is fine.
    [
      'manual incident, checks fine',
      ['OPERATIONAL'],
      [inc('INVESTIGATING', 'MINOR')],
      'PARTIAL_OUTAGE',
    ],
    [
      'manual incident on first run',
      ['UNKNOWN'],
      [inc('INVESTIGATING', 'MINOR')],
      'PARTIAL_OUTAGE',
    ],
    // Recovered and being watched: not shown as broken.
    ['incident in monitoring', ['OPERATIONAL'], [inc('MONITORING', 'MAJOR')], 'OPERATIONAL'],
    ['resolved is ignored', ['OPERATIONAL'], [inc('RESOLVED', 'MAJOR')], 'OPERATIONAL'],
  ])('%s', (_name, services, incidents, expected) => {
    expect(overallStatus(services, incidents)).toBe(expected);
  });
});
