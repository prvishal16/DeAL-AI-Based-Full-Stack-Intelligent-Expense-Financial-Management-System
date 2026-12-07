import { expect, test } from '@playwright/test';
import { dismissOnboarding, openAsGuest } from './helpers';

const ROUTES = ['/', '/transactions', '/accounts', '/reports', '/budgets', '/scanner', '/plan', '/settings'];

test.beforeEach(async ({ page }) => {
  await openAsGuest(page);
});

test('dashboard renders without horizontal overflow', async ({ page }) => {
  await page.goto('/');
  await dismissOnboarding(page);
  await expect(page.getByRole('heading', { name: 'Good day' }).first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('mobile pages fit the viewport and keep English navigation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const route of ROUTES) {
    await page.goto(route);
    await dismissOnboarding(page);
    await expect(page.locator('.bottom-nav')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow on ${route}`).toBeLessThanOrEqual(1);
  }
  const bodyText = await page.locator('body').innerText();
  expect(bodyText).not.toMatch(/\b(Bitte|Speichern|Löschen|Abbrechen|Konto|Betrag|Kategorie|Einstellungen|Übersicht|Schulden|Währung|Sicherung)\b/);
});

test('local-only mode never probes the cloud API', async ({ page }) => {
  const cloudRequests: string[] = [];
  page.on('request', (request) => {
    if (/localhost:3000|127\.0\.0\.1:3000/.test(request.url())) cloudRequests.push(request.url());
  });
  await page.goto('/');
  await dismissOnboarding(page);
  await expect(page.getByRole('heading', { name: 'Good day' }).first()).toBeVisible();
  await page.waitForTimeout(1_500);
  expect(cloudRequests).toEqual([]);
});

test('plan is a top-level page above Settings with live-gated checkout', async ({ page }) => {
  await page.goto('/');
  await dismissOnboarding(page);
  const footer = page.locator('.sidebar-footer');
  const planLink = footer.getByRole('link', { name: 'Plan', exact: true });
  const settingsLink = footer.getByRole('link', { name: 'Settings', exact: true });
  await expect(planLink).toBeVisible();
  await expect(settingsLink).toBeVisible();
  const planBox = await planLink.boundingBox();
  const settingsBox = await settingsLink.boundingBox();
  expect(planBox && settingsBox && planBox.y < settingsBox.y).toBe(true);
  await planLink.click();
  await expect(page.getByRole('heading', { name: 'Plan & upgrade', level: 1 })).toBeVisible();
  for (const name of ['free', 'pro_monthly_inr', 'plus_monthly_inr']) {
    await expect(page.locator(`.plan-card[data-plan="${name}"]`)).toBeVisible();
  }
  await expect(page.locator('.plan-card[data-plan="free"]').getByRole('button', { name: 'Current plan' })).toBeDisabled();
  await expect(page.locator('.plan-card[data-plan="pro_monthly_inr"]')).toContainText('499.00');
  await expect(page.locator('.plan-card[data-plan="plus_monthly_inr"]')).toContainText('999.00');
  await expect(page.locator('.plan-card[data-plan="pro_monthly_inr"]').getByRole('button', { name: /Upgrade to Pro/ })).toBeDisabled();
  await expect(page.locator('.plan-card[data-plan="plus_monthly_inr"]').getByRole('button', { name: /Upgrade to Plus/ })).toBeDisabled();
  await expect(page.getByTitle('Stripe Elements sandbox preview for Pro')).toHaveCount(0);
  await expect(page.getByText(/sandbox preview/)).toHaveCount(0);
});

test('quick add opens and requires an ambiguous amount choice', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await dismissOnboarding(page);
  await page.getByRole('button', { name: 'Open quick add actions' }).click();
  const addSheet = page.getByRole('dialog', { name: 'Add' });
  await addSheet.getByRole('button', { name: /Add expense manually/i }).click();
  const form = page.getByRole('dialog', { name: 'New transaction' });
  await expect(form).toBeVisible();
  await form.locator('#tx-amount').fill('1.234');
  const ambiguity = form.locator('#tx-amount-ambiguity');
  await expect(ambiguity).toBeVisible();
  const grouping = ambiguity.getByRole('button', { name: /thousands separator/ });
  await grouping.click();
  await expect(grouping).toHaveAttribute('aria-pressed', 'true');
});
