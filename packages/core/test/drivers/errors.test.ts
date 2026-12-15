import { describe, expect, it } from 'vitest';
import { describeError, errorCode } from '../../src/drivers/errors.js';

const withCode = (message: string, code: string) => Object.assign(new Error(message), { code });

describe('describeError', () => {
  it('uses a friendly message plus the code for known codes', () => {
    expect(describeError(withCode('connect ECONNREFUSED 127.0.0.1:1', 'ECONNREFUSED'))).toBe(
      'Connection refused (ECONNREFUSED)',
    );
  });

  it('unwraps AggregateError and cause chains', () => {
    const inner = withCode('x', 'EHOSTUNREACH');
    expect(describeError(new AggregateError([inner]))).toBe('Host unreachable (EHOSTUNREACH)');
    expect(describeError(new TypeError('fetch failed', { cause: inner }))).toBe(
      'Host unreachable (EHOSTUNREACH)',
    );
    expect(errorCode(new TypeError('fetch failed', { cause: inner }))).toBe('EHOSTUNREACH');
  });

  it('keeps the message for unknown codes and appends the code once', () => {
    expect(describeError(withCode('Something odd', 'EWEIRD'))).toBe('Something odd (EWEIRD)');
    expect(describeError(withCode('EWEIRD happened', 'EWEIRD'))).toBe('EWEIRD happened');
  });

  it('handles non-errors and empty messages', () => {
    expect(describeError('plain string')).toBe('plain string');
    expect(describeError(new Error(''))).toBe('Unknown error');
    expect(errorCode('x')).toBeUndefined();
  });
});
