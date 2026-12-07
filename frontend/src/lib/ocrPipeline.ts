import type { GraphModel } from '@tensorflow/tfjs';
import { parseReceiptText, type ParsedReceipt } from './receiptParser';
import { detectDocumentLanguage, type DocumentLanguage } from './language';
import { validateReceipt } from './receiptValidator';

export interface TextRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}

export interface BrowserOcrProgress {
  stage: string;
  progress: number;
  detail?: string;
}

export interface BrowserOcrResult {
  text: string;
  confidence: number;
  language: DocumentLanguage;
  parsed: ParsedReceipt;
  regions: TextRegion[];
  width: number;
  height: number;
  usedEast: boolean;
  engine: 'east+tesseract' | 'projection+tesseract';
  enhancedPreview?: Blob;
  timings: { preprocessMs: number; detectMs: number; ocrMs: number };
  warnings: string[];
}

interface GrayImage {
  data: Uint8Array;
  width: number;
  height: number;
}

interface TesseractWord {
  text?: string;
  confidence?: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
}

interface TesseractLine {
  words?: TesseractWord[];
}

interface TesseractParagraph {
  lines?: TesseractLine[];
}

interface TesseractBlock {
  paragraphs?: TesseractParagraph[];
}

interface TesseractData {
  text?: string;
  confidence?: number;
  blocks?: TesseractBlock[] | null;
}

interface TesseractWorker {
  recognize: (image: Blob | HTMLCanvasElement, options?: Record<string, unknown>, output?: Record<string, boolean>) => Promise<{ data: TesseractData }>;
  setParameters: (params: Record<string, string>) => Promise<unknown>;
  terminate: () => Promise<unknown>;
}

interface EastModel {
  tf: typeof import('@tensorflow/tfjs');
  model: GraphModel;
}

const MAX_DIMENSION = 2400;
const MAX_REGIONS = 70;
const MIN_WORD_CONFIDENCE = 32;
const EAST_PATH = '/models/east/model.json';

let eastLoadPromise: Promise<EastModel | null> | null = null;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

async function loadBitmap(file: Blob): Promise<{ bitmap: ImageBitmap | HTMLImageElement; width: number; height: number }> {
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

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas is not available in this browser.');
  return context;
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function drawScaled(source: CanvasImageSource & { width: number; height: number }, scale: number): HTMLCanvasElement {
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const canvas = makeCanvas(width, height);
  const context = context2d(canvas);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

function toGray(canvas: HTMLCanvasElement): GrayImage {
  const context = context2d(canvas);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const gray = new Uint8Array(canvas.width * canvas.height);
  for (let index = 0, pixel = 0; index < data.length; index += 4, pixel += 1) {
    gray[pixel] = Math.round((data[index] * 299 + data[index + 1] * 587 + data[index + 2] * 114) / 1000);
  }
  return { data: gray, width: canvas.width, height: canvas.height };
}

function percentileStretch(gray: GrayImage): GrayImage {
  const histogram = new Uint32Array(256);
  for (const value of gray.data) histogram[value] += 1;
  const total = gray.data.length;
  let low = 0;
  let high = 255;
  let accumulated = 0;
  for (let value = 0; value < 256; value += 1) {
    accumulated += histogram[value];
    if (accumulated > total * 0.02) {
      low = value;
      break;
    }
  }
  accumulated = 0;
  for (let value = 255; value >= 0; value -= 1) {
    accumulated += histogram[value];
    if (accumulated > total * 0.02) {
      high = value;
      break;
    }
  }
  if (high <= low) return gray;
  const next = new Uint8Array(gray.data.length);
  const range = high - low;
  for (let index = 0; index < gray.data.length; index += 1) {
    next[index] = clamp(Math.round(((gray.data[index] - low) / range) * 255), 0, 255);
  }
  return { ...gray, data: next };
}

function integralImage(gray: GrayImage): { integral: Float64Array; width: number; height: number } {
  const width = gray.width;
  const height = gray.height;
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 1; y <= height; y += 1) {
    let rowSum = 0;
    for (let x = 1; x <= width; x += 1) {
      rowSum += gray.data[(y - 1) * width + (x - 1)];
      integral[y * (width + 1) + x] = integral[(y - 1) * (width + 1) + x] + rowSum;
    }
  }
  return { integral, width, height };
}

function adaptiveBinarize(gray: GrayImage, radius = 18, sensitivity = 0.86): Uint8Array {
  const { integral, width, height } = integralImage(gray);
  const stride = width + 1;
  const output = new Uint8Array(width * height);
  const r = Math.max(3, Math.round(radius));
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      const sum = integral[(y1 + 1) * stride + (x1 + 1)] - integral[y0 * stride + (x1 + 1)] - integral[(y1 + 1) * stride + x0] + integral[y0 * stride + x0];
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const mean = sum / area;
      const pixel = gray.data[y * width + x];
      output[y * width + x] = pixel < mean * sensitivity ? 0 : 255;
    }
  }
  return output;
}

