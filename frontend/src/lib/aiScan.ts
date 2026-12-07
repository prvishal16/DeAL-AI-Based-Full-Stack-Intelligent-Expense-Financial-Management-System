import type { ISODate } from '../types';
import type { ParsedReceipt, ParsedReceiptItem, VatBreakdown } from './receiptParser';
import { isValidISODate } from './dates';
import { detectDocumentLanguage } from './language';
import { parseAmountToMinor } from './money';
import { activeDatabaseNameValue } from '../db/db';

export type AiProvider = 'openai' | 'gemini' | 'anthropic';

export interface AiScanSettings {
  enabled: boolean;
  provider: AiProvider;
  model: string;
  hasKey: boolean;
  updatedAt?: string;
}

export interface AiScanInput {
  enabled: boolean;
  provider: AiProvider;
  model: string;
  apiKey?: string;
}

interface StoredAiScanSettings {
  enabled: boolean;
  provider: AiProvider;
  model: string;
  keyCipher?: string;
  keyIv?: string;
  updatedAt?: string;
}

export const AI_PROVIDERS: { value: AiProvider; label: string; defaultModel: string }[] = [
  { value: 'openai', label: 'OpenAI', defaultModel: 'gpt-4.1-mini' },
  { value: 'gemini', label: 'Google Gemini', defaultModel: 'gemini-2.5-flash' },
  { value: 'anthropic', label: 'Anthropic Claude', defaultModel: 'claude-sonnet-4-5' },
];

export class AiScanError extends Error {}

const CONFIG_PREFIX = 'deal-ai-scan:';
const SECRET_PREFIX = 'deal-ai-secret:';
const REQUEST_TIMEOUT_MS = 60_000;

function storageName(prefix: string): string {
  return `${prefix}${activeDatabaseNameValue()}`;
}

function storedSettings(): StoredAiScanSettings | null {
  try {
    const raw = localStorage.getItem(storageName(CONFIG_PREFIX));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<StoredAiScanSettings>;
    const provider: AiProvider = value.provider === 'gemini' || value.provider === 'anthropic' ? value.provider : 'openai';
    const preset = AI_PROVIDERS.find(entry => entry.value === provider);
    return {
      enabled: Boolean(value.enabled),
      provider,
      model: typeof value.model === 'string' && value.model.trim() ? value.model.trim() : preset?.defaultModel ?? 'gpt-4.1-mini',
      keyCipher: typeof value.keyCipher === 'string' ? value.keyCipher : undefined,
      keyIv: typeof value.keyIv === 'string' ? value.keyIv : undefined,
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : undefined,
    };
  } catch {
    return null;
  }
}

function writeStored(value: StoredAiScanSettings): void {
  localStorage.setItem(storageName(CONFIG_PREFIX), JSON.stringify(value));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function deviceCryptoKey(create: boolean): Promise<CryptoKey | null> {
  const name = storageName(SECRET_PREFIX);
  let secret = localStorage.getItem(name);
  if (!secret) {
    if (!create) return null;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    secret = bytesToBase64(bytes);
    localStorage.setItem(name, secret);
  }
  return crypto.subtle.importKey('raw', base64ToBytes(secret), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encryptApiKey(apiKey: string): Promise<{ keyCipher: string; keyIv: string }> {
  const key = await deviceCryptoKey(true);
  if (!key) throw new AiScanError('This browser cannot store the API key securely.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(apiKey));
  return { keyCipher: bytesToBase64(new Uint8Array(cipher)), keyIv: bytesToBase64(iv) };
}

async function decryptApiKey(): Promise<string | null> {
  const stored = storedSettings();
  if (!stored?.keyCipher || !stored.keyIv) return null;
  try {
    const key = await deviceCryptoKey(false);
    if (!key) return null;
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(stored.keyIv) },
      key,
      base64ToBytes(stored.keyCipher),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

export function readAiScanSettings(): AiScanSettings {
  const stored = storedSettings();
  if (!stored) {
    return { enabled: false, provider: 'openai', model: 'gpt-4.1-mini', hasKey: false };
  }
  return {
    enabled: stored.enabled,
    provider: stored.provider,
    model: stored.model,
    hasKey: Boolean(stored.keyCipher && stored.keyIv),
    updatedAt: stored.updatedAt,
  };
}

export async function saveAiScanSettings(input: AiScanInput): Promise<AiScanSettings> {
  const previous = storedSettings();
  const provider = AI_PROVIDERS.some(entry => entry.value === input.provider) ? input.provider : 'openai';
  const preset = AI_PROVIDERS.find(entry => entry.value === provider);
  const model = input.model.trim() || preset?.defaultModel || 'gpt-4.1-mini';
  let encrypted: { keyCipher: string; keyIv: string } | undefined;
  if (input.apiKey?.trim()) encrypted = await encryptApiKey(input.apiKey.trim());
  const hasKey = Boolean(encrypted || (previous?.keyCipher && previous.keyIv));
  if (input.enabled && !hasKey) throw new AiScanError('Add an API key before turning on AI scanning.');
  const next: StoredAiScanSettings = {
    enabled: input.enabled,
    provider,
    model,
    keyCipher: encrypted?.keyCipher ?? previous?.keyCipher,
    keyIv: encrypted?.keyIv ?? previous?.keyIv,
    updatedAt: new Date().toISOString(),
  };
  writeStored(next);
  return {
    enabled: next.enabled,
    provider: next.provider,
    model: next.model,
    hasKey: Boolean(next.keyCipher && next.keyIv),
    updatedAt: next.updatedAt,
  };
}

export function clearAiScanKey(): AiScanSettings {
  const previous = storedSettings();
  if (previous) {
    writeStored({ ...previous, enabled: false, keyCipher: undefined, keyIv: undefined, updatedAt: new Date().toISOString() });
  }
  return readAiScanSettings();
}

export function clearAiScanSettings(): void {
  localStorage.removeItem(storageName(CONFIG_PREFIX));
  localStorage.removeItem(storageName(SECRET_PREFIX));
}

function majorToMinor(value: unknown, allowNegative = true): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const minor = Math.round(Math.abs(value) * 100);
    return allowNegative && value < 0 ? -minor : minor;
  }
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[^\d.,\-]/g, '').trim();
  if (!cleaned) return undefined;
  const negative = cleaned.startsWith('-');
  const parsed = parseAmountToMinor(cleaned.replace(/-/g, ''));
  if (parsed === null) return undefined;
  return allowNegative && negative ? -parsed : parsed;
}

function cleanText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\s+/g, ' ').trim();
  return text || undefined;
}

