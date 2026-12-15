import { describe, expect, it } from 'vitest';
import { LOG_REDACT_PATHS } from '../src/logging/redact.js';

describe('LOG_REDACT_PATHS', () => {
  it('covers cookies and the app secrets', () => {
    for (const path of ['req.headers.cookie', '*.password', '*.APP_ENCRYPTION_KEY']) {
      expect(LOG_REDACT_PATHS).toContain(path);
    }
  });
});