function removeSaltNoise(binary: Uint8Array, width: number, height: number): Uint8Array {
  const output = new Uint8Array(binary.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      let dark = 0;
      let light = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          if (binary[ny * width + nx] < 128) dark += 1;
          else light += 1;
        }
      }
      output[index] = dark >= 6 ? 0 : light >= 6 ? 255 : binary[index];
    }
  }
  return output;
}

function binaryCanvas(binary: Uint8Array, width: number, height: number): HTMLCanvasElement {
  const canvas = makeCanvas(width, height);
  const context = context2d(canvas);
  const imageData = context.createImageData(width, height);
  for (let index = 0; index < binary.length; index += 1) {
    const value = binary[index];
    imageData.data[index * 4] = value;
    imageData.data[index * 4 + 1] = value;
    imageData.data[index * 4 + 2] = value;
    imageData.data[index * 4 + 3] = 255;
  }
  context.putImageData(imageData, 0, 0);
  return canvas;
}

function projectionScore(gray: GrayImage): number {
  const rows = new Float64Array(gray.height);
  for (let y = 0; y < gray.height; y += 1) {
    let dark = 0;
    for (let x = 0; x < gray.width; x += 1) {
      if (gray.data[y * gray.width + x] < 128) dark += 1;
    }
    rows[y] = dark;
  }
  let mean = 0;
  for (const value of rows) mean += value;
  mean /= Math.max(1, rows.length);
  let variance = 0;
  for (const value of rows) variance += (value - mean) ** 2;
  return variance / Math.max(1, rows.length);
}

function estimateSkew(canvas: HTMLCanvasElement): { canvas: HTMLCanvasElement; degrees: number } {
  const scale = Math.min(1, 600 / Math.max(canvas.width, canvas.height));
  const sample = drawScaled(canvas, scale);
  const gray = toGray(sample);
  const binary = removeSaltNoise(adaptiveBinarize(gray, 12), gray.width, gray.height);
  const baseline = projectionScore({ ...gray, data: binary });
  let bestAngle = 0;
  let bestScore = baseline;
  for (let angle = -7; angle <= 7; angle += 1.5) {
    if (Math.abs(angle) < 0.01) continue;
    const rotated = makeCanvas(sample.width, sample.height);
    const context = context2d(rotated);
    context.translate(rotated.width / 2, rotated.height / 2);
    context.rotate((angle * Math.PI) / 180);
    context.drawImage(sample, -sample.width / 2, -sample.height / 2);
    const rotatedGray = toGray(rotated);
    const rotatedBinary = removeSaltNoise(adaptiveBinarize(rotatedGray, 12), rotatedGray.width, rotatedGray.height);
    const score = projectionScore({ ...rotatedGray, data: rotatedBinary });
    if (score > bestScore) {
      bestScore = score;
      bestAngle = angle;
    }
  }
  if (Math.abs(bestAngle) < 0.2) return { canvas, degrees: 0 };
  const output = makeCanvas(canvas.width, canvas.height);
  const context = context2d(output);
  context.translate(output.width / 2, output.height / 2);
  context.rotate((bestAngle * Math.PI) / 180);
  context.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return { canvas: output, degrees: Number(bestAngle.toFixed(1)) };
}

