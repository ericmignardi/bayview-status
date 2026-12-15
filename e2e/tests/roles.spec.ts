import { expect, test } from '@playwright/test';
import { ADMIN, TECHNICIAN, TECHNICIAN_STATE, signIn } from '../helpers.js';

// Accounts and roles (US-01, US-02, US-21).

test('the sign-in page shows the demo accounts', async ({ page }) => {
  await page.goto('/admin/sign-in');
  const box = page.getByText('Demo mode · use these accounts').locator('..');
  await expect(box).toContainText(`${ADMIN.email} · ${ADMIN.password}`);
  await expect(box).toContainText(`${TECHNICIAN.email} · ${TECHNICIAN.password}`);
});

test('a wrong password gets the one generic error', async ({ page }) => {
  await page.goto('/admin/sign-in');
  await page.getByLabel('Email').fill(TECHNICIAN.email);
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Email or password is incorrect.');
});

test.describe('as the technician', () => {
  test.use({ storageState: TECHNICIAN_STATE });

  test('is blocked from Users, in the UI and the API', async ({ page }) => {
    await page.goto('/admin');
    const nav = page.getByRole('navigation', { name: 'Staff navigation' });
    await expect(nav.getByRole('link', { name: 'Incidents' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Users' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Demo controls' })).toHaveCount(0);
    await expect(page.getByRole('note').filter({ hasText: 'Demo mode' })).toContainText(
      'An admin can trigger outages',
    );

    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { name: 'Admins only' })).toBeVisible();
    await expect(page.getByText('403 · Forbidden')).toBeVisible();

    // The page shares the browser's session cookie, so this is the technician asking.
    const res = await page.request.get('/api/users');
    expect(res.status()).toBe(403);
  });
});

test('an admin signs in through the form and can open Users and Demo controls', async ({
  page,
}) => {
  await signIn(page, ADMIN);
  const nav = page.getByRole('navigation', { name: 'Staff navigation' });
  await nav.getByRole('link', { name: 'Users' }).click();
  await expect(page.getByRole('heading', { name: 'Users', level: 1 })).toBeVisible();
  await nav.getByRole('link', { name: 'Demo controls' }).click();
  await expect(page.getByRole('heading', { name: 'Demo controls', level: 1 })).toBeVisible();
});
