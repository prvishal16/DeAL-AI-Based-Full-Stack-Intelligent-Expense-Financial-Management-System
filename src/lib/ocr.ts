import { detectDocumentLanguage, languageListLabel, sanitizeOcrLanguages, type DocumentLanguage } from './language';
import { enhanceReceiptImage } from './imageEnhance';
import { parseReceiptText, type ParsedReceipt } from './receiptParser';
import { validateReceipt } from './receiptValidator';

export interface OcrProgress {
  status: string;
  progress: number;
}

interface OcrWord {
  text: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface OcrPageData {
  text?: string;
  confidence?: number;
  blocks?: {
    paragraphs?: {
      lines?: {
        words?: {
          text?: string;
          bbox?: { x0: number; y0: number; x1: number; y1: number };
        }[];
      }[];
    }[];
  }[] | null;
}

interface OcrWorker {
  recognize: (
    image: Blob,
    options?: Record<string, unknown>,
    output?: Record<string, boolean>,
  ) => Promise<{ data: OcrPageData }>;
  setParameters: (params: Record<string, string>) => Promise<unknown>;
  reinitialize: (langs?: string | string[]) => Promise<unknown>;
  terminate: () => Promise<unknown>;
}

export interface OcrDebugPass {
  id: string;
  confidence: number;
  items: number;
  totalMinor?: number;
  itemSumMinor: number;
  ok: boolean;
  score: number;
  text: string;
}

export interface OcrResult {
  text: string;
  confidence: number;
  language: DocumentLanguage;
  languages: string[];
  enhancedPreview?: Blob;
  parsed: ParsedReceipt;
  debug: {
    rotatedDegrees: number;
    cropped: boolean;
    passes: OcrDebugPass[];
    chosen: string;
  };
}

const STATUS_LABELS: Record<string, string> = {
  'loading tesseract core': 'Loading OCR engine',
  'initializing tesseract': 'Preparing OCR',
  'loading language traineddata': 'Loading language data',
  'initializing api': 'Starting text recognition',
  'recognizing text': 'Reading receipt',
};

function friendlyStatus(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export async function prepareImage(
  file: File | Blob,
  options: { maxDimension?: number; enhance?: boolean; quality?: number } = {},
): Promise<{ blob: Blob; width: number; height: number }> {
  const maxDimension = options.maxDimension ?? 2400;
  const { bitmap, width, height } = await loadImage(file);
  const ratio = Math.min(1, maxDimension / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * ratio));
  const targetHeight = Math.max(1, Math.round(height * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available in this browser.');
  context.imageSmoothingQuality = 'high';
  if (options.enhance) context.filter = 'grayscale(1) contrast(1.35) brightness(1.05)';
  context.drawImage(bitmap as CanvasImageSource, 0, 0, targetWidth, targetHeight);
  if ('close' in bitmap) bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', options.quality ?? 0.86);
  });
  if (!blob) throw new Error('The image could not be processed.');
  return { blob, width: targetWidth, height: targetHeight };
}

async function loadImage(file: Blob): Promise<{ bitmap: ImageBitmap | HTMLImageElement; width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { bitmap, width: bitmap.width, height: bitmap.height };
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('The image could not be read. JPEG, PNG and WebP are supported.'));
        element.src = url;
      });
      return { bitmap: image, width: image.naturalWidth, height: image.naturalHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('The image could not be processed.'));
    }, 'image/jpeg', quality);
  });
}

export async function rotateImageBlob(blob: Blob, direction: 'left' | 'right' = 'right'): Promise<{ blob: Blob; width: number; height: number }> {
  const { bitmap, width, height } = await loadImage(blob);
  const canvas = document.createElement('canvas');
  canvas.width = height;
  canvas.height = width;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available in this browser.');
  if (direction === 'right') {
    context.translate(canvas.width, 0);
    context.rotate(Math.PI / 2);
  } else {
    context.translate(0, canvas.height);
    context.rotate(-Math.PI / 2);
  }
  context.drawImage(bitmap as CanvasImageSource, 0, 0);
  if ('close' in bitmap) bitmap.close();
  return { blob: await canvasToJpeg(canvas), width: canvas.width, height: canvas.height };
}

export async function cropImageBlob(
  blob: Blob,
  region: { x: number; y: number; width: number; height: number },
): Promise<{ blob: Blob; width: number; height: number }> {
  const { bitmap, width, height } = await loadImage(blob);
  const x = Math.max(0, Math.min(width - 1, Math.round(region.x * width)));
  const y = Math.max(0, Math.min(height - 1, Math.round(region.y * height)));
  const targetWidth = Math.max(1, Math.min(width - x, Math.round(region.width * width)));
  const targetHeight = Math.max(1, Math.min(height - y, Math.round(region.height * height)));
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available in this browser.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap as CanvasImageSource, x, y, targetWidth, targetHeight, 0, 0, targetWidth, targetHeight);
  if ('close' in bitmap) bitmap.close();
  return { blob: await canvasToJpeg(canvas, 0.94), width: targetWidth, height: targetHeight };
}

