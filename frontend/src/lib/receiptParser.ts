import type { ISODate, ReceiptItemKind } from '../types';
import { isValidISODate } from './dates';
import { detectDocumentLanguage, type DocumentLanguage } from './language';
import { parseAmountToMinor } from './money';

export interface ParsedReceiptItem {
  id?: string;
  description: string;
  originalDescription?: string;
  amountMinor: number;
  quantity?: number;
  unitPriceMinor?: number;
  vatCode?: string;
  vatRate?: number;
  taxClass?: string;
  categoryId?: string;
  confidence: number;
  kind: ReceiptItemKind;
  originalText: string;
  sortOrder: number;
}

export interface VatBreakdown {
  code: string;
  rate: number;
  netMinor: number;
  taxMinor: number;
  grossMinor: number;
}

export interface ParsedReceipt {
  merchant?: string;
  merchantRaw?: string;
  merchantLegalName?: string;
  address?: string;
  postcode?: string;
  city?: string;
  vatId?: string;
  branch?: string;
  till?: string;
  receiptNumber?: string;
  date?: ISODate;
  time?: string;
  tseStart?: string;
  tseStop?: string;
  originalDateText?: string;
  totalMinor?: number;
  totalSource: 'receipt' | 'items' | 'missing';
  subtotalMinor?: number;
  discountsMinor?: number;
  currency: string;
  paymentMethod?: string;
  paymentCardType?: string;
  items: ParsedReceiptItem[];
  itemSumMinor: number;
  vatRate?: number;
  vatAmountMinor?: number;
  vatBreakdown: VatBreakdown[];
  language: DocumentLanguage;
  warnings: string[];
  confidence: number;
  fieldConfidence: Record<'merchant' | 'date' | 'total' | 'currency' | 'items', number>;
  rawText: string;
}

interface AmountToken {
  raw: string;
  minor: number;
  index: number;
  end: number;
}

interface MerchantMatch {
  merchant: string;
  raw: string;
  confidence: number;
}

const AMOUNT_TOKEN =
  /-?\s?(?:\d{1,3}(?:[.,]\d{3})+|\d+)[.,]\d{2}(?:\s*-)?\s*(?:\u20ac|EUR|INR|\u20b9|\$|USD|GBP|\u00a3|CHF|PLN|z\u0142|CZK|K\u010d)?/gi;

const TOTAL_LABELS: { pattern: RegExp; priority: number }[] = [
  { pattern: /(?:amount\s+due|balance\s+due|total\s+due|to\s+pay|payable|zu\s*zahlen(?:der\s*betrag)?|zahlbetrag|endbetrag)/i, priority: 1 },
  { pattern: /(?:grand\s+total|gesamtbetrag|gesamtsumme|gesamt)/i, priority: 2 },
  { pattern: /(?:total|summe|amount)/i, priority: 3 },
  { pattern: /(?:कुल\s*(?:योग|राशि)?|जमा|योग)/u, priority: 3 },
];

const SUMMARY_LINE =
  /(?:zwischensumme|subtotal|nettosumme|net\s+total|mwst|ust\b|umsatzsteuer|mehrwertsteuer|vat|tax\b|netto|brutto|gegeben|rueckgeld|ruckgeld|wechselgeld|change\s+due|cash\s+back|total\s+due|amount\s+due|summe|gesamt|total|you\s+saved|savings?|कुल|योग|जमा)/iu;

const PAYMENT_LINE =
  /(?:girocard|ec[- ]?karte|ec[- ]?cash|lastschrift|sep[ao]|kartenzahlung|kreditkarte|credit\s*card|debit\s*card|visa|mastercard|maestro|paypal|apple\s*pay|google\s*pay|phonepe|paytm|gpay|\bupi\b|\bUP[I!](?=\s|$)|paid\s+by|tender(?:ed)?|amount\s+received|barzahlung|bar\b|gegeben|cash|change|rueckgeld|ruckgeld|wechselgeld|zahlung|payment)/i;

const ITEM_HEADER_LINE =
  /^(?:(?:item|items|description|particulars|product|qty|quantity|rate|price|amount|mrp|total|hsn|unit)\b[\s.:/-]*)+$/i;

const COLUMN_LABEL = /^(?:mrp|rate|price|qty|quantity|amount|total|each|ea|unit|uom|hsn|gst)[:.]?$/i;

const COLUMN_NUMBER = /^[-+]?\d+(?:[.,]\d+)?%?$/;

const NON_ITEM_LABEL =
  /(?:filiale|kasse|kassierer|bediener|cashier|counter|register|bon[- ]?nr|beleg[- ]?nr|rechnungs[- ]?nr|kunden[- ]?nr|datum|uhrzeit|zeit\b|terminal|transaktion|trace|autorisierung|steuer[- ]?nr|steuernummer|ust[- ]?id|uid\b|iban|bic|blz|konto|tel\.?|telefon|fax|www\.|https?:|@|trinkgeld|tip\b|kassenbon|beleg\b|receipt|invoice|rechnung|bill\b|order|bestellung|lieferung|versand|kundendienst|service|hotline|agb|impressum|datenschutz)/i;

const ADDRESS_LINE =
  /(?:^|\s)(?:strasse|stra\u00dfe|str\.|weg\b|platz\b|gasse\b|allee\b|ring\b|damm\b|ufer\b|markt\b|center\b|centre\b)(?:\s|$)/i;

