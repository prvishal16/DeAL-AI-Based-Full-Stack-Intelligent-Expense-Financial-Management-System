import { CURRENCIES } from './constants';

export type CurrencyFormatMode = 'locale' | 'international';

const CURRENCY_LOCALES: Record<string, string> = {
  EUR: 'de-DE',
  INR: 'en-IN',
  USD: 'en-US',
  GBP: 'en-GB',
  CHF: 'de-CH',
  PLN: 'pl-PL',
  CZK: 'cs-CZ',
  DKK: 'da-DK',
  SEK: 'sv-SE',
  NOK: 'nb-NO',
  TRY: 'tr-TR',
  AED: 'en-AE',
};

const STORAGE_KEY = 'kk-currency-format';
let formatMode: CurrencyFormatMode = 'locale';

try {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'international' || stored === 'locale') formatMode = stored;
} catch {
  // Local storage can be blocked; the default format remains available.
}

export function setCurrencyFormatMode(mode: CurrencyFormatMode): void {
  formatMode = mode;
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Persisting the preference is optional.
  }
}

export function getCurrencyFormatMode(): CurrencyFormatMode {
  return formatMode;
}

export interface ParsedAmount {
  minor: number;
  ambiguous: boolean;
  alternatives?: [number, number];
}

function minorFromParts(whole: string, fraction: string): number | null {
  const digits = (whole || '0').replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(digits) || !/^\d*$/.test(fraction)) return null;
  const wholeValue = Number(digits);
  if (!Number.isSafeInteger(wholeValue)) return null;
  const padded = `${fraction}000`;
  const cents = Number(padded.slice(0, 2)) + (Number(padded[2]) >= 5 ? 1 : 0);
  const minor = wholeValue * 100 + cents;
  return Number.isSafeInteger(minor) ? minor : null;
}

export function parseAmountDetailed(input: string): ParsedAmount | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  const negative = /^[-−]/.test(trimmed) || /[-−]$/.test(trimmed);
  const value = trimmed
    .replace(/\s|\u00a0|\u202f|'/g, '')
    .replace(/(EUR|€|INR|₹|USD|\$|GBP|£|CHF|PLN|zł|CZK|Kč|DKK|SEK|NOK|TRY|₺|AED)/gi, '')
    .replace(/[^\d.,]/g, '');
  if (!value || !/\d/.test(value)) return null;

  const sign = negative ? -1 : 1;
  const commas = (value.match(/,/g) ?? []).length;
  const dots = (value.match(/\./g) ?? []).length;
  let whole = '';
  let fraction = '';
  let ambiguous = false;
  let groupingMinor: number | null = null;

  if (commas > 0 && dots > 0) {
    const decimalSeparator = value.lastIndexOf(',') > value.lastIndexOf('.') ? ',' : '.';
    const decimalIndex = value.lastIndexOf(decimalSeparator);
    whole = value.slice(0, decimalIndex).replace(/[.,]/g, '');
    fraction = value.slice(decimalIndex + 1).replace(/[.,]/g, '');
  } else if (commas + dots === 0) {
    whole = value;
  } else {
    const separator = commas > 0 ? ',' : '.';
    const parts = value.split(separator);
    const repeated = parts.length > 2;
    if (repeated) {
      if (parts.slice(1).every((part) => part.length === 3)) {
        whole = parts.join('');
      } else {
        return null;
      }
    } else {
      whole = parts[0];
      fraction = parts[1] ?? '';
      if (fraction.length === 3) {
        const decimalValue = minorFromParts(whole, fraction);
        const groupedValue = minorFromParts(`${whole}${fraction}`, '');
        if (decimalValue !== null && groupedValue !== null) {
          ambiguous = true;
          groupingMinor = groupedValue;
        }
      }
    }
  }

  const minor = minorFromParts(whole, fraction);
  if (minor === null) return null;
  if (ambiguous && groupingMinor !== null) {
    return {
      minor: sign * minor,
      ambiguous: true,
      alternatives: [sign * minor, sign * groupingMinor],
    };
  }
  return { minor: sign * minor, ambiguous: false };
}

export function parseAmountToMinor(input: string, resolution: 'decimal' | 'grouping' = 'decimal'): number | null {
  const parsed = parseAmountDetailed(input);
  if (!parsed) return null;
  if (!parsed.ambiguous || !parsed.alternatives) return parsed.minor;
  return parsed.alternatives[resolution === 'grouping' ? 1 : 0];
}

