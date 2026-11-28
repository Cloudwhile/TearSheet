import type { ImageMask } from '@/types/sheet';
import { createSeededRng } from '@/lib/ink/seededInk';
import { decodeImageBase64OnAndroid } from '@/lib/native/nativeBridge';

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

function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error('读取图片二进制失败'));
    reader.readAsArrayBuffer(blob);
  });
}

function sniffMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return 'image/gif';
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  const headTxt = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.slice(0, 256))
    .trimStart()
    .toLowerCase();
  if (headTxt.startsWith('<svg') || (headTxt.startsWith('<?xml') && headTxt.includes('<svg'))) {
    return 'image/svg+xml';
  }
  return null;
}

interface DecodedVisualSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeVisualSource(
  input: File | Blob | string,
  maxEdgeHint: number,
  preserveAlpha: boolean,
): Promise<DecodedVisualSource> {
  if (typeof input === 'string') {
    const img = await loadImageElement(input);
    return {
      source: img,
      width: img.naturalWidth || img.width || 256,
      height: img.naturalHeight || img.height || 256,
      cleanup: () => {},
    };
  }

  // Strategy 1: createImageBitmap sniffs magic bytes directly even when file.type is empty/octet-stream
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(input, { imageOrientation: 'from-image' } as ImageBitmapOptions);
      if (bmp.width > 0 && bmp.height > 0) {
        return {
          source: bmp,
          width: bmp.width,
          height: bmp.height,
          cleanup: () => bmp.close?.(),
        };
      }
      bmp.close?.();
    } catch {
      // Fall through to object URL / magic-byte repair / Android hardware decoder
    }
  }

  // Strategy 2: Blob URL with magic-byte MIME repair
  let repairedBlob: Blob = input;
  let rawBytes: Uint8Array | null = null;
  try {
    const buf = await readBlobAsArrayBuffer(input);
    rawBytes = new Uint8Array(buf);
    const sniffed = sniffMimeFromBytes(rawBytes);
    if (sniffed && (!input.type || input.type === 'application/octet-stream')) {
      repairedBlob = new Blob([buf], { type: sniffed });
    }
  } catch {
    // ignore
  }

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objUrl = URL.createObjectURL(repairedBlob);
    try {
      const img = await loadImageElement(objUrl);
      return {
        source: img,
        width: img.naturalWidth || img.width || 256,
        height: img.naturalHeight || img.height || 256,
        cleanup: () => URL.revokeObjectURL(objUrl),
      };
    } catch {
      URL.revokeObjectURL(objUrl);
    }
  }

  // Strategy 3: Data URL via FileReader (with repaired MIME if needed)
  let rawDataUrl = '';
  try {
    rawDataUrl = await readBlobAsDataUrl(repairedBlob);
    const img = await loadImageElement(rawDataUrl);
    return {
      source: img,
      width: img.naturalWidth || img.width || 256,
      height: img.naturalHeight || img.height || 256,
      cleanup: () => {},
    };
  } catch {
    // Fall through to Android native ImageDecoder (handles HEIC / HEIF / 10-bit P3 / CMYK)
  }

  // Strategy 4: Android native ImageDecoder / BitmapFactory hardware fallback (HEIC/HEIF/AVIF/BMP)
  if (!rawDataUrl && rawBytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < rawBytes.length; i += chunk) {
      bin += String.fromCharCode(...rawBytes.subarray(i, i + chunk));
    }
    rawDataUrl = `data:application/octet-stream;base64,${btoa(bin)}`;
  }
  if (rawDataUrl) {
    const nativeDecoded = await decodeImageBase64OnAndroid(rawDataUrl, maxEdgeHint, preserveAlpha);
    if (nativeDecoded?.picked && nativeDecoded.dataUrl) {
      const img = await loadImageElement(nativeDecoded.dataUrl);
      return {
        source: img,
        width: img.naturalWidth || img.width || nativeDecoded.width || 256,
        height: img.naturalHeight || img.height || nativeDecoded.height || 256,
        cleanup: () => {},
      };
    }
  }

  throw new Error('暂不支持该图片格式，请选择 PNG、JPG、WebP 或系统相册图片');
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
  const decoded = await decodeVisualSource(input, maxEdge, false);
  try {
    const origW = decoded.width || 800;
    const origH = decoded.height || 600;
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

    ctx.fillStyle = '#fffdf8';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);

    let dataUrl = canvas.toDataURL('image/webp', quality);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    const byteEstimate = Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
    return { dataUrl, width, height, byteEstimate };
  } finally {
    decoded.cleanup();
  }
}

/**
 * Compresses a user-selected image into an EXIF-stripped stamp graphic (`<= 320x320` for crisp
 * click-to-zoom preview while staying `<= 340KB`), preserving alpha transparency for stickers & seals.
 */
export async function sanitizeStampImageToDataUrl(
  input: File | Blob | string,
  maxEdge = 320,
): Promise<string> {
  const decoded = await decodeVisualSource(input, maxEdge, true);
  try {
    const origW = decoded.width || 160;
    const origH = decoded.height || 160;
    const MAX_DATA_URL_LEN = 340_000;

    let currentMaxEdge = maxEdge;
    for (let attempt = 0; attempt < 3; attempt++) {
      const scale = Math.min(1, currentMaxEdge / Math.max(1, origW, origH));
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
      ctx.drawImage(decoded.source, 0, 0, width, height);

      for (const q of [0.85, 0.7, 0.54]) {
        const webp = canvas.toDataURL('image/webp', q);
        if (webp.startsWith('data:image/webp') && webp.length <= MAX_DATA_URL_LEN) {
          return webp;
        }
      }

      const png = canvas.toDataURL('image/png');
      if (png.length <= MAX_DATA_URL_LEN) {
        return png;
      }

      const jpeg = canvas.toDataURL('image/jpeg', 0.72);
      if (jpeg.length <= MAX_DATA_URL_LEN) {
        return jpeg;
      }

      currentMaxEdge = Math.max(128, Math.round(currentMaxEdge * 0.68));
    }

    throw new Error('图片体积过大，压缩后仍超出印章限制，请换一张图案试试');
  } finally {
    decoded.cleanup();
  }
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
