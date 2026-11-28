/**
 * Rich Inline Span Range Styler (`spanRangeStyler.ts`)
 * - Splits `Span[]` cleanly at exact character or logical editor boundaries
 *   (skipping/protecting `redacted` privacy-tape spans!) and applies arbitrary inline style
 *   modifications: bold, italic, underline, strikethrough, textColor, bgColor / highlight color,
 *   fontSize ('sm' | 'normal' | 'lg' | 'xl'), circled, redacted, or clear-all-styles.
 * - Supports logical editor coordinates (where each `redacted` span counts as 1 atomic unit)
 *   for inline WYSIWYG editing, Enter line splitting, Backspace line merging, and active mark probing.
 */
import type { HighlightColor, Span, SpanFontSize } from '@/types/sheet';

export interface SpanStylePatch {
  toggleBold?: boolean;
  toggleItalic?: boolean;
  toggleUnderline?: boolean;
  toggleStrikethrough?: boolean;
  toggleCircled?: boolean;
  makeRedacted?: boolean;
  textColor?: string | null;
  highlightColor?: HighlightColor | null;
  bgColor?: string | null;
  fontSize?: SpanFontSize;
  clearAll?: boolean;
}

export interface RichMarkState {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  circled?: boolean;
  hasRedacted?: boolean;
  textColor?: string;
  highlightColor?: HighlightColor;
  bgColor?: string;
  fontSize?: SpanFontSize;
}

export function isRedactedSpan(sp: Span): boolean {
  return sp.kind === 'redacted' || Boolean(sp.masked);
}

export function spanCharLength(sp: Span): number {
  if (isRedactedSpan(sp)) return 0;
  return Array.from(sp.text ?? '').length;
}

/**
 * In logical editor coordinates, every `redacted` privacy-tape chip occupies 1 atomic unit,
 * while plain/styled text spans occupy their Unicode code-point count.
 */
export function spanLogicalLength(sp: Span): number {
  if (isRedactedSpan(sp)) return 1;
  return Array.from(sp.text ?? '').length;
}

export function totalLogicalLength(spans: Span[] | undefined): number {
  if (!spans || spans.length === 0) return 0;
  return spans.reduce((acc, sp) => acc + spanLogicalLength(sp), 0);
}

export function isSpansVisuallyEmpty(spans: Span[] | undefined): boolean {
  if (!spans || spans.length === 0) return true;
  return spans.every((sp) => !isRedactedSpan(sp) && !(sp.text ?? '').trim());
}

export function isSpansCompletelyEmpty(spans: Span[] | undefined): boolean {
  if (!spans || spans.length === 0) return true;
  return spans.every((sp) => !isRedactedSpan(sp) && (sp.text ?? '').length === 0);
}

export function sameVisualStyle(a: Span, b: Span): boolean {
  if (isRedactedSpan(a) || isRedactedSpan(b)) return false;
  return (
    a.kind === b.kind &&
    (a.color ?? '') === (b.color ?? '') &&
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.strikethrough) === Boolean(b.strikethrough) &&
    (a.textColor ?? '') === (b.textColor ?? '') &&
    (a.bgColor ?? '') === (b.bgColor ?? '') &&
    (a.fontSize ?? 'normal') === (b.fontSize ?? 'normal')
  );
}

export function normalizeSpansCompact(spans: Span[]): Span[] {
  const merged: Span[] = [];
  for (const sp of spans) {
    if (!isRedactedSpan(sp) && !(sp.text ?? '')) continue;
    const prev = merged[merged.length - 1];
    if (prev && sameVisualStyle(prev, sp)) {
      prev.text = `${prev.text ?? ''}${sp.text ?? ''}`;
    } else {
      merged.push({ ...sp });
    }
  }
  return merged;
}

export function normalizeSpans(spans: Span[]): Span[] {
  const merged = normalizeSpansCompact(spans);
  return merged.length > 0 ? merged : [{ kind: 'text', text: '' }];
}

export function extractMarksFromSpan(sp: Span): RichMarkState {
  if (isRedactedSpan(sp)) return {};
  const marks: RichMarkState = {};
  if (sp.bold) marks.bold = true;
  if (sp.italic) marks.italic = true;
  if (sp.underline) marks.underline = true;
  if (sp.strikethrough) marks.strikethrough = true;
  if (sp.kind === 'circled') marks.circled = true;
  if (sp.kind === 'highlight') marks.highlightColor = sp.color ?? 'yellow';
  if (sp.textColor) marks.textColor = sp.textColor;
  if (sp.bgColor) marks.bgColor = sp.bgColor;
  if (sp.fontSize && sp.fontSize !== 'normal') marks.fontSize = sp.fontSize;
  return marks;
}

