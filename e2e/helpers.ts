import { expect, type Page } from '@playwright/test';

const dismissedPages = new WeakSet<Page>();

export async function dismissOnboarding(page: Page): Promise<void> {
  const dialog = page.locator('dialog.onboarding-modal');

  if (dismissedPages.has(page)) {
    await expect(dialog).toBeHidden({ timeout: 10_000 });
    return;
  }

  const skip = page.getByRole('button', { name: 'Skip setup' });
  const appeared = await skip.waitFor({ state: 'visible', timeout: 30_000 }).then(() => true).catch(() => false);

  if (!appeared) {
    await expect(dialog).toBeHidden({ timeout: 10_000 });
    dismissedPages.add(page);
    return;
  }

  await skip.click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(page.locator('dialog.modal[open]')).toHaveCount(0);
  dismissedPages.add(page);
}

export async function openAsGuest(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('deal-guest', '1');
      localStorage.setItem('deal-auth-language', 'en');
    } catch {
      // The app shows its own storage error when storage is blocked.
    }
  });
}
