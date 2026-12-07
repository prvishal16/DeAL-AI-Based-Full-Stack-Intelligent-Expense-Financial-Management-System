import { expect, test } from '@playwright/test';
import { dismissOnboarding } from './helpers';

test('shows the welcome screen and can continue without an account', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your money, made simple.' })).toBeVisible();
  await page.getByRole('button', { name: 'Use without an account' }).click();
  await dismissOnboarding(page);
  await expect(page.locator('.bottom-nav')).toBeVisible();
  await expect(page.locator('.bottom-nav')).toContainText('Expenses');
  await expect(page.locator('.bottom-nav')).toContainText('Income');
  await expect(page.locator('.bottom-nav')).toContainText('Settings');
});

test('creates a local account with recovery codes and signs out', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = `alex-${Date.now()}@example.com`;
  await page.goto('/sign-up');
  await page.locator('#signup-name').fill('Alex');
  await page.locator('#signup-email').fill(email);
  await page.locator('#signup-password').fill('Secret123');
  await page.locator('#signup-confirm').fill('Secret123');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  await expect(page.locator('.recovery-codes li')).toHaveCount(8);
  await page.locator('.recovery-confirm input').check();
  await page.getByRole('button', { name: 'Open DeAl' }).click();

  await dismissOnboarding(page);
  await expect(page.locator('.bottom-nav')).toBeVisible();
  await page.goto('/settings');
  await dismissOnboarding(page);
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(page.getByText(email)).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();

  await expect(page.getByRole('heading', { name: 'Your money, made simple.' })).toBeVisible();
  await page.goto('/sign-in');
  await page.locator('#signin-email').fill(email);
  await page.locator('#signin-password').fill('Secret123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await dismissOnboarding(page);
  await expect(page.locator('.bottom-nav')).toBeVisible();
});
