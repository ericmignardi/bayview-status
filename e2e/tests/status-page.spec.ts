import { expect, test, type Page } from '@playwright/test';

// US-16 / US-17 and PRD §8: public pages never show hostnames, IPs, monitor names or raw
// errors. Checked signed out, on the rendered pages and in the API responses behind them.

/** Monitor and service names from the demo seed that only staff may see. */
const INTERNAL_NAMES = [
  'LDAPS bind on DC01',
  'Global catalog (TCP 3269) on DC01',
  'DNS dc01.bayview.internal on DC01',
  'DNS helpdesk.bayview.internal on DC01',
  'osTicket login page',
  'Snipe-IT login page',
  'Ping FW01 WAN',
  'OPNsense web UI on FW01',
  'OpenVPN TCP 1194 on FW01',
  'App database (TCP)',
  'Web UI (HTTP)',
  'Bayview Status (self-checks)',
];

/** Hostnames, IPs, raw errors and staff-only wording. */
const INTERNAL_PATTERNS = [
  /bayview\.(local|internal)/i,
  /\bDC01\b/,
  /\bFW01\b/,
  /\b10\.10\.\d{1,3}\.\d{1,3}\b/,
  /\b192\.0\.2\.\d{1,3}\b/,
  /ECONN|ETIMEDOUT|ENOTFOUND|Timed out after/,
  /Simulated (OK|outage|failure)/,
  /Automated:/,
  /root ?cause/i,
];

function expectNothingInternal(text: string, where: string) {
  for (const name of INTERNAL_NAMES) {
    expect(text, `${where} mentions "${name}"`).not.toContain(name);
  }
  for (const pattern of INTERNAL_PATTERNS) {
    expect(text, `${where} matches ${String(pattern)}`).not.toMatch(pattern);
  }
}

async function visibleText(page: Page): Promise<string> {
  return page.locator('body').innerText();
}

test('the status page and its API show nothing internal', async ({ page }) => {
  const api = page.waitForResponse((r) => r.url().endsWith('/api/public/status'));
  await page.goto('/');
  const body = await (await api).text();
  await expect(page.getByRole('region', { name: 'Systems' })).toBeVisible();

  expectNothingInternal(await visibleText(page), 'status page');
  expectNothingInternal(body, 'GET /api/public/status');
  await expect(page.getByText('Last updated')).toBeVisible();
});

test('every linked public incident page shows nothing internal', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Systems' })).toBeVisible();
  const hrefs = await page
    .locator('a[href^="/incidents/"]')
    .evaluateAll((links) => [...new Set(links.map((a) => a.getAttribute('href') ?? ''))]);
  // The demo seed always has at least one incident in the last 14 days.
  expect(hrefs.length).toBeGreaterThan(0);

  for (const href of hrefs) {
    const api = page.waitForResponse((r) => r.url().includes('/api/public/incidents/'));
    await page.goto(href);
    const body = await (await api).text();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expectNothingInternal(await visibleText(page), href);
    expectNothingInternal(body, `API for ${href}`);
  }
});