function normalizeTime(value: unknown): string | undefined {
  const text = cleanText(value);
  if (!text) return undefined;
  const match = text.match(/^([01]?\d|2[0-3]):([0-5]\d)/);
  if (!match) return undefined;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function itemKind(value: unknown): ParsedReceiptItem['kind'] {
  return value === 'discount' || value === 'deposit' || value === 'fee' ? value : 'product';
}

function normalizeVat(value: unknown, index: number): VatBreakdown | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  const rate = typeof entry.rate === 'number' && Number.isFinite(entry.rate) ? entry.rate : 0;
  const gross = majorToMinor(entry.gross);
  const net = majorToMinor(entry.net);
  const tax = majorToMinor(entry.tax);
  if (gross === undefined && net === undefined && tax === undefined) return null;
  return {
    code: cleanText(entry.code)?.toUpperCase() ?? String.fromCharCode(65 + index),
    rate,
    grossMinor: gross ?? 0,
    netMinor: net ?? Math.max(0, (gross ?? 0) - (tax ?? 0)),
    taxMinor: tax ?? Math.max(0, (gross ?? 0) - (net ?? 0)),
  };
}

export function aiReceiptFromJson(text: string): ParsedReceipt {
  const unfenced = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new AiScanError('The AI response did not contain a JSON object.');
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(unfenced.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new AiScanError('The AI response was not valid JSON.');
  }
  const merchant = cleanText(raw.merchant);
  const merchantRaw = cleanText(raw.merchantRaw) ?? merchant;
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: ParsedReceiptItem[] = [];
  for (const [index, value] of rawItems.entries()) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Record<string, unknown>;
    const originalDescription = cleanText(entry.originalDescription);
    const description = cleanText(entry.description) ?? originalDescription;
    if (!description) continue;
    const kind = itemKind(entry.kind);
    const lineTotal = majorToMinor(entry.lineTotal);
    const unitPrice = majorToMinor(entry.unitPrice, false);
    const quantity = typeof entry.quantity === 'number' && Number.isFinite(entry.quantity) && entry.quantity > 0
      ? entry.quantity
      : undefined;
    let amountMinor = lineTotal ?? (quantity && unitPrice ? Math.round(quantity * unitPrice) : undefined) ?? 0;
    if (kind === 'discount' && amountMinor > 0) amountMinor = -amountMinor;
    const vatCode = cleanText(entry.vatCode)?.toUpperCase();
    const vatRate = typeof entry.vatRate === 'number' && Number.isFinite(entry.vatRate) ? entry.vatRate : undefined;
    items.push({
      description,
      originalDescription: originalDescription ?? description,
      amountMinor,
      quantity,
      unitPriceMinor: unitPrice,
      vatCode,
      vatRate,
      taxClass: cleanText(entry.taxClass) ?? vatCode,
      confidence: 0.92,
      kind,
      originalText: originalDescription ?? description,
      sortOrder: index,
    });
  }
  const itemSumMinor = items.reduce((sum, item) => sum + item.amountMinor, 0);
  const totalMinor = majorToMinor(raw.total);
  const vatAmountFromRows = Array.isArray(raw.vatBreakdown)
    ? raw.vatBreakdown.reduce((sum, value) => sum + ((value && typeof value === 'object' && Number.isFinite((value as Record<string, unknown>).tax)) ? Math.abs(majorToMinor((value as Record<string, unknown>).tax) ?? 0) : 0), 0)
    : 0;
  const vatAmountMinor = majorToMinor(raw.vatAmount) ?? (vatAmountFromRows || undefined);
  const vatBreakdown = (Array.isArray(raw.vatBreakdown) ? raw.vatBreakdown : [])
    .map(normalizeVat)
    .filter((entry): entry is VatBreakdown => entry !== null);
  const rates = items.map(item => item.vatRate).filter((rate): rate is number => rate !== undefined);
  const vatRate = typeof raw.vatRate === 'number' && Number.isFinite(raw.vatRate)
    ? raw.vatRate
    : rates.length > 0 ? rates.sort((a, b) => rates.filter(rate => rate === b).length - rates.filter(rate => rate === a).length)[0] : undefined;
  const currencyText = cleanText(raw.currency)?.toUpperCase();
  const currency = currencyText && /^[A-Z]{3}$/.test(currencyText) ? currencyText : 'EUR';
  const dateText = cleanText(raw.date);
  const date = dateText && isValidISODate(dateText) ? dateText as ISODate : undefined;
  const warnings = ['Extracted by AI from the cropped photo. Check every amount against the receipt before saving.'];
  if (totalMinor !== undefined && items.length > 0 && Math.abs(totalMinor - itemSumMinor) > 2) {
    warnings.push('The AI total and the item prices do not match exactly.');
  }
  if (dateText && !date) warnings.push('The AI date could not be read as YYYY-MM-DD.');
  const confidence = totalMinor !== undefined ? 0.9 : items.length > 0 ? 0.78 : 0.45;
  return {
    merchant,
    merchantRaw,
    merchantLegalName: cleanText(raw.merchantLegalName),
    address: cleanText(raw.address),
    postcode: cleanText(raw.postcode),
    city: cleanText(raw.city),
    vatId: cleanText(raw.vatId),
    branch: cleanText(raw.branch),
    till: cleanText(raw.till),
    receiptNumber: cleanText(raw.receiptNumber),
    date,
    time: normalizeTime(raw.time),
    originalDateText: dateText,
    totalMinor,
    totalSource: totalMinor !== undefined ? 'receipt' : itemSumMinor !== 0 ? 'items' : 'missing',
    subtotalMinor: majorToMinor(raw.subtotal),
    discountsMinor: majorToMinor(raw.discounts),
    currency,
    paymentMethod: cleanText(raw.paymentMethod),
    items,
    itemSumMinor,
    vatRate,
    vatAmountMinor,
    vatBreakdown,
    language: detectDocumentLanguage([
      merchant ?? '',
      ...items.map(item => `${item.originalDescription ?? ''} ${item.description}`),
    ].join(' ')),
    warnings,
    confidence,
    fieldConfidence: {
      merchant: merchant ? 0.92 : 0.3,
      date: date ? 0.9 : 0.3,
      total: totalMinor !== undefined ? 0.95 : 0.3,
      currency: currencyText ? 0.9 : 0.5,
      items: items.length > 0 ? 0.88 : 0.3,
    },
    rawText: JSON.stringify(raw, null, 2),
  };
}