const KNOWN_MERCHANTS: { regex: RegExp; name: string }[] = [
  { regex: /\bALDI(?:\s*(?:SUED|S\u00dcD|NORD))?\b/i, name: 'ALDI' },
  { regex: /\bREWE\b|\bREWF\b|\bREWE\s+REGIEMARKT\b/i, name: 'REWE' },
  { regex: /\bEDEKA\b/i, name: 'EDEKA' },
  { regex: /\bLIDL\b/i, name: 'Lidl' },
  { regex: /\bKAUFLAND\b/i, name: 'Kaufland' },
  { regex: /\bNETTO(?:\s+MARKEN[- ]?DISCOUNT)?\b/i, name: 'Netto' },
  { regex: /\bPENNY(?:\s*-?\s*MARKT)?\b/i, name: 'Penny' },
  { regex: /\bDM[- ]?DROGERIE|\bDM\s*MARKT\b/i, name: 'dm-drogerie markt' },
  { regex: /\bROSSMANN\b/i, name: 'Rossmann' },
  { regex: /\bNORMA\b/i, name: 'NORMA' },
  { regex: /\bIKEA\b/i, name: 'IKEA' },
  { regex: /\bH&M\b/i, name: 'H&M' },
  { regex: /\bZARA\b/i, name: 'Zara' },
  { regex: /\bAMAZON\b/i, name: 'Amazon' },
  { regex: /\bFLIPKART\b/i, name: 'Flipkart' },
  { regex: /\bBIGBASKET\b/i, name: 'BigBasket' },
  { regex: /\bDMART\b/i, name: 'DMart' },
  { regex: /\bZOMATO\b/i, name: 'Zomato' },
  { regex: /\bSWIGGY\b/i, name: 'Swiggy' },
  { regex: /\bDECATHLON\b/i, name: 'Decathlon' },
  { regex: /\bMEDIAMARKT\b|\bMEDIA\s*MARKT\b/i, name: 'MediaMarkt' },
  { regex: /\bSATURN\b/i, name: 'Saturn' },
  { regex: /\bOBI\b/i, name: 'OBI' },
  { regex: /\bBAUHAUS\b/i, name: 'Bauhaus' },
];

const FUZZY_BRANDS = ['REWE', 'EDEKA', 'LIDL', 'ALDI', 'PENNY', 'NETTO', 'KAUFLAND', 'ROSSMANN', 'NORMA'];

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, januar: 1, janvari: 1,
  feb: 2, february: 2, februar: 2,
  mar: 3, march: 3, maerz: 3, marz: 3,
  apr: 4, april: 4,
  may: 5, mai: 5,
  jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, oktober: 10,
  nov: 11, november: 11,
  dec: 12, december: 12, dezember: 12,
};

function cleanLine(line: string): string {
  return line
    .replace(/\u00a0/g, ' ')
    .replace(/[|]+/g, ' ')
    .replace(/[\u201c\u201d\u201e\u201f\u00ab\u00bb\u2033]/g, '"')
    .replace(/[\u2018\u2019\u201a\u201b\u2032\u00b4\u02bc]/g, "'")
    .replace(/(^|\s)(-?)\s*[@©]\.(\d{1,2})\b/g, '$1$2 0.$3')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u00df/g, 'ss')
    .replace(/\u00c6/g, 'AE')
    .replace(/\u00e6/g, 'ae')
    .toLowerCase();
}

function amountTokens(line: string): AmountToken[] {
  AMOUNT_TOKEN.lastIndex = 0;
  const result: AmountToken[] = [];
  for (const match of line.matchAll(AMOUNT_TOKEN)) {
    const minor = parseAmountToMinor(match[0]);
    if (minor === null) continue;
    const negative = /^\s*-/.test(match[0]) || /-\s*(?:\u20ac|EUR|INR|\u20b9|\$|GBP|\u00a3|CHF|PLN|CZK)?\s*$/.test(match[0]);
    result.push({
      raw: match[0],
      minor: negative ? -Math.abs(minor) : minor,
      index: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
    });
  }
  return result;
}

function lastAmount(line: string): number | null {
  const tokens = amountTokens(line);
  return tokens.length > 0 ? tokens[tokens.length - 1].minor : null;
}

function isoFromParts(year: number, month: number, day: number): ISODate | null {
  if (year < 100) year += year >= 70 ? 1900 : 2000;
  const padded = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidISODate(padded) ? padded : null;
}

function parseDate(line: string, _fallbackYear: number): ISODate | null {
  const iso = line.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return isoFromParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const numeric = line.match(/\b(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{2,4})\b/);
  if (numeric) {
    let day = Number(numeric[1]);
    let month = Number(numeric[2]);
    if (day <= 12 && month > 12) {
      day = Number(numeric[2]);
      month = Number(numeric[1]);
    }
    return isoFromParts(Number(numeric[3]), month, day);
  }

  const normalized = matchText(line).replace(/\./g, ' ').replace(/\s+/g, ' ');
  const dayFirst = normalized.match(/\b(\d{1,2})\s+([a-z]{3,12})\s+(\d{2,4})\b/);
  if (dayFirst) {
    const month = MONTHS[dayFirst[2]] ?? MONTHS[dayFirst[2].slice(0, 3)];
    if (month) return isoFromParts(Number(dayFirst[3]), month, Number(dayFirst[1]));
  }
  const monthFirst = normalized.match(/\b([a-z]{3,12})\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\d{2,4})\b/);
  if (monthFirst) {
    const month = MONTHS[monthFirst[1]] ?? MONTHS[monthFirst[1].slice(0, 3)];
    if (month) return isoFromParts(Number(monthFirst[3]), month, Number(monthFirst[2]));
  }
  return null;
}

function extractTime(lines: string[], dateLine: string | undefined): { time?: string; tseStart?: string; tseStop?: string } {
  const timePattern = /\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\b/;
  const normalize = (match: RegExpMatchArray): string => `${match[1].padStart(2, '0')}:${match[2]}`;
  let tseStart: string | undefined;
  let tseStop: string | undefined;
  const tseLine = lines.find((line) => /tse[- ]?(?:start|beginn)/i.test(line));
  if (tseLine) {
    const match = tseLine.match(timePattern);
    if (match) tseStart = normalize(match);
  }
  const tseEndLine = lines.find((line) => /tse[- ]?(?:stop|ende|end)/i.test(line));
  if (tseEndLine) {
    const match = tseEndLine.match(timePattern);
    if (match) tseStop = normalize(match);
  }
  if (dateLine) {
    const match = dateLine.match(timePattern);
    if (match) return { time: normalize(match), tseStart, tseStop };
  }
  const labeled = lines.find((line) => /(?:uhrzeit|kaufzeit|zeit\b|time\b)/i.test(line) && !/tse/i.test(line));
  if (labeled) {
    const match = labeled.match(timePattern);
    if (match) return { time: normalize(match), tseStart, tseStop };
  }
  const printed = lines
    .filter((line) => !/tse[- ]?(?:start|stop|ende|beginn|end)/i.test(line))
    .slice(0, 30)
    .flatMap((line) => {
      const match = line.match(timePattern);
      return match ? [normalize(match)] : [];
    });
  return { time: printed[0], tseStart, tseStop };
}

