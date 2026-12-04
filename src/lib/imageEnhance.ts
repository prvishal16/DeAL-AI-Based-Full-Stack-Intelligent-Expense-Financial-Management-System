export interface EnhancedReceiptImages {
  preview: Blob;
  adaptive: Blob;
  gray: Blob;
  header: Blob;
  width: number;
  height: number;
  rotatedDegrees: number;
  cropped: boolean;
}

interface GrayImage {
  data: Uint8Array;
  width: number;
  height: number;
}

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

function getContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas is not available in this browser.');
  return context;
}

function drawToCanvas(bitmap: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = getContext(canvas);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function toGray(canvas: HTMLCanvasElement): GrayImage {
  const context = getContext(canvas);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const gray = new Uint8Array(canvas.width * canvas.height);
  for (let index = 0, pixel = 0; index < data.length; index += 4, pixel += 1) {
    gray[pixel] = (data[index] * 299 + data[index + 1] * 587 + data[index + 2] * 114) / 1000;
  }
  return { data: gray, width: canvas.width, height: canvas.height };
}

function otsuThreshold(gray: GrayImage): number {
  const histogram = new Uint32Array(256);
  for (let index = 0; index < gray.data.length; index += 1) histogram[gray.data[index]] += 1;
  const total = gray.data.length;
  let sum = 0;
  for (let value = 0; value < 256; value += 1) sum += value * histogram[value];
  let sumBackground = 0;
  let weightBackground = 0;
  let best = 0;
  let threshold = 128;
  for (let value = 0; value < 256; value += 1) {
    weightBackground += histogram[value];
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;
    sumBackground += value * histogram[value];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sum - sumBackground) / weightForeground;
    const between = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (between > best) {
      best = between;
      threshold = value;
    }
  }
  return threshold;
}

function adaptiveThreshold(gray: GrayImage, radius: number, sensitivity = 0.15): GrayImage {
  const { width, height, data } = gray;
  const integral = new Uint32Array((width + 1) * (height + 1));
  for (let y = 1; y <= height; y += 1) {
    let rowSum = 0;
    for (let x = 1; x <= width; x += 1) {
      rowSum += data[(y - 1) * width + (x - 1)];
      integral[y * (width + 1) + x] = integral[(y - 1) * (width + 1) + x] + rowSum;
    }
  }
  const output = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = clamp(y - radius, 0, height - 1);
    const y1 = clamp(y + radius, 0, height - 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = clamp(x - radius, 0, width - 1);
      const x1 = clamp(x + radius, 0, width - 1);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (width + 1) + (x1 + 1)] -
        integral[y0 * (width + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (width + 1) + x0] +
        integral[y0 * (width + 1) + x0];
      const mean = sum / count;
      output[y * width + x] = data[y * width + x] * count <= mean * count * (1 - sensitivity) || data[y * width + x] < mean - 28 ? 0 : 255;
    }
  }
  return { data: output, width, height };
}

function contrastStretch(gray: GrayImage): GrayImage {
  const histogram = new Uint32Array(256);
  for (let index = 0; index < gray.data.length; index += 1) histogram[gray.data[index]] += 1;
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
  const span = Math.max(1, high - low);
  const output = new Uint8Array(gray.data.length);
  for (let index = 0; index < gray.data.length; index += 1) {
    output[index] = clamp(Math.round(((gray.data[index] - low) / span) * 255), 0, 255);
  }
  return { data: output, width: gray.width, height: gray.height };
}

function grayToCanvas(gray: GrayImage): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = gray.width;
  canvas.height = gray.height;
  const context = getContext(canvas);
  const image = context.createImageData(gray.width, gray.height);
  for (let index = 0; index < gray.data.length; index += 1) {
    const value = gray.data[index];
    image.data[index * 4] = value;
    image.data[index * 4 + 1] = value;
    image.data[index * 4 + 2] = value;
    image.data[index * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('The image could not be processed.'));
    }, type, quality);
  });
}