function mergeRegions(regions: TextRegion[], gapY: number): TextRegion[] {
  const sorted = [...regions].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: TextRegion[] = [];
  for (const region of sorted) {
    const previous = merged[merged.length - 1];
    if (previous) {
      const verticalGap = region.y - (previous.y + previous.height);
      const horizontalOverlap = Math.min(previous.x + previous.width, region.x + region.width) - Math.max(previous.x, region.x);
      if (verticalGap >= -2 && verticalGap <= gapY && horizontalOverlap > Math.min(previous.width, region.width) * 0.3) {
        const x = Math.min(previous.x, region.x);
        const y = Math.min(previous.y, region.y);
        const right = Math.max(previous.x + previous.width, region.x + region.width);
        const bottom = Math.max(previous.y + previous.height, region.y + region.height);
        merged[merged.length - 1] = { x, y, width: right - x, height: bottom - y, score: Math.max(previous.score, region.score) };
        continue;
      }
    }
    merged.push({ ...region });
  }
  return merged
    .filter((region) => region.width > 12 && region.height > 5 && region.height < 260)
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .slice(0, MAX_REGIONS);
}

function detectProjectionRegions(binary: Uint8Array, width: number, height: number): TextRegion[] {
  const scale = Math.min(1, 900 / width);
  const sampleWidth = Math.max(1, Math.round(width * scale));
  const sampleHeight = Math.max(1, Math.round(height * scale));
  const rows = new Uint32Array(sampleHeight);
  const columns = new Uint32Array(sampleWidth);
  for (let y = 0; y < sampleHeight; y += 1) {
    const sourceY = Math.min(height - 1, Math.round(y / scale));
    for (let x = 0; x < sampleWidth; x += 1) {
      const sourceX = Math.min(width - 1, Math.round(x / scale));
      if (binary[sourceY * width + sourceX] < 128) {
        rows[y] += 1;
        columns[x] += 1;
      }
    }
  }
  const average = rows.reduce((sum, value) => sum + value, 0) / Math.max(1, rows.length);
  const threshold = Math.max(1, average * 0.55);
  const bands: { start: number; end: number }[] = [];
  let start = -1;
  for (let y = 0; y < sampleHeight; y += 1) {
    const active = rows[y] > threshold;
    if (active && start < 0) start = y;
    if (!active && start >= 0) {
      if (y - start >= 2) bands.push({ start, end: y - 1 });
      start = -1;
    }
  }
  if (start >= 0) bands.push({ start, end: sampleHeight - 1 });
  const regions: TextRegion[] = [];
  for (const band of bands) {
    const bandTop = Math.max(0, band.start - 1);
    const bandBottom = Math.min(sampleHeight - 1, band.end + 1);
    let first = -1;
    let last = -1;
    for (let x = 0; x < sampleWidth; x += 1) {
      let dark = 0;
      for (let y = bandTop; y <= bandBottom; y += 1) {
        const sourceY = Math.min(height - 1, Math.round(y / scale));
        const sourceX = Math.min(width - 1, Math.round(x / scale));
        if (binary[sourceY * width + sourceX] < 128) dark += 1;
      }
      if (dark >= 1) {
        if (first < 0) first = x;
        last = x;
      }
    }
    if (first < 0 || last <= first) continue;
    const padding = 4;
    const x = Math.max(0, Math.round((first - padding) / scale));
    const y = Math.max(0, Math.round((band.start - padding) / scale));
    const right = Math.min(width, Math.round((last + padding) / scale));
    const bottom = Math.min(height, Math.round((band.end + padding) / scale));
    regions.push({ x, y, width: right - x, height: bottom - y, score: 0.6 });
  }
  return mergeRegions(regions, Math.max(2, Math.round(6 / scale)));
}

async function loadEastModel(): Promise<EastModel | null> {
  if (!eastLoadPromise) {
    eastLoadPromise = (async () => {
      try {
        const tf = await import('@tensorflow/tfjs');
        await tf.ready();
        const model = await tf.loadGraphModel(EAST_PATH);
        return { tf, model };
      } catch {
        return null;
      }
    })();
  }
  return eastLoadPromise;
}

