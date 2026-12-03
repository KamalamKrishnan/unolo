import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { E2E_PASSWORD } from '../playwright.config';
import { USERS } from './global-setup';

// These tests start signed out and create their own sessions.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe('authentication', () => {
  test('protected pages redirect to login and return after sign-in', async ({ page }) => {
    await page.goto('/attendance/muster');
    await expect(page).toHaveURL(/\/login\?redirect=%2Fattendance%2Fmuster$/);
    await expect(page.getByRole('heading', { name: 'Login' })).toBeVisible();

    await page.getByLabel('Email').fill(USERS.admin);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Login' }).click();
    await expect(page).toHaveURL(/\/attendance\/muster$/);
    await expect(page.getByRole('button', { name: /Account menu/ })).toBeVisible();
  });

  test('validation and wrong-password errors are shown', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Login' }).click();
    await expect(page.getByText('Email is required')).toBeVisible();
    await expect(page.getByText('Password is required')).toBeVisible();

    // A user no other test signs in as, so repeated runs can't lock a shared account.
    await page.getByLabel('Email').fill('field.rep2@example.com');
    await page.getByLabel('Password', { exact: true }).fill('Definitely-wrong-1');
    await page.getByRole('button', { name: 'Login' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Incorrect email or password.' })).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('session survives reload; logout ends it on the server', async ({ page, context }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(USERS.admin);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Login' }).click();
    await expect(page.getByRole('button', { name: /Account menu/ })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: /Account menu/ })).toBeVisible();

    const cookiesBefore = await context.cookies();
    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);

    // Replaying the old refresh cookie must not restore the session.
    const rt = cookiesBefore.find((c) => c.name === 'fo_rt');
    expect(rt).toBeTruthy();
    const replay = await page.request.post('/api/v1/auth/refresh', { headers: { Cookie: `fo_rt=${rt!.value}`, Origin: new URL(page.url()).origin } });
    expect(replay.status()).toBe(401);
  });

  test('a signed-in user visiting /login is sent to the app', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(USERS.mp);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Login' }).click();
    await expect(page.getByRole('button', { name: /Account menu/ })).toBeVisible();
    await page.goto('/login');
    await expect(page).toHaveURL(/localhost:\d+\/$/);
  });

  test('open redirects are ignored', async ({ page }) => {
    await page.goto('/login?redirect=//evil.example/x');
    await page.getByLabel('Email').fill(USERS.admin);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Login' }).click();
    await expect(page).toHaveURL(/localhost:\d+\/$/);
  });

  test('forgot password flow responds without revealing accounts', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgot Password?' }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await page.getByLabel('Email').fill('nobody-here@example.com');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'If an account exists' })).toBeVisible();
  });

  test('reset page rejects an invalid token', async ({ page }) => {
    await page.goto('/reset-password?token=short');
    await expect(page.getByRole('heading', { name: 'Reset link not valid' })).toBeVisible();
    await page.goto('/reset-password?token=this-token-is-long-enough-but-not-real-1234');
    await page.getByLabel('New password', { exact: true }).fill('Good-pass-123');
    await page.getByLabel('Confirm new password', { exact: true }).fill('Good-pass-123');
    await page.getByRole('button', { name: 'Update password' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'invalid or has expired' })).toBeVisible();
  });

  test('single sign-on is visibly not configured', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByText('(not configured)')).toBeAttached();
    await expect(page.locator('[aria-disabled="true"]', { hasText: 'Continue with Single Sign-On' })).toBeVisible();
  });

  test('login page has no serious accessibility violations', async ({ page }) => {
    await page.goto('/login');
    await page.waitForTimeout(800);
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious.map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
  });
});