function detectPaperBox(gray: GrayImage): { x: number; y: number; width: number; height: number } | null {
  const scale = Math.min(1, 340 / Math.max(gray.width, gray.height));
  const width = Math.max(1, Math.round(gray.width * scale));
  const height = Math.max(1, Math.round(gray.height * scale));
  const threshold = otsuThreshold(gray);
  const bright = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(gray.width - 1, Math.round(x / scale));
      const sourceY = Math.min(gray.height - 1, Math.round(y / scale));
      bright[y * width + x] = gray.data[sourceY * gray.width + sourceX] > threshold ? 1 : 0;
    }
  }
  function project(axis: 'x' | 'y'): { start: number; end: number } | null {
    const length = axis === 'x' ? width : height;
    const counts = new Float32Array(length);
    if (axis === 'x') {
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) counts[x] += bright[y * width + x];
    } else {
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) counts[y] += bright[y * width + x];
    }
    const other = axis === 'x' ? height : width;
    const limit = other * 0.1;
    let start = -1;
    let end = -1;
    for (let index = 0; index < length; index += 1) {
      if (counts[index] >= limit) {
        if (start === -1) start = index;
        end = index;
      }
    }
    return start >= 0 ? { start, end } : null;
  }
  const horizontal = project('x');
  const vertical = project('y');
  if (!horizontal || !vertical) return null;
  const left = clamp(Math.round((horizontal.start - 2) / scale), 0, gray.width - 1);
  const top = clamp(Math.round((vertical.start - 2) / scale), 0, gray.height - 1);
  const right = clamp(Math.round((horizontal.end + 3) / scale), left + 1, gray.width);
  const bottom = clamp(Math.round((vertical.end + 3) / scale), top + 1, gray.height);
  const box = { x: left, y: top, width: right - left, height: bottom - top };
  const areaRatio = (box.width * box.height) / (gray.width * gray.height);
  if (areaRatio < 0.22 || areaRatio > 0.98) return null;
  if (box.height < box.width * 0.85) return null;
  if (box.height < gray.height * 0.35) return null;
  return box;
}

function estimateSkew(gray: GrayImage): number {
  const targetWidth = 560;
  const scale = Math.min(1, targetWidth / gray.width);
  const width = Math.max(1, Math.round(gray.width * scale));
  const height = Math.max(1, Math.round(gray.height * scale));
  const threshold = otsuThreshold(gray);
  const points: number[] = [];
  const inked = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(gray.width - 1, Math.round(x / scale));
      const sourceY = Math.min(gray.height - 1, Math.round(y / scale));
      if (gray.data[sourceY * gray.width + sourceX] < threshold - 12) {
        inked[y * width + x] = 1;
        points.push(x, y);
      }
    }
  }
  if (points.length < 400) return 0;
  let bestAngle = 0;
  let bestScore = -1;
  const centerX = width / 2;
  const centerY = height / 2;
  const rowCounts = new Float32Array(height);
  for (let angle = -6; angle <= 6; angle += 0.5) {
    rowCounts.fill(0);
    const radians = (angle * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    for (let index = 0; index < points.length; index += 2) {
      const x = points[index] - centerX;
      const y = points[index + 1] - centerY;
      const rotatedY = y * cos + x * sin + centerY;
      const row = Math.round(rotatedY);
      if (row >= 0 && row < height) rowCounts[row] += 1;
    }
    let mean = 0;
    for (let row = 0; row < height; row += 1) mean += rowCounts[row];
    mean /= height;
    let score = 0;
    for (let row = 0; row < height; row += 1) score += (rowCounts[row] - mean) ** 2;
    if (score > bestScore) {
      bestScore = score;
      bestAngle = angle;
    }
  }
  return bestAngle;
}

