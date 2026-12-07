import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiScanError, aiReceiptFromJson, clearAiScanKey, clearAiScanSettings, readAiScanSettings, saveAiScanSettings, scanReceiptWithAi } from './aiScan';

const SAMPLE = {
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
    { description: 'Milk', originalDescription: 'FRISCHMILCH', quantity: 1, lineTotal: 2.89, vatRate: 7, kind: 'product' },
    { description: 'Discount', originalDescription: 'RABATT', lineTotal: -0.38, vatRate: 7, kind: 'discount' },
  ],
  vatBreakdown: [{ code: 'B', rate: 7, net: 3.18, tax: 0.22, gross: 3.4 }],
};

beforeEach(() => {
  localStorage.clear();
  clearAiScanSettings();
  vi.unstubAllGlobals();
});

describe('aiReceiptFromJson', () => {
  it('normalizes AI JSON into a parsed receipt', () => {
    const parsed = aiReceiptFromJson(`\`\`\`json\n${JSON.stringify(SAMPLE)}\n\`\`\``);
    expect(parsed.merchant).toBe('REWE');
    expect(parsed.date).toBe('2026-11-16');
    expect(parsed.time).toBe('16:01');
    expect(parsed.currency).toBe('EUR');
    expect(parsed.totalMinor).toBe(340);
    expect(parsed.totalSource).toBe('receipt');
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[2].amountMinor).toBe(-38);
    expect(parsed.items[0].originalDescription).toBe('VOLLKORNTOAST B');
    expect(parsed.itemSumMinor).toBe(340);
    expect(parsed.vatAmountMinor).toBe(24);
    expect(parsed.vatBreakdown[0].grossMinor).toBe(340);
    expect(parsed.paymentMethod).toBe('Visa');
    expect(parsed.warnings[0]).toContain('AI');
  });

  it('falls back to the item sum and flags unreadable dates', () => {
    const parsed = aiReceiptFromJson(JSON.stringify({
      merchant: null,
      date: '16.11.2026',
      items: [{ description: 'Bread', lineTotal: 1.5, kind: 'product' }],
    }));
    expect(parsed.totalMinor).toBeUndefined();
    expect(parsed.totalSource).toBe('items');
    expect(parsed.itemSumMinor).toBe(150);
    expect(parsed.date).toBeUndefined();
    expect(parsed.warnings.some(warning => warning.includes('date'))).toBe(true);
    expect(parsed.currency).toBe('EUR');
  });

  it('rejects responses without JSON', () => {
    expect(() => aiReceiptFromJson('not json')).toThrow(AiScanError);
    expect(() => aiReceiptFromJson('{broken')).toThrow(AiScanError);
  });
});

describe('AI settings storage', () => {
  it('encrypts the key and never stores it in plain text', async () => {
    const saved = await saveAiScanSettings({ enabled: true, provider: 'openai', model: 'gpt-4.1-mini', apiKey: 'sk-secret-value' });
    expect(saved.enabled).toBe(true);
    expect(saved.hasKey).toBe(true);
    const stored = Object.keys(localStorage)
      .filter(key => key.startsWith('deal-ai-scan:'))
      .map(key => localStorage.getItem(key))
      .join(' ');
    expect(stored).not.toContain('sk-secret-value');
    expect(readAiScanSettings().hasKey).toBe(true);
  });

  it('requires a key before AI scanning can be enabled', async () => {
    await expect(saveAiScanSettings({ enabled: true, provider: 'gemini', model: 'gemini-2.5-flash' })).rejects.toThrow(AiScanError);
    expect(readAiScanSettings().enabled).toBe(false);
  });

  it('removes the key and disables scanning', async () => {
    await saveAiScanSettings({ enabled: true, provider: 'openai', model: 'gpt-4.1-mini', apiKey: 'sk-secret-value' });
    const cleared = clearAiScanKey();
    expect(cleared.hasKey).toBe(false);
    expect(cleared.enabled).toBe(false);
  });

  it('sends the encrypted key to OpenAI after decrypting it', async () => {
    await saveAiScanSettings({ enabled: true, provider: 'openai', model: 'gpt-4.1-mini', apiKey: 'sk-secret-value' });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(SAMPLE) } }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const parsed = await scanReceiptWithAi(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));
    expect(parsed.totalMinor).toBe(340);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-secret-value');
    const body = JSON.parse(String(init.body)) as { messages: { content: { image_url?: { url: string } }[] }[] };
    expect(body.messages[1].content[1].image_url?.url).toContain('data:image/jpeg;base64,');
  });
});