function collectWords(data: OcrPageData): OcrWord[] {
  const words: OcrWord[] = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        for (const word of line.words ?? []) {
          const text = (word.text ?? '').replace(/[\u0000-\u001f]/g, '').trim();
          const bbox = word.bbox;
          if (!text || !bbox) continue;
          words.push({ text, x0: bbox.x0, x1: bbox.x1, y0: bbox.y0, y1: bbox.y1 });
        }
      }
    }
  }
  return words;
}

function rebuildLines(words: OcrWord[]): string {
  if (words.length === 0) return '';
  const heights = words.map((word) => Math.abs(word.y1 - word.y0)).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] || 12;
  const tolerance = Math.max(4, medianHeight * 0.58);
  const lines: { center: number; words: OcrWord[] }[] = [];
  for (const word of [...words].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2 || a.x0 - b.x0)) {
    const center = (word.y0 + word.y1) / 2;
    const line = lines.find((entry) => Math.abs(entry.center - center) <= tolerance);
    if (line) {
      line.words.push(word);
      line.center = (line.center * (line.words.length - 1) + center) / line.words.length;
    } else {
      lines.push({ center, words: [word] });
    }
  }
  return lines
    .sort((a, b) => a.center - b.center)
    .map((line) => line.words.sort((a, b) => a.x0 - b.x0).map((word) => word.text).join(' '))
    .join('\n');
}

function passScore(parsed: ParsedReceipt, ocrConfidence: number): number {
  const validation = validateReceipt(parsed);
  const total = parsed.totalMinor;
  const difference = total !== undefined && total !== 0 ? Math.abs(parsed.itemSumMinor - total) / Math.abs(total) : 1;
  const averageItemConfidence = parsed.items.length > 0
    ? parsed.items.reduce((sum, item) => sum + item.confidence, 0) / parsed.items.length
    : 0;
  return (
    (validation.ok ? 55 : 0) +
    Math.max(0, 26 - Math.min(26, difference * 120)) +
    (total !== undefined ? 8 : 0) +
    Math.min(8, parsed.items.length) +
    Math.max(0, Math.min(6, parsed.fieldConfidence.merchant * 6)) +
    Math.max(0, Math.min(5, averageItemConfidence * 5)) +
    Math.max(0, Math.min(4, (ocrConfidence / 100) * 4))
  );
}

function mergeHeaderFields(parsed: ParsedReceipt, headerText: string): ParsedReceipt {
  if (!headerText.trim()) return parsed;
  const header = parseReceiptText(headerText);
  if (!header.merchant || header.fieldConfidence.merchant < 0.8) return parsed;
  if (parsed.fieldConfidence.merchant >= header.fieldConfidence.merchant) return parsed;
  return {
    ...parsed,
    merchant: header.merchant,
    merchantRaw: header.merchantRaw ?? parsed.merchantRaw,
    merchantLegalName: header.merchantLegalName ?? parsed.merchantLegalName,
    address: header.address ?? parsed.address,
    postcode: header.postcode ?? parsed.postcode,
    city: header.city ?? parsed.city,
    vatId: header.vatId ?? parsed.vatId,
    fieldConfidence: { ...parsed.fieldConfidence, merchant: header.fieldConfidence.merchant },
    confidence: Math.max(parsed.confidence, header.confidence),
  };
}

