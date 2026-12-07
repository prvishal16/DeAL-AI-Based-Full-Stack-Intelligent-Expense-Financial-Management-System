import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';
import { dismissOnboarding, openAsGuest } from './helpers';

const SWEEP = process.env.SWEEP === '1';
const FULL = process.env.SWEEP_FULL === '1';
const AXE = process.env.SWEEP_AXE !== '0';
const DB_PATH = '/src/db/db.ts';

const VIEWPORTS = [
  { width: 320, height: 568, label: '320x568' },
  { width: 360, height: 800, label: '360x800' },
  { width: 390, height: 844, label: '390x844' },
  { width: 412, height: 915, label: '412x915' },
  { width: 430, height: 932, label: '430x932' },
  { width: 768, height: 1024, label: '768x1024' },
  { width: 1024, height: 768, label: '1024x768' },
  { width: 1280, height: 720, label: '1280x720' },
  { width: 1440, height: 900, label: '1440x900' },
  { width: 1920, height: 1080, label: '1920x1080' },
];

const DEFAULT_VIEWPORTS = ['320x568', '390x844', '768x1024', '1440x900', '1920x1080'];
const requestedViewports = (process.env.SWEEP_VIEWPORTS ?? (FULL ? '' : DEFAULT_VIEWPORTS.join(',')))
  .split(',')
  .map((entry) => entry.trim())
  .filter(Boolean);
const ACTIVE_VIEWPORTS = requestedViewports.length
  ? VIEWPORTS.filter((viewport) => requestedViewports.includes(viewport.label))
  : VIEWPORTS;

const THEMES = ['light', 'dark'] as const;
type Theme = typeof THEMES[number];

const STATES = (process.env.SWEEP_STATES ?? (FULL ? 'empty,legacy,heavy' : 'empty,heavy'))
  .split(',')
  .map((entry) => entry.trim())
  .filter(Boolean) as Array<StateName>;
type StateName = 'empty' | 'legacy' | 'heavy';

const ROUTES = [
  { path: '/', title: 'Home' },
  { path: '/transactions', title: 'Expenses' },
  { path: '/income', title: 'Income' },
  { path: '/reports', title: 'Reports' },
  { path: '/receipts', title: 'Receipt scanner' },
  { path: '/import', title: 'Add from bank PDF' },
  { path: '/budgets', title: 'Budgets' },
  { path: '/projects', title: 'Goals & projects' },
  { path: '/recurring', title: 'Repeating bills' },
  { path: '/loans', title: 'Loans & rent' },
  { path: '/accounts', title: 'Accounts' },
  { path: '/net-worth', title: 'Net worth' },
  { path: '/cash-flow', title: 'Cash flow' },
  { path: '/insights', title: 'Insights' },
  { path: '/calendar', title: 'Calendar' },
  { path: '/household', title: 'Household' },
  { path: '/remittances', title: 'Remittances' },
  { path: '/planning', title: 'Planning scenarios' },
  { path: '/categories', title: 'Categories' },
  { path: '/documents', title: 'Documents' },
  { path: '/subscriptions', title: 'Subscriptions' },
  { path: '/activity', title: 'Activity & trash' },
  { path: '/plan', title: 'Plan & upgrade' },
  { path: '/settings', title: 'Settings' },
  { path: '/share-target', title: 'Shared item' },
  { path: '/projects/sweep-project', title: 'Goals & projects', heavyOnly: true },
  { path: '/projects/missing-project', title: 'Goals & projects' },
  { path: '/does-not-exist', title: 'Home' },
] as const;

interface Finding {
  state: string;
  theme: string;
  viewport: string;
  route: string;
  check: string;
  detail: string;
}

const findings: Finding[] = [];
const screensDir = path.resolve('e2e/__screens__/sweep');
let screenshots = 0;

function record(state: string, theme: string, viewport: string, route: string, check: string, detail: string): void {
  findings.push({ state, theme, viewport, route, check, detail });
}

function sample<T>(items: T[], limit = 4): T[] {
  return items.slice(0, limit);
}

function compact(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 220);
}

async function screenshot(page: Page, name: string): Promise<void> {
  if (screenshots >= 200) return;
  screenshots += 1;
  fs.mkdirSync(screensDir, { recursive: true });
  await page.screenshot({ path: path.join(screensDir, name.replace(/[^\w.-]+/g, '_') + '.png') }).catch(() => undefined);
}

