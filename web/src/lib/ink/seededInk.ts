/**
 * Deterministic Seeded Ink Engine
 * Identical integer `seed` yields 100% identical SVG path strings & Canvas 2D coordinates
 * across Android WebView, browser, and 3x DPR PNG export.
 */

export function createSeededRng(seed: number): () => number {
  let state = (seed | 0) ^ 0x6d2b79f5;
  return () => {
    state = Math.imul(state ^ (state >>> 15), state | 1);
    state ^= state + Math.imul(state ^ (state >>> 7), state | 61);
    return ((state ^ (state >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSubSeed(baseSeed: number, salt: string): number {
  let h = baseSeed | 0;
  for (let i = 0; i < salt.length; i++) {
    h = Math.imul(31, h) + salt.charCodeAt(i);
  }
  return h >>> 0;
}

/** Returns deterministic tilt angle in degrees within [-maxDeg, +maxDeg] (default 2.2deg <= 2.5deg spec) */
export function seededTilt(seed: number, salt: string, maxDeg = 2.2): number {
  const rng = createSeededRng(hashSubSeed(seed, salt));
  const val = (rng() * 2 - 1) * maxDeg;
  return Math.round(val * 100) / 100;
}

function fmt(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

/** Hand-drawn double-pass rough rectangle SVG path (used by Checkbox, Stamp, Input frames) */
export function sketchRectPath(
  seed: number,
  w: number,
  h: number,
  wobble = 1.15,
  overshoot = 1.6,
): string {
  const rng = createSeededRng(seed);
  const j = () => (rng() * 2 - 1) * wobble;

  const p1x = 1.5 + j();
  const p1y = 1.5 + j();
  const p2x = w - 1.5 + j();
  const p2y = 1.5 + j();
  const p3x = w - 1.5 + j();
  const p3y = h - 1.5 + j();
  const p4x = 1.5 + j();
  const p4y = h - 1.5 + j();

  const mTopX = w * 0.5 + j();
  const mTopY = 1.2 + j() * 0.8;
  const mRightX = w - 1.2 + j() * 0.8;
  const mRightY = h * 0.5 + j();
  const mBotX = w * 0.5 + j();
  const mBotY = h - 1.2 + j() * 0.8;
  const mLeftX = 1.2 + j() * 0.8;
  const mLeftY = h * 0.5 + j();

  return [
    `M ${fmt(p1x - overshoot * 0.4)} ${fmt(p1y)}`,
    `Q ${fmt(mTopX)} ${fmt(mTopY)} ${fmt(p2x + overshoot * 0.35)} ${fmt(p2y)}`,
    `M ${fmt(p2x)} ${fmt(p2y - overshoot * 0.3)}`,
    `Q ${fmt(mRightX)} ${fmt(mRightY)} ${fmt(p3x)} ${fmt(p3y + overshoot * 0.4)}`,
    `M ${fmt(p3x + overshoot * 0.3)} ${fmt(p3y)}`,
    `Q ${fmt(mBotX)} ${fmt(mBotY)} ${fmt(p4x - overshoot * 0.4)} ${fmt(p4y)}`,
    `M ${fmt(p4x)} ${fmt(p4y + overshoot * 0.3)}`,
    `Q ${fmt(mLeftX)} ${fmt(mLeftY)} ${fmt(p1x)} ${fmt(p1y - overshoot * 0.35)}`,
  ].join(' ');
}

/** Bold felt-tip checkmark stroke inside a checkbox */
export function checkTickPath(seed: number, size = 22): string {
  const rng = createSeededRng(hashSubSeed(seed, 'tick'));
  const j = () => (rng() * 2 - 1) * 0.9;
  const sx = size * 0.22 + j();
  const sy = size * 0.54 + j();
  const mx = size * 0.43 + j();
  const my = size * 0.77 + j();
  const cx = size * 0.64 + j();
  const cy = size * 0.44 + j();
  const ex = size * 0.86 + j();
  const ey = size * 0.18 + j();
  return `M ${fmt(sx)} ${fmt(sy)} L ${fmt(mx)} ${fmt(my)} Q ${fmt(cx)} ${fmt(cy)} ${fmt(ex)} ${fmt(ey)}`;
}

/** Hand-drawn loop/circle around emphasized phrase */
export function sketchLoopPath(seed: number, w: number, h: number): string {
  const rng = createSeededRng(hashSubSeed(seed, 'loop'));
  const j = () => (rng() * 2 - 1) * 1.4;
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2 - 1.5;
  const ry = h / 2 - 1.5;
  return [
    `M ${fmt(cx - rx * 0.85)} ${fmt(cy - ry * 0.55 + j())}`,
    `C ${fmt(cx - rx * 0.2)} ${fmt(cy - ry * 1.18 + j())}, ${fmt(cx + rx * 1.05)} ${fmt(cy - ry * 0.95 + j())}, ${fmt(cx + rx)} ${fmt(cy + j())}`,
    `C ${fmt(cx + rx * 0.98)} ${fmt(cy + ry * 1.08 + j())}, ${fmt(cx - rx * 0.95)} ${fmt(cy + ry * 1.12 + j())}, ${fmt(cx - rx)} ${fmt(cy + ry * 0.08 + j())}`,
    `C ${fmt(cx - rx * 1.02)} ${fmt(cy - ry * 0.72 + j())}, ${fmt(cx - rx * 0.45)} ${fmt(cy - ry * 0.98 + j())}, ${fmt(cx + rx * 0.18)} ${fmt(cy - ry * 0.86 + j())}`,
  ].join(' ');
}

/** Organic marker/highlighter band polygon */
export function highlighterBandPath(seed: number, w: number, h: number): string {
  const rng = createSeededRng(hashSubSeed(seed, 'hi'));
  const j = () => (rng() * 2 - 1) * 1.1;
  const top = h * 0.14 + j();
  const bot = h * 0.9 + j();
  return [
    `M ${fmt(1 + j())} ${fmt(top + 1.2)}`,
    `Q ${fmt(w * 0.35)} ${fmt(top - 1.1 + j())} ${fmt(w - 1 + j())} ${fmt(top + 0.6)}`,
    `L ${fmt(w + 0.8 + j())} ${fmt(bot - 0.8)}`,
    `Q ${fmt(w * 0.6)} ${fmt(bot + 1.2 + j())} ${fmt(0.5 + j())} ${fmt(bot)}`,
    'Z',
  ].join(' ');
}

/** Torn paper edge polygon points (top or bottom edge) */
export function tornPaperPoints(
  seed: number,
  width: number,
  toothWidth = 14,
  amplitude = 4.5,
): Array<[number, number]> {
  const rng = createSeededRng(hashSubSeed(seed, 'tear-edge'));
  const steps = Math.max(8, Math.floor(width / toothWidth));
  const pts: Array<[number, number]> = [[0, amplitude * 0.5]];
  for (let i = 1; i < steps; i++) {
    const x = (i / steps) * width;
    const base = i % 2 === 0 ? 0.8 : amplitude;
    const y = Math.max(0, base + (rng() * 2 - 1) * 1.6);
    pts.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  }
  pts.push([width, amplitude * 0.4]);
  return pts;
}

export function tornEdgeClipPolygon(seed: number, width = 600, tearBottom = true): string {
  const topPts = tornPaperPoints(seed, width, 15, 4.2);
  const topStr = topPts
    .map(([x, y]) => `${((x / width) * 100).toFixed(2)}% ${y.toFixed(1)}px`)
    .join(', ');

  if (!tearBottom) {
    return `polygon(${topStr}, 100% 100%, 0% 100%)`;
  }

  const botPts = tornPaperPoints(seed ^ 0x9e3779b9, width, 13, 5.2).reverse();
  const botStr = botPts
    .map(([x, y]) => `${((x / width) * 100).toFixed(2)}% calc(100% - ${y.toFixed(1)}px)`)
    .join(', ');

  return `polygon(${topStr}, ${botStr})`;
}

/** Washi / Masking Privacy Tape jagged strip SVG path */
export function jaggedTapePath(seed: number, w: number, h: number): string {
  const rng = createSeededRng(hashSubSeed(seed, 'tape'));
  const leftTeeth: string[] = [];
  const rightTeeth: string[] = [];
  const count = 4;
  for (let i = 0; i <= count; i++) {
    const y = (i / count) * h;
    const lx = (i % 2 === 0 ? 0.5 : 3.4) + rng() * 1.1;
    leftTeeth.push(`${fmt(lx)} ${fmt(y)}`);
  }
  for (let i = 0; i <= count; i++) {
    const y = (i / count) * h;
    const rx = w - ((i % 2 === 0 ? 0.6 : 3.5) + rng() * 1.1);
    rightTeeth.push(`${fmt(rx)} ${fmt(y)}`);
  }
  const topMidY = (rng() * 2 - 1) * 0.7;
  const botMidY = h + (rng() * 2 - 1) * 0.7;
  return [
    `M ${leftTeeth[0]}`,
    `Q ${fmt(w * 0.5)} ${fmt(topMidY)} ${rightTeeth[0]}`,
    ...rightTeeth.slice(1).map((p) => `L ${p}`),
    `Q ${fmt(w * 0.5)} ${fmt(botMidY)} ${leftTeeth[leftTeeth.length - 1]}`,
    ...leftTeeth
      .slice(0, -1)
      .reverse()
      .map((p) => `L ${p}`),
    'Z',
  ].join(' ');
}

/** Hand-drawn pencil squiggle / divider path */
export function pencilDividerPath(seed: number, w = 480, h = 10): string {
  const rng = createSeededRng(hashSubSeed(seed, 'div'));
  const segments = 16;
  const parts: string[] = [`M 2 ${fmt(h / 2)}`];
  for (let i = 1; i <= segments; i++) {
    const x = (i / segments) * (w - 4) + 2;
    const cx = x - (w - 4) / (segments * 2);
    const cy = h / 2 + (i % 2 === 0 ? -2.2 : 2.2) + (rng() * 2 - 1) * 0.7;
    parts.push(`Q ${fmt(cx)} ${fmt(cy)} ${fmt(x)} ${fmt(h / 2 + (rng() - 0.5) * 1.1)}`);
  }
  return parts.join(' ');
}
