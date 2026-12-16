import { expect, test, type Page } from '@playwright/test';
import type { DashboardResponse } from '@bayview/shared';
import { ADMIN_STATE, TECHNICIAN_STATE } from '../helpers.js';

// Dashboard states the demo never reaches by itself (US-05): no monitors at all, and a
// worker whose heartbeat stopped. The demo always has monitors and a running worker, so
// these tests answer GET /api/dashboard in the browser instead. The API side (when
// `offline` is true) is tested in apps/api/test/dashboard.db.test.ts.

async function fakeDashboard(page: Page, body: Omit<DashboardResponse, 'generatedAt'>) {
  await page.route('**/api/dashboard', (route) =>
    route.fulfill({ json: { ...body, generatedAt: new Date().toISOString() } }),
  );
}

const ONLINE = { heartbeatAt: new Date().toISOString(), offline: false };

test.describe('admin', () => {
  test.use({ storageState: ADMIN_STATE });

  test('no monitors yet: an explanation and an Add monitor button', async ({ page }) => {
    await fakeDashboard(page, { groups: [], checker: ONLINE, pinnedIncidents: [] });
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'No monitors yet', level: 2 })).toBeVisible();
    await expect(page.getByText(/Add a check for a lab service/)).toBeVisible();
    // One in the page header, one in the empty state.
    await expect(page.getByRole('link', { name: 'Add monitor' })).toHaveCount(2);
  });

  test('checker offline: a banner with the last heartbeat', async ({ page }) => {
    const heartbeatAt = new Date(Date.now() - 10 * 60_000).toISOString();
    await fakeDashboard(page, {
      groups: [],
      checker: { heartbeatAt, offline: true },
      pinnedIncidents: [],
    });
    await page.goto('/admin');
    const banner = page.getByRole('alert').filter({ hasText: 'Checker offline' });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Last heartbeat 10 min ago');
    await expect(banner).toContainText('Check that the worker is running');
  });

  test('checker never started: the banner says there is no heartbeat yet', async ({ page }) => {
    await fakeDashboard(page, {
      groups: [],
      checker: { heartbeatAt: null, offline: true },
      pinnedIncidents: [],
    });
    await page.goto('/admin');
    await expect(page.getByRole('alert').filter({ hasText: 'Checker offline' })).toContainText(
      'No heartbeat from the checker yet',
    );
  });
});

test.describe('technician', () => {
  test.use({ storageState: TECHNICIAN_STATE });

  test('no monitors yet: an explanation, no Add monitor button', async ({ page }) => {
    await fakeDashboard(page, { groups: [], checker: ONLINE, pinnedIncidents: [] });
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'No monitors yet', level: 2 })).toBeVisible();
    await expect(page.getByText(/Only IT admins can add monitors/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add monitor' })).toHaveCount(0);
  });
});