async function setTheme(page: Page, theme: Theme): Promise<void> {
  await page.evaluate(async ({ theme, dbPath }) => {
    try {
      localStorage.setItem('kk-theme', theme);
    } catch {
      // IndexedDB still carries the preference.
    }
    document.documentElement.dataset.theme = theme;
    const mod = await import(/* @vite-ignore */ dbPath);
    await mod.db.settings.update('app', { theme });
  }, { theme, dbPath: DB_PATH });
}

async function waitForApp(page: Page): Promise<boolean> {
  await page.locator('main#main-content').waitFor({ state: 'visible', timeout: 20_000 }).catch(() => undefined);
  await page.locator('main h1, main .page-header h1').first().waitFor({ state: 'visible', timeout: 12_000 }).catch(() => undefined);
  return page.locator('main h1, main .page-header h1').first().isVisible().catch(() => false);
}

async function clearVolatileData(page: Page): Promise<void> {
  await page.evaluate(async ({ dbPath }) => {
    const mod = await import(/* @vite-ignore */ dbPath);
    const db = mod.db;
    await Promise.all([
      'transactions', 'budgets', 'projects', 'contributions', 'recurring', 'loans', 'documents',
      'merchantRules', 'members', 'sharedExpenses', 'settlements', 'remittances', 'importProfiles',
      'scenarios', 'trash', 'audit', 'savedViews', 'errorLog',
    ].map((table) => db[table].clear()));
    await db.settings.update('app', { onboarded: true });
  }, { dbPath: DB_PATH });
}