function extractDate(lines: string[], fallbackYear: number): { date?: ISODate; time?: string; original?: string } {
  const labelRegex = /\b(?:datum|belegdatum|kaufdatum|uhrzeit|zeit|date|purchase\s+date|bill\s+date|receipt\s+date|time)\b/i;
  const candidates = [
    ...lines.filter((line) => labelRegex.test(line)),
    ...lines.slice(0, 25),
    ...lines,
  ];
  for (const line of candidates) {
    const date = parseDate(line, fallbackYear);
    if (date) {
      const time = line.match(/\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\b/);
      return { date, time: time ? `${time[1].padStart(2, '0')}:${time[2]}` : undefined, original: line };
    }
  }
  return {};
}

function editDistance(a: string, b: string, limit = 1): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const previous = new Array(b.length + 1);
  const current = new Array(b.length + 1);
  for (let index = 0; index <= b.length; index += 1) previous[index] = index;
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    let rowBest = current[0];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      rowBest = Math.min(rowBest, current[j]);
    }
    if (rowBest > limit) return limit + 1;
    for (let j = 0; j <= b.length; j += 1) previous[j] = current[j];
  }
  return previous[b.length];
}

function fuzzyBrand(raw: string): string | null {
  const joined = raw.replace(/\s+/g, '');
  const spaced = /^(?:[A-Z]\s+){2,}[A-Z]$/i.test(raw.trim()) ? joined.toUpperCase() : '';
  const tokens = raw
    .toUpperCase()
    .replace(/[^A-Z&\s.-]/g, ' ')
    .split(/[\s.-]+/)
    .filter((token) => token.length >= 4);
  for (const candidate of spaced ? [spaced] : tokens) {
    for (const brand of FUZZY_BRANDS) {
      if (editDistance(candidate, brand, 1) <= 1) {
        return KNOWN_MERCHANTS.find((entry) => entry.name.toUpperCase() === brand)?.name ?? brand;
      }
    }
  }
  return null;
}