function connectedComponents(scores: Float32Array, width: number, height: number, threshold = 0.35): TextRegion[] {
  const visited = new Uint8Array(width * height);
  const regions: TextRegion[] = [];
  const stack: number[] = [];
  for (let index = 0; index < scores.length; index += 1) {
    if (visited[index] || scores[index] < threshold) continue;
    visited[index] = 1;
    stack.push(index);
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    let count = 0;
    while (stack.length > 0) {
      const current = stack.pop() as number;
      const x = current % width;
      const y = Math.floor(current / width);
      count += 1;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (visited[next] || scores[next] < threshold) continue;
          visited[next] = 1;
          stack.push(next);
        }
      }
    }
    if (count < 6) continue;
    regions.push({
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX + 1),
      height: Math.max(1, maxY - minY + 1),
      score: 0.9,
    });
  }
  return regions;
}

async function detectEastRegions(gray: GrayImage): Promise<TextRegion[] | null> {
  const loaded = await loadEastModel();
  if (!loaded) return null;
  const { tf, model } = loaded;
  let input: import('@tensorflow/tfjs').Tensor | null = null;
  let result: import('@tensorflow/tfjs').Tensor | import('@tensorflow/tfjs').Tensor[] | null = null;
  try {
    const scale = Math.min(1, 800 / Math.max(gray.width, gray.height));
    const width = Math.max(64, Math.round(gray.width * scale));
    const height = Math.max(64, Math.round(gray.height * scale));
    const rgb = new Float32Array(width * height * 3);
    for (let y = 0; y < height; y += 1) {
      const sourceY = Math.min(gray.height - 1, Math.round(y / scale));
      for (let x = 0; x < width; x += 1) {
        const sourceX = Math.min(gray.width - 1, Math.round(x / scale));
        const value = (gray.data[sourceY * gray.width + sourceX] - 117.5) / 58;
        const offset = (y * width + x) * 3;
        rgb[offset] = value;
        rgb[offset + 1] = value;
        rgb[offset + 2] = value;
      }
    }
    input = tf.tensor4d(rgb, [1, height, width, 3], 'float32');
    result = model.execute(input);
    const tensors = Array.isArray(result) ? result : [result];
    const rank4 = tensors.filter((tensor) => tensor.rank === 4);
    if (rank4.length === 0) return null;
    let scores = rank4.find((tensor) => tensor.shape[3] === 1) ?? rank4.find((tensor) => tensor.shape[3] === 5);
    if (!scores) return null;
    const scoreHeight = scores.shape[1] ?? 1;
    const scoreWidth = scores.shape[2] ?? 1;
    if (scores.shape[3] === 5) {
      scores = scores.slice([0, 0, 0, 0], [1, scoreHeight, scoreWidth, 1]);
    }
    const targetWidth = 320;
    const targetHeight = Math.max(32, Math.round((scoreHeight / Math.max(1, scoreWidth)) * targetWidth));
    const resized = scores.resizeBilinear([targetHeight, targetWidth]);
    const values = await resized.data();
    resized.dispose();
    const scoreArray = Float32Array.from(values);
    const regions = connectedComponents(scoreArray, targetWidth, targetHeight, 0.32);
    const xScale = gray.width / targetWidth;
    const yScale = gray.height / targetHeight;
    return mergeRegions(regions.map((region) => ({
      x: region.x * xScale,
      y: region.y * yScale,
      width: region.width * xScale,
      height: region.height * yScale,
      score: region.score,
    })), 8);
  } catch {
    return null;
  } finally {
    if (input) input.dispose();
    if (result) {
      const tensors = Array.isArray(result) ? result : [result];
      for (const tensor of tensors) {
        try {
          tensor.dispose();
        } catch {
          // The score tensor may share memory with the model output.
        }
      }
    }
  }
}

