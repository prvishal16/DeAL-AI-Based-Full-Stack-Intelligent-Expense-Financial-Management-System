const STOPWORDS = new Set([
  'und', 'der', 'die', 'das', 'von', 'bei', 'mit', 'fur', 'fuer', 'the', 'and', 'payment', 'zahlung',
  'kartenzahlung', 'lastschrift', 'uberweisung', 'ueberweisung', 'gutschrift', 'pos', 'visa', 'mastercard',
]);

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashString(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildImportHash(record: Record<string, unknown>): string {
  const type = record.type === 'refund' ? 'income' : String(record.type ?? '');
  const merchant = typeof record.merchant === 'string' ? record.merchant : '';
  const description = typeof record.description === 'string' ? record.description : '';
  const normalized = normalizeText(`${merchant} ${description}`)
    .split(' ')
    .filter((token) => token.length > 2 && !STOPWORDS.has(token))
    .sort()
    .join(' ');
  return hashString([
    type,
    String(record.date ?? ''),
    Math.abs(Number(record.amountMinor ?? 0)),
    String(record.accountId ?? '').trim(),
    normalized,
  ].join('|'));
}
