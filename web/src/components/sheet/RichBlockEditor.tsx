import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react';
import type { HighlightColor, Span, SpanFontSize } from '@/types/sheet';
import {
  applyMarksToText,
  applyPatchToLogicalRange,
  applyPatchToMarkState,
  deleteLogicalRange,
  extractMarksFromSpan,
  inspectMarksAtLogicalRange,
  isRedactedSpan,
  isSpansCompletelyEmpty,
  normalizeSpansCompact,
  removeSpanAtIndex,
  spanCharLength,
  splitSpansAtLogicalOffset,
  totalLogicalLength,
  unredactSpanAtIndex,
  type RichMarkState,
  type SpanStylePatch,
} from '@/lib/ink/spanRangeStyler';
import { InlineSpanView } from '@/components/ink/PaperPrimitives';

export type CaretPlacementTarget =
  | 'start'
  | 'end'
  | number
  | { clientX: number; clientY: number };

export interface RichEditorSelectionInfo {
  blockId: string;
  logicalStart: number;
  logicalEnd: number;
  selectedText: string;
  activeMarks: RichMarkState;
  isCollapsed: boolean;
}

export interface RichBlockEditorHandle {
  focusEditor: (placement?: CaretPlacementTarget) => void;
  blurEditor: () => void;
  applyStylePatch: (patch: SpanStylePatch, closeAfter?: boolean) => void;
}

interface RichBlockEditorProps {
  blockId: string;
  spans: Span[];
  seed: number;
  editable: boolean;
  canPeekRedacted: boolean;
  isEditing: boolean;
  multiline?: boolean;
  placeholder?: string;
  ariaLabel: string;
  emptyAriaLabel?: string;
  className?: string;
  initialCaret?: CaretPlacementTarget;
  onRequestStartEdit: (placement: CaretPlacementTarget) => void;
  onChangeSpans: (nextSpans: Span[]) => void;
  onExitEdit: (finalSpans: Span[]) => void;
  onSelectionOrMarksChange?: (info: RichEditorSelectionInfo) => void;
  onEnterSplit?: (beforeSpans: Span[], afterSpans: Span[]) => void;
  onEmptyEnter?: () => void;
  onBackspaceAtStart?: (currentSpans: Span[]) => void;
}

const HIGHLIGHT_INLINE_BG: Record<HighlightColor, string> = {
  yellow: 'rgba(248, 220, 76, 0.58)',
  green: 'rgba(167, 226, 148, 0.54)',
  pink: 'rgba(246, 178, 172, 0.54)',
  blue: 'rgba(166, 208, 244, 0.56)',
  orange: 'rgba(247, 184, 126, 0.56)',
};

const FONT_SIZE_STYLE: Record<SpanFontSize, { fontSize?: string; lineHeight?: string }> = {
  sm: { fontSize: '13.5px', lineHeight: '1.45' },
  normal: {},
  lg: { fontSize: '20px', lineHeight: '1.6' },
  xl: { fontSize: '24px', lineHeight: '1.5' },
};

function applyMarksToDomSpan(el: HTMLSpanElement, marks: RichMarkState): void {
  el.setAttribute('data-ts-span', '1');
  if (marks.bold) {
    el.dataset.bold = '1';
    el.style.fontWeight = '700';
  }
  if (marks.italic) {
    el.dataset.italic = '1';
    el.style.fontStyle = 'italic';
  }
  const decos: string[] = [];
  if (marks.underline) {
    el.dataset.underline = '1';
    decos.push('underline');
  }
  if (marks.strikethrough) {
    el.dataset.strike = '1';
    decos.push('line-through');
  }
  if (decos.length > 0) {
    el.style.textDecoration = decos.join(' ');
    if (marks.underline) {
      el.style.textDecorationThickness = '2px';
      el.style.textUnderlineOffset = '4px';
    }
  }
  if (marks.circled) {
    el.dataset.circled = '1';
    el.style.border = '1.5px solid #c2412d';
    el.style.borderRadius = '999px';
    el.style.paddingInline = '5px';
    el.style.marginInline = '1px';
    el.style.fontWeight = '700';
  } else if (marks.highlightColor) {
    el.dataset.hi = marks.highlightColor;
    el.style.backgroundColor =
      HIGHLIGHT_INLINE_BG[marks.highlightColor] ?? HIGHLIGHT_INLINE_BG.yellow;
    el.style.borderRadius = '3px';
    el.style.paddingInline = '2px';
    el.style.boxDecorationBreak = 'clone';
  } else if (marks.bgColor) {
    el.dataset.bgcolor = marks.bgColor;
    el.style.backgroundColor = marks.bgColor;
    el.style.borderRadius = '3px';
    el.style.paddingInline = '2px';
  }
  if (marks.textColor) {
    el.dataset.textcolor = marks.textColor;
    el.style.color = marks.textColor;
  }
  if (marks.fontSize && marks.fontSize !== 'normal') {
    el.dataset.fontsize = marks.fontSize;
    const sz = FONT_SIZE_STYLE[marks.fontSize];
    if (sz.fontSize) el.style.fontSize = sz.fontSize;
    if (sz.lineHeight) el.style.lineHeight = sz.lineHeight;
  }
}

function readMarksFromDomElement(
  el: HTMLElement,
  inherited: RichMarkState,
): RichMarkState {
  const next: RichMarkState =
    el.getAttribute('data-ts-zws') === '1' ? {} : { ...inherited };
  const tag = el.tagName;
  if (tag === 'B' || tag === 'STRONG' || el.dataset.bold === '1') next.bold = true;
  if (tag === 'I' || tag === 'EM' || el.dataset.italic === '1') next.italic = true;
  if (tag === 'U' || el.dataset.underline === '1') next.underline = true;
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || el.dataset.strike === '1') {
    next.strikethrough = true;
  }
  if (el.dataset.circled === '1') {
    next.circled = true;
    next.highlightColor = undefined;
  }
  const hi = el.dataset.hi as HighlightColor | undefined;
  if (hi && !next.circled) {
    next.highlightColor = hi;
  }
  if (el.dataset.textcolor) {
    next.textColor = el.dataset.textcolor;
  }
  if (el.dataset.bgcolor && !next.highlightColor) {
    next.bgColor = el.dataset.bgcolor;
  }
  const fs = el.dataset.fontsize as SpanFontSize | undefined;
  if (fs && fs !== 'normal') {
    next.fontSize = fs;
  }
  return next;
}