function rebuildText(data: TesseractData, minConfidence = 0): string {
  const lines: { y: number; x: number; text: string }[] = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const words = (line.words ?? []).filter((word) => (word.text ?? '').trim() && (word.confidence ?? 100) >= minConfidence);
        if (words.length === 0) continue;
        const y = Math.min(...words.map((word) => word.bbox?.y0 ?? 0));
        const x = Math.min(...words.map((word) => word.bbox?.x0 ?? 0));
        lines.push({
          y,
          x,
          text: words.sort((a, b) => (a.bbox?.x0 ?? 0) - (b.bbox?.x0 ?? 0)).map((word) => (word.text ?? '').trim()).join(' '),
        });
      }
    }
  }
  if (lines.length === 0) return (data.text ?? '').trim();
  return lines.sort((a, b) => a.y - b.y || a.x - b.x).map((line) => line.text).join('\n');
}

function parseScore(parsed: ParsedReceipt): number {
  const validation = validateReceipt(parsed);
  return (
    (validation.ok ? 45 : 0) +
    (parsed.totalMinor !== undefined ? 12 : 0) +
    Math.min(12, parsed.items.length) +
    Math.min(10, parsed.fieldConfidence.merchant * 10) +
    Math.min(10, parsed.confidence * 10)
  );
}

function blobFromCanvas(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('The enhanced image could not be prepared.'));
    }, 'image/jpeg', 0.88);
  });
}

function cropRegion(canvas: HTMLCanvasElement, region: TextRegion): HTMLCanvasElement {
  const padding = Math.max(4, Math.round(region.height * 0.18));
  const x = clamp(Math.round(region.x - padding), 0, canvas.width - 1);
  const y = clamp(Math.round(region.y - padding), 0, canvas.height - 1);
  const width = clamp(Math.round(region.width + padding * 2), 1, canvas.width - x);
  const height = clamp(Math.round(region.height + padding * 2), 1, canvas.height - y);
  const target = makeCanvas(width, height);
  const context = context2d(target);
  context.imageSmoothingQuality = 'high';
  context.drawImage(canvas, x, y, width, height, 0, 0, width, height);
  return target;
}

export class BrowserOCR {
  private worker: TesseractWorker | null = null;
  private languages: string[] = ['eng'];
  private progress: ((progress: BrowserOcrProgress) => void) | null = null;

  private notify(stage: string, progress: number, detail?: string): void {
    this.progress?.({ stage, progress: clamp(progress, 0, 1), detail });
  }

  async init(languages: string[] = ['eng'], progress?: (value: BrowserOcrProgress) => void): Promise<void> {
    this.progress = progress ?? null;
    this.languages = languages.length > 0 ? languages : ['eng'];
    this.notify('Loading OCR engine', 0.05);
    if (this.worker) return;
    const tesseract = await import('tesseract.js');
    this.worker = (await tesseract.createWorker(this.languages.join('+'), 1, {
      workerPath: '/tesseract/worker.min.js',
      corePath: '/tesseract',
      langPath: '/tessdata',
      gzip: false,
      cacheMethod: 'write',
      logger: (message: { status?: string; progress?: number }) => {
        if (message.status === 'recognizing text') {
          this.notify('Reading text', 0.3 + (message.progress ?? 0) * 0.6);
        } else if (message.status === 'loading language traineddata') {
          this.notify('Loading language data', 0.1);
        }
      },
    })) as unknown as TesseractWorker;
  }

