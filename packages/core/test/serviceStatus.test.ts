import type { MonitorStatus, ServiceStatus } from '@bayview/shared';
import { describe, expect, it } from 'vitest';
import { serviceStatus } from '../src/status/serviceStatus.js';

describe('serviceStatus (worst of active monitors)', () => {
  const table: [MonitorStatus[], ServiceStatus][] = [
    [[], 'UNKNOWN'],
    [['PENDING'], 'UNKNOWN'],
    [['UP'], 'OPERATIONAL'],
    [['UP', 'UP'], 'OPERATIONAL'],
    [['UP', 'PENDING'], 'UNKNOWN'],
    [['DOWN'], 'OUTAGE'],
    [['UP', 'DOWN'], 'OUTAGE'],
    [['PENDING', 'DOWN'], 'OUTAGE'],
    [['PAUSED'], 'UNKNOWN'], // nothing active
    [['UP', 'PAUSED'], 'OPERATIONAL'], // paused is ignored
    [['DOWN', 'PAUSED'], 'OUTAGE'],
  ];

  it.each(table)('%j → %s', (statuses, expected) => {
    expect(serviceStatus(statuses)).toBe(expected);
  });
});