function renderSpansToEditorDom(
  container: HTMLDivElement,
  spans: Span[],
  redactedVault: Map<string, Span>,
  multiline: boolean,
  typingAnchor?: { offset: number; marks: RichMarkState },
): Text | null {
  redactedVault.clear();
  const frag = document.createDocumentFragment();
  let redactedSeq = 0;
  let lastCharWasNewline = false;
  let hasAnyContent = false;
  let prevWasRedactedOrStart = true;
  let anchorZwsTextNode: Text | null = null;

  const appendSpanList = (list: Span[]) => {
    for (const sp of list) {
      if (isRedactedSpan(sp)) {
        if (prevWasRedactedOrStart) {
          // Zero-width caret landing pad before leading/adjacent `contenteditable="false"` chips
          frag.appendChild(document.createTextNode('\u200B'));
        }
        const key = `red_${redactedSeq++}`;
        redactedVault.set(key, { ...sp });
        const chip = document.createElement('span');
        chip.setAttribute('contenteditable', 'false');
        chip.setAttribute('data-ts-redacted-key', key);
        chip.className =
          'mx-0.5 inline-flex items-center gap-1 rounded-xs bg-[#1c1815] px-1.5 py-0.5 align-baseline font-mono text-[11.5px] leading-5 font-medium text-[#f7f2e8] select-none';

        const labelSpan = document.createElement('span');
        labelSpan.textContent = '隐私胶带';
        chip.appendChild(labelSpan);

        if (sp.text) {
          const peelBtn = document.createElement('button');
          peelBtn.type = 'button';
          peelBtn.setAttribute('data-ts-redacted-action', 'unredact');
          peelBtn.setAttribute('data-ts-redacted-target', key);
          peelBtn.title = '撕掉胶带恢复原文';
          peelBtn.className =
            'ms-0.5 cursor-pointer rounded-2xs bg-white/16 px-1 py-0 text-[10.5px] leading-4 font-sans text-[#fff9ed] hover:bg-white/28';
          peelBtn.textContent = '撕掉';
          chip.appendChild(peelBtn);
        }

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.setAttribute('data-ts-redacted-action', 'delete');
        delBtn.setAttribute('data-ts-redacted-target', key);
        delBtn.title = '整块删除此胶带';
        delBtn.setAttribute('aria-label', '删除隐私胶带');
        delBtn.className =
          'inline-flex size-4 cursor-pointer items-center justify-center rounded-2xs bg-white/12 text-[12px] leading-none text-[#ffb4a8] hover:bg-red hover:text-white';
        delBtn.textContent = '×';
        chip.appendChild(delBtn);

        frag.appendChild(chip);
        lastCharWasNewline = false;
        hasAnyContent = true;
        prevWasRedactedOrStart = true;
        continue;
      }

      const txt = sp.text ?? '';
      if (!txt) continue;
      const spanEl = document.createElement('span');
      applyMarksToDomSpan(spanEl, extractMarksFromSpan(sp));
      spanEl.textContent = txt;
      frag.appendChild(spanEl);
      lastCharWasNewline = txt.endsWith('\n');
      hasAnyContent = true;
      prevWasRedactedOrStart = false;
    }
  };

  if (typingAnchor) {
    const { before, after } = splitSpansAtLogicalOffset(spans, typingAnchor.offset);
    appendSpanList(before);

    // Insert typing anchor as a TOP-LEVEL direct child of `container` (never nested inside
    // a preceding styled `<span>`) so untoggled/cancelled styles never leak or stack!
    const anchor = document.createElement('span');
    anchor.setAttribute('data-ts-zws', '1');
    applyMarksToDomSpan(anchor, typingAnchor.marks);
    if (!typingAnchor.marks.bold && !typingAnchor.marks.circled) {
      anchor.style.fontWeight = '400';
    }
    if (!typingAnchor.marks.italic) {
      anchor.style.fontStyle = 'normal';
    }
    if (!typingAnchor.marks.underline && !typingAnchor.marks.strikethrough) {
      anchor.style.textDecoration = 'none';
    }
    const zwsNode = document.createTextNode('\u200B');
    anchor.appendChild(zwsNode);
    frag.appendChild(anchor);
    anchorZwsTextNode = zwsNode;
    lastCharWasNewline = false;
    hasAnyContent = true;
    prevWasRedactedOrStart = false;

    appendSpanList(after);
  } else {
    appendSpanList(spans);
  }

  if (hasAnyContent && prevWasRedactedOrStart) {
    // Trailing zero-width text pad so mobile & desktop browsers can place a blinking caret after a trailing chip
    frag.appendChild(document.createTextNode('\u200B'));
  }

  if (!hasAnyContent || (multiline && lastCharWasNewline)) {
    const br = document.createElement('br');
    br.setAttribute('data-ts-trailing-br', '1');
    frag.appendChild(br);
  }

  container.replaceChildren(frag);
  container.setAttribute('data-empty', hasAnyContent ? 'false' : 'true');
  return anchorZwsTextNode;
}

function parseEditorDomToSpans(
  container: HTMLDivElement,
  redactedVault: Map<string, Span>,
  multiline: boolean,
): Span[] {
  const out: Span[] = [];

  const appendText = (raw: string, marks: RichMarkState) => {
    const cleaned = raw.replace(/\u200B/g, '');
    const normalized = multiline ? cleaned : cleaned.replace(/\r?\n/g, ' ');
    if (!normalized) return;
    out.push(applyMarksToText(normalized, marks));
  };

  const lastEndsWithNewline = (): boolean => {
    if (out.length === 0) return true;
    const tail = out[out.length - 1];
    if (isRedactedSpan(tail)) return false;
    return Boolean(tail.text?.endsWith('\n'));
  };

  const walk = (node: Node, inheritedMarks: RichMarkState) => {
    if (node.nodeType === Node.TEXT_NODE) {
      appendText(node.nodeValue ?? '', inheritedMarks);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;

    if (el.hasAttribute('data-ts-trailing-br')) {
      return;
    }
    if (el.hasAttribute('data-ts-redacted-key')) {
      const key = el.getAttribute('data-ts-redacted-key') ?? '';
      const saved = redactedVault.get(key);
      if (saved) {
        out.push({ ...saved });
      }
      return;
    }
    if (el.tagName === 'BR') {
      if (multiline) {
        appendText('\n', inheritedMarks);
      }
      return;
    }

    const isBlockWrapper = el !== container && (el.tagName === 'DIV' || el.tagName === 'P');
    if (isBlockWrapper && multiline && !lastEndsWithNewline()) {
      appendText('\n', inheritedMarks);
    }

    const nextMarks =
      el === container ? inheritedMarks : readMarksFromDomElement(el, inheritedMarks);
    for (let i = 0; i < el.childNodes.length; i++) {
      walk(el.childNodes[i], nextMarks);
    }
  };

  walk(container, {});
  return normalizeSpansCompact(out);
}

function countLogicalUnitsInSubtree(node: Node, multiline: boolean): number {
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = (node.nodeValue ?? '').replace(/\u200B/g, '');
    const txt = multiline ? raw : raw.replace(/\r?\n/g, ' ');
    return Array.from(txt).length;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return 0;
  const el = node as HTMLElement;
  if (el.hasAttribute('data-ts-trailing-br')) return 0;
  if (el.hasAttribute('data-ts-redacted-key')) return 1;
  if (el.tagName === 'BR') return multiline ? 1 : 0;

  let sum = 0;
  for (let i = 0; i < el.childNodes.length; i++) {
    sum += countLogicalUnitsInSubtree(el.childNodes[i], multiline);
  }
  return sum;
}

function resolveDomBoundaryToLogicalOffset(
  container: HTMLDivElement,
  boundaryNode: Node,
  boundaryOffset: number,
  multiline: boolean,
): number {
  let acc = 0;
  let found = false;

  const walk = (node: Node): void => {
    if (found) return;
    if (node === boundaryNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        const prefix = (node.nodeValue ?? '')
          .slice(0, boundaryOffset)
          .replace(/\u200B/g, '');
        const txt = multiline ? prefix : prefix.replace(/\r?\n/g, ' ');
        acc += Array.from(txt).length;
      } else {
        const limit = Math.min(boundaryOffset, node.childNodes.length);
        for (let i = 0; i < limit; i++) {
          acc += countLogicalUnitsInSubtree(node.childNodes[i], multiline);
        }
      }
      found = true;
      return;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (el.hasAttribute('data-ts-trailing-br')) return;
      if (el.hasAttribute('data-ts-redacted-key')) {
        if (el.contains(boundaryNode)) {
          found = true;
          return;
        }
        acc += 1;
        return;
      }
      if (el.tagName === 'BR') {
        if (multiline) acc += 1;
        return;
      }
      for (let i = 0; i < el.childNodes.length; i++) {
        walk(el.childNodes[i]);
        if (found) return;
      }
      return;
    }

    acc += countLogicalUnitsInSubtree(node, multiline);
  };

  walk(container);
  return acc;
}

