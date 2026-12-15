import { defineConfig, devices } from '@playwright/test';

// End-to-end tests against demo mode. Start it first with `npm run demo`; the tests use
// the demo accounts and Demo controls, and leave the demo in a clean state.
// E2E_BASE_URL points them somewhere else (default http://localhost:3000).

export const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  // One worker: the tests share one demo database, and the outage test changes it.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // The outage workflow waits for real check intervals (2 failures, then 2 successes).
  timeout: 5 * 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    timezoneId: 'America/Toronto',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Locally, the Edge that ships with Windows: no browser download. CI installs Chromium.
        ...(process.env.CI ? {} : { channel: 'msedge' }),
      },
    },
  ],
});
