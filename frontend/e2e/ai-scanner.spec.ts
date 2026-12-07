import { expect, test } from '@playwright/test';
import { dismissOnboarding, openAsGuest } from './helpers';

test('browser AI scanner reads and saves a receipt without uploading it', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 420, height: 900 });
  await openAsGuest(page);
  await page.goto('/scanner');
  await dismissOnboarding(page);
  await expect(page.locator('h1', { hasText: 'AI receipt scanner' })).toBeVisible();

  const uploads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/api\//.test(request.url())) uploads.push(request.url());
  });

  await page.locator('input[type=file]').nth(1).setInputFiles('e2e/fixtures/bill-english.png');
  await page.getByRole('button', { name: 'Scan on this device' }).click();
  await expect(page.locator('.scanner-meta')).toContainText(/projection\+tesseract|east\+tesseract/, { timeout: 180_000 });
  await expect(page.locator('#scanner-amount')).not.toHaveValue('');
  await expect(page.locator('#scanner-account')).not.toHaveValue('');

  await page.getByRole('button', { name: 'Save receipt & expense' }).click();
  await expect(page.getByText('Receipt saved', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(uploads).toEqual([]);
});