function locateDomBoundaryAtLogicalOffset(
  container: HTMLDivElement,
  targetOffset: number,
  multiline: boolean,
): { node: Node; offset: number } {
  let remaining = Math.max(0, targetOffset);

  const search = (node: Node): { node: Node; offset: number } | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      const val = node.nodeValue ?? '';
      let utf16Idx = 0;
      for (const ch of Array.from(val)) {
        if (ch === '\u200B') {
          utf16Idx += ch.length;
          continue;
        }
        if (remaining === 0) {
          return { node, offset: utf16Idx };
        }
        remaining -= 1;
        utf16Idx += ch.length;
      }
      if (remaining === 0) {
        return { node, offset: val.length };
      }
      return null;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const el = node as HTMLElement;
    if (el.hasAttribute('data-ts-trailing-br')) return null;

    if (el.hasAttribute('data-ts-redacted-key')) {
      const parent = el.parentNode;
      if (!parent) return null;
      const idx = Array.prototype.indexOf.call(parent.childNodes, el);
      if (remaining === 0) {
        const prev = el.previousSibling;
        if (prev && prev.nodeType === Node.TEXT_NODE) {
          return { node: prev, offset: (prev.nodeValue ?? '').length };
        }
        return { node: parent, offset: idx };
      }
      remaining -= 1;
      if (remaining === 0) {
        const next = el.nextSibling;
        if (next && next.nodeType === Node.TEXT_NODE) {
          const nv = next.nodeValue ?? '';
          return { node: next, offset: nv.startsWith('\u200B') ? 1 : 0 };
        }
        return { node: parent, offset: idx + 1 };
      }
      return null;
    }

    if (el.tagName === 'BR') {
      if (!multiline) return null;
      const parent = el.parentNode;
      if (!parent) return null;
      const idx = Array.prototype.indexOf.call(parent.childNodes, el);
      if (remaining === 0) return { node: parent, offset: idx };
      remaining -= 1;
      if (remaining === 0) return { node: parent, offset: idx + 1 };
      return null;
    }

    for (let i = 0; i < el.childNodes.length; i++) {
      const hit = search(el.childNodes[i]);
      if (hit) return hit;
    }
    return null;
  };

  const matched = search(container);
  if (matched) return matched;

  // Fallback: place inside trailing text node (e.g. trailing '\u200B' pad after redacted chip),
  // or right before trailing <br>, or at end of container
  const last = container.lastChild;
  if (last && last.nodeType === Node.TEXT_NODE) {
    return { node: last, offset: (last.nodeValue ?? '').length };
  }
  if (
    last &&
    last.nodeType === Node.ELEMENT_NODE &&
    (last as HTMLElement).hasAttribute('data-ts-trailing-br')
  ) {
    const beforeBr = last.previousSibling;
    if (beforeBr && beforeBr.nodeType === Node.TEXT_NODE) {
      return { node: beforeBr, offset: (beforeBr.nodeValue ?? '').length };
    }
    return { node: container, offset: Math.max(0, container.childNodes.length - 1) };
  }
  return { node: container, offset: container.childNodes.length };
}

function setDomLogicalSelection(
  container: HTMLDivElement,
  start: number,
  end: number,
  multiline: boolean,
): void {
  if (typeof window === 'undefined') return;
  const sel = window.getSelection();
  if (!sel) return;
  const startPos = locateDomBoundaryAtLogicalOffset(container, start, multiline);
  const endPos =
    end === start
      ? startPos
      : locateDomBoundaryAtLogicalOffset(container, end, multiline);
  const range = document.createRange();
  try {
    range.setStart(startPos.node, startPos.offset);
    range.setEnd(endPos.node, endPos.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore transient detached range errors
  }
}

function placeCaretAtPointOrEnd(
  container: HTMLDivElement,
  clientX: number,
  clientY: number,
  multiline: boolean,
): void {
  const sel = window.getSelection();
  if (!sel) return;

  const box = container.getBoundingClientRect();
  if (box.width > 0 || box.height > 0) {
    const snapOutOfRedactedChip = (targetNode: Node, targetOffset: number): boolean => {
      const parentEl =
        targetNode.nodeType === Node.ELEMENT_NODE
          ? (targetNode as HTMLElement)
          : targetNode.parentElement;
      const chipEl = parentEl?.closest<HTMLElement>('[data-ts-redacted-key]');
      const r = document.createRange();
      try {
        if (chipEl && container.contains(chipEl)) {
          const next = chipEl.nextSibling;
          if (next && next.nodeType === Node.TEXT_NODE) {
            const nv = next.nodeValue ?? '';
            r.setStart(next, nv.startsWith('\u200B') ? 1 : 0);
          } else {
            r.setStartAfter(chipEl);
          }
        } else {
          r.setStart(targetNode, targetOffset);
        }
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        return true;
      } catch {
        return false;
      }
    };

    const docAny = document as Document & {
      caretPositionFromPoint?: (
        x: number,
        y: number,
      ) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };

    if (typeof docAny.caretPositionFromPoint === 'function') {
      const pos = docAny.caretPositionFromPoint(clientX, clientY);
      if (pos && container.contains(pos.offsetNode)) {
        if (snapOutOfRedactedChip(pos.offsetNode, pos.offset)) return;
      }
    } else if (typeof docAny.caretRangeFromPoint === 'function') {
      const r = docAny.caretRangeFromPoint(clientX, clientY);
      if (r && container.contains(r.startContainer)) {
        if (snapOutOfRedactedChip(r.startContainer, r.startOffset)) return;
      }
    }
  }

  setDomLogicalSelection(container, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, multiline);
}

function ensureCaretVisibleAboveKeyboard(container: HTMLDivElement): void {
  if (typeof window === 'undefined') return;
  const vv = window.visualViewport;
  const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const safeBottom = visibleBottom - 68; // Leave room for 48px keyboard formatting bar + 20px breathing space

  let rect: DOMRect | null = null;
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && container.contains(sel.anchorNode)) {
    const rangeObj = sel.getRangeAt(0);
    if (typeof rangeObj.getBoundingClientRect === 'function') {
      const r = rangeObj.getBoundingClientRect();
      if (r.height > 0 || r.top > 0) {
        rect = r;
      }
    }
  }
  if (!rect) {
    rect = container.getBoundingClientRect();
  }
  if (rect.bottom > safeBottom && typeof window.scrollBy === 'function') {
    window.scrollBy({
      top: Math.round(rect.bottom - safeBottom + 18),
      behavior: 'smooth',
    });
  }
}