export function applyMarksToText(text: string, marks: RichMarkState): Span {
  const sp: Span = {
    kind: marks.circled ? 'circled' : marks.highlightColor ? 'highlight' : 'text',
    text,
  };
  if (marks.highlightColor && !marks.circled) {
    sp.color = marks.highlightColor;
  }
  if (marks.bold) sp.bold = true;
  if (marks.italic) sp.italic = true;
  if (marks.underline) sp.underline = true;
  if (marks.strikethrough) sp.strikethrough = true;
  if (marks.textColor) sp.textColor = marks.textColor;
  if (marks.bgColor && !marks.highlightColor) sp.bgColor = marks.bgColor;
  if (marks.fontSize && marks.fontSize !== 'normal') sp.fontSize = marks.fontSize;
  return sp;
}

export function applyPatchToMarkState(
  current: RichMarkState,
  patch: SpanStylePatch,
): RichMarkState {
  if (patch.clearAll) return {};
  const next: RichMarkState = { ...current };
  if (patch.toggleBold) next.bold = !current.bold || undefined;
  if (patch.toggleItalic) next.italic = !current.italic || undefined;
  if (patch.toggleUnderline) next.underline = !current.underline || undefined;
  if (patch.toggleStrikethrough) next.strikethrough = !current.strikethrough || undefined;
  if (patch.toggleCircled) {
    next.circled = !current.circled || undefined;
    if (next.circled) {
      next.highlightColor = undefined;
    }
  }
  if (patch.highlightColor !== undefined) {
    if (patch.highlightColor === null) {
      next.highlightColor = undefined;
      next.bgColor = undefined;
    } else {
      next.highlightColor = patch.highlightColor;
      next.bgColor = undefined;
      next.circled = undefined;
    }
  }
  if (patch.bgColor !== undefined) {
    next.bgColor = patch.bgColor ?? undefined;
    if (patch.bgColor) {
      next.highlightColor = undefined;
    }
  }
  if (patch.textColor !== undefined) {
    next.textColor = patch.textColor ?? undefined;
  }
  if (patch.fontSize !== undefined) {
    next.fontSize = patch.fontSize === 'normal' ? undefined : patch.fontSize;
  }
  return next;
}

function aggregateMarksFromSegments(segments: Span[]): RichMarkState {
  if (segments.length === 0) return {};
  const marks: RichMarkState = {};
  if (segments.every((s) => Boolean(s.bold))) marks.bold = true;
  if (segments.every((s) => Boolean(s.italic))) marks.italic = true;
  if (segments.every((s) => Boolean(s.underline))) marks.underline = true;
  if (segments.every((s) => Boolean(s.strikethrough))) marks.strikethrough = true;
  if (segments.every((s) => s.kind === 'circled')) marks.circled = true;

  const firstTextColor = segments[0].textColor ?? '';
  if (firstTextColor && segments.every((s) => (s.textColor ?? '') === firstTextColor)) {
    marks.textColor = firstTextColor;
  }

  const firstHi = segments[0].kind === 'highlight' ? (segments[0].color ?? 'yellow') : undefined;
  if (
    firstHi &&
    segments.every((s) => s.kind === 'highlight' && (s.color ?? 'yellow') === firstHi)
  ) {
    marks.highlightColor = firstHi;
  }

  const firstBg = segments[0].bgColor ?? '';
  if (firstBg && segments.every((s) => (s.bgColor ?? '') === firstBg)) {
    marks.bgColor = firstBg;
  }

  const firstSize = segments[0].fontSize ?? 'normal';
  if (
    firstSize !== 'normal' &&
    segments.every((s) => (s.fontSize ?? 'normal') === firstSize)
  ) {
    marks.fontSize = firstSize;
  }

  return marks;
}

export function inspectMarksInPlainRange(
  spans: Span[],
  startOffset: number,
  endOffset: number,
): RichMarkState {
  const lo = Math.min(startOffset, endOffset);
  const hi = Math.max(startOffset, endOffset);
  const hits: Span[] = [];
  let cursor = 0;
  for (const sp of spans) {
    if (isRedactedSpan(sp)) continue;
    const len = Array.from(sp.text ?? '').length;
    const segStart = cursor;
    const segEnd = cursor + len;
    cursor = segEnd;
    if (hi > lo) {
      if (segEnd > lo && segStart < hi) hits.push(sp);
    } else if ((lo > 0 && segStart < lo && segEnd >= lo) || (lo === 0 && segStart === 0 && len > 0)) {
      return extractMarksFromSpan(sp);
    }
  }
  return aggregateMarksFromSegments(hits);
}

