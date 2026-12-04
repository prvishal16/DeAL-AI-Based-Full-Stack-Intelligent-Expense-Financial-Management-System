import { describe, expect, it } from 'vitest';

const PARSER_AND_MIGRATION_FILES = new Set([
  '../auth/copy.ts',
  '../db/seed.ts',
  '../lib/categorize.ts',
  '../lib/constants.ts',
  '../lib/csvStatement.ts',
  '../lib/duplicates.ts',
  '../lib/language.ts',
  '../lib/pdfStatement.ts',
  '../lib/receiptParser.ts',
]);

const GERMAN_MARKERS = /[äöüÄÖÜß]|\b(?:bitte|speichern|gespeichert|löschen|abbrechen|zurück|weiter|konto|konten|ausgabe|ausgaben|einnahme|einnahmen|betrag|beträge|kategorie|kategorien|monat|monate|jahr|jahre|heute|gestern|morgen|suchen|einstellungen|übersicht|schulden|darlehen|rückzahlung|währung|sicherung|wiederherstellen|passwort|benutzer|anmeldung|abmelden|bearbeiten|hinzufügen|kein|keine|nicht|wird|wurde|sind|für|über|unter|zwischen|gesamt|summe|rechnung|beleg|datei|ordner|kamera|kontostand|gutschrift|lastschrift|überweisung|jetzt|monatlich|jährlich|vorschau|hinweis|fehler|erfolgreich|gelöscht|ausgewählt|verfügbar|weniger|mehr|bei|buchungen|bericht)\b/i;

function sourceFiles(): Record<string, string> {
  const modules = import.meta.glob('../**/*.{ts,tsx}', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;
  return Object.fromEntries(
    Object.entries(modules).filter(
      ([path]) => !path.includes('/test/') && !path.endsWith('.test.ts') && !path.endsWith('.test.tsx'),
    ),
  );
}

function germanLines(source: string): string[] {
  return source
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('//') && GERMAN_MARKERS.test(line));
}

describe('English interface guard', () => {
  it('does not allow new German interface text outside parser and legacy migration data', () => {
    const offenders: { file: string; lines: string[] }[] = [];
    for (const [rawPath, source] of Object.entries(sourceFiles())) {
      const path = rawPath.replace(/^\.\.\//, '');
      if (PARSER_AND_MIGRATION_FILES.has(`../${path}`)) continue;
      const lines = germanLines(source);
      if (lines.length > 0) offenders.push({ file: path, lines });
    }
    expect(offenders).toEqual([]);
  });
});