export const RichBlockEditor = forwardRef<RichBlockEditorHandle, RichBlockEditorProps>(
  function RichBlockEditor(
    {
      blockId,
      spans,
      seed,
      editable,
      canPeekRedacted,
      isEditing,
      multiline = false,
      placeholder,
      ariaLabel,
      emptyAriaLabel,
      className = '',
      initialCaret,
      onRequestStartEdit,
      onChangeSpans,
      onExitEdit,
      onSelectionOrMarksChange,
      onEnterSplit,
      onEmptyEnter,
      onBackspaceAtStart,
    },
    ref,
  ) {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const redactedVaultRef = useRef<Map<string, Span>>(new Map());
    const latestSpansRef = useRef<Span[]>(spans);
    latestSpansRef.current = spans;
    const isInternalDomSyncRef = useRef(false);
    const justMountedEditRef = useRef(false);
    const isComposingRef = useRef(false);
    const lastCompositionEndAtRef = useRef<number | null>(null);
    const pendingMarksRef = useRef<RichMarkState | null>(null);
    const lastSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
    const tapTrackerRef = useRef<{
      pointerId: number;
      x: number;
      y: number;
      downAt: number;
      moved: boolean;
    } | null>(null);

    const emitSelectionState = useCallback(
      (overrideSpans?: Span[]) => {
        const el = editorRef.current;
        if (!el || !isEditing) return;
        const curSpans = overrideSpans ?? latestSpansRef.current;
        const sel = window.getSelection();
        let start = lastSelectionRef.current.start;
        let end = lastSelectionRef.current.end;
        let selectedText = '';

        let zwsHost: HTMLElement | null = null;
        if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
          const r = sel.getRangeAt(0);
          const s = resolveDomBoundaryToLogicalOffset(
            el,
            r.startContainer,
            r.startOffset,
            multiline,
          );
          const e = resolveDomBoundaryToLogicalOffset(
            el,
            r.endContainer,
            r.endOffset,
            multiline,
          );
          start = Math.min(s, e);
          end = Math.max(s, e);
          lastSelectionRef.current = { start, end };
          selectedText = sel.toString().replace(/\u200B/g, '');
          const startEl =
            r.startContainer.nodeType === Node.ELEMENT_NODE
              ? (r.startContainer as HTMLElement)
              : r.startContainer.parentElement;
          const candidateZws = startEl?.closest<HTMLElement>('[data-ts-zws="1"]') ?? null;
          if (candidateZws && el.contains(candidateZws)) {
            zwsHost = candidateZws;
          }
        }

        const isCollapsed = start === end;
        const activeMarks = isCollapsed
          ? pendingMarksRef.current !== null
            ? pendingMarksRef.current
            : zwsHost
              ? readMarksFromDomElement(zwsHost, {})
              : inspectMarksAtLogicalRange(curSpans, start, end)
          : inspectMarksAtLogicalRange(curSpans, start, end);

        onSelectionOrMarksChange?.({
          blockId,
          logicalStart: start,
          logicalEnd: end,
          selectedText,
          activeMarks,
          isCollapsed,
        });
      },
      [blockId, isEditing, multiline, onSelectionOrMarksChange],
    );

    const injectTypingAnchorAtCaret = useCallback(
      (marks: RichMarkState, explicitCaretOffset?: number) => {
        const el = editorRef.current;
        if (!el) return;
        isComposingRef.current = false;

        const curSpans = parseEditorDomToSpans(el, redactedVaultRef.current, multiline);
        const caretOffset = Math.min(
          Math.max(0, explicitCaretOffset ?? lastSelectionRef.current.start),
          totalLogicalLength(curSpans),
        );
        const zwsNode = renderSpansToEditorDom(
          el,
          curSpans,
          redactedVaultRef.current,
          multiline,
          { offset: caretOffset, marks },
        );
        lastSelectionRef.current = { start: caretOffset, end: caretOffset };

        if (zwsNode) {
          const caretRange = document.createRange();
          try {
            caretRange.setStart(zwsNode, 1);
            caretRange.collapse(true);
            const sel = window.getSelection();
            sel?.removeAllRanges();
            sel?.addRange(caretRange);
          } catch {
            // ignore
          }
        }
      },
      [multiline],
    );

    const focusEditor = useCallback(
      (placement: CaretPlacementTarget = 'end') => {
        const el = editorRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        if (placement === 'start') {
          setDomLogicalSelection(el, 0, 0, multiline);
          lastSelectionRef.current = { start: 0, end: 0 };
        } else if (placement === 'end') {
          const total = totalLogicalLength(latestSpansRef.current);
          setDomLogicalSelection(el, total, total, multiline);
          lastSelectionRef.current = { start: total, end: total };
        } else if (typeof placement === 'number') {
          setDomLogicalSelection(el, placement, placement, multiline);
          lastSelectionRef.current = { start: placement, end: placement };
        } else {
          placeCaretAtPointOrEnd(el, placement.clientX, placement.clientY, multiline);
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
            const r = sel.getRangeAt(0);
            const off = resolveDomBoundaryToLogicalOffset(
              el,
              r.startContainer,
              r.startOffset,
              multiline,
            );
            lastSelectionRef.current = { start: off, end: off };
          }
        }
        requestAnimationFrame(() => {
          if (editorRef.current) {
            ensureCaretVisibleAboveKeyboard(editorRef.current);
            emitSelectionState();
          }
        });
      },
      [emitSelectionState, multiline],
    );

    const applyStylePatch = useCallback(
      (patch: SpanStylePatch, closeAfter = false) => {
        const el = editorRef.current;
        if (!el || !isEditing) return;

        // Read freshest spans from DOM before patching
        const freshSpans = parseEditorDomToSpans(el, redactedVaultRef.current, multiline);
        const sel = window.getSelection();
        let start = lastSelectionRef.current.start;
        let end = lastSelectionRef.current.end;
        if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
          const r = sel.getRangeAt(0);
          const s = resolveDomBoundaryToLogicalOffset(
            el,
            r.startContainer,
            r.startOffset,
            multiline,
          );
          const e = resolveDomBoundaryToLogicalOffset(
            el,
            r.endContainer,
            r.endOffset,
            multiline,
          );
          start = Math.min(s, e);
          end = Math.max(s, e);
        }

        if (start === end) {
          // If collapsed caret is touching a redacted chip and user taps Tape or Eraser, unredact that chip!
          if (patch.makeRedacted || patch.clearAll) {
            let cursor = 0;
            for (const sp of freshSpans) {
              const len = isRedactedSpan(sp) ? 1 : Array.from(sp.text ?? '').length;
              if (isRedactedSpan(sp) && (start === cursor || start === cursor + 1)) {
                const { spans: unredacted, nextEnd } = applyPatchToLogicalRange(
                  freshSpans,
                  cursor,
                  cursor + 1,
                  patch,
                );
                isInternalDomSyncRef.current = true;
                latestSpansRef.current = unredacted;
                onChangeSpans(unredacted);
                renderSpansToEditorDom(el, unredacted, redactedVaultRef.current, multiline);
                el.focus({ preventScroll: true });
                setDomLogicalSelection(el, nextEnd, nextEnd, multiline);
                lastSelectionRef.current = { start: nextEnd, end: nextEnd };
                emitSelectionState(unredacted);
                return;
              }
              cursor += len;
            }
            if (patch.makeRedacted) return;
          }
          const baseMarks =
            pendingMarksRef.current ?? inspectMarksAtLogicalRange(freshSpans, start, end);
          const nextMarks = applyPatchToMarkState(baseMarks, patch);
          pendingMarksRef.current = nextMarks;
          el.focus({ preventScroll: true });
          injectTypingAnchorAtCaret(nextMarks, start);
          emitSelectionState(freshSpans);
          return;
        }

        isComposingRef.current = false;
        pendingMarksRef.current = null;
        const { spans: patched, nextStart, nextEnd } = applyPatchToLogicalRange(
          freshSpans,
          start,
          end,
          patch,
        );
        isInternalDomSyncRef.current = true;
        latestSpansRef.current = patched;
        onChangeSpans(patched);
        renderSpansToEditorDom(el, patched, redactedVaultRef.current, multiline);
        el.focus({ preventScroll: true });

        if (closeAfter) {
          setDomLogicalSelection(el, nextEnd, nextEnd, multiline);
          lastSelectionRef.current = { start: nextEnd, end: nextEnd };
        } else {
          setDomLogicalSelection(el, nextStart, nextEnd, multiline);
          lastSelectionRef.current = { start: nextStart, end: nextEnd };
        }
        emitSelectionState(patched);
      },
      [emitSelectionState, injectTypingAnchorAtCaret, isEditing, multiline, onChangeSpans],
    );

    useImperativeHandle(
      ref,
      () => ({
        focusEditor,
        blurEditor: () => {
          editorRef.current?.blur();
        },
        applyStylePatch,
      }),
      [applyStylePatch, focusEditor],
    );

    // Mount & external Span[] sync into contentEditable DOM when entering or updating outside input
    useLayoutEffect(() => {
      if (!isEditing) {
        pendingMarksRef.current = null;
        isComposingRef.current = false;
        return;
      }
      const el = editorRef.current;
      if (!el) return;
      justMountedEditRef.current = true;
      renderSpansToEditorDom(el, latestSpansRef.current, redactedVaultRef.current, multiline);
      focusEditor(initialCaret ?? 'end');
      return () => {
        justMountedEditRef.current = false;
        el.replaceChildren();
      };
      // Only run when transitioning into editing for this block
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isEditing, blockId]);

    useEffect(() => {
      if (!isEditing) return;
      if (justMountedEditRef.current) {
        justMountedEditRef.current = false;
        return;
      }
      if (isInternalDomSyncRef.current) {
        isInternalDomSyncRef.current = false;
        return;
      }
      if (isComposingRef.current) return;
      const el = editorRef.current;
      if (!el) return;

      // External update (e.g., undo or external patch): sync DOM while preserving logical selection
      const prevSel = lastSelectionRef.current;
      renderSpansToEditorDom(el, spans, redactedVaultRef.current, multiline);
      if (document.activeElement === el) {
        const maxOff = totalLogicalLength(spans);
        setDomLogicalSelection(
          el,
          Math.min(prevSel.start, maxOff),
          Math.min(prevSel.end, maxOff),
          multiline,
        );
      }
    }, [spans, isEditing, multiline]);

    useEffect(() => {
      if (!isEditing) return;
      const onSelChange = () => {
        const el = editorRef.current;
        if (!el || isComposingRef.current) return;
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return;
        const r = sel.getRangeAt(0);
        const s = resolveDomBoundaryToLogicalOffset(
          el,
          r.startContainer,
          r.startOffset,
          multiline,
        );
        const e = resolveDomBoundaryToLogicalOffset(
          el,
          r.endContainer,
          r.endOffset,
          multiline,
        );
        const prev = lastSelectionRef.current;
        if (s !== prev.start || e !== prev.end) {
          // Clear pending typing marks if user explicitly moved caret outside the active typing anchor
          const startEl =
            r.startContainer.nodeType === Node.ELEMENT_NODE
              ? (r.startContainer as HTMLElement)
              : r.startContainer.parentElement;
          const zwsHost = startEl?.closest<HTMLElement>('[data-ts-zws="1"]');
          const inSyntheticZws = Boolean(zwsHost && el.contains(zwsHost));
          if (!inSyntheticZws || s !== e) {
            pendingMarksRef.current = null;
            if (!inSyntheticZws) {
              el.querySelectorAll<HTMLElement>('[data-ts-zws="1"]').forEach((node) => {
                const clean = (node.textContent ?? '').replace(/\u200B/g, '');
                if (!clean) {
                  node.remove();
                } else {
                  node.removeAttribute('data-ts-zws');
                }
              });
            }
          }
        }
        emitSelectionState();
      };

      document.addEventListener('selectionchange', onSelChange);
      return () => document.removeEventListener('selectionchange', onSelChange);
    }, [emitSelectionState, isEditing, multiline]);

    const syncFromDomInput = useCallback(() => {
      const el = editorRef.current;
      if (!el || isComposingRef.current) return;
      const parsed = parseEditorDomToSpans(el, redactedVaultRef.current, multiline);
      const emptyNow = isSpansCompletelyEmpty(parsed);
      el.setAttribute('data-empty', emptyNow ? 'true' : 'false');
      if (emptyNow && !el.querySelector('[data-ts-trailing-br]')) {
        const br = document.createElement('br');
        br.setAttribute('data-ts-trailing-br', '1');
        el.appendChild(br);
      }
      isInternalDomSyncRef.current = true;
      latestSpansRef.current = parsed;
      onChangeSpans(parsed);
      emitSelectionState(parsed);
      ensureCaretVisibleAboveKeyboard(el);
    }, [emitSelectionState, multiline, onChangeSpans]);

    // Native `beforeinput` listener (React's JSX `onBeforeInput` does NOT fire for `deleteContentBackward`!)
    useEffect(() => {
      if (!isEditing) return;
      const el = editorRef.current;
      if (!el) return;

      const onNativeBeforeInput = (nativeEv: InputEvent) => {
        if (isComposingRef.current || nativeEv.isComposing) return;
        const inputType = nativeEv.inputType;
        if (
          inputType !== 'deleteContentBackward' &&
          inputType !== 'deleteContentForward'
        ) {
          return;
        }
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return;
        const anchorEl =
          sel.anchorNode?.nodeType === Node.ELEMENT_NODE
            ? (sel.anchorNode as HTMLElement)
            : sel.anchorNode?.parentElement;
        const emptyZwsEl = anchorEl?.closest<HTMLElement>('[data-ts-zws="1"]');
        if (
          inputType === 'deleteContentBackward' &&
          sel.isCollapsed &&
          emptyZwsEl &&
          el.contains(emptyZwsEl) &&
          (emptyZwsEl.textContent ?? '') === '\u200B'
        ) {
          const curLogical = resolveDomBoundaryToLogicalOffset(
            el,
            emptyZwsEl.parentNode ?? el,
            Array.prototype.indexOf.call((emptyZwsEl.parentNode ?? el).childNodes, emptyZwsEl),
            multiline,
          );
          emptyZwsEl.remove();
          pendingMarksRef.current = null;
          setDomLogicalSelection(el, curLogical, curLogical, multiline);
        }
        const r = sel.getRangeAt(0);
        const s = resolveDomBoundaryToLogicalOffset(
          el,
          r.startContainer,
          r.startOffset,
          multiline,
        );
        const end = resolveDomBoundaryToLogicalOffset(
          el,
          r.endContainer,
          r.endOffset,
          multiline,
        );
        const lo = Math.min(s, end);
        const hi = Math.max(s, end);
        const curSpans = parseEditorDomToSpans(el, redactedVaultRef.current, multiline);

        if (hi > lo) {
          let cursor = 0;
          let hitsRedacted = false;
          for (const sp of curSpans) {
            const len = isRedactedSpan(sp) ? 1 : Array.from(sp.text ?? '').length;
            if (cursor + len > lo && cursor < hi && isRedactedSpan(sp)) {
              hitsRedacted = true;
              break;
            }
            cursor += len;
          }
          if (hitsRedacted) {
            nativeEv.preventDefault();
            const nextSpans = deleteLogicalRange(curSpans, lo, hi);
            isInternalDomSyncRef.current = true;
            latestSpansRef.current = nextSpans;
            onChangeSpans(nextSpans);
            renderSpansToEditorDom(el, nextSpans, redactedVaultRef.current, multiline);
            setDomLogicalSelection(el, lo, lo, multiline);
            lastSelectionRef.current = { start: lo, end: lo };
            emitSelectionState(nextSpans);
          }
          return;
        }

        if (inputType === 'deleteContentBackward') {
          if (lo === 0) {
            if (!multiline && onBackspaceAtStart) {
              nativeEv.preventDefault();
              onBackspaceAtStart(curSpans);
              return;
            }
            if (multiline && isSpansCompletelyEmpty(curSpans) && onBackspaceAtStart) {
              nativeEv.preventDefault();
              onBackspaceAtStart([]);
              return;
            }
          }
          if (lo > 0) {
            let cursor = 0;
            for (const sp of curSpans) {
              const len = isRedactedSpan(sp) ? 1 : Array.from(sp.text ?? '').length;
              if (isRedactedSpan(sp) && cursor + 1 === lo) {
                nativeEv.preventDefault();
                const nextSpans = deleteLogicalRange(curSpans, lo - 1, lo);
                isInternalDomSyncRef.current = true;
                latestSpansRef.current = nextSpans;
                onChangeSpans(nextSpans);
                renderSpansToEditorDom(el, nextSpans, redactedVaultRef.current, multiline);
                setDomLogicalSelection(el, lo - 1, lo - 1, multiline);
                lastSelectionRef.current = { start: lo - 1, end: lo - 1 };
                emitSelectionState(nextSpans);
                return;
              }
              cursor += len;
            }
          }
        } else if (inputType === 'deleteContentForward') {
          let cursor = 0;
          for (const sp of curSpans) {
            const len = isRedactedSpan(sp) ? 1 : Array.from(sp.text ?? '').length;
            if (isRedactedSpan(sp) && cursor === lo) {
              nativeEv.preventDefault();
              const nextSpans = deleteLogicalRange(curSpans, lo, lo + 1);
              isInternalDomSyncRef.current = true;
              latestSpansRef.current = nextSpans;
              onChangeSpans(nextSpans);
              renderSpansToEditorDom(el, nextSpans, redactedVaultRef.current, multiline);
              setDomLogicalSelection(el, lo, lo, multiline);
              lastSelectionRef.current = { start: lo, end: lo };
              emitSelectionState(nextSpans);
              return;
            }
            cursor += len;
          }
        }
      };

      el.addEventListener('beforeinput', onNativeBeforeInput);
      return () => el.removeEventListener('beforeinput', onNativeBeforeInput);
    }, [emitSelectionState, isEditing, multiline, onBackspaceAtStart, onChangeSpans]);

    if (!isEditing) {
      let runningChar = 0;
      const hasVisible = !isSpansCompletelyEmpty(spans);
      return (
        <div
          key="static-span-view"
          data-block-id={blockId}
          tabIndex={editable ? 0 : undefined}
          aria-label={!hasVisible && editable ? (emptyAriaLabel ?? ariaLabel) : undefined}
          onPointerDown={(e) => {
            if (!editable) return;
            const target = e.target as HTMLElement;
            if (target.closest('button, a, [data-selection-tooltip]')) return;
            tapTrackerRef.current = {
              pointerId: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              downAt: Date.now(),
              moved: false,
            };
          }}
          onPointerMove={(e) => {
            const tr = tapTrackerRef.current;
            if (!tr || tr.pointerId !== e.pointerId) return;
            if (Math.hypot(e.clientX - tr.x, e.clientY - tr.y) > 8) {
              tr.moved = true;
            }
          }}
          onPointerUp={(e) => {
            const tr = tapTrackerRef.current;
            tapTrackerRef.current = null;
            if (!editable || !tr || tr.pointerId !== e.pointerId || tr.moved) return;
            const elapsed = Date.now() - tr.downAt;
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
              if (elapsed > 320) {
                // User just finished a long-press text selection; keep selection open
                return;
              }
              sel.removeAllRanges();
            }
            onRequestStartEdit({ clientX: e.clientX, clientY: e.clientY });
          }}
          onPointerCancel={() => {
            tapTrackerRef.current = null;
          }}
          onKeyDown={(e) => {
            if (!editable) return;
            if (e.key === 'Enter' || e.key === 'F2') {
              e.preventDefault();
              onRequestStartEdit('end');
            }
          }}
          className={`min-w-0 cursor-text break-words ${multiline ? 'whitespace-pre-wrap' : ''} ${className}`}
        >
          {hasVisible ? (
            spans.map((sp, idx) => {
              const len = spanCharLength(sp);
              const start = runningChar;
              const end = runningChar + len;
              runningChar = end;
              return (
                <InlineSpanView
                  key={idx}
                  span={sp}
                  seed={seed + idx * 17}
                  canPeekRedacted={canPeekRedacted}
                  charStart={start}
                  charEnd={end}
                  onUnredact={
                    editable && sp.text
                      ? () => onChangeSpans(unredactSpanAtIndex(spans, idx))
                      : undefined
                  }
                  onRemoveRedacted={
                    editable
                      ? () => onChangeSpans(removeSpanAtIndex(spans, idx))
                      : undefined
                  }
                />
              );
            })
          ) : (
            <span className="select-none text-pencil-text/65">
              {placeholder || (editable ? '轻触输入内容…' : '暂无内容')}
            </span>
          )}
        </div>
      );
    }

    return (
      <div
        key="live-rich-editor"
        ref={editorRef}
        role="textbox"
        aria-multiline={multiline}
        aria-label={ariaLabel}
        data-block-id={blockId}
        data-rich-editing="true"
        data-placeholder={placeholder || '输入内容…'}
        contentEditable
        suppressContentEditableWarning
        onPointerDown={(e) => {
          const btn = (e.target as HTMLElement).closest<HTMLElement>(
            '[data-ts-redacted-action]',
          );
          if (!btn) return;
          e.preventDefault();
          e.stopPropagation();
          const el = editorRef.current;
          if (!el) return;
          const action = btn.getAttribute('data-ts-redacted-action');
          const targetKey = btn.getAttribute('data-ts-redacted-target') ?? '';
          const chipEl = el.querySelector<HTMLElement>(
            `[data-ts-redacted-key="${targetKey}"]`,
          );
          if (!chipEl) return;

          const chipStart = resolveDomBoundaryToLogicalOffset(
            el,
            chipEl.parentNode ?? el,
            Array.prototype.indexOf.call((chipEl.parentNode ?? el).childNodes, chipEl),
            multiline,
          );
          const curSpans = parseEditorDomToSpans(el, redactedVaultRef.current, multiline);

          let nextSpans: Span[];
          let nextCaret = chipStart;
          if (action === 'unredact') {
            const res = applyPatchToLogicalRange(curSpans, chipStart, chipStart + 1, {
              clearAll: true,
            });
            nextSpans = res.spans;
            nextCaret = res.nextEnd;
          } else {
            nextSpans = deleteLogicalRange(curSpans, chipStart, chipStart + 1);
            nextCaret = chipStart;
          }

          isInternalDomSyncRef.current = true;
          latestSpansRef.current = nextSpans;
          onChangeSpans(nextSpans);
          renderSpansToEditorDom(el, nextSpans, redactedVaultRef.current, multiline);
          el.focus({ preventScroll: true });
          setDomLogicalSelection(el, nextCaret, nextCaret, multiline);
          lastSelectionRef.current = { start: nextCaret, end: nextCaret };
          emitSelectionState(nextSpans);
        }}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          isComposingRef.current = false;
          lastCompositionEndAtRef.current = e.nativeEvent.timeStamp;
          syncFromDomInput();
        }}
        onInput={() => {
          if (isComposingRef.current) return;
          syncFromDomInput();
        }}
        onPaste={(e) => {
          e.preventDefault();
          const plain = e.clipboardData?.getData('text/plain') ?? '';
          if (!plain) return;
          const sanitized = multiline ? plain.replace(/\r\n/g, '\n') : plain.replace(/\r?\n/g, ' ');
          const el = editorRef.current;
          if (!el) return;

          // Splice plain text at logical selection so pasted spans never nest inside outer styled spans
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
            const range = sel.getRangeAt(0);
            const s = resolveDomBoundaryToLogicalOffset(
              el,
              range.startContainer,
              range.startOffset,
              multiline,
            );
            const end = resolveDomBoundaryToLogicalOffset(
              el,
              range.endContainer,
              range.endOffset,
              multiline,
            );
            const lo = Math.min(s, end);
            const hi = Math.max(s, end);
            const curSpans = parseEditorDomToSpans(el, redactedVaultRef.current, multiline);
            const activeMarks =
              pendingMarksRef.current ?? inspectMarksAtLogicalRange(curSpans, lo, lo);
            const remaining = deleteLogicalRange(curSpans, lo, hi);
            const { before, after } = splitSpansAtLogicalOffset(remaining, lo);
            const nextSpans = normalizeSpansCompact([
              ...before,
              applyMarksToText(sanitized, activeMarks),
              ...after,
            ]);
            const nextCaret = lo + Array.from(sanitized).length;
            pendingMarksRef.current = null;
            isInternalDomSyncRef.current = true;
            latestSpansRef.current = nextSpans;
            onChangeSpans(nextSpans);
            renderSpansToEditorDom(el, nextSpans, redactedVaultRef.current, multiline);
            setDomLogicalSelection(el, nextCaret, nextCaret, multiline);
            lastSelectionRef.current = { start: nextCaret, end: nextCaret };
            emitSelectionState(nextSpans);
            ensureCaretVisibleAboveKeyboard(el);
          }
        }}
        onKeyDown={(e) => {
          const nativeEv = e.nativeEvent;
          const imeActive =
            isComposingRef.current ||
            nativeEv.isComposing ||
            nativeEv.keyCode === 229 ||
            (lastCompositionEndAtRef.current !== null &&
              Math.abs(nativeEv.timeStamp - lastCompositionEndAtRef.current) < 50);

          if ((e.ctrlKey || e.metaKey) && !e.altKey && !imeActive) {
            const lower = e.key.toLowerCase();
            if (lower === 'b') {
              e.preventDefault();
              applyStylePatch({ toggleBold: true });
              return;
            }
            if (lower === 'i') {
              e.preventDefault();
              applyStylePatch({ toggleItalic: true });
              return;
            }
            if (lower === 'u') {
              e.preventDefault();
              applyStylePatch({ toggleUnderline: true });
              return;
            }
          }

          if (e.key === 'Escape') {
            e.preventDefault();
            editorRef.current?.blur();
            return;
          }

          if (e.key === 'Enter') {
            if (imeActive) return;

            if (!multiline) {
              e.preventDefault();
              const el = editorRef.current;
              if (!el) return;
              const curSpans = parseEditorDomToSpans(el, redactedVaultRef.current, false);
              if (isSpansCompletelyEmpty(curSpans)) {
                onEmptyEnter?.();
                return;
              }
              const sel = window.getSelection();
              let caret = totalLogicalLength(curSpans);
              if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
                const r = sel.getRangeAt(0);
                caret = resolveDomBoundaryToLogicalOffset(
                  el,
                  r.endContainer,
                  r.endOffset,
                  false,
                );
              }
              const { before, after } = splitSpansAtLogicalOffset(curSpans, caret);
              isInternalDomSyncRef.current = true;
              latestSpansRef.current = before;
              renderSpansToEditorDom(el, before, redactedVaultRef.current, false);
              onEnterSplit?.(before, after);
              return;
            }

            if (!e.shiftKey && multiline) {
              // Ensure deterministic '\n' insertion across Android WebViews without <div> soup
              e.preventDefault();
              const el = editorRef.current;
              if (!el) return;
              const sel = window.getSelection();
              if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
                const r = sel.getRangeAt(0);
                r.deleteContents();
                const nl = document.createTextNode('\n');
                r.insertNode(nl);
                const nextR = document.createRange();
                nextR.setStartAfter(nl);
                nextR.collapse(true);
                sel.removeAllRanges();
                sel.addRange(nextR);
                syncFromDomInput();
              }
              return;
            }
          }

          if (
            (e.key === 'Backspace' || e.key === 'Delete') &&
            !isComposingRef.current &&
            !nativeEv.isComposing
          ) {
            const el = editorRef.current;
            if (!el) return;

            // Strip synthetic zero-width typing anchor first so Backspace never requires two presses
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
              const anchorEl = sel.anchorNode?.parentElement;
              if (
                e.key === 'Backspace' &&
                sel.isCollapsed &&
                anchorEl?.getAttribute('data-ts-zws') === '1' &&
                (anchorEl.textContent ?? '') === '\u200B'
              ) {
                anchorEl.remove();
                pendingMarksRef.current = null;
              }

              const r = sel.getRangeAt(0);
              const s = resolveDomBoundaryToLogicalOffset(
                el,
                r.startContainer,
                r.startOffset,
                multiline,
              );
              const end = resolveDomBoundaryToLogicalOffset(
                el,
                r.endContainer,
                r.endOffset,
                multiline,
              );
              const lo = Math.min(s, end);
              const hi = Math.max(s, end);
              const curSpans = parseEditorDomToSpans(el, redactedVaultRef.current, multiline);

              if (hi > lo) {
                let cursor = 0;
                let hitsRedacted = false;
                for (const sp of curSpans) {
                  const len = isRedactedSpan(sp) ? 1 : Array.from(sp.text ?? '').length;
                  if (cursor + len > lo && cursor < hi && isRedactedSpan(sp)) {
                    hitsRedacted = true;
                    break;
                  }
                  cursor += len;
                }
                if (hitsRedacted) {
                  e.preventDefault();
                  const nextSpans = deleteLogicalRange(curSpans, lo, hi);
                  isInternalDomSyncRef.current = true;
                  latestSpansRef.current = nextSpans;
                  onChangeSpans(nextSpans);
                  renderSpansToEditorDom(el, nextSpans, redactedVaultRef.current, multiline);
                  setDomLogicalSelection(el, lo, lo, multiline);
                  lastSelectionRef.current = { start: lo, end: lo };
                  emitSelectionState(nextSpans);
                  return;
                }
              }

              if (sel.isCollapsed && e.key === 'Backspace') {
                if (lo === 0) {
                  if (!multiline && onBackspaceAtStart) {
                    e.preventDefault();
                    onBackspaceAtStart(curSpans);
                    return;
                  }
                  if (multiline && isSpansCompletelyEmpty(curSpans) && onBackspaceAtStart) {
                    e.preventDefault();
                    onBackspaceAtStart([]);
                    return;
                  }
                }

                // Atomic Backspace peel for `contentEditable="false"` redacted tape chip right before caret
                if (lo > 0) {
                  let cursor = 0;
                  for (const sp of curSpans) {
                    const len = isRedactedSpan(sp) ? 1 : Array.from(sp.text ?? '').length;
                    if (isRedactedSpan(sp) && cursor + 1 === lo) {
                      e.preventDefault();
                      const nextSpans = deleteLogicalRange(curSpans, lo - 1, lo);
                      isInternalDomSyncRef.current = true;
                      latestSpansRef.current = nextSpans;
                      onChangeSpans(nextSpans);
                      renderSpansToEditorDom(el, nextSpans, redactedVaultRef.current, multiline);
                      setDomLogicalSelection(el, lo - 1, lo - 1, multiline);
                      lastSelectionRef.current = { start: lo - 1, end: lo - 1 };
                      emitSelectionState(nextSpans);
                      return;
                    }
                    cursor += len;
                  }
                }
              } else if (sel.isCollapsed && e.key === 'Delete') {
                let cursor = 0;
                for (const sp of curSpans) {
                  const len = isRedactedSpan(sp) ? 1 : Array.from(sp.text ?? '').length;
                  if (isRedactedSpan(sp) && cursor === lo) {
                    e.preventDefault();
                    const nextSpans = deleteLogicalRange(curSpans, lo, lo + 1);
                    isInternalDomSyncRef.current = true;
                    latestSpansRef.current = nextSpans;
                    onChangeSpans(nextSpans);
                    renderSpansToEditorDom(el, nextSpans, redactedVaultRef.current, multiline);
                    setDomLogicalSelection(el, lo, lo, multiline);
                    lastSelectionRef.current = { start: lo, end: lo };
                    emitSelectionState(nextSpans);
                    return;
                  }
                  cursor += len;
                }
              }
            }
          }
        }}
        onBlur={(e) => {
          const nextFocused = e.relatedTarget as HTMLElement | null;
          if (nextFocused?.closest('[data-selection-tooltip="true"]')) {
            // Keep editing alive when clicking/focusing formatting toolbar controls (e.g. color input)
            return;
          }
          isComposingRef.current = false;
          pendingMarksRef.current = null;
          const el = editorRef.current;
          const finalSpans = el
            ? parseEditorDomToSpans(el, redactedVaultRef.current, multiline)
            : latestSpansRef.current;
          latestSpansRef.current = finalSpans;
          onExitEdit(finalSpans);
        }}
        className={`ts-rich-editor min-w-0 break-words rounded-2xs border-b border-dashed border-ink-you/65 pb-0.5 focus:outline-none ${
          multiline ? 'whitespace-pre-wrap' : ''
        } ${className}`}
      />
    );
  },
);