export function inspectMarksAtLogicalRange(
  spans: Span[],
  start: number,
  end: number,
): RichMarkState {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  if (hi > lo) {
    const hits: Span[] = [];
    let sawRedacted = false;
    let cursor = 0;
    for (const sp of spans) {
      const len = spanLogicalLength(sp);
      const segStart = cursor;
      const segEnd = cursor + len;
      cursor = segEnd;
      if (segEnd <= lo || segStart >= hi) continue;
      if (isRedactedSpan(sp)) {
        sawRedacted = true;
        continue;
      }
      hits.push(sp);
    }
    const base = aggregateMarksFromSegments(hits);
    if (sawRedacted) base.hasRedacted = true;
    return base;
  }

  // Collapsed caret: inherit marks from the character immediately preceding the caret,
  // or if at start / right after a redacted chip, from the span starting at the caret.
  let cursor = 0;
  let afterCandidate: Span | null = null;
  let adjacentRedacted = false;
  for (const sp of spans) {
    const len = spanLogicalLength(sp);
    const segStart = cursor;
    const segEnd = cursor + len;
    cursor = segEnd;
    if (isRedactedSpan(sp)) {
      if (lo === segStart || lo === segEnd) {
        adjacentRedacted = true;
      }
      continue;
    }
    if (len === 0) continue;
    if (lo > segStart && lo <= segEnd) {
      const m = extractMarksFromSpan(sp);
      if (adjacentRedacted) m.hasRedacted = true;
      return m;
    }
    if (segStart === lo && !afterCandidate) {
      afterCandidate = sp;
    }
  }
  const res = afterCandidate ? extractMarksFromSpan(afterCandidate) : {};
  if (adjacentRedacted) res.hasRedacted = true;
  return res;
}

function mutateMidSpanWithPatch(
  sp: Span,
  midText: string,
  patch: SpanStylePatch,
  toggles: {
    nextBold?: boolean;
    nextItalic?: boolean;
    nextUnderline?: boolean;
    nextStrike?: boolean;
    nextCircled?: boolean;
  },
): Span {
  if (patch.makeRedacted) {
    return {
      kind: 'redacted',
      text: midText,
      masked: true,
      len: Array.from(midText).length,
      piiType: 'custom',
      tokenRef: '[CUSTOM_SEL]',
    };
  }
  if (patch.clearAll) {
    return {
      kind: 'text',
      text: midText,
    };
  }

  const updated: Span = { ...sp, text: midText };
  if (toggles.nextBold !== undefined) updated.bold = toggles.nextBold || undefined;
  if (toggles.nextItalic !== undefined) updated.italic = toggles.nextItalic || undefined;
  if (toggles.nextUnderline !== undefined) updated.underline = toggles.nextUnderline || undefined;
  if (toggles.nextStrike !== undefined) updated.strikethrough = toggles.nextStrike || undefined;

  if (toggles.nextCircled !== undefined) {
    updated.kind = toggles.nextCircled ? 'circled' : updated.color ? 'highlight' : 'text';
  }
  if (patch.highlightColor !== undefined) {
    if (patch.highlightColor === null) {
      updated.color = undefined;
      updated.bgColor = undefined;
      if (updated.kind === 'highlight') updated.kind = 'text';
    } else {
      updated.kind = 'highlight';
      updated.color = patch.highlightColor;
      updated.bgColor = undefined;
    }
  }
  if (patch.bgColor !== undefined) {
    updated.bgColor = patch.bgColor ?? undefined;
    if (patch.bgColor) {
      updated.color = undefined;
      if (updated.kind === 'highlight') updated.kind = 'text';
    }
  }
  if (patch.textColor !== undefined) {
    updated.textColor = patch.textColor ?? undefined;
  }
  if (patch.fontSize !== undefined) {
    updated.fontSize = patch.fontSize === 'normal' ? undefined : patch.fontSize;
  }
  return updated;
}

