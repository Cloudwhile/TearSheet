import type { Block, PaperStock, Span, TearSheet } from '@/types/sheet';
import { createSeededRng, seededTilt } from '@/lib/ink/seededInk';
import { applyPaperScanPixels } from '@/lib/privacy/imageSanitizer';
import { fetchRelayImageAsDataUrl } from '@/lib/relay/relayClient';

interface StockPalette {
  paper: string;
  rule: string;
  margin: string;
  ink: string;
  inkSoft: string;
  inkMuted: string;
}

const STOCK_PALETTES: Record<PaperStock, StockPalette> = {
  lined: {
    paper: '#f8f5ee',
    rule: '#cddbef',
    margin: '#e39a90',
    ink: '#26211c',
    inkSoft: '#473e35',
    inkMuted: '#594f44',
  },
  grid: {
    paper: '#f4f7ef',
    rule: '#d5e2cf',
    margin: 'transparent',
    ink: '#26211c',
    inkSoft: '#473e35',
    inkMuted: '#594f44',
  },
  dot: {
    paper: '#fbf8f1',
    rule: '#cdc5b8',
    margin: 'transparent',
    ink: '#26211c',
    inkSoft: '#473e35',
    inkMuted: '#594f44',
  },
  receipt: {
    paper: '#f7f4ec',
    rule: '#ded8ca',
    margin: 'transparent',
    ink: '#26211c',
    inkSoft: '#473e35',
    inkMuted: '#594f44',
  },
  confidential_kraft: {
    paper: '#e5d4b3',
    rule: '#ceb992',
    margin: '#b85c44',
    ink: '#26211c',
    inkSoft: '#473e35',
    inkMuted: '#594f44',
  },
};

const HIGHLIGHT_FILLS: Record<string, string> = {
  yellow: 'rgba(248, 220, 76, 0.62)',
  green: 'rgba(167, 226, 148, 0.56)',
  pink: 'rgba(246, 178, 172, 0.56)',
  blue: 'rgba(166, 208, 244, 0.58)',
  orange: 'rgba(247, 184, 126, 0.58)',
};

const STAMP_COLORS: Record<string, string> = {
  red: '#b83726',
  marker: '#c85530',
  green: '#2b6942',
  blue: '#23408f',
};

function loadSameOriginImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

interface WrappedToken {
  kind: Span['kind'];
  text: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  textColor?: string;
  bgColor?: string;
  fontSize?: Span['fontSize'];
  masked?: boolean;
  width: number;
}

function measureAndWrapSpans(
  ctx: CanvasRenderingContext2D,
  spans: Span[],
  maxWidth: number,
): WrappedToken[][] {
  const lines: WrappedToken[][] = [[]];
  let lineWidth = 0;

  for (const sp of spans) {
    if (sp.kind === 'redacted' || sp.masked) {
      const maskCharCount = Math.max(4, Math.min(20, sp.len ?? 8));
      const tapeLabel = '█'.repeat(Math.ceil(maskCharCount * 0.62));
      const w = ctx.measureText(tapeLabel).width + 14;
      if (lineWidth + w > maxWidth && lines[lines.length - 1].length > 0) {
        lines.push([]);
        lineWidth = 0;
      }
      lines[lines.length - 1].push({
        kind: 'redacted',
        text: tapeLabel,
        masked: true,
        width: w,
      });
      lineWidth += w;
      continue;
    }

    const chars = Array.from(sp.text ?? '');
    let buf = '';
    for (const ch of chars) {
      const test = buf + ch;
      const w = ctx.measureText(test).width;
      if (lineWidth + w > maxWidth && (buf.length > 0 || lines[lines.length - 1].length > 0)) {
        if (buf.length > 0) {
          lines[lines.length - 1].push({
            kind: sp.kind,
            text: buf,
            color: sp.color,
            bold: sp.bold,
            italic: sp.italic,
            underline: sp.underline,
            strikethrough: sp.strikethrough,
            textColor: sp.textColor,
            bgColor: sp.bgColor,
            fontSize: sp.fontSize,
            width: ctx.measureText(buf).width,
          });
          buf = '';
        }
        lines.push([]);
        lineWidth = 0;
      }
      buf += ch;
    }
    if (buf.length > 0) {
      const w = ctx.measureText(buf).width;
      lines[lines.length - 1].push({
        kind: sp.kind,
        text: buf,
        color: sp.color,
        bold: sp.bold,
        italic: sp.italic,
        underline: sp.underline,
        strikethrough: sp.strikethrough,
        textColor: sp.textColor,
        bgColor: sp.bgColor,
        fontSize: sp.fontSize,
        width: w,
      });
      lineWidth += w;
    }
  }

  return lines;
}

