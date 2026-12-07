export type DocumentLanguage = 'en' | 'de' | 'hi' | 'mixed' | 'unknown';

export const OCR_LANGUAGES = [
  { code: 'eng', label: 'English', nativeLabel: 'English' },
  { code: 'deu', label: 'German', nativeLabel: 'Deutsch' },
  { code: 'hin', label: 'Hindi', nativeLabel: 'हिन्दी' },
] as const;

export const DEFAULT_OCR_LANGUAGES = ['deu', 'eng'];

const DEVANAGARI = /[\u0900-\u097f]/g;
const GERMAN_MARKERS =
  /\b(und|für|nicht|der|die|das|mit|von|bei|oder|eine|einen|kasse|betrag|summe|gesamt|rechnung|datum|uhrzeit|steuer|gegeben|rückgeld|zwischensumme|mehrwertsteuer|kundendienst|filiale)\b/gi;
const ENGLISH_MARKERS =
  /\b(the|and|for|not|with|from|total|amount|subtotal|tax|invoice|receipt|date|time|cash|change|card|payment|thank you|store|order|discount|vat)\b/gi;

function countMatches(text: string, pattern: RegExp): number {
  pattern.lastIndex = 0;
  return [...text.matchAll(pattern)].length;
}

export function detectDocumentLanguage(text: string): DocumentLanguage {
  if (!text.trim()) return 'unknown';
  const devanagari = countMatches(text, DEVANAGARI);
  const german = countMatches(text, GERMAN_MARKERS) + countMatches(text, /[äöüß]/gi);
  const english = countMatches(text, ENGLISH_MARKERS);
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  const letters = latin + devanagari;

  if (devanagari > 2 && devanagari / Math.max(1, letters) > 0.2) {
    return latin > 8 ? 'mixed' : 'hi';
  }
  if (german > 0 && english > 0) return 'mixed';
  if (german >= english && german > 0) return 'de';
  if (english > 0) return 'en';
  if (latin > 0) return 'unknown';
  return 'unknown';
}

export function languageName(language: DocumentLanguage | string | undefined): string {
  switch (language) {
    case 'en':
      return 'English';
    case 'de':
      return 'German';
    case 'hi':
      return 'Hindi';
    case 'mixed':
      return 'Mixed languages';
    default:
      return 'Unknown';
  }
}

export function documentLanguageFromOcr(code: string | undefined): DocumentLanguage {
  if (code === 'eng') return 'en';
  if (code === 'deu') return 'de';
  if (code === 'hin') return 'hi';
  return 'unknown';
}

export function sanitizeOcrLanguages(languages: string[] | undefined): string[] {
  const valid = new Set(OCR_LANGUAGES.map((entry) => entry.code));
  const clean = (languages ?? DEFAULT_OCR_LANGUAGES).filter((code) => valid.has(code as never));
  return clean.length > 0 ? clean : ['eng'];
}

export function languageListLabel(languages: string[]): string {
  return languages
    .map((code) => OCR_LANGUAGES.find((entry) => entry.code === code)?.label ?? code)
    .join(', ');
}
