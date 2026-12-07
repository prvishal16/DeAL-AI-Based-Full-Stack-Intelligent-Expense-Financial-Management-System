import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { parseStatementText, type ParsedStatement } from './pdfStatement';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfExtraction {
  text: string;
  pages: number;
  lineCount: number;
  emptyText: boolean;
}

interface TextLine {
  y: number;
  parts: { x: number; text: string }[];
}

export async function extractPdfText(file: File): Promise<PdfExtraction> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
  });
  const pdf = await loadingTask.promise;
  try {
    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const lines = new Map<number, TextLine>();
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const text = item.str?.trim();
        if (!text) continue;
        const transform = item.transform;
        const x = transform[4];
        const y = transform[5];
        const key = Math.round(y * 2) / 2;
        let line = [...lines.entries()].find(([lineY]) => Math.abs(lineY - key) < 2)?.[1];
        if (!line) {
          line = { y: key, parts: [] };
          lines.set(key, line);
        }
        line.parts.push({ x, text });
      }
      const sorted = [...lines.values()].sort((a, b) => b.y - a.y);
      const pageText = sorted
        .map((line) =>
          line.parts
            .sort((a, b) => a.x - b.x)
            .map((part) => part.text)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim(),
        )
        .filter(Boolean)
        .join('\n');
      pageTexts.push(pageText);
      page.cleanup();
    }
    const text = pageTexts.join('\n');
    return {
      text,
      pages: pdf.numPages,
      lineCount: text.split('\n').filter(Boolean).length,
      emptyText: text.replace(/\s/g, '').length < 40,
    };
  } finally {
    await loadingTask.destroy();
  }
}

export async function importStatementPdf(file: File, fallbackYear: number): Promise<ParsedStatement & { pdfPages: number }> {
  const extraction = await extractPdfText(file);
  if (extraction.emptyText) {
    throw new Error(
      'This PDF does not contain readable text. It is probably a scan. Image-only PDFs are not imported automatically for privacy and quality reasons. Use the receipt scanner instead, or export a text-based PDF from your bank.',
    );
  }
  const statement = parseStatementText(extraction.text, { fallbackYear });
  return { ...statement, pdfPages: extraction.pages };
}