async function seedHeavy(page: Page): Promise<void> {
  await page.evaluate(async ({ dbPath }) => {
    const mod = await import(/* @vite-ignore */ dbPath);
    const db = mod.db;
    const accounts = await db.accounts.toArray();
    const categories = await db.categories.toArray();
    const expenseCategories = categories.filter((category: { type: string }) => category.type === 'expense');
    const incomeCategories = categories.filter((category: { type: string }) => category.type === 'income');
    const accountIds = accounts.map((account: { id: string }) => account.id);
    if (!accountIds.length || !expenseCategories.length || !incomeCategories.length) {
      throw new Error('Seed data is missing accounts or categories.');
    }

    await db.settings.update('app', { onboarded: true });

    const now = new Date();
    const transactions: Record<string, unknown>[] = [];
    for (let index = 0; index < 10_000; index += 1) {
      const daysAgo = index % 730;
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12);
      const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      const income = index % 9 === 0;
      const category = (income ? incomeCategories : expenseCategories)[index % (income ? incomeCategories.length : expenseCategories.length)];
      const amountMinor = income ? 180_000 + index % 40_000 : 350 + (index * 137) % 24_000;
      transactions.push({
        id: `sweep-tx-${index}`,
        type: income ? 'income' : 'expense',
        date: iso,
        month: iso.slice(0, 7),
        time: '12:00',
        amountMinor,
        currency: 'EUR',
        exchangeRate: 1,
        baseAmountMinor: amountMinor,
        accountId: accountIds[index % accountIds.length],
        categoryId: category.id,
        merchant: index % 7 === 0 ? 'Sweep Market with a deliberately long merchant name for truncation checks' : `Sweep Merchant ${index % 31}`,
        description: `Heavy sweep transaction ${index}`,
        tags: index % 4 === 0 ? ['sweep', 'heavy'] : [],
        vatRate: 19,
        vatAmountMinor: Math.round(amountMinor * 0.19),
        excludedFromReports: false,
        cleared: index % 3 === 0,
        source: 'manual',
        createdAt: new Date(date.getTime() + index).toISOString(),
        updatedAt: new Date(date.getTime() + index).toISOString(),
      });
    }
    await db.transactions.bulkPut(transactions);

    const docs: Record<string, unknown>[] = [];
    for (let index = 0; index < 500; index += 1) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - index, 9);
      docs.push({
        id: `sweep-doc-${index}`,
        name: `Sweep receipt ${String(index).padStart(3, '0')} with a long filename for the document archive.pdf`,
        mime: 'application/pdf',
        size: 1024 + index,
        kind: index % 2 ? 'receipt' : 'invoice',
        blob: new Blob([`Sweep document ${index}`], { type: 'application/pdf' }),
        ocrText: `Synthetic sweep OCR text ${index}`,
        tags: ['sweep'],
        transactionId: index < 10_000 ? `sweep-tx-${index}` : undefined,
        createdAt: date.toISOString(),
      });
    }
    await db.documents.bulkPut(docs);

    await db.projects.bulkPut([
      {
        id: 'sweep-project',
        name: 'Sweep project with a long name to test wrapping and goal progress',
        description: 'A deliberately long project description used by the automated layout sweep.',
        kind: 'savings',
        targetMinor: 2_500_000,
        currency: 'EUR',
        color: '#12594e',
        status: 'active',
        startDate: `${now.getFullYear()}-01-01`,
        endDate: `${now.getFullYear() + 1}-12-31`,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `sweep-project-${index}`,
        name: `Sweep project ${index}`,
        description: 'Sweep fixture',
        kind: index % 2 ? 'savings' : 'project',
        targetMinor: 100_000 + index * 50_000,
        currency: 'EUR',
        color: '#b7791f',
        status: index === 5 ? 'completed' : 'active',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      })),
    ]);

    await db.contributions.bulkPut(Array.from({ length: 24 }, (_, index) => ({
      id: `sweep-contribution-${index}`,
      projectId: index % 2 ? 'sweep-project' : 'sweep-project-0',
      date: `${now.getFullYear()}-${String((index % 12) + 1).padStart(2, '0')}-10`,
      amountMinor: 10_000 + index * 500,
      currency: 'EUR',
      exchangeRate: 1,
      baseAmountMinor: 10_000 + index * 500,
      note: `Sweep contribution ${index}`,
      createdAt: now.toISOString(),
    })));

    await db.loans.bulkPut(Array.from({ length: 4 }, (_, index) => ({
      id: `sweep-loan-${index}`,
      name: `Sweep loan with a long descriptive name ${index}`,
      lender: 'Sweep Bank',
      principalMinor: 500_000 + index * 250_000,
      annualRate: 3.5 + index,
      termMonths: 24 + index * 12,
      startDate: `${now.getFullYear() - 1}-01-15`,
      monthlyPaymentMinor: 25_000,
      accountId: accountIds[0],
      categoryId: expenseCategories[0].id,
      paidInstallments: [1, 2, 3],
      includeInNetWorth: true,
      archived: false,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    })));

    await db.recurring.bulkPut(Array.from({ length: 8 }, (_, index) => ({
      id: `sweep-recurring-${index}`,
      name: `Sweep recurring payment ${index}`,
      kind: index % 3 === 0 ? 'income' : index % 3 === 1 ? 'bill' : 'subscription',
      amountMinor: 1_200 + index * 350,
      currency: 'EUR',
      exchangeRate: 1,
      baseAmountMinor: 1_200 + index * 350,
      categoryId: (index % 3 === 0 ? incomeCategories[0] : expenseCategories[index % expenseCategories.length]).id,
      accountId: accountIds[index % accountIds.length],
      frequency: 'monthly',
      interval: 1,
      nextDueDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String((index % 25) + 1).padStart(2, '0')}`,
      startDate: `${now.getFullYear() - 1}-01-01`,
      active: true,
      autoPost: false,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    })));

    await db.budgets.bulkPut(Array.from({ length: 12 }, (_, index) => ({
      id: `sweep-budget-${index}`,
      name: `Sweep budget ${index}`,
      scope: index === 0 ? 'overall' : 'category',
      categoryId: index === 0 ? undefined : expenseCategories[index % expenseCategories.length].id,
      amountMinor: 100_000 + index * 10_000,
      period: 'month',
      month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
      rollover: index % 3 === 0,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    })));

    await db.members.bulkPut([
      { id: 'sweep-member-a', name: 'Alexandra Verylonglastname', email: 'alexandra@example.com', color: '#12594e', active: true, createdAt: now.toISOString() },
      { id: 'sweep-member-b', name: 'Benedikt', color: '#b7791f', active: true, createdAt: now.toISOString() },
      { id: 'sweep-member-c', name: 'Chen', color: '#1c7ed6', active: true, createdAt: now.toISOString() },
    ]);
    await db.sharedExpenses.bulkPut(Array.from({ length: 24 }, (_, index) => ({
      id: `sweep-shared-${index}`,
      date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String((index % 27) + 1).padStart(2, '0')}`,
      description: `Shared household expense ${index}`,
      amountMinor: 3_000 + index * 450,
      currency: 'EUR',
      exchangeRate: 1,
      baseAmountMinor: 3_000 + index * 450,
      paidByMemberId: 'sweep-member-a',
      participantIds: ['sweep-member-a', 'sweep-member-b', 'sweep-member-c'],
      shares: [
        { memberId: 'sweep-member-a', amountMinor: 1_000 + index * 150 },
        { memberId: 'sweep-member-b', amountMinor: 1_000 + index * 150 },
        { memberId: 'sweep-member-c', amountMinor: 1_000 + index * 150 },
      ],
      categoryId: expenseCategories[0].id,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    })));
    await db.settlements.bulkPut([{
      id: 'sweep-settlement-0',
      date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-20`,
      fromMemberId: 'sweep-member-b',
      toMemberId: 'sweep-member-a',
      amountMinor: 5_000,
      currency: 'EUR',
      exchangeRate: 1,
      baseAmountMinor: 5_000,
      notes: 'Sweep settlement',
      createdAt: now.toISOString(),
    }]);

    await db.remittances.bulkPut(Array.from({ length: 10 }, (_, index) => ({
      id: `sweep-remittance-${index}`,
      date: `${now.getFullYear()}-${String((index % 12) + 1).padStart(2, '0')}-12`,
      amountMinor: 20_000 + index * 5_000,
      currency: index % 2 ? 'INR' : 'EUR',
      exchangeRate: index % 2 ? 90 : 1,
      baseAmountMinor: 20_000 + index * 5_000,
      feeMinor: 500 + index * 25,
      beneficiaryName: `Beneficiary with a long name ${index}`,
      beneficiaryCountry: index % 2 ? 'India' : 'Philippines',
      method: index % 2 ? 'digital' : 'bank',
      status: index % 4 === 0 ? 'delivered' : index % 4 === 1 ? 'sent' : index % 4 === 2 ? 'planned' : 'failed',
      reference: `SWEEP-${index}`,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    })));

    await db.scenarios.bulkPut(Array.from({ length: 4 }, (_, index) => ({
      id: `sweep-scenario-${index}`,
      name: `Sweep planning scenario ${index}`,
      startingNetWorthMinor: 1_000_000 + index * 500_000,
      monthlyIncomeMinor: 350_000,
      monthlyExpenseMinor: 240_000,
      annualReturnPct: 4 + index,
      inflationPct: 2.5,
      months: 120,
      items: [
        { id: `sweep-item-${index}-0`, label: 'Rent', kind: 'expense', amountMinor: 90_000, startMonth: 1, endMonth: 120 },
        { id: `sweep-item-${index}-1`, label: 'Savings', kind: 'saving', amountMinor: 50_000, startMonth: 1, endMonth: 120 },
      ],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    })));

    await db.savedViews.bulkPut(Array.from({ length: 5 }, (_, index) => ({
      id: `sweep-view-${index}`,
      scope: index % 2 ? 'reports' : 'transactions',
      name: `Sweep saved view ${index}`,
      query: { period: 'year', q: 'sweep' },
      createdAt: now.toISOString(),
    })));

    await db.trash.bulkPut(Array.from({ length: 8 }, (_, index) => ({
      id: `sweep-trash-${index}`,
      entity: 'transaction',
      entityId: `sweep-deleted-${index}`,
      label: `Deleted sweep transaction ${index}`,
      payload: { id: `sweep-deleted-${index}` },
      deletedAt: now.toISOString(),
    })));

    await db.audit.bulkPut(Array.from({ length: 40 }, (_, index) => ({
      id: `sweep-audit-${index}`,
      entity: 'transaction',
      entityId: `sweep-tx-${index}`,
      action: index % 3 === 0 ? 'update' : 'create',
      summary: `Audit entry ${index} with a long human-readable summary for the activity table`,
      createdAt: new Date(now.getTime() - index * 60_000).toISOString(),
    })));

    await db.errorLog.bulkPut(Array.from({ length: 20 }, (_, index) => ({
      message: `Synthetic sweep diagnostic error ${index}`,
      stack: `Synthetic stack ${index}`,
      route: '/transactions',
      context: 'Sweep fixture',
      appVersion: '1.0.0',
      userAgent: navigator.userAgent,
      createdAt: new Date(now.getTime() - index * 120_000).toISOString(),
    })));
  }, { dbPath: DB_PATH });
}

async function seedLegacyV1(page: Page): Promise<void> {
  await page.goto('/favicon.svg');
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('kassenklar');
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => resolve();
    });
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('kassenklar', 1);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const db = request.result;
        const stores: Record<string, string> = {
          accounts: 'id',
          categories: 'id',
          transactions: 'id',
          budgets: 'id',
          projects: 'id',
          contributions: 'id',
          recurring: 'id',
          loans: 'id',
          documents: 'id',
          merchantRules: 'id',
          rates: 'currency',
          rateHistory: 'id',
          settings: 'id',
        };
        Object.entries(stores).forEach(([name, keyPath]) => db.createObjectStore(name, { keyPath }));
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('transactions', 'readwrite');
        const store = tx.objectStore('transactions');
        const now = new Date();
        for (let index = 0; index < 3; index += 1) {
          store.put({
            id: `legacy-tx-${index}`,
            type: index === 0 ? 'income' : 'expense',
            date: `${now.getFullYear()}-01-${String(index + 2).padStart(2, '0')}`,
            month: `${now.getFullYear()}-01`,
            amountMinor: 10_000 + index * 1_000,
            currency: 'EUR',
            exchangeRate: 1,
            baseAmountMinor: 10_000 + index * 1_000,
            accountId: 'acc-giro',
            categoryId: index === 0 ? 'cat-salary' : 'cat-food',
            merchant: 'Legacy merchant',
            description: `Legacy v1 row ${index}`,
            tags: [],
            excludedFromReports: false,
            source: 'manual',
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          });
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });
}

async function createPage(browser: import('@playwright/test').Browser, state: StateName, theme: Theme): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: theme,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  await openAsGuest(context.pages()[0] ?? (await context.newPage()));
  const page = context.pages()[0] ?? (await context.newPage());
  if (state === 'legacy') await seedLegacyV1(page);
  await page.goto('/');
  await waitForApp(page);
  await dismissOnboarding(page).catch(() => undefined);
  await setTheme(page, theme);
  if (state === 'heavy') await seedHeavy(page);
  if (state === 'empty') await clearVolatileData(page);
  return { context, page };
}

test.describe.configure({ mode: 'serial' });
test.describe('layout and crash sweep', () => {
  test.skip(!SWEEP, 'Set SWEEP=1 to run the full layout sweep.');

  for (const state of STATES) {
    test(`sweep ${state} database`, async ({ browser }, testInfo) => {
      test.setTimeout(45 * 60_000);
      const { context, page } = await createPage(browser, state, 'light');
      const pageErrors: string[] = [];
      const consoleErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });

      let checks = 0;
      try {
        for (const theme of THEMES) {
          await setTheme(page, theme);
          for (const viewport of ACTIVE_VIEWPORTS) {
            await page.setViewportSize({ width: viewport.width, height: viewport.height });
            for (const route of ROUTES) {
              if (route.heavyOnly && state !== 'heavy') continue;
              const tag = `${state}/${theme}/${viewport.label}${route.path}`;
              const startErrors = pageErrors.length;
              const startConsole = consoleErrors.length;
              checks += 1;

              await page.goto(route.path, { waitUntil: 'domcontentloaded' }).catch((error) => {
                record(state, theme, viewport.label, route.path, 'navigation', compact(String(error)));
              });
              await page.waitForTimeout(state === 'heavy' ? 220 : 90);
              const hasHeading = await waitForApp(page);

              if (!hasHeading) {
                record(state, theme, viewport.label, route.path, 'blank-or-crashed', 'No page heading became visible.');
                await screenshot(page, `${tag}-blank`);
              }

              const newErrors = pageErrors.slice(startErrors);
              if (newErrors.length) {
                record(state, theme, viewport.label, route.path, 'page-error', newErrors.map(compact).join(' | '));
              }
              const newConsole = consoleErrors.slice(startConsole);
              if (newConsole.length) {
                record(state, theme, viewport.label, route.path, 'console-error', sample(newConsole).map(compact).join(' | '));
              }

              const fatal = await page.locator('.fatal-error, text=DeAl could not start').count().catch(() => 0);
              if (fatal > 0) {
                record(state, theme, viewport.label, route.path, 'crash-boundary', 'A crash or startup screen was visible.');
                await screenshot(page, `${tag}-crash`);
              }

              const layout = await page.evaluate(({ theme, viewportWidth }) => {
                const root = document.documentElement;
                const isVisible = (element: Element): boolean => {
                  const style = getComputedStyle(element);
                  const rect = element.getBoundingClientRect();
                  return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0.01 && rect.width > 1 && rect.height > 1;
                };
                const label = (element: Element): string => {
                  const text = (element.getAttribute('aria-label') || element.textContent || '').replace(/\s+/g, ' ').trim();
                  return `${element.tagName.toLowerCase()}.${String(element.className).split(' ').slice(0, 2).join('.')}${text ? ` "${text.slice(0, 54)}"` : ''}`;
                };

                const offline = [...document.querySelectorAll('.topbar *, main *, .bottom-nav *')].filter((element) => {
                  const rect = element.getBoundingClientRect();
                  return isVisible(element) && (rect.right > viewportWidth + 1 || rect.left < -1);
                }).slice(0, 5).map((element) => {
                  const rect = element.getBoundingClientRect();
                  return `${label(element)} [${Math.round(rect.left)}..${Math.round(rect.right)}]`;
                });

                const clipped = [...document.querySelectorAll('main *')].filter((element) => {
                  if (element.children.length || !element.textContent?.trim()) return false;
                  if (!/[0-9€$£¥%]/.test(element.textContent)) return false;
                  const style = getComputedStyle(element);
                  const truncates = style.textOverflow === 'ellipsis' || ['hidden', 'clip'].includes(style.overflow);
                  return truncates && element.scrollWidth > element.clientWidth + 2;
                }).slice(0, 5).map(label);

                const touchTargets = [...document.querySelectorAll('main button, main select, main .icon-button, .bottom-nav a, .bottom-nav button')]
                  .filter(isVisible)
                  .filter((element) => {
                    const rect = element.getBoundingClientRect();
                    return rect.width < 44 || rect.height < 44;
                  })
                  .slice(0, 8)
                  .map((element) => {
                    const rect = element.getBoundingClientRect();
                    return `${label(element)} (${Math.round(rect.width)}x${Math.round(rect.height)})`;
                  });

                const controls = [...document.querySelectorAll('main button, main a[href]')]
                  .filter(isVisible)
                  .filter((element) => {
                    const rect = element.getBoundingClientRect();
                    return rect.bottom > 0 && rect.top < window.innerHeight;
                  });
                const overlaps: string[] = [];
                for (let first = 0; first < controls.length && overlaps.length < 4; first += 1) {
                  for (let second = first + 1; second < controls.length && overlaps.length < 4; second += 1) {
                    const a = controls[first];
                    const b = controls[second];
                    if (a.contains(b) || b.contains(a)) continue;
                    const ra = a.getBoundingClientRect();
                    const rb = b.getBoundingClientRect();
                    const width = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
                    const height = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
                    if (width > 4 && height > 4) overlaps.push(`${label(a)} <> ${label(b)}`);
                  }
                }

                const leaks: string[] = [];
                const elements = [...document.querySelectorAll('main *, .app-main > header, .sidebar')].filter(isVisible);
                for (const element of elements) {
                  const rect = element.getBoundingClientRect();
                  if (rect.width * rect.height < 900) continue;
                  const background = getComputedStyle(element).backgroundColor;
                  if (theme === 'dark' && /rgba?\(255,\s*255,\s*255(?:,\s*1)?\)/.test(background)) leaks.push(label(element));
                  if (theme === 'light' && /rgba?\(0,\s*0,\s*0(?:,\s*1)?\)/.test(background)) leaks.push(label(element));
                  if (leaks.length >= 4) break;
                }

                const bottomNav = document.querySelector('.bottom-nav');
                const navHeight = bottomNav && isVisible(bottomNav) ? bottomNav.getBoundingClientRect().height : 0;
                const contentPadding = document.querySelector('.content') ? parseFloat(getComputedStyle(document.querySelector('.content') as Element).paddingBottom) || 0 : 0;
                const navOverlap = viewportWidth <= 960 && navHeight > 0 && contentPadding + 2 < navHeight - 8;

                return {
                  scrollWidth: root.scrollWidth,
                  clientWidth: root.clientWidth,
                  widthDiag: ['html', 'body', '.app-shell', '.app-main', '.topbar', '.content', '.sidebar']
                    .map((selector) => {
                      const element = document.querySelector(selector);
                      if (!element) return `${selector}:missing`;
                      const rect = element.getBoundingClientRect();
                      return `${selector}:${Math.round(rect.width)}/${element.scrollWidth}`;
                    })
                    .join(', '),
                  offline,
                  clipped,
                  touchTargets,
                  overlaps,
                  leaks,
                  navHeight,
                  contentPadding,
                  navOverlap,
                };
              }, { theme, viewportWidth: viewport.width }).catch((error) => {
                throw new Error(`${tag} layout measure failed: ${String(error)}`);
              });

              if (layout.scrollWidth > layout.clientWidth + 1) {
                record(state, theme, viewport.label, route.path, 'horizontal-overflow', `${layout.scrollWidth}px > ${layout.clientWidth}px; ${layout.offline.join(' | ') || 'no element sample'}; ${layout.widthDiag}`);
                await screenshot(page, `${tag}-overflow`);
              }
              if (layout.clipped.length) record(state, theme, viewport.label, route.path, 'clipped-number', layout.clipped.join(' | '));
              if (layout.touchTargets.length) record(state, theme, viewport.label, route.path, 'touch-target-under-44', layout.touchTargets.join(' | '));
              if (layout.overlaps.length) {
                record(state, theme, viewport.label, route.path, 'interactive-overlap', layout.overlaps.join(' | '));
                await screenshot(page, `${tag}-overlap`);
              }
              if (layout.leaks.length) record(state, theme, viewport.label, route.path, theme === 'dark' ? 'white-background-in-dark' : 'black-background-in-light', layout.leaks.join(' | '));
              if (layout.navOverlap) record(state, theme, viewport.label, route.path, 'content-under-bottom-nav', `nav=${Math.round(layout.navHeight)}px, content padding=${Math.round(layout.contentPadding)}px`);

              const axeAllowed = AXE && (viewport.width === 390 || viewport.width === 1440);
              if (axeAllowed) {
                const results = await new AxeBuilder({ page })
                  .withTags(['wcag2a', 'wcag2aa'])
                  .analyze()
                  .catch(() => null);
                if (results) {
                  for (const violation of results.violations.filter((entry) => entry.impact === 'serious' || entry.impact === 'critical').slice(0, 5)) {
                    record(state, theme, viewport.label, route.path, `axe-${violation.impact}-${violation.id}`, `${violation.help} (${violation.nodes.length} nodes)`);
                  }
                }
              }
            }
          }
        }
      } finally {
        await context.close();
      }

      await testInfo.attach('sweep-summary', {
        body: JSON.stringify({ state, checks, findings: findings.filter((entry) => entry.state === state).length, viewports: ACTIVE_VIEWPORTS.length }, null, 2),
        contentType: 'application/json',
      });
      expect(checks).toBeGreaterThan(0);
    });
  }

  test.afterAll(async () => {
    if (!SWEEP) return;
    fs.mkdirSync(path.resolve('e2e'), { recursive: true });
    const byCheck = new Map<string, Finding[]>();
    for (const finding of findings) {
      const entries = byCheck.get(finding.check) ?? [];
      entries.push(finding);
      byCheck.set(finding.check, entries);
    }
    const lines = [
      '# DeAl layout sweep baseline',
      '',
      `Generated: ${new Date().toISOString()}`,
      `Matrix: states ${STATES.join(', ')} · themes ${THEMES.join(', ')} · viewports ${ACTIVE_VIEWPORTS.map((entry) => entry.label).join(', ')}`,
      `Route checks recorded: ${findings.length} findings`,
      '',
      '| Check | Findings | Example |',
      '| --- | ---: | --- |',
      ...[...byCheck.entries()].sort((a, b) => b[1].length - a[1].length).map(([check, entries]) => {
        const example = `${entries[0].state}/${entries[0].theme}/${entries[0].viewport}${entries[0].route}: ${entries[0].detail}`;
        return `| ${check} | ${entries.length} | ${example.replace(/\|/g, '\\|')} |`;
      }),
      '',
      '## Findings by route',
      '',
      ...[...new Set(findings.map((finding) => finding.route))].sort().flatMap((route) => {
        const entries = findings.filter((finding) => finding.route === route);
        return [
          `### ${route} (${entries.length})`,
          '',
          ...entries.slice(0, 30).map((finding) => `- ${finding.state}/${finding.theme}/${finding.viewport} · **${finding.check}** · ${finding.detail}`),
          '',
        ];
      }),
    ];
    fs.writeFileSync(path.resolve('e2e/BASELINE_REPORT.md'), lines.join('\n'));
    fs.writeFileSync(path.resolve('e2e/BASELINE_REPORT.json'), JSON.stringify(findings, null, 2));
  });
});
