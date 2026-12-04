import { expect, test, type Page } from '@playwright/test';
import { dismissOnboarding, openAsGuest } from './helpers';

async function scanBill(page: Page, file: string) {
  await page.setViewportSize({ width: 420, height: 900 });
  await page.goto('/receipts');
  await dismissOnboarding(page);
  await page.locator('input[type=file]').nth(1).setInputFiles(file);
  await page.getByRole('heading', { name: 'Prepare the receipt' }).waitFor({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Read receipt' }).click();
  await page.getByRole('heading', { name: 'Review detected data' }).waitFor({ timeout: 180_000 });
}

async function itemRows(page: Page) {
  return page.locator('li.receipt-item-editor').evaluateAll(rows => rows.map(row => ({
    description: (row.querySelector('input[aria-label$="description"]') as HTMLInputElement | null)?.value,
    quantity: (row.querySelector('input[aria-label="Quantity"]') as HTMLInputElement | null)?.value,
    unit: (row.querySelector('input[aria-label="Unit price"]') as HTMLInputElement | null)?.value,
    total: (row.querySelector('input[aria-label="Line total"]') as HTMLInputElement | null)?.value,
  })));
}

test.describe('receipt scanning', () => {
  test.setTimeout(240_000);

  test('reads a printed English receipt with quantity and rate columns', async ({ page }) => {
    await openAsGuest(page);
    await scanBill(page, 'e2e/fixtures/bill-english.png');
    await expect(page.locator('#receipt-merchant')).toHaveValue('FRESH MART');
    await expect(page.locator('#receipt-date')).toHaveValue('2026-11-18');
    await expect(page.locator('#receipt-time')).toHaveValue('14:32');
    await expect(page.locator('#receipt-amount')).toHaveValue('16,34');
    await expect(page.locator('#receipt-currency')).toHaveValue('EUR');
    await expect(page.locator('#receipt-payment')).toHaveValue('Credit card');
    expect(await itemRows(page)).toEqual([
      { description: 'Whole Milk 1L', quantity: '2', unit: '1,89', total: '3,78' },
      { description: 'Brown Bread', quantity: '1', unit: '2,49', total: '2,49' },
      { description: 'Bananas 1.2 kg', quantity: '1', unit: '1,20', total: '1,20' },
      { description: 'Cheddar Cheese 250g', quantity: '1', unit: '4,75', total: '4,75' },
      { description: 'Tomato Soup 400g', quantity: '3', unit: '1,10', total: '3,30' },
      { description: 'Reusable Bag', quantity: '1', unit: '0,25', total: '0,25' },
      { description: 'Discount coupon', quantity: '', unit: '', total: '-0,50' },
    ]);
  });

  test('reads a photographed Indian GST bill with MRP and rate columns', async ({ page }) => {
    await openAsGuest(page);
    await scanBill(page, 'e2e/fixtures/bill-indian-photo.jpg');
    await expect(page.locator('#receipt-merchant')).toHaveValue('SHREE SUPER MARKET');
    await expect(page.locator('#receipt-date')).toHaveValue('2026-11-18');
    await expect(page.locator('#receipt-time')).toHaveValue('14:35');
    await expect(page.locator('#receipt-amount')).toHaveValue('1.454,00');
    await expect(page.locator('#receipt-currency')).toHaveValue('INR');
    await expect(page.locator('#receipt-payment')).toHaveValue('UPI');
    expect(await itemRows(page)).toEqual([
      { description: 'Basmati Rice 5kg', quantity: '1', unit: '520,00', total: '520,00' },
      { description: 'Toor Dal 1kg', quantity: '2', unit: '170,00', total: '340,00' },
      { description: 'Sunflower Oil 1L', quantity: '1', unit: '145,00', total: '145,00' },
      { description: 'Amul Butter 500g', quantity: '1', unit: '275,00', total: '275,00' },
      { description: 'Biscuits', quantity: '3', unit: '35,00', total: '105,00' },
      { description: 'Round Off', quantity: '', unit: '', total: '-0,26' },
    ]);
  });
});
