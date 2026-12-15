import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE, resetService } from '../helpers.js';
import { writeGif, type Frame } from './gif.js';

// README visuals: screenshots of the status page, the dashboard and an incident, and a GIF
// of the outage → recovery flow on Help Desk (the README's "try the core workflow" story).
// Each GIF frame carries a caption so it reads without the app in front of you.

const OUT = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url));
const SERVICE = 'Help Desk';
const TITLE = `${SERVICE} outage`;
const DETECTION_MS = 120_000;

test.use({ storageState: ADMIN_STATE });

/** Adds a caption bar to the bottom of the page, for the GIF frames. */
async function caption(page: Page, step: string, text: string) {
  await page.evaluate(
    ([s, t]) => {
      document.getElementById('capture-caption')?.remove();
      const bar = document.createElement('div');
      bar.id = 'capture-caption';
      bar.style.cssText =
        'position:fixed;left:0;right:0;bottom:0;z-index:99999;padding:14px 24px;' +
        'background:#0f172a;color:#fff;font:600 17px/1.4 system-ui,sans-serif;' +
        'display:flex;gap:14px;align-items:center;box-shadow:0 -2px 12px rgb(0 0 0/.25)';
      const badge = document.createElement('span');
      badge.textContent = s;
      badge.style.cssText =
        'background:#f59e0b;color:#0f172a;border-radius:999px;padding:2px 10px;font-size:14px';
      bar.append(badge, document.createTextNode(t));
      document.body.append(bar);
    },
    [step, text] as const,
  );
}

async function frame(page: Page, step: string, text: string, holdMs = 2600): Promise<Frame> {
  await caption(page, step, text);
  const png = await page.screenshot();
  await page.evaluate(() => document.getElementById('capture-caption')?.remove());
  return { png, holdMs };
}

async function settled(page: Page) {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByText('Loading…')).toHaveCount(0);
}

const staffNav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Staff navigation' }).getByRole('link', { name }).click();

test('README screenshots and outage → recovery GIF', async ({ page, browser, request }) => {
  mkdirSync(OUT, { recursive: true });
  const frames: Frame[] = [];
  const visitor = await (await browser.newContext()).newPage();

  await resetService(request, SERVICE);

  // 1. All green.
  await visitor.goto('/');
  await settled(visitor);
  await expect(visitor.getByRole('region', { name: 'Systems' })).toBeVisible();
  await visitor.screenshot({ path: `${OUT}status-page.png` });
  frames.push(await frame(visitor, '1', 'Public status page: everything is working.'));

  // 2. Break the Help Desk.
  await page.goto('/admin/demo');
  await settled(page);
  const row = page.getByRole('row').filter({ hasText: SERVICE });
  await row.getByRole('button', { name: 'Simulate outage' }).click();
  await expect(row).toContainText('Outage simulated');
  frames.push(await frame(page, '2', 'IT simulates a Help Desk outage from Demo controls.'));

  // 3. Detected: incident opens, dashboard turns red without a refresh.
  await staffNav(page, 'Dashboard');
  const pinned = page.getByRole('region', { name: /Needs acknowledgement/ });
  await expect(pinned.getByRole('link', { name: TITLE })).toBeVisible({ timeout: DETECTION_MS });
  await page.screenshot({ path: `${OUT}dashboard.png` });
  frames.push(
    await frame(
      page,
      '3',
      '2 failed checks later: incident opened, Discord alerted, live dashboard.',
    ),
  );

  // 4. Acknowledge and tell staff what is going on.
  await pinned.getByRole('link', { name: TITLE }).click();
  await expect(page.getByRole('heading', { name: TITLE, level: 2 })).toBeVisible();
  const incidentPath = new URL(page.url()).pathname;
  const incidentId = incidentPath.split('/').at(-1) ?? '';
  await page.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(page.getByText(/^Acknowledged by Demo Admin/)).toBeVisible();
  await page.getByLabel('New status').selectOption({ label: 'Identified' });
  await page
    .getByLabel('Message')
    .fill("The help desk site is down. We've found the cause and are restarting it.");
  await page.getByRole('button', { name: 'Post public update' }).click();
  await expect(page.getByText(/We've found the cause/).first()).toBeVisible();
  frames.push(await frame(page, '4', 'A technician acknowledges it and posts a public update.'));

  // 5. What employees see.
  await visitor.goto('/');
  await settled(visitor);
  await expect(visitor.getByRole('region', { name: 'Active incidents' })).toContainText(
    "We've found the cause",
  );
  frames.push(
    await frame(visitor, '5', 'Employees see the outage and the update: no hostnames, no errors.'),
  );

  // 6. Fix it: the system notices the recovery by itself.
  await staffNav(page, 'Demo controls');
  await page
    .getByRole('row')
    .filter({ hasText: SERVICE })
    .getByRole('button', { name: 'End outage' })
    .click();
  await page.goto(incidentPath);
  await expect(
    page.getByText(`${SERVICE} has recovered. We're monitoring to make sure it stays stable.`),
  ).toBeVisible({ timeout: DETECTION_MS });
  await settled(page);
  frames.push(
    await frame(page, '6', 'Checks pass again: the incident moves to Monitoring by itself.'),
  );

  // 7. Resolve with a root cause (internal only).
  await page.getByRole('button', { name: 'Resolve…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel('Root cause (internal, required)')
    .fill(
      'osTicket container stopped after a Docker Desktop update; restarted it and set restart: unless-stopped.',
    );
  await dialog
    .getByLabel('Public closing message (optional)')
    .fill('The help desk is working normally again. Thanks for your patience.');
  await dialog.getByRole('button', { name: 'Resolve incident' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Root cause' })).toBeVisible();
  await page.screenshot({ path: `${OUT}incident.png`, fullPage: true });
  frames.push(
    await frame(page, '7', 'Resolved with a root cause. MTTA and MTTR are recorded.', 3200),
  );

  // 8. Back to green, with the incident in the history.
  await visitor.goto(`/incidents/${incidentId}`);
  await settled(visitor);
  frames.push(
    await frame(
      visitor,
      '8',
      'The public incident page keeps the story, without the internal root cause.',
      3200,
    ),
  );

  writeGif(`${OUT}outage-recovery.gif`, frames);

  await visitor.context().close();
});
