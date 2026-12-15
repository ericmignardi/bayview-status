import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE } from '../helpers.js';

// PRD §8 accessibility: WCAG 2.1 AA. axe checks every main screen in light and dark
// (contrast included); the keyboard and reduced-motion tests cover what axe can't see.

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function expectNoViolations(page: Page, name: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id} (${v.impact ?? 'n/a'}): ${v.help}\n` +
      v.nodes
        .slice(0, 5)
        .map((n) => `    ${n.target.join(' ')}  ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`)
        .join('\n'),
  );
  expect(summary, `axe violations on ${name}`).toEqual([]);
}

/** Opens a page and waits until its data has loaded (no "Loading…" left). */
async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByText('Loading…')).toHaveCount(0);
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test('public pages', async ({ page }) => {
      await open(page, '/');
      await expect(page.getByRole('region', { name: 'Systems' })).toBeVisible();
      await expectNoViolations(page, `status page (${scheme})`);

      const href = await page.locator('a[href^="/incidents/"]').first().getAttribute('href');
      expect(href).toBeTruthy();
      await open(page, href ?? '/');
      await expectNoViolations(page, `public incident (${scheme})`);

      await open(page, '/admin/sign-in');
      await expectNoViolations(page, `sign-in (${scheme})`);
    });

    test.describe('staff app', () => {
      test.use({ storageState: ADMIN_STATE });

      test('every admin screen', async ({ page }) => {
        for (const path of [
          '/admin',
          '/admin/incidents',
          '/admin/services',
          '/admin/notifications',
          '/admin/users',
          '/admin/audit',
          '/admin/demo',
          '/admin/monitors/new',
        ]) {
          await open(page, path);
          await expectNoViolations(page, `${path} (${scheme})`);
        }

        // Pages reached from lists: an incident and a monitor.
        await open(page, '/admin/incidents?state=resolved');
        await page
          .getByRole('link', { name: /outage|shared drives/ })
          .first()
          .click();
        await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();
        await expectNoViolations(page, `incident detail (${scheme})`);

        await open(page, '/admin');
        await page.getByRole('link', { name: 'LDAPS bind on DC01' }).click();
        await expect(page.getByRole('heading', { name: 'LDAPS bind on DC01' })).toBeVisible();
        await expectNoViolations(page, `monitor detail (${scheme})`);
      });
    });
  });
}

test.describe('keyboard', () => {
  test('the uptime bar is one tab stop, moved with the arrow keys', async ({ page }) => {
    await open(page, '/');
    const firstBar = page
      .getByRole('group')
      .filter({ has: page.getByRole('button') })
      .first();
    const segments = firstBar.getByRole('button');
    // Exactly one segment is in the tab order (roving tabindex).
    await expect(firstBar.locator('[tabindex="0"]')).toHaveCount(1);

    await firstBar.locator('[tabindex="0"]').focus();
    const before = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    await page.keyboard.press('Home');
    await expect(segments.first()).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(segments.nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(segments.last()).toBeFocused();
    expect(before).toBeTruthy();
  });

  test.describe('signed in', () => {
    test.use({ storageState: ADMIN_STATE });

    test('Tab reaches the navigation with a visible focus ring', async ({ page }) => {
      await open(page, '/admin');
      const dashboardLink = page
        .getByRole('navigation', { name: 'Staff navigation' })
        .getByRole('link', { name: 'Dashboard' });
      for (let i = 0; i < 15; i++) {
        await page.keyboard.press('Tab');
        if (await dashboardLink.evaluate((el) => el === document.activeElement)) break;
      }
      await expect(dashboardLink).toBeFocused();
      const outline = await dashboardLink.evaluate((el) => {
        const s = getComputedStyle(el);
        return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
      });
      expect(outline.style).not.toBe('none');
      expect(outline.width).toBeGreaterThanOrEqual(2);
    });

    test('the incident form works from the keyboard', async ({ page }) => {
      await open(page, '/admin/incidents?state=resolved');
      await page
        .getByRole('link', { name: /outage|shared drives/ })
        .first()
        .focus();
      await page.keyboard.press('Enter');
      const note = page.getByLabel('Message');
      await expect(note).toBeVisible();
      await note.focus();
      await expect(note).toBeFocused();
      await page.keyboard.press('Tab');
      // Next stop after the message is a real control (not lost to the page body).
      const tag = await page.evaluate(() => document.activeElement?.tagName);
      expect(['BUTTON', 'SELECT', 'TEXTAREA', 'INPUT', 'A']).toContain(tag);
    });
  });
});

test('reduced motion stops animations', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/');
  const durations = await page.evaluate(() =>
    [...document.querySelectorAll('*')]
      .map((el) => getComputedStyle(el))
      .filter((s) => s.animationName !== 'none')
      .map(
        (s) => parseFloat(s.animationDuration) * (s.animationDuration.endsWith('ms') ? 1 : 1000),
      ),
  );
  for (const ms of durations) expect(ms).toBeLessThan(1);
});
