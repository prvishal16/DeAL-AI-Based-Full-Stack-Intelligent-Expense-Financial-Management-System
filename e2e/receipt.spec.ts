import { expect, test } from '@playwright/test';
import { dismissOnboarding, openAsGuest } from './helpers';

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6ZQAAAABJRU5ErkJggg==';
const DB_NAME = 'kassenklar';

const AI_RESPONSE = {
  merchant: 'REWE',
  merchantRaw: 'REWE MARKT',
  date: '2026-11-16',
  time: '16:01',
  currency: 'EUR',
  total: 3.4,
  vatAmount: 0.24,
  paymentMethod: 'Visa',
  items: [
    { description: 'Vollkorntoast', originalDescription: 'VOLLKORNTOAST B', quantity: 1, lineTotal: 0.89, vatRate: 7, kind: 'product' },
    { description: 'Fresh milk', originalDescription: 'FRISCHMILCH', quantity: 1, lineTotal: 2.89, vatRate: 7, kind: 'product' },
    { description: 'Discount', originalDescription: 'RABATT', lineTotal: -0.38, vatRate: 7, kind: 'discount' },
  ],
  vatBreakdown: [{ code: 'B', rate: 7, net: 3.18, tax: 0.22, gross: 3.4 }],
};

async function storedAiConfig(apiKey: string) {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(apiKey));
  return {
    secret: Buffer.from(secret).toString('base64'),
    config: JSON.stringify({
      enabled: true,
      provider: 'openai',
      model: 'gpt-4.1-mini',
      keyCipher: Buffer.from(cipher).toString('base64'),
      keyIv: Buffer.from(iv).toString('base64'),
      updatedAt: new Date().toISOString(),
    }),
  };
}

test.beforeEach(async ({ page }) => {
  await openAsGuest(page);
});

test('uploads a receipt, reads it with the configured AI provider and saves it', async ({ page }) => {
  const stored = await storedAiConfig('sk-e2e-test-key');
  await page.addInitScript(({ dbName, secret, config }) => {
    localStorage.setItem(`deal-ai-secret:${dbName}`, secret);
    localStorage.setItem(`deal-ai-scan:${dbName}`, config);
  }, { dbName: DB_NAME, ...stored });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('https://api.openai.com/v1/chat/completions', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(AI_RESPONSE) } }] }),
    });
  });

  await page.goto('/receipts');
  await dismissOnboarding(page);
  await page.locator('input[type=file]').nth(1).setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG_1X1, 'base64'),
  });
  await expect(page.getByRole('heading', { name: 'Prepare the receipt' })).toBeVisible();
  await page.getByRole('button', { name: 'Read receipt' }).click();

  await expect(page.getByText('AI scan', { exact: true })).toBeVisible();
  await expect(page.locator('#receipt-merchant')).toHaveValue('REWE');
  await expect(page.locator('#receipt-amount')).toHaveValue(/3[.,]40/);
  await page.getByRole('button', { name: 'Save as expense' }).click();
  await expect(page.getByRole('heading', { name: 'Receipt saved' })).toBeVisible();
  await expect(page.getByText(/at REWE on/)).toBeVisible();
});