  async scan(file: Blob, options: { languages?: string[]; useEast?: boolean } = {}): Promise<BrowserOcrResult> {
    const startedAt = performance.now();
    const warnings: string[] = [];
    this.notify('Preparing image', 0.02);
    const { bitmap } = await loadBitmap(file);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const baseCanvas = drawScaled(bitmap, scale);
    if ('close' in bitmap) bitmap.close();
    const deskewed = estimateSkew(baseCanvas);
    if (deskewed.degrees !== 0) warnings.push(`Deskewed by ${deskewed.degrees}°.`);
    const gray = percentileStretch(toGray(deskewed.canvas));
    const binary = removeSaltNoise(adaptiveBinarize(gray), gray.width, gray.height);
    const preprocessMs = Math.round(performance.now() - startedAt);
    this.notify('Enhancing contrast', 0.12, deskewed.degrees ? `Rotated ${deskewed.degrees}°` : undefined);

    const useEast = options.useEast !== false;
    let regions: TextRegion[] | null = null;
    let usedEast = false;
    if (useEast) {
      this.notify('Detecting text regions with TensorFlow.js', 0.16, 'EAST detector');
      regions = await detectEastRegions(gray);
      usedEast = Boolean(regions && regions.length > 0);
      if (!regions || regions.length === 0) warnings.push('EAST weights not available or no regions found; using projection detection.');
    }
    if (!regions || regions.length === 0) regions = detectProjectionRegions(binary, gray.width, gray.height);
    const detectMs = Math.round(performance.now() - startedAt) - preprocessMs;

    if (!this.worker) await this.init(options.languages ?? this.languages);
    const worker = this.worker;
    if (!worker) throw new Error('The OCR worker could not start.');
    const ocrStarted = performance.now();
    const thresholdCanvas = binaryCanvas(binary, gray.width, gray.height);
    const enhancedPreview = await blobFromCanvas(deskewed.canvas);

    this.notify('Reading the whole receipt', 0.32);
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1', user_defined_dpi: '300' });
    const whole = await worker.recognize(thresholdCanvas, {}, { text: true, blocks: true });
    const wholeText = rebuildText(whole.data, MIN_WORD_CONFIDENCE) || (whole.data.text ?? '');
    const wholeParsed = parseReceiptText(wholeText);

    const cropLines: string[] = [];
    let confidenceTotal = 0;
    let confidenceCount = 0;
    const limitedRegions = regions.slice(0, MAX_REGIONS);
    for (let index = 0; index < limitedRegions.length; index += 1) {
      const region = limitedRegions[index] as TextRegion;
      this.notify(`Reading text region ${index + 1} of ${limitedRegions.length}`, 0.4 + (index / Math.max(1, limitedRegions.length)) * 0.45);
      try {
        const crop = cropRegion(thresholdCanvas, region);
        await worker.setParameters({ tessedit_pageseg_mode: '7', preserve_interword_spaces: '1', user_defined_dpi: '300' });
        const result = await worker.recognize(crop, {}, { text: true, blocks: true });
        const text = rebuildText(result.data, MIN_WORD_CONFIDENCE).replace(/\n+/g, ' ').trim();
        if (text) cropLines.push(text);
        if (typeof result.data.confidence === 'number') {
          confidenceTotal += result.data.confidence;
          confidenceCount += 1;
        }
      } catch {
        // A single unreadable region should not discard the receipt.
      }
    }
    const cropText = cropLines.join('\n');
    const cropParsed = parseReceiptText(cropText);
    const useCrop = cropParsed.items.length > wholeParsed.items.length || parseScore(cropParsed) > parseScore(wholeParsed);
    const chosenText = useCrop && cropText ? cropText : wholeText;
    const parsed = useCrop ? cropParsed : wholeParsed;
    const confidence = confidenceCount > 0
      ? confidenceTotal / confidenceCount
      : typeof whole.data.confidence === 'number'
        ? whole.data.confidence
        : 0;
    const ocrMs = Math.round(performance.now() - ocrStarted);
    this.notify('Receipt parsed', 1);
    return {
      text: chosenText,
      confidence,
      language: detectDocumentLanguage(chosenText),
      parsed,
      regions: limitedRegions,
      width: gray.width,
      height: gray.height,
      usedEast,
      engine: usedEast ? 'east+tesseract' : 'projection+tesseract',
      enhancedPreview,
      timings: { preprocessMs, detectMs, ocrMs },
      warnings,
    };
  }

  async terminate(): Promise<void> {
    if (!this.worker) return;
    try {
      await this.worker.terminate();
    } finally {
      this.worker = null;
    }
  }
}

export async function scanReceiptInBrowser(
  file: Blob,
  options: { languages?: string[]; useEast?: boolean; onProgress?: (progress: BrowserOcrProgress) => void } = {},
): Promise<BrowserOcrResult> {
  const ocr = new BrowserOCR();
  try {
    await ocr.init(options.languages ?? ['eng'], options.onProgress);
    return await ocr.scan(file, options);
  } finally {
    await ocr.terminate();
  }
}

export function eastModelPath(): string {
  return EAST_PATH;
}