export function applyStylePatchToRange(
  spans: Span[],
  startOffset: number,
  endOffset: number,
  patch: SpanStylePatch,
): Span[] {
  const lo = Math.min(startOffset, endOffset);
  const hi = Math.max(startOffset, endOffset);
  if (hi <= lo) return spans;

  const targetSegments: Span[] = [];
  let cursor = 0;
  for (const sp of spans) {
    if (isRedactedSpan(sp)) continue;
    const chars = Array.from(sp.text ?? '');
    const segStart = cursor;
    const segEnd = cursor + chars.length;
    cursor = segEnd;
    if (segEnd <= lo || segStart >= hi) continue;
    targetSegments.push(sp);
  }

  const toggles = {
    nextBold: patch.toggleBold ? !targetSegments.every((s) => Boolean(s.bold)) : undefined,
    nextItalic: patch.toggleItalic ? !targetSegments.every((s) => Boolean(s.italic)) : undefined,
    nextUnderline: patch.toggleUnderline
      ? !targetSegments.every((s) => Boolean(s.underline))
      : undefined,
    nextStrike: patch.toggleStrikethrough
      ? !targetSegments.every((s) => Boolean(s.strikethrough))
      : undefined,
    nextCircled: patch.toggleCircled
      ? !targetSegments.every((s) => s.kind === 'circled')
      : undefined,
  };

  const out: Span[] = [];
  cursor = 0;

  for (const sp of spans) {
    if (isRedactedSpan(sp)) {
      out.push({ ...sp });
      continue;
    }

    const chars = Array.from(sp.text ?? '');
    const segStart = cursor;
    const segEnd = cursor + chars.length;
    cursor = segEnd;

    if (segEnd <= lo || segStart >= hi) {
      out.push({ ...sp });
      continue;
    }

    const relStart = Math.max(0, lo - segStart);
    const relEnd = Math.min(chars.length, hi - segStart);

    if (relStart > 0) {
      out.push({ ...sp, text: chars.slice(0, relStart).join('') });
    }

    const midText = chars.slice(relStart, relEnd).join('');
    if (midText) {
      out.push(mutateMidSpanWithPatch(sp, midText, patch, toggles));
    }

    if (relEnd < chars.length) {
      out.push({ ...sp, text: chars.slice(relEnd).join('') });
    }
  }

  return normalizeSpans(out);
}

export function applyPatchToLogicalRange(
  spans: Span[],
  start: number,
  end: number,
  patch: SpanStylePatch,
): { spans: Span[]; nextStart: number; nextEnd: number } {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  if (hi <= lo) return { spans, nextStart: lo, nextEnd: hi };

  const targetSegments: Span[] = [];
  let overlappingRedactedCount = 0;
  let cursor = 0;
  for (const sp of spans) {
    const len = spanLogicalLength(sp);
    const segStart = cursor;
    const segEnd = cursor + len;
    cursor = segEnd;
    if (segEnd <= lo || segStart >= hi) continue;
    if (isRedactedSpan(sp)) {
      overlappingRedactedCount += 1;
      continue;
    }
    targetSegments.push(sp);
  }

  const unredactInstead =
    Boolean(patch.clearAll) ||
    (Boolean(patch.makeRedacted) && targetSegments.length === 0 && overlappingRedactedCount > 0);

  if (targetSegments.length === 0 && !unredactInstead) {
    return { spans, nextStart: lo, nextEnd: hi };
  }

  const toggles = {
    nextBold: patch.toggleBold ? !targetSegments.every((s) => Boolean(s.bold)) : undefined,
    nextItalic: patch.toggleItalic ? !targetSegments.every((s) => Boolean(s.italic)) : undefined,
    nextUnderline: patch.toggleUnderline
      ? !targetSegments.every((s) => Boolean(s.underline))
      : undefined,
    nextStrike: patch.toggleStrikethrough
      ? !targetSegments.every((s) => Boolean(s.strikethrough))
      : undefined,
    nextCircled: patch.toggleCircled
      ? !targetSegments.every((s) => s.kind === 'circled')
      : undefined,
  };

  const out: Span[] = [];
  let beforeLen = 0;
  let selectedNewLen = 0;
  cursor = 0;

  // If `makeRedacted`, merge contiguous non-redacted text slices within [lo, hi)
  let pendingRedactedBuf = '';
  const flushRedactedBuf = () => {
    if (!pendingRedactedBuf) return;
    out.push({
      kind: 'redacted',
      text: pendingRedactedBuf,
      masked: true,
      len: Array.from(pendingRedactedBuf).length,
      piiType: 'custom',
      tokenRef: '[CUSTOM_SEL]',
    });
    selectedNewLen += 1;
    pendingRedactedBuf = '';
  };

  for (const sp of spans) {
    const len = spanLogicalLength(sp);
    const segStart = cursor;
    const segEnd = cursor + len;
    cursor = segEnd;

    if (segEnd <= lo) {
      out.push({ ...sp });
      beforeLen += len;
      continue;
    }

    if (segStart >= hi) {
      flushRedactedBuf();
      out.push({ ...sp });
      continue;
    }

    if (isRedactedSpan(sp)) {
      flushRedactedBuf();
      if (unredactInstead) {
        const revealed = sp.text ?? '';
        if (revealed) {
          out.push({ kind: 'text', text: revealed });
          selectedNewLen += Array.from(revealed).length;
        }
      } else {
        out.push({ ...sp });
        selectedNewLen += 1;
      }
      continue;
    }

    const chars = Array.from(sp.text ?? '');
    const relStart = Math.max(0, lo - segStart);
    const relEnd = Math.min(chars.length, hi - segStart);

    if (relStart > 0) {
      out.push({ ...sp, text: chars.slice(0, relStart).join('') });
      beforeLen += relStart;
    }

    const midText = chars.slice(relStart, relEnd).join('');
    if (midText) {
      if (patch.makeRedacted) {
        pendingRedactedBuf += midText;
      } else {
        const mutated = mutateMidSpanWithPatch(sp, midText, patch, toggles);
        out.push(mutated);
        selectedNewLen += spanLogicalLength(mutated);
      }
    }

    if (relEnd < chars.length) {
      flushRedactedBuf();
      out.push({ ...sp, text: chars.slice(relEnd).join('') });
    }
  }

  flushRedactedBuf();

  const normalized = normalizeSpansCompact(out);
  const nextStart = beforeLen;
  const nextEnd = patch.makeRedacted ? beforeLen + selectedNewLen : beforeLen + selectedNewLen;
  return {
    spans: normalized,
    nextStart,
    nextEnd,
  };
}

