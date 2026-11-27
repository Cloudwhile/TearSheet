/**
 * Rich Inline Span Range Styler (`spanRangeStyler.ts`)
 * - Splits `Span[]` cleanly at exact `[startOffset, endOffset)` character boundaries
 *   (skipping/protecting `redacted` privacy-tape spans!) and applies arbitrary inline style
 *   modifications: bold, italic, underline, strikethrough, textColor, bgColor / highlight color,
 *   fontSize ('sm' | 'normal' | 'lg' | 'xl'), circled, redacted, or clear-all-styles.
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

export function spanCharLength(sp: Span): number {
  if (sp.kind === 'redacted' || sp.masked) return 0;
  return Array.from(sp.text ?? '').length;
}

function sameVisualStyle(a: Span, b: Span): boolean {
  if (a.kind === 'redacted' || b.kind === 'redacted' || a.masked || b.masked) return false;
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

export function normalizeSpans(spans: Span[]): Span[] {
  const merged: Span[] = [];
  for (const sp of spans) {
    if (sp.kind !== 'redacted' && !sp.masked && !(sp.text ?? '')) continue;
    const prev = merged[merged.length - 1];
    if (prev && sameVisualStyle(prev, sp)) {
      prev.text = `${prev.text ?? ''}${sp.text ?? ''}`;
    } else {
      merged.push({ ...sp });
    }
  }
  return merged.length > 0 ? merged : [{ kind: 'text', text: '' }];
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

  // Inspect existing slice to determine toggle target states (e.g. if all selected chars are bold -> unbold, else bold)
  const targetSegments: Span[] = [];
  let cursor = 0;
  for (const sp of spans) {
    if (sp.kind === 'redacted' || sp.masked) continue;
    const chars = Array.from(sp.text ?? '');
    const segStart = cursor;
    const segEnd = cursor + chars.length;
    cursor = segEnd;
    if (segEnd <= lo || segStart >= hi) continue;
    targetSegments.push(sp);
  }

  const nextBold = patch.toggleBold
    ? !targetSegments.every((s) => Boolean(s.bold))
    : undefined;
  const nextItalic = patch.toggleItalic
    ? !targetSegments.every((s) => Boolean(s.italic))
    : undefined;
  const nextUnderline = patch.toggleUnderline
    ? !targetSegments.every((s) => Boolean(s.underline))
    : undefined;
  const nextStrike = patch.toggleStrikethrough
    ? !targetSegments.every((s) => Boolean(s.strikethrough))
    : undefined;
  const nextCircled = patch.toggleCircled
    ? !targetSegments.every((s) => s.kind === 'circled')
    : undefined;

  const out: Span[] = [];
  cursor = 0;

  for (const sp of spans) {
    if (sp.kind === 'redacted' || sp.masked) {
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
      if (patch.makeRedacted) {
        out.push({
          kind: 'redacted',
          text: midText,
          masked: true,
          len: Array.from(midText).length,
          piiType: 'custom',
          tokenRef: '[CUSTOM_SEL]',
        });
      } else if (patch.clearAll) {
        out.push({
          kind: 'text',
          text: midText,
        });
      } else {
        const updated: Span = { ...sp, text: midText };
        if (nextBold !== undefined) updated.bold = nextBold || undefined;
        if (nextItalic !== undefined) updated.italic = nextItalic || undefined;
        if (nextUnderline !== undefined) updated.underline = nextUnderline || undefined;
        if (nextStrike !== undefined) updated.strikethrough = nextStrike || undefined;

        if (nextCircled !== undefined) {
          updated.kind = nextCircled ? 'circled' : updated.color ? 'highlight' : 'text';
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
        out.push(updated);
      }
    }

    if (relEnd < chars.length) {
      out.push({ ...sp, text: chars.slice(relEnd).join('') });
    }
  }

  return normalizeSpans(out);
}