function cropCanvas(canvas: HTMLCanvasElement, box: { x: number; y: number; width: number; height: number }): HTMLCanvasElement {
  const cropped = document.createElement('canvas');
  cropped.width = Math.max(1, box.width);
  cropped.height = Math.max(1, box.height);
  const context = getContext(cropped);
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    canvas,
    clamp(box.x, 0, canvas.width - 1),
    clamp(box.y, 0, canvas.height - 1),
    clamp(box.width, 1, canvas.width - box.x),
    clamp(box.height, 1, canvas.height - box.y),
    0,
    0,
    cropped.width,
    cropped.height,
  );
  return cropped;
}

function rotateCanvas(canvas: HTMLCanvasElement, degrees: number): HTMLCanvasElement {
  if (Math.abs(degrees) < 0.01) return canvas;
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const width = Math.ceil(canvas.width * cos + canvas.height * sin);
  const height = Math.ceil(canvas.width * sin + canvas.height * cos);
  const rotated = document.createElement('canvas');
  rotated.width = width;
  rotated.height = height;
  const context = getContext(rotated);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.translate(width / 2, height / 2);
  context.rotate(radians);
  context.imageSmoothingQuality = 'high';
  context.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return rotated;
}

function upscaleForOcr(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const longest = Math.max(canvas.width, canvas.height);
  let scale = 1;
  if (longest > 3000) scale = 3000 / longest;
  else if (longest < 1800) scale = Math.min(2.2, 1800 / Math.max(1, longest));
  if (Math.abs(scale - 1) < 0.05) return canvas;
  if (scale < 1 && Math.min(canvas.width, canvas.height) * scale < 700) scale = 700 / Math.min(canvas.width, canvas.height);
  return drawToCanvas(canvas, canvas.width * scale, canvas.height * scale);
}

export async function enhanceReceiptImage(
  file: Blob,
  onStage?: (stage: string) => void,
): Promise<EnhancedReceiptImages> {
  onStage?.('Loading photo');
  const { bitmap, width, height } = await loadBitmap(file);
  const baseScale = Math.min(1, 3000 / Math.max(width, height));
  let canvas = drawToCanvas(bitmap as CanvasImageSource, width * baseScale, height * baseScale);
  if ('close' in bitmap) bitmap.close();

  onStage?.('Finding the receipt');
  let gray = toGray(canvas);
  const box = detectPaperBox(gray);
  let cropped = false;
  if (box) {
    const area = (box.width * box.height) / (canvas.width * canvas.height);
    if (area < 0.97) {
      canvas = cropCanvas(canvas, box);
      gray = toGray(canvas);
      cropped = true;
    }
  }

  onStage?.('Straightening the receipt');
  const skew = estimateSkew(gray);
  const rotatedDegrees = Math.abs(skew) >= 0.5 ? skew : 0;
  canvas = rotateCanvas(canvas, rotatedDegrees);
  canvas = upscaleForOcr(canvas);

  onStage?.('Cleaning up the text');
  gray = contrastStretch(toGray(canvas));
  const radius = Math.max(8, Math.round(canvas.width / 42));
  const adaptive = adaptiveThreshold(gray, radius);
  const adaptiveCanvas = grayToCanvas(adaptive);
  const grayCanvas = grayToCanvas(gray);

  const headerHeight = Math.max(120, Math.round(canvas.height * 0.24));
  const headerCanvas = grayToCanvas(adaptiveThreshold(
    contrastStretch(toGray(cropCanvas(canvas, { x: 0, y: 0, width: canvas.width, height: headerHeight }))),
    Math.max(8, Math.round(canvas.width / 42)),
  ));

  const [preview, adaptiveBlob, grayBlob, headerBlob] = await Promise.all([
    canvasToBlob(adaptiveCanvas, 'image/png'),
    canvasToBlob(adaptiveCanvas, 'image/png'),
    canvasToBlob(grayCanvas, 'image/png'),
    canvasToBlob(headerCanvas, 'image/png'),
  ]);

  return {
    preview,
    adaptive: adaptiveBlob,
    gray: grayBlob,
    header: headerBlob,
    width: canvas.width,
    height: canvas.height,
    rotatedDegrees,
    cropped,
  };
}