export async function recognizeReceipt(
  file: File | Blob,
  onProgress: (progress: OcrProgress) => void,
  options: { languages?: string[]; detectLanguage?: boolean } = {},
): Promise<OcrResult> {
  const requested = sanitizeOcrLanguages(options.languages);
  const includesHindi = requested.includes('hin');
  let languages = includesHindi ? requested.filter((code) => code !== 'hin') : requested;
  if (languages.length === 0) languages = ['eng'];
  let worker: OcrWorker | null = null;
  try {
    onProgress({ status: 'Improving the photo', progress: 0.02 });
    const enhanced = await enhanceReceiptImage(file, (stage) => {
      onProgress({ status: stage, progress: 0.04 });
    });
    onProgress({ status: 'Loading OCR engine', progress: 0.08 });

    const tesseractModule = await import('tesseract.js');
    const createWorker = tesseractModule.createWorker;
    worker = (await createWorker(languages.join('+'), 1, {
      workerPath: '/tesseract/worker.min.js',
      corePath: '/tesseract',
      langPath: '/tessdata',
      gzip: false,
      cacheMethod: 'write',
      logger: (message: { status: string; progress: number }) => {
        const label =
          message.status === 'loading language traineddata'
            ? `Loading language data (${languageListLabel(languages)})`
            : friendlyStatus(message.status);
        onProgress({ status: label, progress: Math.min(0.95, Math.max(0.1, message.progress ?? 0)) });
      },
    })) as unknown as OcrWorker;

    const passes: OcrDebugPass[] = [];
    const configs: { id: string; blob: Blob; psm: string }[] = [
      { id: 'clean-block', blob: enhanced.adaptive, psm: '6' },
      { id: 'clean-column', blob: enhanced.adaptive, psm: '4' },
      { id: 'soft-column', blob: enhanced.gray, psm: '4' },
    ];

    for (let index = 0; index < configs.length; index += 1) {
      const config = configs[index];
      onProgress({ status: `Reading text (${index + 1} of ${configs.length})`, progress: 0.16 + index * 0.2 });
      await worker.setParameters({
        tessedit_pageseg_mode: config.psm,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });
      const result = await worker.recognize(config.blob, {}, { text: true, blocks: true });
      const lineText = rebuildLines(collectWords(result.data));
      const raw = (result.data.text ?? '').replace(/\r/g, '');
      const text = lineText.trim() || raw;
      const confidence = result.data.confidence ?? 0;
      const parsed = parseReceiptText(text);
      const validation = validateReceipt(parsed);
      passes.push({
        id: config.id,
        confidence,
        items: parsed.items.length,
        totalMinor: parsed.totalMinor,
        itemSumMinor: parsed.itemSumMinor,
        ok: validation.ok,
        score: passScore(parsed, confidence),
        text,
      });
    }

    const bestSoFar = passes.reduce((best, pass) => (pass.score > best.score ? pass : best), passes[0]);

    if (includesHindi || /[\u0900-\u097f]/.test(bestSoFar.text)) {
      if (!languages.includes('hin')) {
        onProgress({ status: 'Loading Hindi text data', progress: 0.82 });
        try {
          languages = [...languages, 'hin'];
          await worker.reinitialize(languages.join('+'));
          await worker.setParameters({
            tessedit_pageseg_mode: '6',
            preserve_interword_spaces: '1',
            user_defined_dpi: '300',
          });
          const hindiResult = await worker.recognize(enhanced.adaptive, {}, { text: true, blocks: true });
          const hindiText = rebuildLines(collectWords(hindiResult.data)).trim() || (hindiResult.data.text ?? '');
          const hindiParsed = parseReceiptText(hindiText);
          passes.push({
            id: 'hindi-clean-block',
            confidence: hindiResult.data.confidence ?? 0,
            items: hindiParsed.items.length,
            totalMinor: hindiParsed.totalMinor,
            itemSumMinor: hindiParsed.itemSumMinor,
            ok: validateReceipt(hindiParsed).ok,
            score: passScore(hindiParsed, hindiResult.data.confidence ?? 0),
            text: hindiText,
          });
        } catch {
          // Hindi data is optional; Latin results remain usable.
        }
      }
    }

    onProgress({ status: 'Reading the shop name', progress: 0.9 });
    let headerText = '';
    try {
      await worker.setParameters({
        tessedit_pageseg_mode: '6',
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });
      const headerResult = await worker.recognize(enhanced.header, {}, { text: true, blocks: true });
      headerText = rebuildLines(collectWords(headerResult.data)).trim() || (headerResult.data.text ?? '');
    } catch {
      // The header pass only sharpens the merchant name; it is not required.
    }

    const chosen = passes.reduce((best, pass) => (pass.score > best.score ? pass : best), passes[0]);
    let parsed = parseReceiptText(chosen.text);
    parsed = mergeHeaderFields(parsed, headerText);
    const language = options.detectLanguage === false ? 'unknown' : detectDocumentLanguage(chosen.text + ' ' + headerText);
    onProgress({ status: 'Text recognized', progress: 1 });
    return {
      text: chosen.text,
      confidence: chosen.confidence,
      language,
      languages,
      enhancedPreview: enhanced.preview,
      parsed,
      debug: {
        rotatedDegrees: enhanced.rotatedDegrees,
        cropped: enhanced.cropped,
        passes,
        chosen: chosen.id,
      },
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Receipt recognition failed. Check the image and the selected language packs. ${detail}`);
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        // Terminating an already closed worker should not mask OCR results.
      }
    }
  }
}
