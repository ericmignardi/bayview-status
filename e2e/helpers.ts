import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// Shared steps for the end-to-end tests. The demo accounts are public by design (they're
// shown on the sign-in page in demo mode), so having them here is fine.

export const ADMIN = { email: 'admin@demo.local', password: 'demo-admin' };
export const TECHNICIAN = { email: 'tech@demo.local', password: 'demo-tech' };

/** The CSRF guard header every state-changing API call needs. */
export const CSRF = { 'X-Requested-With': 'bayview-status' };

/** Saved sessions, written by global-setup.ts (git-ignored). */
export const ADMIN_STATE = fileURLToPath(new URL('./.auth/admin.json', import.meta.url));
export const TECHNICIAN_STATE = fileURLToPath(new URL('./.auth/technician.json', import.meta.url));

/** Signs in through the real form, like a person would. Use sparingly: rate-limited. */
export async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/admin/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
}

interface DemoService {
  id: string;
  name: string;
  status: 'OPERATIONAL' | 'OUTAGE' | 'UNKNOWN';
  outageActive: boolean;
  openIncident: { id: string; title: string; status: string } | null;
}

async function demoService(api: APIRequestContext, name: string): Promise<DemoService> {
  const res = await api.get('/api/demo/services');
  expect(res.ok()).toBe(true);
  const { services } = (await res.json()) as { services: DemoService[] };
  const service = services.find((s) => s.name === name);
  if (!service) throw new Error(`No service called "${name}" in the demo`);
  return service;
}

/**
 * Puts a service back to a clean state over the API, so a run that failed halfway (or a
 * reviewer's own clicking) doesn't break the next run: ends a simulated outage, resolves
 * an open incident, and waits until the service is operational again. `api` must carry
 * the admin session (ADMIN_STATE).
 */
export async function resetService(api: APIRequestContext, name: string): Promise<void> {
  let service = await demoService(api, name);
  if (service.outageActive) {
    expect(
      (await api.delete(`/api/demo/services/${service.id}/outage`, { headers: CSRF })).ok(),
    ).toBe(true);
  }
  await expect
    .poll(async () => (service = await demoService(api, name)).status, {
      message: `${name} to be operational again`,
      timeout: 120_000,
      intervals: [5_000],
    })
    .toBe('OPERATIONAL');
  if (service.openIncident) {
    const res = await api.post(`/api/incidents/${service.openIncident.id}/resolve`, {
      headers: CSRF,
      data: { rootCause: 'Closed by the end-to-end tests before a new run.' },
    });
    expect(res.ok()).toBe(true);
  }
}
