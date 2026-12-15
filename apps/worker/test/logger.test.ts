import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';

describe('createLogger', () => {
  it('redacts secret fields', () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const log = createLogger('info', sink);
    log.info({ monitor: { name: 'LDAPS DC01', bindPassword: 'hunter2-secret' } }, 'saved');

    const out = lines.join('');
    expect(out).toContain('LDAPS DC01');
    expect(out).toContain('[redacted]');
    expect(out).not.toContain('hunter2-secret');
  });
});
