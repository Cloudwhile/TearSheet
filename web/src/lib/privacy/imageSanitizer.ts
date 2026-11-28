import type { ImageMask } from '@/types/sheet';
import { createSeededRng } from '@/lib/ink/seededInk';

export interface SanitizedImageResult {
  dataUrl: string;
  width: number;
  height: number;
  byteEstimate: number;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取本地图片失败'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Mandatory client-side Canvas redraw:
 * 1. Physically strips all EXIF metadata (GPS coordinates, phone model, timestamp).
 * 2. Caps long edge <= 1280px and compresses to WebP (~80-180KB).
 */
export async function sanitizeImageToWebP(
  input: File | Blob | string,
  maxEdge = 1280,
  quality = 0.82,
): Promise<SanitizedImageResult> {
  const srcUrl = typeof input === 'string' ? input : await readBlobAsDataUrl(input);
  const img = await loadImageElement(srcUrl);

  const origW = img.naturalWidth || img.width || 800;
  const origH = img.naturalHeight || img.height || 600;
  const scale = Math.min(1, maxEdge / Math.max(origW, origH));
  const width = Math.max(1, Math.round(origW * scale));
  const height = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D 上下文不可用');
  }

  ctx.fillStyle = '#fffdf8';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let dataUrl = canvas.toDataURL('image/webp', quality);
  if (!dataUrl.startsWith('data:image/webp')) {
    dataUrl = canvas.toDataURL('image/png');
  }
  const byteEstimate = Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
  return { dataUrl, width, height, byteEstimate };
}

/**
 * Compresses a user-selected image into a lightweight EXIF-stripped stamp graphic (`<= 112x112`),
 * preserving alpha transparency for stickers, seals, and cutout icons.
 */
export async function sanitizeStampImageToDataUrl(
  input: File | Blob | string,
  maxEdge = 112,
): Promise<string> {
  const srcUrl = typeof input === 'string' ? input : await readBlobAsDataUrl(input);
  const img = await loadImageElement(srcUrl);

  const origW = img.naturalWidth || img.width || 96;
  const origH = img.naturalHeight || img.height || 96;
  const scale = Math.min(1, maxEdge / Math.max(1, origW, origH));
  const width = Math.max(1, Math.round(origW * scale));
  const height = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D 上下文不可用');
  }

  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let dataUrl = canvas.toDataURL('image/webp', 0.84);
  if (!dataUrl.startsWith('data:image/webp')) {
    dataUrl = canvas.toDataURL('image/png');
  }
  return dataUrl;
}

/**
 * Pixel-level black masking tape burn-in!
 * Draws opaque hand-torn black masking tape directly into target WebP pixels before
 * sending to Cloud Vision OCR or Tear & Share server — original masked pixels NEVER leave phone!
 */
export async function burnMasksIntoWebP(
  sourceDataUrl: string,
  masks: ImageMask[] = [],
  filter: 'normal' | 'paper_scan' = 'normal',
  seed = 2026,
): Promise<string> {
  const img = await loadImageElement(sourceDataUrl);
  const w = img.naturalWidth || img.width || 800;
  const h = img.naturalHeight || img.height || 600;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D 烧录失败');
  }

  ctx.fillStyle = '#f8f5ee';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  // Pixel-level paper_scan filter (avoids CSS mix-blend-mode inconsistency in WebViews)
  if (filter === 'paper_scan') {
    applyPaperScanPixels(ctx, w, h);
  }

  // Physically overwrite masked regions with opaque matte-black tape + torn ends
  const rng = createSeededRng(seed);
  for (const m of masks) {
    const rx = Math.round(m.x * w);
    const ry = Math.round(m.y * h);
    const rw = Math.max(12, Math.round(m.w * w));
    const rh = Math.max(10, Math.round(m.h * h));

    // Step 1: Zero out underlying pixels first so zero residual color/alpha remains
    ctx.clearRect(rx, ry, rw, rh);
    ctx.fillStyle = '#181512';
    ctx.fillRect(rx, ry, rw, rh);

    // Step 2: Draw tactile jagged masking tape overhang with subtle matte grain lines
    ctx.save();
    ctx.beginPath();
    const pad = 3;
    ctx.moveTo(rx - pad, ry);
    ctx.lineTo(rx + rw + pad, ry - 1);
    ctx.lineTo(rx + rw + pad - 2, ry + rh * 0.5);
    ctx.lineTo(rx + rw + pad, ry + rh + 1);
    ctx.lineTo(rx - pad, ry + rh);
    ctx.lineTo(rx - pad + 2, ry + rh * 0.5);
    ctx.closePath();
    ctx.fillStyle = '#1d1916';
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 250, 240, 0.14)';
    ctx.lineWidth = Math.max(1, Math.round(w / 520));
    for (let s = 0; s < 3; s++) {
      const ly = ry + rh * (0.25 + s * 0.25) + (rng() - 0.5) * 2;
      ctx.beginPath();
      ctx.moveTo(rx + 4, ly);
      ctx.lineTo(rx + rw - 4, ly);
      ctx.stroke();
    }
    ctx.restore();
  }

  return canvas.toDataURL('image/webp', 0.84);
}

export function applyPaperScanPixels(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    // High-contrast xerox / paper scan curve blended onto warm cream stock (#f8f5ee -> 248,245,238)
    const contrasted = Math.max(0, Math.min(255, (lum - 128) * 1.48 + 134));
    const t = contrasted / 255;
    d[i] = Math.round(38 + t * (248 - 38));
    d[i + 1] = Math.round(33 + t * (245 - 33));
    d[i + 2] = Math.round(28 + t * (238 - 28));
  }
  ctx.putImageData(imgData, 0, 0);
}
