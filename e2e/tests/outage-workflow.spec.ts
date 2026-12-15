import { expect, test } from '@playwright/test';
import { ADMIN_STATE, resetService } from '../helpers.js';

// The core workflow (PRD goal 2, US-09 to US-17, US-21): simulate an outage, then follow
// the incident from detection to resolution, in the staff app and on the public pages.
// It runs on Asset Management so it never collides with outages tried by hand on Help Desk.

const SERVICE = 'Asset Management';
const TITLE = `${SERVICE} outage`;
/** Two failed checks at the 20 s demo interval, plus up to 10 s for the worker to reload. */
const DETECTION_MS = 120_000;

// The admin session from global-setup (for the page and for the `request` API calls).
test.use({ storageState: ADMIN_STATE });

test('outage → incident → acknowledge → update → recovery → resolve', async ({
  page,
  browser,
  request,
}) => {
  const stamp = Date.now();
  const publicUpdate = `E2E ${stamp}: our asset tracking system is down; we're restarting it.`;
  const closing = `E2E ${stamp}: asset tracking is working normally again.`;
  const rootCause = `E2E ${stamp}: simulated outage from the end-to-end test.`;

  await test.step('start from a clean service', () => resetService(request, SERVICE));
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();

  await test.step('simulate an outage from Demo controls', async () => {
    await page
      .getByRole('navigation', { name: 'Staff navigation' })
      .getByRole('link', { name: 'Demo controls' })
      .click();
    const row = page.getByRole('row').filter({ hasText: SERVICE });
    await row.getByRole('button', { name: 'Simulate outage' }).click();
    await expect(row).toContainText('Outage simulated');
    await expect(row.getByRole('button', { name: 'End outage' })).toBeVisible();
  });

  let incidentPath = '';
  await test.step('the incident opens and the dashboard shows it without a refresh', async () => {
    await page
      .getByRole('navigation', { name: 'Staff navigation' })
      .getByRole('link', { name: 'Dashboard' })
      .click();
    const pinned = page.getByRole('region', { name: /Needs acknowledgement/ });
    const link = pinned.getByRole('link', { name: TITLE });
    await expect(link).toBeVisible({ timeout: DETECTION_MS });
    await link.click();
    await expect(page.getByRole('heading', { name: TITLE, level: 2 })).toBeVisible();
    incidentPath = new URL(page.url()).pathname;
    expect(incidentPath).toMatch(/^\/admin\/incidents\/[0-9a-f-]{36}$/);
  });
  const incidentId = incidentPath.split('/').at(-1) ?? '';

  await test.step('acknowledge it', async () => {
    await page.getByRole('button', { name: 'Acknowledge' }).click();
    await expect(page.getByText(/^Acknowledged by Demo Admin/)).toBeVisible();
  });

  await test.step('post a public update', async () => {
    await expect(page.getByRole('radio', { name: 'Public' })).toBeChecked();
    await page.getByLabel('New status').selectOption({ label: 'Identified' });
    await page.getByLabel('Message').fill(publicUpdate);
    await page.getByRole('button', { name: 'Post public update' }).click();
    await expect(page.getByText(publicUpdate)).toBeVisible();
  });

  // A separate, signed-out browser: what Bayview staff see.
  const visitor = await browser.newContext();
  const statusPage = await visitor.newPage();

  await test.step('the status page shows the active incident and the update', async () => {
    await statusPage.goto('/');
    const active = statusPage.getByRole('region', { name: 'Active incidents' });
    await expect(active.locator(`a[href="/incidents/${incidentId}"]`).first()).toBeVisible();
    await expect(active).toContainText(publicUpdate);
  });

  await test.step('end the outage: the system moves the incident to Monitoring', async () => {
    await page
      .getByRole('navigation', { name: 'Staff navigation' })
      .getByRole('link', { name: 'Demo controls' })
      .click();
    const row = page.getByRole('row').filter({ hasText: SERVICE });
    await row.getByRole('button', { name: 'End outage' }).click();
    await expect(row.getByRole('button', { name: 'Simulate outage' })).toBeVisible();

    await page.goto(incidentPath);
    await expect(
      page.getByText(`${SERVICE} has recovered. We're monitoring to make sure it stays stable.`),
    ).toBeVisible({ timeout: DETECTION_MS });
  });

  await test.step('resolve it with a root cause', async () => {
    await page.getByRole('button', { name: 'Resolve…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Root cause (internal, required)').fill(rootCause);
    await dialog.getByLabel('Public closing message (optional)').fill(closing);
    await dialog.getByRole('button', { name: 'Resolve incident' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Root cause' })).toBeVisible();
    await expect(page.getByText(rootCause)).toBeVisible();
  });

  await test.step('the status page lists it as past, without the root cause', async () => {
    await statusPage.goto('/');
    await expect(statusPage.getByRole('region', { name: 'Systems' })).toBeVisible();
    await expect(
      statusPage
        .getByRole('region', { name: 'Active incidents' })
        .locator(`a[href="/incidents/${incidentId}"]`),
    ).toHaveCount(0);
    await expect(
      statusPage
        .getByRole('region', { name: /Past incidents/ })
        .locator(`a[href="/incidents/${incidentId}"]`)
        .first(),
    ).toBeVisible();

    await statusPage.goto(`/incidents/${incidentId}`);
    await expect(statusPage.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible();
    await expect(statusPage.getByText(closing)).toBeVisible();
    await expect(statusPage.getByText(publicUpdate)).toBeVisible();
    await expect(statusPage.getByText(rootCause)).toHaveCount(0);
  });

  await visitor.close();
});