export function splitSpansAtLogicalOffset(
  spans: Span[] | undefined,
  offset: number,
): { before: Span[]; after: Span[] } {
  if (!spans || spans.length === 0) {
    return { before: [], after: [] };
  }
  const clamped = Math.max(0, offset);
  const before: Span[] = [];
  const after: Span[] = [];
  let cursor = 0;

  for (const sp of spans) {
    const len = spanLogicalLength(sp);
    const segStart = cursor;
    const segEnd = cursor + len;
    cursor = segEnd;

    if (segEnd <= clamped) {
      before.push({ ...sp });
      continue;
    }
    if (segStart >= clamped) {
      after.push({ ...sp });
      continue;
    }

    if (isRedactedSpan(sp)) {
      after.push({ ...sp });
      continue;
    }

    const chars = Array.from(sp.text ?? '');
    const splitAt = clamped - segStart;
    const leftTxt = chars.slice(0, splitAt).join('');
    const rightTxt = chars.slice(splitAt).join('');
    if (leftTxt) before.push({ ...sp, text: leftTxt });
    if (rightTxt) after.push({ ...sp, text: rightTxt });
  }

  return {
    before: normalizeSpansCompact(before),
    after: normalizeSpansCompact(after),
  };
}

export function deleteLogicalRange(
  spans: Span[] | undefined,
  start: number,
  end: number,
): Span[] {
  if (!spans || spans.length === 0) return [];
  const lo = Math.max(0, Math.min(start, end));
  const hi = Math.max(start, end);
  if (hi <= lo) return normalizeSpansCompact(spans);

  const out: Span[] = [];
  let cursor = 0;
  for (const sp of spans) {
    const len = spanLogicalLength(sp);
    const segStart = cursor;
    const segEnd = cursor + len;
    cursor = segEnd;

    if (segEnd <= lo || segStart >= hi) {
      out.push({ ...sp });
      continue;
    }
    if (isRedactedSpan(sp)) {
      // Whole redacted chip lies inside [lo, hi) -> peel/remove it cleanly
      continue;
    }
    const chars = Array.from(sp.text ?? '');
    const relStart = Math.max(0, lo - segStart);
    const relEnd = Math.min(chars.length, hi - segStart);
    const kept = `${chars.slice(0, relStart).join('')}${chars.slice(relEnd).join('')}`;
    if (kept) {
      out.push({ ...sp, text: kept });
    }
  }
  return normalizeSpansCompact(out);
}

export function mergeSpanLists(
  first: Span[] | undefined,
  second: Span[] | undefined,
): Span[] {
  return normalizeSpansCompact([...(first ?? []), ...(second ?? [])]);
}

export function unredactSpanAtIndex(spans: Span[], targetIndex: number): Span[] {
  const out: Span[] = [];
  spans.forEach((sp, idx) => {
    if (idx === targetIndex && isRedactedSpan(sp)) {
      if (sp.text) {
        out.push({ kind: 'text', text: sp.text });
      }
      return;
    }
    out.push({ ...sp });
  });
  return normalizeSpansCompact(out);
}

export function removeSpanAtIndex(spans: Span[], targetIndex: number): Span[] {
  return normalizeSpansCompact(spans.filter((_, idx) => idx !== targetIndex));
}

