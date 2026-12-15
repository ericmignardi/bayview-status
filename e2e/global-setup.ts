import { request } from '@playwright/test';
import { ADMIN, ADMIN_STATE, TECHNICIAN, TECHNICIAN_STATE, CSRF } from './helpers.js';
import { BASE_URL } from './playwright.config.js';

/**
 * 1. Fails fast, with a useful message, when demo mode isn't running.
 * 2. Signs in once per role and saves the session (`e2e/.auth/*.json`), so tests reuse it.
 *    Sign-in is rate-limited to 5 attempts a minute per IP (US-01), and every test signing
 *    in through the form would trip it.
 */
export default async function globalSetup(): Promise<void> {
  let config: unknown;
  try {
    const res = await fetch(`${BASE_URL}/api/public/config`);
    config = await res.json();
  } catch {
    throw new Error(`Nothing answers at ${BASE_URL}. Start demo mode first: npm run demo`);
  }
  if ((config as { demoMode?: unknown }).demoMode !== true) {
    throw new Error(
      `${BASE_URL} isn't running in demo mode. The end-to-end tests need npm run demo.`,
    );
  }

  for (const [account, path] of [
    [ADMIN, ADMIN_STATE],
    [TECHNICIAN, TECHNICIAN_STATE],
  ] as const) {
    const ctx = await request.newContext({ baseURL: BASE_URL });
    let res = await ctx.post('/api/auth/sign-in', { headers: CSRF, data: account });
    if (res.status() === 429) {
      // A run moments ago used up this minute's attempts: wait for the window to reset.
      const waitSec = Number(res.headers()['retry-after'] ?? 60);
      console.log(`Sign-in rate limit reached; waiting ${waitSec} s…`);
      await new Promise((resolve) => setTimeout(resolve, (waitSec + 1) * 1000));
      res = await ctx.post('/api/auth/sign-in', { headers: CSRF, data: account });
    }
    if (!res.ok()) throw new Error(`Signing in as ${account.email} failed: HTTP ${res.status()}`);
    await ctx.storageState({ path });
    await ctx.dispose();
  }
}
