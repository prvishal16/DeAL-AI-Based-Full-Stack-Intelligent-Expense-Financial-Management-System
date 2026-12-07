import type { Category, CategoryType, MerchantRule } from '../types';

export function normalizeText(input: string): string {
  return input
    .toLocaleLowerCase('en')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeMerchant(input: string): string {
  return normalizeText(input)
    .replace(/\b(gmbh|mbh|ag|kg|ohg|e k|se|co|filiale|nr|sagt danke|card|kartenzahlung)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface CategorySuggestion {
  categoryId?: string;
  confidence: 'high' | 'medium' | 'none';
  reason?: string;
}

export function suggestCategory(
  text: string,
  categories: Category[],
  rules: MerchantRule[],
  type: CategoryType = 'expense',
): CategorySuggestion {
  const normalized = normalizeText(text);
  if (!normalized) return { confidence: 'none' };
  const candidates = categories.filter((category) => category.type === type && !category.archived);
  const candidateIds = new Set(candidates.map((category) => category.id));

  const rule = [...rules]
    .filter((entry) => candidateIds.has(entry.categoryId) && entry.normalizedName.length >= 3)
    .sort((a, b) => b.normalizedName.length - a.normalizedName.length)
    .find((entry) => normalized === entry.normalizedName || normalized.includes(` ${entry.normalizedName} `) || normalized.startsWith(`${entry.normalizedName} `) || normalized.endsWith(` ${entry.normalizedName}`));
  if (rule) {
    return { categoryId: rule.categoryId, confidence: 'high', reason: `Merchant rule: ${rule.name}` };
  }

  let best: { id: string; keyword: string; length: number } | null = null;
  for (const category of candidates) {
    for (const keyword of category.keywords) {
      const normalizedKeyword = normalizeText(keyword);
      if (normalizedKeyword.length < 2) continue;
      const paddedKeyword = ` ${normalizedKeyword} `;
      const matches =
        normalized === normalizedKeyword ||
        ` ${normalized} `.includes(paddedKeyword) ||
        normalized.startsWith(`${normalizedKeyword} `) ||
        normalized.endsWith(` ${normalizedKeyword}`);
      if (matches && (!best || normalizedKeyword.length > best.length)) {
        best = { id: category.id, keyword, length: normalizedKeyword.length };
      }
    }
  }
  if (best) {
    return { categoryId: best.id, confidence: 'medium', reason: `Keyword: ${best.keyword}` };
  }
  return { confidence: 'none' };
}

export function suggestCategoryFromMerchant(
  merchant: string,
  description: string,
  categories: Category[],
  rules: MerchantRule[],
  type: CategoryType = 'expense',
): CategorySuggestion {
  const byMerchant = suggestCategory(merchant, categories, rules, type);
  if (byMerchant.categoryId) return byMerchant;
  return suggestCategory(`${merchant} ${description}`, categories, rules, type);
}

export function isLikelyTransfer(text: string): boolean {
  const normalized = normalizeText(text);
  const keywords = [
    'umbuchung',
    'ubertrag',
    'transfer',
    'eigenes konto',
    'eigene konten',
    'sparkonto',
    'tagesgeld',
    'kreditkartenabrechnung',
    'kreditkarte ausgleich',
    'ausgleich kreditkarte',
    'saldenausgleich',
    'interner transfer',
    'vorgemerkt umbuchung',
    'own account',
    'own accounts',
    'balance transfer',
    'credit card payment',
    'internal transfer',
    'स्वयं का खाता',
    'आंतरिक स्थानांतरण',
  ];
  return keywords.some((keyword) => normalized.includes(keyword));
}

export function isLikelyIncome(text: string): boolean {
  const normalized = normalizeText(text);
  const keywords = [
    'gutschrift',
    'gehalt',
    'lohn',
    'erstattung',
    'ruckerstattung',
    'ruckzahlung',
    'eingang',
    'zinsen',
    'dividende',
    'kindergeld',
    'krankengeld',
    'elterngeld',
    'bonus',
    'steuererstattung',
    'salary',
    'wage',
    'refund',
    'credit',
    'interest',
    'dividend',
    'reimbursement',
    'वेतन',
    'वापसी',
  ];
  return keywords.some((keyword) => normalized.includes(keyword));
}

export function extractMerchant(description: string): string {
  const cleaned = description
    .replace(/\b(kartenzahlung|lastschrift|uberweisung|ueberweisung|gutschrift|zahlung|payment|pos|visa|mastercard|girocard|debitkarte|fremdwahrung|card payment|bank transfer|direct debit|भुगतान)\b/gi, ' ')
    .replace(/\b\d{2}\.\d{2}\.\d{2,4}\b/g, ' ')
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.split(/[,;/|]/)[0]?.trim() || description.trim();
}