/**
 * Deterministic 3x DPR Canvas 2D Long-Image Exporter (`sheetCanvasExporter.ts`).
 * - Waits for `document.fonts.ready` so LXGW WenKai never falls back to system serif;
 * - Draws directly from the unified `TearSheet` JSON + `seed`;
 * - Never renders masked plaintext (physically paints matte-black privacy tape strips);
 * - Embeds optional QR code Canvas if a live share link exists.
 */
export async function renderSheetToHighResPng(
  sheet: TearSheet,
  options?: {
    qrCanvas?: HTMLCanvasElement | null;
    dpr?: number;
  },
): Promise<{ dataUrl: string; blob: Blob | null }> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font ready warning
    }
  }

  const dpr = options?.dpr ?? 3;
  const W = 680;
  const padX = 40;
  const contentW = W - padX * 2;
  const basePal = STOCK_PALETTES[sheet.stock] ?? STOCK_PALETTES.lined;
  const pal: StockPalette =
    sheet.stock !== 'confidential_kraft' && sheet.customBgColor
      ? { ...basePal, paper: sheet.customBgColor }
      : basePal;
  const fontStack = `'LXGW WenKai', 'LXGW WenKai Lite', '霞鹜文楷', 'Kaiti SC', serif`;

  // Preload optional custom sheet background image, polaroid images, and image stamps
  let loadedCustomBgImg: HTMLImageElement | null = null;
  if (sheet.stock !== 'confidential_kraft' && sheet.customBgImage) {
    const bgSrc = sheet.customBgImage.startsWith('data:')
      ? sheet.customBgImage
      : await fetchRelayImageAsDataUrl(sheet.customBgImage);
    if (bgSrc) {
      loadedCustomBgImg = await loadSameOriginImage(bgSrc);
    }
  }
  const loadedImages = new Map<string, HTMLImageElement>();
  const loadedStampImages = new Map<string, HTMLImageElement>();
  for (const b of sheet.blocks) {
    if (b.type === 'polaroid' && b.image) {
      const src = b.image.localDataUrl || (await fetchRelayImageAsDataUrl(b.image.remoteUrl));
      if (src) {
        const img = await loadSameOriginImage(src);
        if (img) loadedImages.set(b.id, img);
      }
    }
    for (const st of b.stamps ?? []) {
      if (st.imageDataUrl && !loadedStampImages.has(st.id)) {
        const stImg = await loadSameOriginImage(st.imageDataUrl);
        if (stImg) loadedStampImages.set(st.id, stImg);
      }
    }
  }

  // First pass: measure exact height
  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = 10;
  measureCanvas.height = 10;
  const mctx = measureCanvas.getContext('2d')!;
  mctx.font = `400 20px ${fontStack}`;

  let totalH = 148; // Desk margin + header area
  if (sheet.subtitle) totalH += 34;

  const blockLayouts: Array<{
    block: Block;
    lines: WrappedToken[][];
    height: number;
  }> = [];

  for (const b of sheet.blocks) {
    if (b.type === 'divider') {
      blockLayouts.push({ block: b, lines: [], height: 32 });
      totalH += 32;
      continue;
    }
    if (b.type === 'polaroid') {
      const loaded = loadedImages.get(b.id);
      const iw = loaded?.naturalWidth || b.image?.width || 400;
      const ih = loaded?.naturalHeight || b.image?.height || 300;
      const vpW = 380;
      const vpH = Math.max(150, Math.min(340, Math.round((vpW * ih) / Math.max(1, iw))));
      const captionH = b.image?.caption?.trim() ? 32 : 8;
      const h = vpH + 34 + captionH;
      blockLayouts.push({ block: b, lines: [], height: h });
      totalH += h + 18;
      continue;
    }
    const availW = b.type === 'todo' ? contentW - 44 : contentW - 24;
    const lines = measureAndWrapSpans(mctx, b.spans ?? [], availW);
    const hasImgStamp = Boolean(b.stamps?.some((st) => Boolean(st.imageDataUrl)));
    const stampsH = b.stamps && b.stamps.length > 0 ? (hasImgStamp ? 54 : 34) : 0;
    const checkedByH = b.checked && b.checkedBy ? 24 : 0;
    const h = Math.max(40, lines.length * 32 + 12 + stampsH + checkedByH);
    blockLayouts.push({ block: b, lines, height: h });
    totalH += h + 12;
  }

  const hasFooterQR = Boolean(options?.qrCanvas && sheet.shareMeta?.shareUrl);
  if (hasFooterQR) totalH += 136;
  totalH += 76;

  // Second pass: crisp 3x DPR render
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(totalH * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);

  // 1. Sage desk background
  ctx.fillStyle = '#a8c8bb';
  ctx.fillRect(0, 0, W, totalH);

  // 2. Torn paper sheet body + drop shadow
  const sheetX = 24;
  const sheetY = 26;
  const sheetW = W - 48;
  const sheetH = totalH - 52;

  ctx.save();
  ctx.shadowColor = 'rgba(38, 30, 22, 0.22)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 10;

  ctx.beginPath();
  const topRng = createSeededRng(sheet.seed ^ 0x5f3759df);
  ctx.moveTo(sheetX, sheetY + 8);
  let tx = sheetX + 6;
  const clipL = sheetX + sheetW * 0.43;
  const clipR = sheetX + sheetW * 0.57;
  while (tx < sheetX + sheetW - 6) {
    if (tx >= clipL && tx <= clipR) {
      ctx.lineTo(tx, sheetY + 12 + topRng() * 6);
      tx += 7 + topRng() * 5;
    } else {
      ctx.lineTo(tx, sheetY + 2 + topRng() * 7);
      tx += 6 + topRng() * 7;
    }
  }
  ctx.lineTo(sheetX + sheetW, sheetY + 6);
  ctx.lineTo(sheetX + sheetW, sheetY + sheetH);
  ctx.lineTo(sheetX, sheetY + sheetH);
  ctx.closePath();
  ctx.fillStyle = pal.paper;
  ctx.fill();
  ctx.restore();

  if (loadedCustomBgImg) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(sheetX, sheetY + 8, sheetW, sheetH - 8);
    ctx.clip();
    const iw = Math.max(1, loadedCustomBgImg.naturalWidth || loadedCustomBgImg.width);
    const ih = Math.max(1, loadedCustomBgImg.naturalHeight || loadedCustomBgImg.height);
    const coverScale = Math.max(sheetW / iw, sheetH / ih);
    const dw = iw * coverScale;
    const dh = ih * coverScale;
    ctx.globalAlpha = Math.max(0.08, Math.min(0.85, 1 - (sheet.customBgVeil ?? 0.72)));
    ctx.drawImage(
      loadedCustomBgImg,
      sheetX + (sheetW - dw) / 2,
      sheetY + (sheetH - dh) / 2,
      dw,
      dh,
    );
    ctx.restore();
  }

  // 3. Paper ruling / grid / dots inside sheet
  ctx.save();
  if (sheet.stock === 'lined' || sheet.stock === 'confidential_kraft') {
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = 1;
    for (let y = sheetY + 96; y < sheetY + sheetH - 28; y += 34) {
      ctx.beginPath();
      ctx.moveTo(sheetX + 14, y);
      ctx.lineTo(sheetX + sheetW - 14, y);
      ctx.stroke();
    }
  } else if (sheet.stock === 'grid') {
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = 0.8;
    for (let x = sheetX + 20; x < sheetX + sheetW - 12; x += 26) {
      ctx.beginPath();
      ctx.moveTo(x, sheetY + 14);
      ctx.lineTo(x, sheetY + sheetH - 14);
      ctx.stroke();
    }
    for (let y = sheetY + 20; y < sheetY + sheetH - 14; y += 26) {
      ctx.beginPath();
      ctx.moveTo(sheetX + 14, y);
      ctx.lineTo(sheetX + sheetW - 14, y);
      ctx.stroke();
    }
  } else if (sheet.stock === 'dot') {
    ctx.fillStyle = pal.rule;
    for (let x = sheetX + 24; x < sheetX + sheetW - 16; x += 24) {
      for (let y = sheetY + 24; y < sheetY + sheetH - 16; y += 24) {
        ctx.beginPath();
        ctx.arc(x, y, 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();

  // 4. Title, Subtitle & Header Rubber Stamp
  let curY = sheetY + 56;
  ctx.fillStyle = pal.ink;
  ctx.font = `600 28px ${fontStack}`;
  ctx.fillText(sheet.title, padX + 8, curY, contentW - 110);

  if (sheet.headerStamp) {
    const stColor = STAMP_COLORS[sheet.headerStamp.tone] ?? STAMP_COLORS.red;
    ctx.save();
    ctx.translate(W - 118, sheetY + 48);
    ctx.rotate(((seededTilt(sheet.seed, 'hstamp', 6) - 3) * Math.PI) / 180);
    ctx.strokeStyle = stColor;
    ctx.lineWidth = 2.2;
    ctx.strokeRect(-42, -18, 84, 34);
    ctx.lineWidth = 1;
    ctx.strokeRect(-38, -14, 76, 26);
    ctx.fillStyle = stColor;
    ctx.font = `600 15px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sheet.headerStamp.label, 0, -1);
    ctx.restore();
  }

  if (sheet.subtitle) {
    curY += 30;
    ctx.fillStyle = pal.inkSoft;
    ctx.font = `400 16px ${fontStack}`;
    ctx.fillText(sheet.subtitle, padX + 8, curY, contentW - 20);
  }

  curY += 28;
  // Hand-drawn header pencil underline
  ctx.strokeStyle = 'rgba(90, 80, 70, 0.45)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(padX + 6, curY);
  ctx.lineTo(W - padX, curY + 1);
  ctx.stroke();
  curY += 22;

  // 6. Content blocks
  const rng = createSeededRng(sheet.seed);
  for (const { block: b, lines, height } of blockLayouts) {
    if (b.type === 'divider') {
      ctx.strokeStyle = 'rgba(110, 100, 88, 0.5)';
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(padX + 10, curY + 14);
      ctx.lineTo(W - padX - 10, curY + 14);
      ctx.stroke();
      ctx.setLineDash([]);
      curY += height;
      continue;
    }

    if (b.type === 'polaroid' && b.image) {
      const img = loadedImages.get(b.id);
      const iw = img?.naturalWidth || b.image.width || 400;
      const ih = img?.naturalHeight || b.image.height || 300;
      const vpW = 380;
      const vpH = Math.max(150, Math.min(340, Math.round((vpW * ih) / Math.max(1, iw))));
      const hasCap = Boolean(b.image.caption?.trim());
      const cardW = vpW + 28;
      const cardH = vpH + 28 + (hasCap ? 32 : 6);
      const cx = W / 2;
      const cy = curY + cardH / 2 + 8;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((seededTilt(sheet.seed, b.id, 1.4) * Math.PI) / 180);

      // Taped photo card frame
      ctx.shadowColor = 'rgba(38, 30, 22, 0.18)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = '#fffdf8';
      ctx.fillRect(-cardW / 2, -cardH / 2, cardW, cardH);
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = 'rgba(80, 70, 58, 0.2)';
      ctx.strokeRect(-cardW / 2, -cardH / 2, cardW, cardH);

      // Photo viewport
      const vpX = -cardW / 2 + 14;
      const vpY = -cardH / 2 + 14;
      ctx.fillStyle = '#f2ede2';
      ctx.fillRect(vpX, vpY, vpW, vpH);

      if (img) {
        const off = document.createElement('canvas');
        off.width = vpW;
        off.height = vpH;
        const octx = off.getContext('2d')!;
        const scale = Math.min(vpW / Math.max(1, iw), vpH / Math.max(1, ih));
        const dw = iw * scale;
        const dh = ih * scale;
        octx.drawImage(img, (vpW - dw) / 2, (vpH - dh) / 2, dw, dh);
        if (b.image.filter === 'paper_scan') {
          applyPaperScanPixels(octx, vpW, vpH);
        }
        for (const m of b.image.masks ?? []) {
          octx.fillStyle = '#191613';
          octx.fillRect(m.x * vpW, m.y * vpH, m.w * vpW, m.h * vpH);
        }
        ctx.drawImage(off, vpX, vpY);
      }

      // Washi tape strip on top of photo card
      ctx.fillStyle = 'rgba(244, 198, 118, 0.65)';
      ctx.fillRect(-48, -cardH / 2 - 10, 96, 20);

      if (hasCap && b.image.caption) {
        ctx.fillStyle = pal.inkSoft;
        ctx.font = `400 15px ${fontStack}`;
        ctx.textAlign = 'center';
        ctx.fillText(b.image.caption.trim(), 0, cardH / 2 - 14, vpW);
      }
      ctx.restore();
      curY += height + 18;
      continue;
    }

    // Callout sticky background
    let textStartX = padX + 10;
    if (b.type === 'callout') {
      ctx.fillStyle = HIGHLIGHT_FILLS[b.calloutTone ?? 'yellow'];
      ctx.fillRect(padX + 4, curY - 4, contentW - 8, height - 4);
      ctx.fillStyle = '#c85530';
      ctx.fillRect(padX + 4, curY - 4, 4, height - 4);
      textStartX = padX + 18;
    }

    // Hand-drawn checkbox for todo
    if (b.type === 'todo') {
      const boxX = padX + 10;
      const boxY = curY + 3;
      const boxS = 22;
      ctx.save();
      ctx.strokeStyle = b.checked ? '#2b6942' : pal.ink;
      ctx.lineWidth = 2;
      ctx.strokeRect(boxX + (rng() - 0.5), boxY + (rng() - 0.5), boxS, boxS);
      if (b.checked) {
        ctx.fillStyle = 'rgba(43, 105, 66, 0.16)';
        ctx.fillRect(boxX + 2, boxY + 2, boxS - 4, boxS - 4);
        ctx.beginPath();
        ctx.strokeStyle = '#2b6942';
        ctx.lineWidth = 2.8;
        ctx.lineCap = 'round';
        ctx.moveTo(boxX + 4, boxY + 12);
        ctx.lineTo(boxX + 10, boxY + 17);
        ctx.lineTo(boxX + 19, boxY + 5);
        ctx.stroke();
      }
      ctx.restore();
      textStartX = padX + 44;
    }

    // Render wrapped inline tokens with exact draw-time glyph width measurement
    ctx.font = `400 20px ${fontStack}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    let lineY = curY + 21;
    for (const line of lines) {
      let curX = textStartX;
      for (const tok of line) {
        if (tok.kind === 'redacted' || tok.masked) {
          // Physical opaque black masking tape (zero plaintext ever drawn!)
          ctx.fillStyle = '#1b1815';
          ctx.fillRect(curX, lineY - 18, tok.width - 4, 23);
          ctx.strokeStyle = 'rgba(255,255,255,0.18)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(curX + 4, lineY - 7);
          ctx.lineTo(curX + tok.width - 8, lineY - 7);
          ctx.stroke();
          curX += tok.width;
          continue;
        }

        const szPx =
          tok.fontSize === 'sm'
            ? 15
            : tok.fontSize === 'lg'
              ? 23
              : tok.fontSize === 'xl'
                ? 27
                : 20;
        const fStyle = `${tok.italic ? 'italic ' : ''}${tok.bold ? '700' : '400'} ${szPx}px ${fontStack}`;
        ctx.font = fStyle;
        const drawW = ctx.measureText(tok.text).width;
        if (tok.bgColor) {
          ctx.fillStyle = tok.bgColor;
          ctx.fillRect(curX - 2, lineY - szPx * 0.85, drawW + 4, szPx + 3);
        } else if (tok.kind === 'highlight') {
          ctx.fillStyle = HIGHLIGHT_FILLS[tok.color ?? 'yellow'];
          ctx.fillRect(curX - 2, lineY - szPx * 0.85, drawW + 4, szPx + 3);
        } else if (tok.kind === 'circled') {
          ctx.save();
          ctx.strokeStyle = '#c85530';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.ellipse(curX + drawW / 2, lineY - 6, drawW / 2 + 5, 13, -0.03, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        ctx.fillStyle = b.checked ? pal.inkMuted : tok.textColor || pal.ink;
        ctx.fillText(tok.text, curX, lineY);
        if (tok.underline) {
          ctx.strokeStyle = tok.textColor || pal.ink;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(curX, lineY + 3);
          ctx.lineTo(curX + drawW, lineY + 3);
          ctx.stroke();
        }
        if (b.checked || tok.strikethrough) {
          ctx.strokeStyle = b.checked ? 'rgba(90, 80, 70, 0.65)' : tok.textColor || pal.ink;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(curX, lineY - 6);
          ctx.lineTo(curX + drawW, lineY - 6);
          ctx.stroke();
        }
        ctx.font = `400 20px ${fontStack}`;
        curX += drawW;
      }
      lineY += 32;
    }

    // CheckedBy signature & rubber stamps
    if (b.checked && b.checkedBy) {
      ctx.fillStyle = b.checkedBy.inkColor || '#23408f';
      ctx.font = `400 13px ${fontStack}`;
      ctx.fillText(`✓ ${b.checkedBy.nickname} 已勾`, textStartX, lineY - 8);
      lineY += 22;
    }

    if (b.stamps && b.stamps.length > 0) {
      let sx = textStartX;
      for (const st of b.stamps) {
        const stColor = st.inkColor || '#b83726';
        const stImg = loadedStampImages.get(st.id);
        if (stImg) {
          const tag = st.label ? `${st.label} · ${st.by}` : st.by;
          ctx.font = `600 12px ${fontStack}`;
          const textW = tag ? ctx.measureText(tag).width + 10 : 0;
          const boxW = 38 + textW + 8;
          const boxH = 42;
          if (sx + boxW > W - padX && sx > textStartX) {
            sx = textStartX;
            lineY += 46;
          }
          ctx.save();
          ctx.fillStyle = 'rgba(255, 253, 248, 0.9)';
          ctx.fillRect(sx, lineY - 22, boxW, boxH);
          ctx.strokeStyle = stColor;
          ctx.lineWidth = 1.6;
          ctx.strokeRect(sx, lineY - 22, boxW, boxH);
          const iw = stImg.naturalWidth || 32;
          const ih = stImg.naturalHeight || 32;
          const sc = Math.min(34 / Math.max(1, iw), 34 / Math.max(1, ih));
          const dw = iw * sc;
          const dh = ih * sc;
          ctx.drawImage(stImg, sx + 4 + (34 - dw) / 2, lineY - 18 + (34 - dh) / 2, dw, dh);
          if (tag) {
            ctx.fillStyle = stColor;
            ctx.fillText(tag, sx + 42, lineY + 3);
          }
          ctx.restore();
          sx += boxW + 10;
        } else {
          const tag = `${st.label} · ${st.by}`;
          ctx.font = `600 13px ${fontStack}`;
          const tw = ctx.measureText(tag).width + 16;
          if (sx + tw > W - padX && sx > textStartX) {
            sx = textStartX;
            lineY += 28;
          }
          ctx.strokeStyle = stColor;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(sx, lineY - 19, tw, 24);
          ctx.fillStyle = stColor;
          ctx.fillText(tag, sx + 8, lineY - 3);
          sx += tw + 10;
        }
      }
    }

    curY += height + 12;
  }

  // 7. Footer stub + optional live QR code
  const footY = sheetY + sheetH - (hasFooterQR ? 128 : 42);
  ctx.strokeStyle = 'rgba(90, 80, 70, 0.35)';
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(sheetX + 24, footY);
  ctx.lineTo(sheetX + sheetW - 24, footY);
  ctx.stroke();
  ctx.setLineDash([]);

  if (hasFooterQR && options?.qrCanvas) {
    ctx.drawImage(options.qrCanvas, W - padX - 88, footY + 14, 84, 84);
    ctx.fillStyle = pal.ink;
    ctx.font = `600 16px ${fontStack}`;
    ctx.fillText('扫码打开 · 免登录同步勾选与盖章', padX + 10, footY + 44);
    ctx.fillStyle = pal.inkMuted;
    ctx.font = `400 13px ${fontStack}`;
    ctx.fillText('落纸 TearSheet · 隐私信息已自动隐去', padX + 10, footY + 70);
  } else {
    ctx.fillStyle = pal.inkMuted;
    ctx.font = `400 13px ${fontStack}`;
    ctx.fillText(
      sheet.stock === 'confidential_kraft'
        ? '落纸 TearSheet · 机密牛皮纸便签'
        : '落纸 TearSheet · 手绘活页便签',
      padX + 10,
      footY + 24,
    );
  }

  const dataUrl = canvas.toDataURL('image/png');
  let blob: Blob | null = null;
  try {
    const comma = dataUrl.indexOf(',');
    if (comma >= 0) {
      const b64 = dataUrl.slice(comma + 1);
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      blob = new Blob([bytes], { type: 'image/png' });
    }
  } catch {
    blob = null;
  }
  return { dataUrl, blob };
}