function extractMerchant(lines: string[]): MerchantMatch | undefined {
  let headerEnd = Math.min(18, lines.length);
  for (let index = 1; index < headerEnd; index += 1) {
    const tokens = amountTokens(lines[index]);
    if (tokens.length === 0) continue;
    const normalized = matchText(lines[index]);
    if (SUMMARY_LINE.test(normalized) || PAYMENT_LINE.test(normalized)) continue;
    if (/(?:datum|uhrzeit|zeit\b|kasse|bon[- ]?nr|beleg[- ]?nr|uid\b|ust[- ]?id)/i.test(normalized)) continue;
    headerEnd = Math.max(4, index);
    break;
  }
  const header = lines.slice(0, headerEnd);
  let best: (MerchantMatch & { score: number }) | undefined;

  for (let index = 0; index < header.length; index += 1) {
    const raw = header[index];
    const normalized = matchText(raw);
    const hasAmount = amountTokens(raw).length > 0;
    const taxTableLine = /%/.test(raw) || ((normalized.match(/steuer|netto|brutto|mwst|umsatzsteuer|vat|tax/gi) ?? []).length >= 2);
    if (hasAmount || taxTableLine || PAYMENT_LINE.test(normalized)) continue;
    for (const known of KNOWN_MERCHANTS) {
      if (!known.regex.test(raw)) continue;
      let score = 100 - index * 2;
      if (/\b(?:gmbh|mbh|ag|kg|ohg|e\.?\s*k\.?)\b/i.test(raw)) score += 8;
      if (/sagt\s+danke|thank\s+you|willkommen|welcome/i.test(normalized)) score -= 4;
      if (raw.length <= 48) score += 3;
      if (known.regex.test(raw) && raw.toUpperCase().includes(known.name.toUpperCase())) score += 2;
      if (!best || score > best.score) {
        best = { merchant: known.name, raw, confidence: Math.min(0.99, 0.82 + index * -0.01 + 0.12), score };
      }
    }
  }
  if (best) return { merchant: best.merchant, raw: best.raw, confidence: best.confidence };

  for (let index = 0; index < header.length; index += 1) {
    const raw = header[index].replace(/[*#]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (amountTokens(raw).length > 0) continue;
    if (SUMMARY_LINE.test(raw) || PAYMENT_LINE.test(raw) || NON_ITEM_LABEL.test(raw)) continue;
    const brand = fuzzyBrand(raw);
    if (!brand) continue;
    return { merchant: brand, raw, confidence: 0.83 - index * 0.02 };
  }

  let fallback: (MerchantMatch & { score: number }) | undefined;
  for (let index = 0; index < header.length; index += 1) {
    const raw = header[index].replace(/[*#]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (raw.length < 3 || raw.length > 72) continue;
    if (amountTokens(raw).length > 0) continue;
    if (/^[\d\s.,:;/-]+$/.test(raw)) continue;
    if (SUMMARY_LINE.test(raw) || PAYMENT_LINE.test(raw) || NON_ITEM_LABEL.test(raw)) continue;
    if (ADDRESS_LINE.test(raw) && !/\b(?:gmbh|mbh|ag|kg|ohg|markt|shop|store|restaurant|cafe|bistro|apotheke|drogerie)\b/i.test(raw)) continue;
    if (parseDate(raw, new Date().getFullYear())) continue;
    const letters = (raw.match(/[A-Za-z\u00c0-\u024f\u0900-\u097f]/g) ?? []).length;
    if (letters < 3) continue;
    const words = raw.split(/\s+/).filter(Boolean).length;
    if (words > 9) continue;
    let score = 30 - index * 2;
    if (index <= 2) score += 10;
    if (raw === raw.toUpperCase()) score += 3;
    if (/\b(?:gmbh|mbh|ag|kg|ohg|e\.?\s*k\.?|markt|shop|store|restaurant|cafe|bistro|apotheke|drogerie|bakery|baeckerei)\b/i.test(raw)) score += 5;
    if (/[!?.]$/.test(raw)) score -= 3;
    if (!fallback || score > fallback.score) {
      const normalizedName = raw
        .replace(/\b(?:gmbh|mbh|ag|kg|ohg|e\.?\s*k\.?)\b\.?/gi, '')
        .replace(/\s+/g, ' ')
        .trim() || raw;
      fallback = { merchant: normalizedName, raw, confidence: 0.55 + Math.max(0, 0.2 - index * 0.02), score };
    }
  }
  return fallback ? { merchant: fallback.merchant, raw: fallback.raw, confidence: fallback.confidence } : undefined;
}

function extractTotal(lines: string[], warnings: string[]): number | undefined {
  const normalized = lines.map(matchText);
  for (const label of [...TOTAL_LABELS].sort((a, b) => a.priority - b.priority)) {
    for (let index = normalized.length - 1; index >= 0; index -= 1) {
      const line = normalized[index];
      if (!label.pattern.test(line)) continue;
      if (label.priority > 1 && /(?:zwischensumme|subtotal|nettosumme|net total|mwst|ust|umsatzsteuer|vat|tax\b|rabatt|discount|pfand|deposit)/i.test(line)) continue;
      if (/pfand|deposit/i.test(line)) continue;
      let total = lastAmount(lines[index]);
      if (total === null && index + 1 < lines.length) total = lastAmount(lines[index + 1]);
      if (total !== null && total > 0) return total;
    }
  }
  warnings.push('No clear final total was detected. Check the receipt total before saving.');
  return undefined;
}

function extractVat(lines: string[]): { vatRate?: number; vatAmountMinor?: number; vatBreakdown: VatBreakdown[] } {
  const breakdown: VatBreakdown[] = [];
  for (const line of lines) {
    const row = line.match(/^\s*([A-Z])\s*[=:]?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s+(.+)$/i);
    if (!row) continue;
    const tokens = amountTokens(row[3]);
    if (tokens.length < 2) continue;
    const values = tokens.slice(-3).map((token) => Math.abs(token.minor));
    const netMinor = values.length >= 3 ? values[0] : values[0];
    const taxMinor = values.length >= 3 ? values[1] : values[1];
    const grossMinor = values.length >= 3 ? values[2] : netMinor + taxMinor;
    breakdown.push({
      code: row[1].toUpperCase(),
      rate: Number(row[2].replace(',', '.')),
      netMinor,
      taxMinor,
      grossMinor,
    });
  }
  if (breakdown.length > 0) {
    const vatAmountMinor = breakdown.reduce((sum, row) => sum + row.taxMinor, 0);
    const vatRate = breakdown.length === 1 ? breakdown[0].rate : breakdown.reduce((best, row) => row.grossMinor > best.grossMinor ? row : best, breakdown[0]).rate;
    return { vatRate, vatAmountMinor, vatBreakdown: breakdown };
  }

  let rate: number | undefined;
  let amount: number | undefined;
  let gstRate = 0;
  let gstAmount = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const normalized = matchText(line);
    if (!/(?:mwst|ust|umsatzsteuer|mehrwertsteuer|vat|tax|cgst|sgst|igst|\bgst\b)/i.test(normalized)) continue;
    const rateMatch = line.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/);
    const tokens = amountTokens(line);
    const splitAmount = tokens.length === 0 && index + 1 < lines.length ? bareAmountLine(lines[index + 1]) : null;
    const candidate = tokens.length > 0 ? tokens[tokens.length - 1].minor : splitAmount;
    if (/(?:cgst|sgst|igst|\bgst\b)/i.test(normalized)) {
      if (rateMatch) gstRate += Number(rateMatch[1].replace(',', '.'));
      if (candidate !== null && candidate > 0) gstAmount += candidate;
      continue;
    }
    if (rateMatch) rate = Number(rateMatch[1].replace(',', '.'));
    if (candidate !== null && candidate > 0) amount = candidate;
  }
  if (gstAmount > 0) {
    return { vatRate: gstRate > 0 ? gstRate : undefined, vatAmountMinor: gstAmount, vatBreakdown: [] };
  }
  return { vatRate: Number.isFinite(rate) ? rate : undefined, vatAmountMinor: amount, vatBreakdown: [] };
}

function extractReceiptMetadata(lines: string[], merchantRaw: string | undefined): Pick<
  ParsedReceipt,
  'merchantLegalName' | 'address' | 'postcode' | 'city' | 'vatId' | 'branch' | 'till' | 'receiptNumber' | 'tseStart' | 'tseStop'
> {
  const header = lines.slice(0, 14);
  const merchantLegalName = header.find((line) =>
    /\b(?:gmbh|mbh|ag|kg|ohg|e\.?\s*k\.?|ltd|limited|inc)\b/i.test(line) &&
    (!merchantRaw || matchText(line).includes(matchText(merchantRaw).split(/\s+/)[0]) || matchText(merchantRaw).includes(matchText(line).split(/\s+/)[0])),
  ) ?? header.find((line) => /\b(?:gmbh|mbh|ag|kg|ohg|ltd|limited|inc)\b/i.test(line));
  const vatIdLine = lines.find((line) => /\b(?:uid|ust[- ]?id|vat\s*(?:id|no)|steuernummer|gstin)\b/i.test(line));
  const vatId = vatIdLine?.match(/\b(?:DE\d{9}|[A-Z]{2}\d{8,12}|\d{2}\/\d{3}\/\d{5}|\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d][Z][A-Z\d])\b/i)?.[0]
    ?? vatIdLine?.replace(/\s+/g, '').match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d][Z][A-Z\d]\b/i)?.[0];
  const postcodeLine = header.find((line) => /\b\d{4,6}\s+[A-ZÄÖÜ][\p{L}.-]+/u.test(line));
  const postcode = postcodeLine?.match(/\b(\d{4,6})\b/)?.[1];
  const city = postcodeLine?.match(/\b\d{4,6}\s+([\p{L}][\p{L} .-]+)/u)?.[1]?.trim();
  const addressIndex = postcodeLine ? lines.indexOf(postcodeLine) : -1;
  const address = addressIndex > 0 && /(?:str\.|straße|strasse|weg|platz|gasse|allee|ring|damm|ufer|street|road|lane)/i.test(lines[addressIndex - 1])
    ? lines[addressIndex - 1]
    : undefined;
  const branch = lines.map((line) => line.match(/\b(?:markt|filiale|store|branch)\s*[:.]?\s*(?:nr\.?\s*)?(\d{1,6})\b/i)?.[1]).find(Boolean);
  const till = lines.map((line) => line.match(/\bkasse\s*[:.]?\s*(?:nr\.?\s*)?(\d{1,4})\b/i)?.[1]).find(Boolean);
  const receiptNumber = lines.map((line) => line.match(/\b(?:bon|beleg|receipt|rechnung|bill|invoice|inv)[- ]?(?:nr\.?|no\.?|nummer|#)?\s*[:.#]?\s*([A-Z0-9][A-Z0-9/-]{2,})\b/i)?.[1]).find(Boolean)
    ?? (() => {
      const orphan = lines.findIndex((line) => /^\s*(?:bill|invoice|bon|beleg|receipt|rechnung)\s*(?:no|nr|nummer)?\s*[:.#]?\s*$/i.test(line));
      if (orphan <= 0) return undefined;
      return lines[orphan - 1].match(/^\s*([A-Z0-9][A-Z0-9/-]{2,})\b/i)?.[1];
    })();
  const tseStartLine = lines.find((line) => /tse[- ]?(?:start|beginn)/i.test(line));
  const tseStopLine = lines.find((line) => /tse[- ]?(?:stop|ende|end)/i.test(line));
  const timePattern = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;
  const toTime = (line: string | undefined): string | undefined => {
    const match = line?.match(timePattern);
    return match ? `${match[1].padStart(2, '0')}:${match[2]}` : undefined;
  };
  return {
    merchantLegalName,
    address,
    postcode,
    city,
    vatId,
    branch,
    till,
    receiptNumber,
    tseStart: toTime(tseStartLine),
    tseStop: toTime(tseStopLine),
  };
}

function detectCurrency(rawText: string, fallback = 'EUR'): string {
  if (/\u20b9|\bINR\b|\bRS\.?\s*\d|\bGSTIN?\b|\bCGST\b|\bSGST\b|\bIGST\b/i.test(rawText)) return 'INR';
  if (/\u00a3|\bGBP\b/i.test(rawText)) return 'GBP';
  if (/\$|\bUSD\b/i.test(rawText)) return 'USD';
  if (/\bCHF\b/i.test(rawText)) return 'CHF';
  if (/z\u0142|\bPLN\b/i.test(rawText)) return 'PLN';
  if (/\u20ac|\bEUR\b/i.test(rawText)) return 'EUR';
  return fallback;
}

function detectPayment(lines: string[]): { paymentMethod?: string; cardType?: string } {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = matchText(lines[index]);
    const cardType = lines[index].match(/\b(visa|mastercard|maestro|amex|american express)\b/i)?.[1];
    if (/(?:girocard|ec[- ]?karte|ec[- ]?cash)/i.test(line)) return { paymentMethod: 'Girocard', cardType };
    if (/(?:lastschrift|sep[ao])/i.test(line)) return { paymentMethod: 'SEPA direct debit', cardType };
    if (/(?:paypal)/i.test(line)) return { paymentMethod: 'PayPal', cardType };
    if (/(?:apple\s*pay)/i.test(line)) return { paymentMethod: 'Apple Pay', cardType };
    if (/(?:google\s*pay|gpay)/i.test(line)) return { paymentMethod: 'Google Pay', cardType };
    if (/(?:phonepe|paytm|\bupi\b|\bUP[I!](?=\s|$)|paid\s+by\s+upi)/i.test(line)) return { paymentMethod: 'UPI', cardType };
    if (/(?:visa|mastercard|maestro|kreditkarte|credit\s*card|geg\.?\s*karte)/i.test(line)) return { paymentMethod: 'Credit card', cardType };
    if (/(?:debit\s*card|debitkarte)/i.test(line)) return { paymentMethod: 'Debit card', cardType };
    if (/(?:barzahlung|\bbar\b|cash|gegeben)/i.test(line)) return { paymentMethod: 'Cash', cardType };
    if (/(?:bank\s*transfer|\u00fcberweisung|ueberweisung)/i.test(line)) return { paymentMethod: 'Bank transfer', cardType };
  }
  return {};
}

function isTaxCode(value: string): boolean {
  return /^[A-Z]{1,2}$/.test(value.trim());
}

function bareAmountLine(line: string): number | null {
  const cleaned = line
    .replace(AMOUNT_TOKEN, ' ')
    .replace(/\b(?:EUR|INR|GBP|USD|CHF|PLN|CZK)\b/gi, ' ')
    .replace(/[\u20ac\u00a3$\u20b9]/g, ' ')
    .replace(/\b(?:A|B|C|D|E|F|G|H|I|J)\b/g, ' ')
    .replace(/[*#|]/g, ' ')
    .replace(/[\s.,+-]/g, '')
    .trim();
  if (cleaned.length > 0) return null;
  const tokens = amountTokens(line);
  return tokens.length === 1 ? tokens[0].minor : null;
}

function quantityNumber(value: string): number | undefined {
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function extractQuantity(prefix: string): { quantity?: number; unitPriceMinor?: number; descriptionPrefix: string; confidence: number } {
  const unit = '(kg|g|l|ml|stk\\.?|stueck|st\\u00fcck|pcs?|pieces?|qty)';
  const startMatch = prefix.match(new RegExp(`^\\s*(\\d+(?:[.,]\\d+)?)\\s*${unit}?\\s*[x\\u00d7]\\s*(.*)$`, 'i'));
  if (startMatch) {
    const unitTokens = amountTokens(startMatch[3]);
    return {
      quantity: quantityNumber(startMatch[1]),
      unitPriceMinor: unitTokens.length > 0 ? Math.abs(unitTokens[0].minor) : undefined,
      descriptionPrefix: '',
      confidence: unitTokens.length > 0 ? 0.94 : 0.88,
    };
  }

  const trailing = prefix.match(new RegExp(`^(.*?)\\s*(\\d+(?:[.,]\\d+)?)\\s*${unit}?\\s*[x\\u00d7]\\s*$`, 'i'));
  if (trailing) {
    return {
      quantity: quantityNumber(trailing[2]),
      descriptionPrefix: trailing[1].trim(),
      confidence: 0.9,
    };
  }

  const middleMatch = prefix.match(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*${unit}?\\s*[x\\u00d7]\\s*(.+)$`, 'i'));
  if (!middleMatch) return { descriptionPrefix: prefix, confidence: 0.72 };
  const unitTokens = amountTokens(middleMatch[3]);
  return {
    quantity: quantityNumber(middleMatch[1]),
    unitPriceMinor: unitTokens.length > 0 ? Math.abs(unitTokens[0].minor) : undefined,
    descriptionPrefix: prefix.slice(0, middleMatch.index).trim(),
    confidence: unitTokens.length > 0 ? 0.94 : 0.86,
  };
}

function columnValue(token: string): number | null {
  const cleaned = token.replace(/[%*#@|]/g, '');
  if (!/^[-+]?\d+(?:[.,]\d+)?$/.test(cleaned)) return null;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  let normalized = cleaned;
  if (lastComma >= 0 && lastDot >= 0) {
    normalized = lastComma > lastDot
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const [whole, fraction] = cleaned.split(',');
    normalized = fraction.length === 3 && whole.length <= 3 ? cleaned.replace(',', '') : cleaned.replace(',', '.');
  }
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function analyzeItemColumns(prefix: string, priceMinor: number): { description: string; quantity?: number; unitPriceMinor?: number } {
  const tokens = prefix.split(/\s+/).filter(Boolean);
  let start = tokens.length;
  let sawNumber = false;
  while (start > 0) {
    const token = tokens[start - 1];
    if (COLUMN_NUMBER.test(token)) {
      start -= 1;
      sawNumber = true;
      continue;
    }
    if (COLUMN_LABEL.test(token)) {
      start -= 1;
      continue;
    }
    if (!sawNumber && /^[-/]$/.test(token)) {
      start -= 1;
      continue;
    }
    break;
  }
  if (!sawNumber) return { description: prefix };

  const description = tokens
    .slice(0, start)
    .join(' ')
    .replace(/[\s*#@|,;:._-]+$/g, '')
    .replace(/\s+(?:MRP|RATE|PRICE|QTY|QUANTITY|AMOUNT|TOTAL|EA|EACH|UNIT|HSN|GST)\s*$/i, '')
    .replace(/^\d{4,8}\s+(?=[A-Za-z])/, '')
    .replace(/\s+/g, ' ')
    .trim();

  const numbers = tokens
    .slice(start)
    .filter((token) => COLUMN_NUMBER.test(token))
    .map((token) => columnValue(token))
    .filter((value): value is number => value !== null && value > 0);
  const target = Math.abs(priceMinor);
  let quantity: number | undefined;
  let unitPriceMinor: number | undefined;
  if (numbers.length > 0) {
    const unitCandidate = Math.round(numbers[numbers.length - 1] * 100);
    if (unitCandidate > 0 && Math.abs(unitCandidate - target) <= 1) {
      quantity = 1;
      unitPriceMinor = unitCandidate;
    }
    for (const candidate of numbers.slice(0, -1)) {
      if (!Number.isInteger(candidate) || candidate < 1 || candidate > 99) continue;
      const expected = candidate * unitCandidate;
      if (Math.abs(expected - target) <= Math.max(3, Math.round(target * 0.02))) {
        quantity = candidate;
        unitPriceMinor = unitCandidate;
        break;
      }
    }
  }
  return { description, quantity, unitPriceMinor };
}

function itemKind(description: string, amountMinor: number): ReceiptItemKind {
  const normalized = matchText(description);
  if (amountMinor < 0 || /(?:rabatt|discount|coupon|gutschein|voucher|nachlass)/i.test(normalized)) return 'discount';
  if (/(?:pfand|deposit|leergut)/i.test(normalized)) return 'deposit';
  if (/(?:service|fee|gebuehr|gebuhr|zuschlag|delivery|lieferung)/i.test(normalized)) return 'fee';
  return 'product';
}

function smartDescription(value: string): string {
  const cleaned = value.replace(/\bikg\b/gi, '1kg');
  const letters = cleaned.replace(/[^A-Za-z\u00c0-\u024f]/g, '');
  if (letters.length < 3 || letters !== letters.toUpperCase() || letters === letters.toLowerCase()) return cleaned;
  return cleaned
    .toLowerCase()
    .replace(/(^|[\s\-./(])([a-z\u00e0-\u024f])/g, (_match, separator: string, letter: string) => separator + letter.toUpperCase());
}

function itemFromLine(line: string, pendingName?: string | null): ParsedReceiptItem | null {
  const normalized = matchText(line);
  if (SUMMARY_LINE.test(normalized) || PAYMENT_LINE.test(normalized)) return null;
  if (/(?:datum|uhrzeit|zeit\b|tse\b|tse[- ]?(?:start|stop|ende|beginn)|filiale|kasse|bon[- ]?nr|beleg[- ]?nr|uid\b|ust[- ]?id|iban|bic|www\.|https?:|@)/i.test(normalized)) return null;
  if (/%/.test(line)) return null;
  const tokens = amountTokens(line);
  if (tokens.length === 0) return null;
  const priceToken = tokens[tokens.length - 1];
  if (priceToken.minor === 0) return null;

  let prefix = line.slice(0, priceToken.index).trim();
  let trailingCode = line.slice(priceToken.end).replace(/[*#|\s]/g, ' ').trim();
  if (trailingCode && !isTaxCode(trailingCode)) trailingCode = '';
  if (!trailingCode) {
    const codeMatch = line.slice(priceToken.end).match(/^\s*([A-Z])\b/);
    if (codeMatch) trailingCode = codeMatch[1];
  }

  const quantityInfo = extractQuantity(prefix);
  const columns = analyzeItemColumns(quantityInfo.descriptionPrefix.trim(), priceToken.minor);
  prefix = columns.description.replace(/[*#|]+/g, ' ').replace(/\s+/g, ' ').trim();
  prefix = prefix
    .replace(/\s+\d+\s*(?:stk\.?|stueck|st\u00fcck|pcs?|qty)\s*$/i, '')
    .replace(/\s+[x\u00d7]\s*$/i, '')
    .replace(/^\d{1,3}[.)]\s+/, '')
    .trim();
  if (/^(?:mrp|rate|price|qty|quantity|amount|total|hsn|gst|savings?)$/i.test(prefix)) return null;
  if (pendingName && /^(?:\d+(?:[.,]\d+)?\s*(?:kg|g|l|ml|pcs?|pack|stk)?|(?:kg|g|l|ml|pcs?))$/i.test(prefix)) {
    prefix = `${pendingName} ${prefix}`;
  }
  if (!trailingCode) {
    const prefixTax = prefix.match(/\s([A-Z])$/);
    if (prefixTax) {
      trailingCode = prefixTax[1];
      prefix = prefix.slice(0, -2).trim();
    }
  }
  if (prefix.length < 2 && pendingName) prefix = pendingName;
  if (prefix.length < 2) return null;
  if (!/[A-Za-z\u00c0-\u024f\u0900-\u097f]{2}/.test(prefix)) return null;
  if (ADDRESS_LINE.test(prefix) && !/[A-Za-z]{4,}/.test(prefix)) return null;
  if (prefix.length > 90) prefix = prefix.slice(0, 90).trim();

  let amountMinor = priceToken.minor;
  let quantity = quantityInfo.quantity ?? columns.quantity;
  let unitPriceMinor = quantityInfo.unitPriceMinor ?? columns.unitPriceMinor;
  let confidence = quantityInfo.quantity || columns.quantity ? Math.max(quantityInfo.confidence, 0.9) : quantityInfo.confidence;

  if (quantity && quantity > 0) {
    if (unitPriceMinor === undefined && tokens.length > 1) {
      const candidate = tokens[tokens.length - 2].minor;
      if (candidate > 0 && Math.abs(candidate * quantity - Math.abs(amountMinor)) <= Math.max(2, Math.round(Math.abs(amountMinor) * 0.02))) {
        unitPriceMinor = candidate;
      }
    }
    if (unitPriceMinor === undefined) unitPriceMinor = Math.round(Math.abs(amountMinor) / quantity);
    if (Math.abs(unitPriceMinor * quantity - Math.abs(amountMinor)) > Math.max(3, Math.round(Math.abs(amountMinor) * 0.03))) {
      confidence -= 0.15;
    }
  }

  if (amountMinor < 0) amountMinor = -Math.abs(amountMinor);
  if (amountMinor === 0) return null;
  if (prefix.length > 60) confidence -= 0.08;

  return {
    description: smartDescription(prefix),
    originalDescription: prefix,
    amountMinor,
    quantity,
    unitPriceMinor,
    vatCode: trailingCode || undefined,
    taxClass: trailingCode || undefined,
    confidence: Math.max(0.35, Math.min(0.99, confidence)),
    kind: itemKind(prefix, amountMinor),
    originalText: line,
    sortOrder: 0,
  };
}

function plausibleProductName(line: string): boolean {
  const normalized = matchText(line);
  if (line.length < 3 || line.length > 80) return false;
  if (ITEM_HEADER_LINE.test(line)) return false;
  if (SUMMARY_LINE.test(normalized) || PAYMENT_LINE.test(normalized) || NON_ITEM_LABEL.test(normalized)) return false;
  if (/[%]/.test(line)) return false;
  if (parseDate(line, new Date().getFullYear())) return false;
  if (ADDRESS_LINE.test(line)) return false;
  return /[A-Za-z\u00c0-\u024f\u0900-\u097f]{2}/.test(line);
}

function extractItems(lines: string[]): ParsedReceiptItem[] {
  const items: ParsedReceiptItem[] = [];
  let pendingName: string | null = null;
  let pendingIndex = -1;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const direct = itemFromLine(line, pendingName);
    if (direct) {
      if (pendingName && direct.description.length < 3) direct.description = pendingName;
      if (direct.quantity && index + 1 < lines.length) {
        const nextAmount = bareAmountLine(lines[index + 1]);
        if (nextAmount !== null && Math.abs(Math.abs(nextAmount) - Math.abs(direct.amountMinor) * direct.quantity) <= Math.max(3, Math.round(Math.abs(nextAmount) * 0.02))) {
          direct.unitPriceMinor = Math.abs(direct.amountMinor);
          direct.amountMinor = nextAmount;
          direct.originalText = `${direct.originalText} / ${lines[index + 1]}`;
          direct.confidence = Math.min(0.98, direct.confidence + 0.04);
          index += 1;
        }
      }
      direct.sortOrder = items.length;
      items.push(direct);
      pendingName = null;
      pendingIndex = -1;
      if (items.length >= 120) break;
      continue;
    }

    const lineTokens = amountTokens(line);
    const tokenCount = lineTokens.length;
    if (
      tokenCount > 0 &&
      !SUMMARY_LINE.test(matchText(line)) &&
      !PAYMENT_LINE.test(matchText(line)) &&
      !/%/.test(line)
    ) {
      const nextLine = lines[index + 1];
      const nextIsRounding = nextLine ? /(?:round\s*off|rounding|rundung)/i.test(matchText(nextLine)) : false;
      const lastPrice = Math.abs(lineTokens[lineTokens.length - 1].minor);
      if (nextLine && amountTokens(nextLine).length === 0 && plausibleProductName(nextLine) && !(nextIsRounding && lastPrice > 200)) {
        const combined = itemFromLine(`${nextLine} ${line}`, null);
        if (combined) {
          combined.sortOrder = items.length;
          items.push(combined);
          pendingName = null;
          pendingIndex = -1;
          index += 1;
          if (items.length >= 120) break;
          continue;
        }
      }
    }
    if (tokenCount === 0 && plausibleProductName(line)) {
      pendingName = line.replace(/[*#|]+/g, ' ').replace(/\s+/g, ' ').trim();
      pendingIndex = index;
      continue;
    }

    if (pendingName && pendingIndex === index - 1) {
      const amount = bareAmountLine(line);
      if (amount !== null && amount !== 0) {
        const base = itemFromLine(`${pendingName} ${line}`);
        if (base) {
          base.sortOrder = items.length;
          base.confidence = Math.min(base.confidence, 0.73);
          items.push(base);
        } else {
          items.push({
            description: smartDescription(pendingName),
            amountMinor: amount,
            confidence: 0.58,
            kind: itemKind(pendingName, amount),
            originalText: `${pendingName} / ${line}`,
            sortOrder: items.length,
          });
        }
        pendingName = null;
        pendingIndex = -1;
      }
    }
  }
  return items;
}

function reconcile(
  items: ParsedReceiptItem[],
  totalMinor: number | undefined,
  itemSumMinor: number,
  warnings: string[],
): void {
  if (items.length === 0) {
    warnings.push('No individual products were detected. Add items or review the total before saving.');
    return;
  }
  if (totalMinor === undefined) {
    warnings.push(`Items add up to ${(itemSumMinor / 100).toFixed(2)}. Confirm that this matches the receipt total.`);
    return;
  }
  const difference = itemSumMinor - totalMinor;
  const tolerance = Math.max(5, Math.round(Math.abs(totalMinor) * 0.01));
  if (Math.abs(difference) > tolerance) {
    const direction = difference > 0 ? 'higher' : 'lower';
    warnings.push(
      `Items are ${(Math.abs(difference) / 100).toFixed(2)} ${direction} than the detected total (${(totalMinor / 100).toFixed(2)}). Check quantities, unit prices and discounts.`,
    );
  }
  for (const item of items) {
    if (item.quantity && item.unitPriceMinor !== undefined) {
      const expected = Math.abs(item.unitPriceMinor * item.quantity);
      if (Math.abs(expected - Math.abs(item.amountMinor)) > Math.max(3, Math.round(Math.abs(item.amountMinor) * 0.03))) {
        warnings.push(`Check "${item.description}": ${item.quantity} x unit price does not match the line total.`);
      }
    }
  }
}

export function parseReceiptText(
  rawText: string,
  options: { fallbackYear?: number; currency?: string } = {},
): ParsedReceipt {
  const fallbackYear = options.fallbackYear ?? new Date().getFullYear();
  const lines = rawText.split(/\r?\n/).map(cleanLine).filter((line) => line.length > 0);
  const warnings: string[] = [];

  const dateResult = extractDate(lines, fallbackYear);
  if (!dateResult.date) warnings.push('No purchase date was detected. Add it manually.');
  const timeResult = extractTime(lines, dateResult.original);

  const merchant = extractMerchant(lines);
  if (!merchant) warnings.push('Merchant was not detected. Add it manually and check the receipt preview.');

  const totalMinor = extractTotal(lines, warnings);
  const vat = extractVat(lines);
  const metadata = extractReceiptMetadata(lines, merchant?.raw);
  const items = extractItems(lines);
  for (const item of items) {
    if (!item.vatCode) continue;
    const row = vat.vatBreakdown.find((entry) => entry.code === (item.vatCode ?? '').toUpperCase());
    if (row) {
      item.vatRate = row.rate;
      item.taxClass = row.code;
    }
  }
  const rounding = items.filter((item) => /^\s*(?:round\s*off|rounding|rundung)\b/i.test(item.originalDescription ?? item.description));
  if (rounding.length === 1 && totalMinor !== undefined) {
    const base = items.filter((item) => item !== rounding[0]).reduce((sum, item) => sum + item.amountMinor, 0);
    const delta = totalMinor - base - (vat.vatAmountMinor ?? 0);
    if (Math.abs(Math.abs(delta) - Math.abs(rounding[0].amountMinor)) <= 2) {
      rounding[0].amountMinor = delta;
      rounding[0].kind = delta < 0 ? 'discount' : 'fee';
    }
  }
  const itemSumMinor = items.reduce((sum, item) => sum + item.amountMinor, 0);
  const subtotalMinor = items
    .filter((item) => item.kind === 'product' || item.kind === 'fee')
    .reduce((sum, item) => sum + item.amountMinor, 0);
  const discountsMinor = items
    .filter((item) => item.kind === 'discount')
    .reduce((sum, item) => sum + item.amountMinor, 0);
  const currency = detectCurrency(rawText, options.currency);
  const language = detectDocumentLanguage(rawText);
  const payment = detectPayment(lines);
  reconcile(items, totalMinor, itemSumMinor, warnings);

  const itemConfidence = items.length > 0
    ? items.reduce((sum, item) => sum + item.confidence, 0) / items.length
    : 0;
  const fieldConfidence: ParsedReceipt['fieldConfidence'] = {
    merchant: merchant?.confidence ?? 0,
    date: dateResult.date ? 0.94 : 0,
    total: totalMinor !== undefined ? 0.92 : 0,
    currency: /(?:\u20ac|EUR|\u20b9|INR|\$|USD|\u00a3|GBP|CHF)/i.test(rawText) ? 0.9 : 0.35,
    items: itemConfidence,
  };
  const confidence = Math.min(
    0.99,
    fieldConfidence.merchant * 0.22 +
      fieldConfidence.date * 0.2 +
      fieldConfidence.total * 0.23 +
      fieldConfidence.items * 0.25 +
      fieldConfidence.currency * 0.1,
  );

  return {
    merchant: merchant?.merchant,
    merchantRaw: merchant?.raw,
    merchantLegalName: metadata.merchantLegalName,
    address: metadata.address,
    postcode: metadata.postcode,
    city: metadata.city,
    vatId: metadata.vatId,
    branch: metadata.branch,
    till: metadata.till,
    receiptNumber: metadata.receiptNumber,
    date: dateResult.date,
    time: timeResult.time ?? dateResult.time,
    tseStart: timeResult.tseStart ?? metadata.tseStart,
    tseStop: timeResult.tseStop ?? metadata.tseStop,
    originalDateText: dateResult.original,
    totalMinor,
    totalSource: totalMinor !== undefined ? 'receipt' : itemSumMinor > 0 ? 'items' : 'missing',
    subtotalMinor,
    discountsMinor,
    currency,
    paymentMethod: payment.paymentMethod,
    paymentCardType: payment.cardType,
    items,
    itemSumMinor,
    vatRate: vat.vatRate,
    vatAmountMinor: vat.vatAmountMinor,
    vatBreakdown: vat.vatBreakdown,
    language,
    warnings,
    confidence,
    fieldConfidence,
    rawText,
  };
}