const RESPONSE_SCHEMA = `Return ONLY one JSON object, no prose and no markdown:
{
  "merchant": string|null,
  "merchantRaw": string|null,
  "merchantLegalName": string|null,
  "address": string|null,
  "postcode": string|null,
  "city": string|null,
  "vatId": string|null,
  "branch": string|null,
  "till": string|null,
  "receiptNumber": string|null,
  "date": "YYYY-MM-DD"|null,
  "time": "HH:mm"|null,
  "currency": "EUR"|"USD"|"INR"|"GBP"|other ISO code|null,
  "total": number|null,
  "subtotal": number|null,
  "vatAmount": number|null,
  "vatRate": number|null,
  "paymentMethod": string|null,
  "items": [{
    "description": string,
    "originalDescription": string|null,
    "quantity": number|null,
    "unitPrice": number|null,
    "lineTotal": number|null,
    "vatCode": string|null,
    "vatRate": number|null,
    "kind": "product"|"discount"|"deposit"|"fee"
  }],
  "vatBreakdown": [{"code": string, "rate": number, "net": number|null, "tax": number|null, "gross": number|null}]
}
Use major currency units (9.40, not 940). Keep the printed wording in originalDescription and provide a clean title-case description. Discounts use negative lineTotal. Never invent values; use null when unreadable. total is the final amount paid. Read every printed item line, including discounts and deposits.`;

