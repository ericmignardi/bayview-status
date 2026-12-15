import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

// Regenerates the README screenshots and the outage → recovery GIF (docs/screenshots).
// Not part of `npm run test:e2e`. Run it against a fresh `npm run demo`:
//   npm run capture -w @bayview/e2e
export default defineConfig({
  ...base,
  testDir: './capture',
  retries: 0,
  reporter: 'list',
  use: {
    ...base.use,
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    trace: 'off',
    screenshot: 'off',
  },
});