function moneyLocale(currency: string): string {
  if (formatMode === 'international') return 'en-GB';
  return CURRENCY_LOCALES[currency] ?? 'en-GB';
}

export function formatMoney(
  minor: number,
  currency = 'EUR',
  options: Intl.NumberFormatOptions = {},
): string {
  if (!Number.isFinite(minor)) return '—';
  try {
    return new Intl.NumberFormat(moneyLocale(currency), {
      style: 'currency',
      currency,
      currencyDisplay: 'symbol',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      ...options,
    }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

export function formatMoneySigned(minor: number, currency = 'EUR'): string {
  const formatted = formatMoney(Math.abs(minor), currency);
  if (minor === 0) return formatted;
  return `${minor > 0 ? '+' : '-'}${formatted}`;
}

export function formatNumber(minor: number, digits = 2): string {
  try {
    return new Intl.NumberFormat(moneyLocale('EUR'), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(minor / 100);
  } catch {
    return (minor / 100).toFixed(digits);
  }
}

export function formatPercent(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—';
  return `${new Intl.NumberFormat(moneyLocale('EUR'), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)} %`;
}

export function minorToInput(minor: number): string {
  return formatNumber(minor, 2);
}

function rateFraction(ratePerEuro: number): { numerator: bigint; denominator: bigint } | null {
  if (!Number.isFinite(ratePerEuro) || ratePerEuro <= 0) return null;
  const text = ratePerEuro.toFixed(12);
  const [whole, rawFraction = ''] = text.split('.');
  const fraction = rawFraction.replace(/0+$/, '');
  const numerator = BigInt(`${whole}${fraction}` || '0');
  const denominator = 10n ** BigInt(fraction.length);
  return numerator > 0n ? { numerator, denominator } : null;
}

function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) return 0n;
  const negative = (numerator < 0n) !== (denominator < 0n);
  const absoluteNumerator = numerator < 0n ? -numerator : numerator;
  const absoluteDenominator = denominator < 0n ? -denominator : denominator;
  let quotient = absoluteNumerator / absoluteDenominator;
  const remainder = absoluteNumerator % absoluteDenominator;
  if (remainder * 2n >= absoluteDenominator) quotient += 1n;
  return negative ? -quotient : quotient;
}

export function convertMinor(
  amountMinor: number,
  fromCurrency: string,
  toCurrency: string,
  ratesPerEuro: Record<string, number>,
): number {
  if (!Number.isSafeInteger(amountMinor)) return 0;
  if (fromCurrency === toCurrency) return amountMinor;
  const fromRate = fromCurrency === 'EUR' ? 1 : ratesPerEuro[fromCurrency];
  const toRate = toCurrency === 'EUR' ? 1 : ratesPerEuro[toCurrency];
  const fromFraction = rateFraction(fromRate);
  const toFraction = rateFraction(toRate);
  if (!fromFraction || !toFraction) return 0;
  const baseMinor = fromCurrency === 'EUR'
    ? BigInt(amountMinor)
    : divideHalfUp(BigInt(amountMinor) * fromFraction.denominator, fromFraction.numerator);
  const converted = toCurrency === 'EUR'
    ? baseMinor
    : divideHalfUp(baseMinor * toFraction.numerator, toFraction.denominator);
  const value = Number(converted);
  return Number.isSafeInteger(value) ? value : 0;
}

export function toBaseMinor(amountMinor: number, currency: string, ratePerEuro: number): number {
  return convertMinor(amountMinor, currency, 'EUR', { EUR: 1, [currency]: ratePerEuro });
}

export function fromBaseMinor(baseMinor: number, currency: string, ratePerEuro: number): number {
  return convertMinor(baseMinor, 'EUR', currency, { EUR: 1, [currency]: ratePerEuro });
}

export function currencySymbol(currency: string): string {
  return CURRENCIES.find((item) => item.code === currency)?.symbol ?? currency;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function safeRatio(part: number, total: number): number {
  if (!total) return 0;
  return part / total;
}

export function sumMinor(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

export function formatRate(rate: number, currency: string): string {
  if (!Number.isFinite(rate) || rate <= 0) return '—';
  return `1 € = ${new Intl.NumberFormat(moneyLocale(currency), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(rate)} ${currency}`;
}