const INSTRUCTIONS = `You are a meticulous receipt extraction engine. Read the receipt photo, correct obvious OCR-like spacing errors, and extract the purchase. Merchant names, dates, totals, VAT, payment method and every item line must match the printed receipt. ${RESPONSE_SCHEMA}`;

async function prepareImage(blob: Blob): Promise<{ dataUrl: string; base64: string; mime: string }> {
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    return { dataUrl, base64: dataUrl.split(',')[1] ?? '', mime: 'image/jpeg' };
  } catch {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new AiScanError('The receipt image could not be read.'));
      reader.readAsDataURL(blob);
    });
    return { dataUrl, base64: dataUrl.split(',')[1] ?? '', mime: blob.type || 'image/jpeg' };
  }
}

async function providerRequest(url: string, init: RequestInit, provider: string): Promise<unknown> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      if (response.ok) return await response.json();
      const body = await response.text().catch(() => '');
      const detail = body.slice(0, 300);
      if ((response.status === 429 || response.status >= 500) && attempt === 0) {
        await new Promise(resolve => window.setTimeout(resolve, 900));
        continue;
      }
      if (response.status === 401 || response.status === 403) throw new AiScanError(`${provider} rejected the API key. Check the key in Settings.`);
      if (response.status === 429) throw new AiScanError(`${provider} rate-limited the scan. Try again in a minute.`);
      throw new AiScanError(`${provider} scan failed (${response.status}). ${detail}`.trim());
    } catch (cause) {
      lastError = cause;
      if (cause instanceof AiScanError) throw cause;
      if (attempt === 0) continue;
    } finally {
      window.clearTimeout(timer);
    }
  }
  throw lastError instanceof AiScanError ? lastError : new AiScanError('The AI provider could not be reached.');
}

async function callOpenAi(settings: AiScanSettings & { apiKey: string }, image: { dataUrl: string }): Promise<string> {
  const data = await providerRequest('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({
      model: settings.model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: INSTRUCTIONS },
        { role: 'user', content: [
          { type: 'text', text: 'Extract this receipt exactly.' },
          { type: 'image_url', image_url: { url: image.dataUrl, detail: 'high' } },
        ] },
      ],
    }),
  }, 'OpenAI') as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new AiScanError('OpenAI returned an empty answer.');
  return text;
}

async function callGemini(settings: AiScanSettings & { apiKey: string }, image: { base64: string; mime: string }): Promise<string> {
  const data = await providerRequest(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:generateContent?key=${encodeURIComponent(settings.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [
        { text: `${INSTRUCTIONS}\nExtract this receipt exactly.` },
        { inline_data: { mime_type: image.mime, data: image.base64 } },
      ] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
  }, 'Gemini') as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.map(part => part.text ?? '').join('') ?? '';
  if (!text) throw new AiScanError('Gemini returned an empty answer.');
  return text;
}

async function callAnthropic(settings: AiScanSettings & { apiKey: string }, image: { base64: string; mime: string }): Promise<string> {
  const data = await providerRequest('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': settings.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: settings.model,
      max_tokens: 4096,
      temperature: 0,
      system: INSTRUCTIONS,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: image.mime, data: image.base64 } },
        { type: 'text', text: 'Extract this receipt exactly.' },
      ] }],
    }),
  }, 'Claude') as { content?: { type?: string; text?: string }[] };
  const text = data.content?.filter(block => block.type === 'text').map(block => block.text ?? '').join('') ?? '';
  if (!text) throw new AiScanError('Claude returned an empty answer.');
  return text;
}

export async function scanReceiptWithAi(blob: Blob): Promise<ParsedReceipt> {
  const settings = readAiScanSettings();
  if (!settings.enabled) throw new AiScanError('AI scanning is turned off in Settings.');
  if (!settings.hasKey) throw new AiScanError('Add an API key in Settings to use AI scanning.');
  const apiKey = await decryptApiKey();
  if (!apiKey) throw new AiScanError('The saved API key cannot be read. Re-enter it in Settings.');
  const image = await prepareImage(blob);
  const authorized = { ...settings, apiKey };
  const text = settings.provider === 'gemini'
    ? await callGemini(authorized, image)
    : settings.provider === 'anthropic'
      ? await callAnthropic(authorized, image)
      : await callOpenAi(authorized, image);
  return aiReceiptFromJson(text);
}
