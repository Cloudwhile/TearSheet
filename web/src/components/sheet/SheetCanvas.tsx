import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import type { Block, PaperStock, SheetKind, Span, StampMark, TearSheet } from '@/types/sheet';
import { pencilDividerPath } from '@/lib/ink/seededInk';
import {
  applyStylePatchToRange,
  inspectMarksInPlainRange,
  isSpansCompletelyEmpty,
  isSpansVisuallyEmpty,
  mergeSpanLists,
  totalLogicalLength,
  type SpanStylePatch,
} from '@/lib/ink/spanRangeStyler';
import { pickNativeImageForApp } from '@/lib/native/nativeBridge';
import {
  NATIVE_IME_HIDDEN_EVENT,
  registerBackHandler,
} from '@/lib/native/backNavigation';
import { sanitizeImageToWebP } from '@/lib/privacy/imageSanitizer';
import { SHEET_BG_PRESETS } from '@/lib/theme/workspaceTheme';
import {
  PolaroidFrame,
  RubberStamp,
  StickerDecoration,
} from '@/components/ink/PaperPrimitives';
import { Paper } from '@/components/ui/paper';
import { StickyNote, StickyNoteContent } from '@/components/ui/sticky-note';
import { ReceiptDivider } from '@/components/ui/receipt';
import { Progress } from '@/components/ui/progress';
import { Tally } from '@/components/ui/tally';
import { Mascot } from '@/components/ui/mascot';
import { Button } from '@/components/ui/button';
import { ConfirmDangerDialog } from '@/components/ui/ConfirmDangerDialog';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/ui/icon';
import {
  fetchRelayImageAsDataUrl,
  postRelayShareOp,
  resolveRelayAssetUrl,
} from '@/lib/relay/relayClient';
import { SwipeableTodoRow } from './SwipeableTodoRow';
import {
  RichBlockEditor,
  type CaretPlacementTarget,
  type RichBlockEditorHandle,
  type RichEditorSelectionInfo,
} from './RichBlockEditor';
import {
  SelectionStyleTooltip,
  type ActiveEditorToolbarSession,
  type ActiveTextSelection,
} from './SelectionStyleTooltip';
import {
  DeadlinePopover,
  dispatchExclusiveOverlay,
  EXCLUSIVE_OVERLAY_EVENT,
} from './DeadlinePopover';
import {
  StationaryTopClipStub,
  TopPerforationPullZone,
} from './TopClipTearEdge';

interface SheetCanvasProps {
  sheet: TearSheet;
  mode: 'owner' | 'collaborator';
  ownerPersona?: { clientId?: string; nickname: string; inkColor: string };
  collaboratorPersona?: { clientId?: string; nickname: string };
  allowGuestAppend?: boolean;
  tearingAnim?: boolean;
  tearResetKey?: number;
  showStockSwitcher?: boolean;
  allowConfidentialStock?: boolean;
  leadMinutes?: number;
  onChangeLeadMinutes?: (mins: number) => void;
  onUpdateSheet?: (updater: (prev: TearSheet) => TearSheet) => void;
  onRequestTearShare?: () => void;
  onCollaboratorToggleTodo?: (blockId: string, checked: boolean) => void;
  onCollaboratorStamp?: (
    blockId: string,
    label: string,
    color?: string,
    imageDataUrl?: string,
  ) => void;
  onCollaboratorRemoveStamp?: (blockId: string, stampId: string) => void;
  onCollaboratorAppendTodo?: (text: string) => void;
  onRequestAddPhoto?: () => void;
  onUndoableDelete?: (deletedBlock: Block) => void;
}

const STOCK_LABELS: Array<{ id: PaperStock; label: string; isSecret?: boolean }> = [
  { id: 'lined', label: '横线活页' },
  { id: 'receipt', label: '锯齿小票' },
  { id: 'grid', label: '抹茶方格' },
  { id: 'dot', label: '点阵卡片' },
  { id: 'confidential_kraft', label: '机密牛皮', isSecret: true },
];

export { STOCK_LABELS };

function setAndroidSuppressFloatingTextMenu(suppress: boolean): void {
  if (typeof window === 'undefined') return;
  const bridge = (
    window as unknown as {
      __tsSelectionBridge?: { setSuppressFloatingMenu?: (v: boolean) => void };
    }
  ).__tsSelectionBridge;
  try {
    bridge?.setSuppressFloatingMenu?.(suppress);
  } catch {
    // ignore
  }
}

/**
 * Resolves a DOM selection boundary inside a static `[data-block-id]` container into plain
 * character offset, gracefully handling both text-node boundaries and element-level boundaries
 * (such as Android "Select All" or double/triple-tap where `node` is `blockEl` or `<Annotate>`).
 */
function computeCharOffsetInBlock(
  blockEl: HTMLElement,
  node: Node,
  nodeOffset: number,
): number | null {
  if (!blockEl.contains(node)) return null;

  let el: HTMLElement | null =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;

  while (el && el !== blockEl && !el.hasAttribute('data-char-start')) {
    el = el.parentElement;
  }

  if (el && el.hasAttribute('data-char-start')) {
    const base = Number(el.getAttribute('data-char-start') ?? 0);
    const range = document.createRange();
    range.selectNodeContents(el);
    try {
      range.setEnd(node, nodeOffset);
    } catch {
      return base;
    }
    return base + Array.from(range.toString()).length;
  }

  // Fallback when boundary sits directly on `blockEl` or a wrapper outside `[data-char-start]`
  if (node.nodeType === Node.ELEMENT_NODE) {
    const containerEl = node as HTMLElement;
    const prefixRange = document.createRange();
    prefixRange.selectNodeContents(blockEl);
    try {
      prefixRange.setEnd(containerEl, Math.min(nodeOffset, containerEl.childNodes.length));
    } catch {
      return 0;
    }
    const spanNodes = Array.from(blockEl.querySelectorAll<HTMLElement>('[data-char-start]'));
    let maxEnd = 0;
    for (const spNode of spanNodes) {
      if (prefixRange.intersectsNode(spNode)) {
        const endAttr = Number(spNode.getAttribute('data-char-end') ?? 0);
        if (endAttr > maxEnd) maxEnd = endAttr;
      }
    }
    return maxEnd;
  }

  return null;
}

type ActiveEditTarget =
  | {
      kind: 'block';
      blockId: string;
      caret: CaretPlacementTarget;
    }
  | {
      kind: 'meta';
      field: 'title' | 'subtitle' | 'caption';
      label: string;
      blockId?: string;
    };

export function SheetCanvas({
  sheet,
  mode,
  ownerPersona,
  collaboratorPersona,
  allowGuestAppend = false,
  tearingAnim = false,
  showStockSwitcher = true,
  allowConfidentialStock = true,
  leadMinutes,
  onChangeLeadMinutes,
  onUpdateSheet,
  onRequestTearShare,
  onCollaboratorToggleTodo,
  onCollaboratorStamp,
  onCollaboratorRemoveStamp,
  onCollaboratorAppendTodo,
  onRequestAddPhoto,
  onUndoableDelete,
}: SheetCanvasProps) {
  const listHeadingId = useId();
  const sheetRootRef = useRef<HTMLDivElement | null>(null);
  const sheetAnimWrapRef = useRef<HTMLDivElement | null>(null);
  const listContainerRef = useRef<HTMLUListElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
  const blockEditorHandlesRef = useRef<Map<string, RichBlockEditorHandle>>(new Map());
  const blankZoneTapRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    wasEditingOnDown: boolean;
    moved: boolean;
  } | null>(null);

  const [newEntryText, setNewEntryText] = useState('');
  const [liveStatus, setLiveStatus] = useState('');
  const [activeEdit, setActiveEdit] = useState<ActiveEditTarget | null>(null);
  const activeEditRef = useRef<ActiveEditTarget | null>(null);
  activeEditRef.current = activeEdit;
  const [editorSelInfo, setEditorSelInfo] = useState<RichEditorSelectionInfo | null>(null);
  const [activeSelection, setActiveSelection] = useState<ActiveTextSelection | null>(null);
  const [pendingDeleteBlock, setPendingDeleteBlock] = useState<{
    block: Block;
    title: string;
    description: string;
    preview: string;
  } | null>(null);

  const registerEditorHandle = useCallback(
    (blockId: string, handle: RichBlockEditorHandle | null) => {
      if (handle) {
        blockEditorHandlesRef.current.set(blockId, handle);
      } else {
        blockEditorHandlesRef.current.delete(blockId);
      }
    },
    [],
  );

  const finishActiveEdit = useCallback(() => {
    const cur = activeEditRef.current;
    if (cur?.kind === 'block') {
      const handle = blockEditorHandlesRef.current.get(cur.blockId);
      if (handle) {
        handle.blurEditor();
      }
    }
    if (typeof document !== 'undefined') {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && sheetRootRef.current?.contains(activeEl)) {
        activeEl.blur();
      }
    }
    setActiveEdit(null);
    setEditorSelInfo(null);
    window.getSelection()?.removeAllRanges();
  }, []);

  // Reset transient editing state when switching between different sheets
  useEffect(() => {
    setActiveEdit(null);
    setEditorSelInfo(null);
    setActiveSelection(null);
  }, [sheet.id]);

  // Coordinate Android native floating [Paste / Select All / Copy] ActionMode:
  // Always ALLOW native floating menu while actively editing any field or rich block!
  useEffect(() => {
    if (activeEdit) {
      setAndroidSuppressFloatingTextMenu(false);
      setActiveSelection((prev) => (prev === null ? prev : null));
    }
  }, [activeEdit]);

  const requestDeleteBlock = useCallback((targetBlock: Block) => {
    const plain = (targetBlock.spans ?? [])
      .map((sp) => (sp.kind === 'redacted' || sp.masked ? '[隐私胶带]' : sp.text ?? ''))
      .join('')
      .trim();
    if (targetBlock.type === 'polaroid') {
      setPendingDeleteBlock({
        block: targetBlock,
        title: '确认删除这张插图？',
        description: '删除后该插图将从当前便签中移除。',
        preview: targetBlock.image?.caption?.trim() || '便签插图',
      });
      return;
    }
    if (targetBlock.type === 'todo') {
      setPendingDeleteBlock({
        block: targetBlock,
        title: '确认删除这条待办？',
        description: '删除后该待办事项及已盖印章将从当前便签移除。',
        preview: plain || '未命名待办',
      });
      return;
    }
    setPendingDeleteBlock({
      block: targetBlock,
      title: '确认删除这段内容？',
      description: '删除后该段落将从当前便签中移除。',
      preview: plain || '便签段落',
    });
  }, []);

  useEffect(() => {
    if (activeSelection || activeEdit) {
      dispatchExclusiveOverlay('selection-style-tooltip');
    }
  }, [activeEdit, activeSelection]);

  useEffect(() => {
    const onExclusive = (ev: Event) => {
      const custom = ev as CustomEvent<{ sourceId?: string }>;
      if (custom.detail?.sourceId && custom.detail.sourceId !== 'selection-style-tooltip') {
        setActiveSelection((prev) => (prev === null ? prev : null));
      }
    };
    window.addEventListener(EXCLUSIVE_OVERLAY_EVENT, onExclusive);
    return () => window.removeEventListener(EXCLUSIVE_OVERLAY_EVENT, onExclusive);
  }, []);

  interface DragReorderSession {
    blockId: string;
    fromIdx: number;
    toIdx: number;
    startY: number;
    deltaY: number;
    midpoints: number[];
    draggedHeight: number;
    hasMoved: boolean;
  }

  const [dragState, setDragState] = useState<DragReorderSession | null>(null);
  const dragStateRef = useRef<DragReorderSession | null>(null);
  const isDragActive = Boolean(dragState);

  const editable = mode === 'owner';
  const canPeekRedacted = mode === 'owner';
  const sheetKind: SheetKind = sheet.sheetKind ?? 'checklist';
  const isMemoMode = sheetKind === 'memo';
  const isAlreadyTorn = mode === 'collaborator' || Boolean(sheet.tornAt || sheet.shareMeta);
  const isTornFromTop = tearingAnim || isAlreadyTorn;
  const ownerNick = ownerPersona?.nickname?.trim() || '我';
  const ownerInk = ownerPersona?.inkColor || '#3b7a4b';

  const todoBlocks = sheet.blocks.filter((b) => b.type === 'todo');
  const doneCount = todoBlocks.filter((b) => b.checked).length;
  const allDone = !isMemoMode && todoBlocks.length > 0 && doneCount === todoBlocks.length;

  const inspectDomSelection = useCallback(() => {
    if (!editable || activeEditRef.current) return;
    const root = sheetRootRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0 || sel.isCollapsed) {
      return;
    }

    const range = sel.getRangeAt(0);
    const text = sel.toString();
    if (!text.trim()) return;

    const startAnchor =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    const blockEl = startAnchor?.closest<HTMLElement>('[data-block-id]');
    if (!blockEl || !root.contains(blockEl)) return;
    if (blockEl.getAttribute('data-rich-editing') === 'true') return;

    const blockId = blockEl.getAttribute('data-block-id');
    if (!blockId) return;

    const startOff = computeCharOffsetInBlock(
      blockEl,
      range.startContainer,
      range.startOffset,
    );
    const endOff = computeCharOffsetInBlock(
      blockEl,
      range.endContainer,
      range.endOffset,
    );
    if (startOff === null || endOff === null || startOff === endOff) return;

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const lo = Math.min(startOff, endOff);
    const hi = Math.max(startOff, endOff);
    const targetBlock = sheet.blocks.find((b) => b.id === blockId);
    const marks = targetBlock?.spans
      ? inspectMarksInPlainRange(targetBlock.spans, lo, hi)
      : {};

    setActiveSelection({
      blockId,
      startOffset: lo,
      endOffset: hi,
      selectedText: text,
      activeMarks: marks,
      anchorRect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        bottom: rect.bottom,
      },
    });
  }, [editable, sheet.blocks]);

  useEffect(() => {
    if (!editable) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onSelChange = () => {
      if (activeEditRef.current) return;
      const curDrag = dragStateRef.current;
      if (curDrag) {
        if (curDrag.hasMoved) {
          window.getSelection()?.removeAllRanges();
          return;
        }
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      const inEditable =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        Boolean(activeEl?.isContentEditable);
      if (inEditable) return;

      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        inspectDomSelection();
      }, 65);
    };

    const onGlobalPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-selection-tooltip]')) {
        return;
      }

      const curEdit = activeEditRef.current;
      if (curEdit) {
        setAndroidSuppressFloatingTextMenu(false);
        const insideActiveRich =
          curEdit.kind === 'block' &&
          Boolean(target.closest(`[data-block-id="${curEdit.blockId}"]`));
        const insideAnyInput = Boolean(
          target.closest('input, textarea, [contenteditable="true"]'),
        );
        if (!insideActiveRich && !insideAnyInput) {
          // Clicking outside active editor/inputs cleanly saves & dismisses keyboard
          const switchingToAnotherBlock = Boolean(target.closest('[data-block-id]'));
          if (!switchingToAnotherBlock) {
            finishActiveEdit();
          }
        }
        return;
      }

      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        Boolean(target.closest('input, textarea, [contenteditable="true"]'));
      if (inInput) {
        setAndroidSuppressFloatingTextMenu(false);
        setActiveSelection((prev) => (prev === null ? prev : null));
        return;
      }
      if (target.closest('[data-block-id]')) {
        setAndroidSuppressFloatingTextMenu(true);
        return;
      }
      setAndroidSuppressFloatingTextMenu(false);
      setActiveSelection((prev) => (prev === null ? prev : null));
    };

    document.addEventListener('selectionchange', onSelChange);
    document.addEventListener('pointerdown', onGlobalPointerDown, true);
    return () => {
      if (timer) clearTimeout(timer);
      setAndroidSuppressFloatingTextMenu(false);
      document.removeEventListener('selectionchange', onSelChange);
      document.removeEventListener('pointerdown', onGlobalPointerDown, true);
    };
  }, [editable, finishActiveEdit, inspectDomSelection]);

  const handleApplySelectionPatch = (patch: SpanStylePatch, closeAfter = false) => {
    if (!onUpdateSheet) return;

    // 1. Active inline WYSIWYG editor session
    if (activeEdit?.kind === 'block') {
      const handle = blockEditorHandlesRef.current.get(activeEdit.blockId);
      handle?.applyStylePatch(patch, closeAfter);
      return;
    }

    // 2. Static reading selection session
    if (!activeSelection) return;
    const { blockId, startOffset, endOffset } = activeSelection;
    let nextMarks = activeSelection.activeMarks ?? {};
    onUpdateSheet((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: prev.blocks.map((b) => {
        if (b.id !== blockId || !b.spans) return b;
        const nextSpans = applyStylePatchToRange(b.spans, startOffset, endOffset, patch);
        nextMarks = inspectMarksInPlainRange(nextSpans, startOffset, endOffset);
        return {
          ...b,
          spans: nextSpans,
        };
      }),
    }));

    if (closeAfter || patch.makeRedacted) {
      window.getSelection()?.removeAllRanges();
      setActiveSelection(null);
    } else {
      setActiveSelection((prev) =>
        prev ? { ...prev, activeMarks: nextMarks } : null,
      );
    }
  };

  const updateBlockSpansLive = useCallback(
    (blockId: string, nextSpans: Span[]) => {
      onUpdateSheet?.((prev) => ({
        ...prev,
        updatedAt: Date.now(),
        blocks: prev.blocks.map((b) =>
          b.id === blockId
            ? {
                ...b,
                spans: nextSpans,
              }
            : b,
        ),
      }));
    },
    [onUpdateSheet],
  );

  const finalizeBlockEdit = useCallback(
    (block: Block, finalSpans: Span[]) => {
      setActiveEdit((prev) =>
        prev?.kind === 'block' && prev.blockId === block.id ? null : prev,
      );
      setEditorSelInfo((prev) => (prev?.blockId === block.id ? null : prev));

      onUpdateSheet?.((prev) => {
        const visuallyEmpty = isSpansVisuallyEmpty(finalSpans);
        if (block.type === 'callout') {
          return {
            ...prev,
            updatedAt: Date.now(),
            blocks: prev.blocks.map((b) =>
              b.id === block.id ? { ...b, spans: visuallyEmpty ? [] : finalSpans } : b,
            ),
          };
        }
        if (block.type === 'note') {
          if (visuallyEmpty) {
            return {
              ...prev,
              updatedAt: Date.now(),
              blocks: prev.blocks.filter((b) => b.id !== block.id),
            };
          }
          return {
            ...prev,
            updatedAt: Date.now(),
            blocks: prev.blocks.map((b) =>
              b.id === block.id ? { ...b, spans: finalSpans } : b,
            ),
          };
        }
        if (block.type === 'todo') {
          const currentTarget = prev.blocks.find((b) => b.id === block.id);
          const hasAttachments = Boolean(
            currentTarget?.dueAt || (currentTarget?.stamps && currentTarget.stamps.length > 0),
          );
          if (visuallyEmpty && !hasAttachments) {
            return {
              ...prev,
              updatedAt: Date.now(),
              blocks: prev.blocks.filter((b) => b.id !== block.id),
            };
          }
          return {
            ...prev,
            updatedAt: Date.now(),
            blocks: prev.blocks.map((b) =>
              b.id === block.id
                ? {
                    ...b,
                    spans: visuallyEmpty ? [{ kind: 'text', text: '' }] : finalSpans,
                  }
                : b,
            ),
          };
        }
        return prev;
      });
    },
    [onUpdateSheet],
  );

  const handleTodoEnterSplit = useCallback(
    (blockId: string, beforeSpans: Span[], afterSpans: Span[]) => {
      const newBlockId = `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      onUpdateSheet?.((prev) => {
        const idx = prev.blocks.findIndex((b) => b.id === blockId);
        if (idx === -1) return prev;
        const nextBlocks = [...prev.blocks];
        nextBlocks[idx] = {
          ...nextBlocks[idx],
          spans: beforeSpans.length > 0 ? beforeSpans : [{ kind: 'text', text: '' }],
        };
        nextBlocks.splice(idx + 1, 0, {
          id: newBlockId,
          type: 'todo',
          checked: false,
          spans: afterSpans,
          stamps: [],
        });
        return {
          ...prev,
          updatedAt: Date.now(),
          blocks: nextBlocks,
        };
      });
      setActiveEdit({ kind: 'block', blockId: newBlockId, caret: 'start' });
    },
    [onUpdateSheet],
  );

  const handleTodoEmptyEnter = useCallback(
    (blockId: string) => {
      setActiveEdit(null);
      setEditorSelInfo(null);
      onUpdateSheet?.((prev) => {
        const target = prev.blocks.find((b) => b.id === blockId);
        if (!target) return prev;
        const hasAttachments = Boolean(
          target.dueAt || (target.stamps && target.stamps.length > 0),
        );
        if (hasAttachments) return prev;
        return {
          ...prev,
          updatedAt: Date.now(),
          blocks: prev.blocks.filter((b) => b.id !== blockId),
        };
      });
    },
    [onUpdateSheet],
  );

  const handleBlockBackspaceAtStart = useCallback(
    (blockId: string, currentSpans: Span[]) => {
      let nextFocus: ActiveEditTarget | null = null;
      onUpdateSheet?.((prev) => {
        const idx = prev.blocks.findIndex((b) => b.id === blockId);
        if (idx === -1) return prev;
        const curBlock = prev.blocks[idx];

        if (curBlock.type === 'todo') {
          // Find immediately preceding todo block to merge into
          if (idx > 0 && prev.blocks[idx - 1].type === 'todo') {
            const prevTodo = prev.blocks[idx - 1];
            const joinOffset = totalLogicalLength(prevTodo.spans);
            const mergedSpans = mergeSpanLists(prevTodo.spans, currentSpans);
            const mergedStamps = [
              ...(prevTodo.stamps ?? []),
              ...(curBlock.stamps ?? []),
            ];
            const nextBlocks = [...prev.blocks];
            nextBlocks[idx - 1] = {
              ...prevTodo,
              spans: mergedSpans,
              stamps: mergedStamps,
              dueAt: prevTodo.dueAt ?? curBlock.dueAt,
            };
            nextBlocks.splice(idx, 1);
            nextFocus = { kind: 'block', blockId: prevTodo.id, caret: joinOffset };
            return {
              ...prev,
              updatedAt: Date.now(),
              blocks: nextBlocks,
            };
          }
          if (isSpansCompletelyEmpty(currentSpans)) {
            const nextBlocks = prev.blocks.filter((b) => b.id !== blockId);
            nextFocus = null;
            return {
              ...prev,
              updatedAt: Date.now(),
              blocks: nextBlocks,
            };
          }
          return prev;
        }

        if (curBlock.type === 'note' && isSpansCompletelyEmpty(currentSpans)) {
          const prevNote =
            idx > 0 && prev.blocks[idx - 1].type === 'note' ? prev.blocks[idx - 1] : null;
          nextFocus = prevNote
            ? { kind: 'block', blockId: prevNote.id, caret: 'end' }
            : null;
          return {
            ...prev,
            updatedAt: Date.now(),
            blocks: prev.blocks.filter((b) => b.id !== blockId),
          };
        }

        return prev;
      });

      setActiveEdit(nextFocus);
      if (!nextFocus) {
        setEditorSelInfo(null);
      }
    },
    [onUpdateSheet],
  );

  const appendInteractiveBlockAndFocus = useCallback(() => {
    if (!editable || !onUpdateSheet) return;
    // Reuse trailing empty block if one already exists at the tail
    const tail = sheet.blocks[sheet.blocks.length - 1];
    if (
      tail &&
      ((isMemoMode && tail.type === 'note') || (!isMemoMode && tail.type === 'todo')) &&
      isSpansVisuallyEmpty(tail.spans)
    ) {
      setActiveEdit({ kind: 'block', blockId: tail.id, caret: 'start' });
      return;
    }

    const newBlockId = `${isMemoMode ? 'n' : 'b'}_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 5)}`;
    onUpdateSheet((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: [
        ...prev.blocks,
        isMemoMode
          ? {
              id: newBlockId,
              type: 'note',
              spans: [],
            }
          : {
              id: newBlockId,
              type: 'todo',
              checked: false,
              spans: [],
              stamps: [],
            },
      ],
    }));
    setActiveEdit({ kind: 'block', blockId: newBlockId, caret: 'start' });
  }, [editable, isMemoMode, onUpdateSheet, sheet.blocks]);

  const handleStartDragReorder = useCallback(
    (blockId: string, _pointerType: string, clientY: number) => {
      const fromIdx = sheet.blocks.findIndex((b) => b.id === blockId);
      if (fromIdx === -1) return;
      const ul = listContainerRef.current;
      const childEls = ul ? (Array.from(ul.children) as HTMLElement[]) : [];
      const rects = childEls.map((el) => el.getBoundingClientRect());
      const midpoints = rects.map((r) => r.top + r.height / 2);
      const draggedHeight = Math.round((rects[fromIdx]?.height ?? 52) + 6);

      window.getSelection()?.removeAllRanges();
      setActiveSelection(null);
      setActiveEdit(null);
      setEditorSelInfo(null);

      const session: DragReorderSession = {
        blockId,
        fromIdx,
        toIdx: fromIdx,
        startY: clientY,
        deltaY: 0,
        midpoints,
        draggedHeight,
        hasMoved: false,
      };
      dragStateRef.current = session;
      setDragState(session);
    },
    [sheet.blocks],
  );

  useEffect(() => {
    if (!isDragActive) return;

    let rafId: number | null = null;
    let pendingY: number | null = null;

    const flushClientY = (clientY: number) => {
      const cur = dragStateRef.current;
      if (!cur) return;
      const dy = clientY - cur.startY;
      const movedNow = cur.hasMoved || Math.abs(dy) > 5;
      if (movedNow && !cur.hasMoved) {
        window.getSelection()?.removeAllRanges();
      }

      const rowEl = listContainerRef.current?.querySelector<HTMLElement>(
        `[data-todo-row-id="${cur.blockId}"]`,
      );
      if (rowEl) {
        rowEl.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0) scale(1.02) rotate(-0.4deg)`;
      }

      let nextToIdx = cur.fromIdx;
      const mids = cur.midpoints;
      if (mids.length > 0) {
        if (dy > 0) {
          for (let i = cur.fromIdx + 1; i < mids.length; i++) {
            if (clientY > mids[i]) {
              nextToIdx = i;
            }
          }
        } else if (dy < 0) {
          for (let i = cur.fromIdx - 1; i >= 0; i--) {
            if (clientY < mids[i]) {
              nextToIdx = i;
            }
          }
        }
      }
      const slotChanged = nextToIdx !== cur.toIdx || movedNow !== cur.hasMoved;
      const next: DragReorderSession = {
        ...cur,
        deltaY: dy,
        toIdx: nextToIdx,
        hasMoved: movedNow,
      };
      dragStateRef.current = next;
      if (slotChanged) {
        setDragState(next);
      }
    };

    const moveToClientY = (clientY: number) => {
      pendingY = clientY;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (pendingY !== null) {
          flushClientY(pendingY);
        }
      });
    };

    const commitAndEnd = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
        if (pendingY !== null) {
          flushClientY(pendingY);
        }
      }
      const cur = dragStateRef.current;
      if (!cur) return;
      const rowEl = listContainerRef.current?.querySelector<HTMLElement>(
        `[data-todo-row-id="${cur.blockId}"]`,
      );
      if (rowEl) {
        rowEl.style.transform = '';
      }
      dragStateRef.current = null;
      setDragState(null);
      if (cur.fromIdx !== cur.toIdx && onUpdateSheet) {
        onUpdateSheet((prev) => {
          const nextBlocks = [...prev.blocks];
          if (cur.fromIdx < 0 || cur.fromIdx >= nextBlocks.length) return prev;
          const [moved] = nextBlocks.splice(cur.fromIdx, 1);
          if (moved) {
            const clampedTo = Math.max(0, Math.min(nextBlocks.length, cur.toIdx));
            nextBlocks.splice(clampedTo, 0, moved);
          }
          return {
            ...prev,
            updatedAt: Date.now(),
            blocks: nextBlocks,
          };
        });
        setLiveStatus(`已调整至第 ${cur.toIdx + 1} 行`);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!dragStateRef.current) return;
      if (e.cancelable) {
        e.preventDefault();
      }
      const touch = e.touches[0];
      if (touch) {
        moveToClientY(touch.clientY);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        commitAndEnd();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragStateRef.current || e.pointerType === 'touch') return;
      e.preventDefault();
      moveToClientY(e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      commitAndEnd();
    };

    const onContextMenu = (e: Event) => {
      if (dragStateRef.current?.hasMoved) {
        e.preventDefault();
      }
    };

    window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    window.addEventListener('touchend', onTouchEnd, { capture: true });
    window.addEventListener('touchcancel', commitAndEnd, { capture: true });
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('contextmenu', onContextMenu, true);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('touchmove', onTouchMove, true);
      window.removeEventListener('touchend', onTouchEnd, true);
      window.removeEventListener('touchcancel', commitAndEnd, true);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('contextmenu', onContextMenu, true);
    };
  }, [isDragActive, onUpdateSheet]);

  const handleToggleSheetKind = (nextKind: SheetKind) => {
    if (!editable || !onUpdateSheet || nextKind === sheetKind) return;
    finishActiveEdit();
    onUpdateSheet((prev) => {
      const convertedBlocks: Block[] = prev.blocks.map((b) => {
        if (nextKind === 'memo' && b.type === 'todo') {
          return { ...b, type: 'note', checked: undefined, checkedBy: undefined };
        }
        if (nextKind === 'checklist' && b.type === 'note') {
          return { ...b, type: 'todo', checked: false };
        }
        return b;
      });
      return {
        ...prev,
        sheetKind: nextKind,
        headerStamp:
          nextKind === 'memo' && prev.headerStamp?.label === '待办'
            ? { label: '通知', tone: 'blue' }
            : prev.headerStamp,
        updatedAt: Date.now(),
        blocks: convertedBlocks,
      };
    });
  };

  const handleToggleTodo = (block: Block, nextChecked: boolean) => {
    if (mode === 'collaborator') {
      onCollaboratorToggleTodo?.(block.id, nextChecked);
      return;
    }
    onUpdateSheet?.((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: prev.blocks.map((b) =>
        b.id === block.id
          ? {
              ...b,
              checked: nextChecked,
              checkedBy: nextChecked
                ? { nickname: ownerNick, inkColor: ownerInk, at: Date.now() }
                : null,
            }
          : b,
      ),
    }));
    if (sheet.shareMeta?.shortId && sheet.stock !== 'confidential_kraft') {
      void postRelayShareOp(
        sheet.shareMeta.shortId,
        {
          type: 'toggle_todo',
          blockId: block.id,
          checked: nextChecked,
          actor: { nickname: ownerNick, inkColor: ownerInk },
        },
        { ownerToken: sheet.shareMeta.ownerToken },
      ).catch(() => {});
    }
  };

  const handleStampBlock = (
    blockId: string,
    label: string,
    color = '#c2412d',
    imageDataUrl?: string,
  ) => {
    if (mode === 'collaborator') {
      onCollaboratorStamp?.(blockId, label, color, imageDataUrl);
      return;
    }
    const newStamp: StampMark = {
      id: `stm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      label,
      by: ownerNick,
      byClientId: ownerPersona?.clientId,
      inkColor: color,
      imageDataUrl,
      seedOffset: (Date.now() % 89) + 1,
      at: Date.now(),
    };
    onUpdateSheet?.((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: prev.blocks.map((b) =>
        b.id === blockId
          ? {
              ...b,
              stamps: [...(b.stamps ?? []), newStamp],
            }
          : b,
      ),
    }));
    if (sheet.shareMeta?.shortId && sheet.stock !== 'confidential_kraft') {
      void postRelayShareOp(
        sheet.shareMeta.shortId,
        {
          type: 'add_stamp',
          blockId,
          stamp: newStamp,
          actor: {
            clientId: ownerPersona?.clientId,
            nickname: ownerNick,
            inkColor: ownerInk,
          },
        },
        { ownerToken: sheet.shareMeta.ownerToken },
      ).catch(() => {});
    }
  };

  const handleRemoveStampBlock = (blockId: string, stampId: string) => {
    if (mode === 'collaborator') {
      onCollaboratorRemoveStamp?.(blockId, stampId);
      return;
    }
    setLiveStatus('已撤回印章');
    onUpdateSheet?.((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: prev.blocks.map((b) =>
        b.id === blockId
          ? {
              ...b,
              stamps: (b.stamps ?? []).filter((s) => s.id !== stampId),
            }
          : b,
      ),
    }));
    if (sheet.shareMeta?.shortId && sheet.stock !== 'confidential_kraft') {
      void postRelayShareOp(
        sheet.shareMeta.shortId,
        {
          type: 'remove_stamp',
          blockId,
          stampId,
          actor: {
            clientId: ownerPersona?.clientId,
            nickname: ownerNick,
            inkColor: ownerInk,
          },
        },
        { ownerToken: sheet.shareMeta.ownerToken },
      ).catch(() => {});
    }
  };

  const canRemoveStampForRow = useCallback(
    (st: StampMark): boolean => {
      if (editable) return true;
      const cId = collaboratorPersona?.clientId?.trim();
      const cNick = collaboratorPersona?.nickname?.trim();
      if (cId && st.byClientId && st.byClientId === cId) return true;
      if (!st.byClientId && cNick && st.by === cNick) return true;
      return false;
    },
    [collaboratorPersona?.clientId, collaboratorPersona?.nickname, editable],
  );

  const submitCollaboratorAppend = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = newEntryText.trim();
    if (!txt) return;
    setNewEntryText('');
    onCollaboratorAppendTodo?.(txt);
  };

  const appendCalloutBlock = () => {
    const newCalloutId = `cal_${Date.now().toString(36)}`;
    onUpdateSheet?.((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: [
        ...prev.blocks,
        {
          id: newCalloutId,
          type: 'callout',
          calloutTone: 'yellow',
          spans: [],
        },
      ],
    }));
    setActiveEdit({ kind: 'block', blockId: newCalloutId, caret: 'start' });
  };

  const topRightSticker = sheet.stickers?.find((s) => s.anchor === 'top-right');
  const bottomRightSticker = sheet.stickers?.find((s) => s.anchor === 'bottom-right');

  const editorToolbarSession: ActiveEditorToolbarSession | null = activeEdit
    ? activeEdit.kind === 'meta'
      ? {
          kind: 'plain-meta',
          label: activeEdit.label,
          hasSelection: false,
          activeMarks: {},
        }
      : {
          kind: 'rich-block',
          label: '正文与样式',
          hasSelection: Boolean(editorSelInfo && !editorSelInfo.isCollapsed),
          selectedText: editorSelInfo?.selectedText ?? '',
          activeMarks: editorSelInfo?.activeMarks ?? {},
        }
    : null;

  const sheetInnerBody = (
    <>
      {!isTornFromTop && (
        <TopPerforationPullZone
          enabled={editable && !activeEdit && sheet.stock !== 'confidential_kraft'}
          pullTargetRef={sheetAnimWrapRef}
          onTearFromTop={onRequestTearShare}
        />
      )}

      {sheet.stock === 'confidential_kraft' && (
        <Paper
          stock="sticky-orange"
          rules="none"
          shadow="sticky"
          tilt={-0.25}
          seed={`kraft-lock:${sheet.seed}`}
          className="mb-3.5 inline-flex items-center gap-2 px-3 py-1.5 font-hand text-xs font-bold text-ink"
        >
          <Icon name="lock" size={14} className="shrink-0 text-red" />
          <span>机密牛皮纸 · 仅保存在本机</span>
        </Paper>
      )}

      <header className="relative pb-2">
        <div className="min-w-0">
          {editable ? (
            <textarea
              rows={1}
              value={sheet.title}
              onFocus={() =>
                setActiveEdit({
                  kind: 'meta',
                  field: 'title',
                  label: isMemoMode ? '备忘录标题' : '便签标题',
                })
              }
              onBlur={() =>
                setActiveEdit((prev) =>
                  prev?.kind === 'meta' && prev.field === 'title' ? null : prev,
                )
              }
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.nativeEvent.isComposing &&
                  e.nativeEvent.keyCode !== 229
                ) {
                  e.preventDefault();
                  subtitleInputRef.current?.focus();
                }
              }}
              onChange={(e) =>
                onUpdateSheet?.((prev) => ({
                  ...prev,
                  title: e.target.value.replace(/\r?\n/g, ''),
                  updatedAt: Date.now(),
                }))
              }
              placeholder={isMemoMode ? '输入备忘录标题…' : '输入便签标题…'}
              aria-label="活页标题"
              className="block w-full resize-none overflow-hidden field-sizing-content bg-transparent font-script text-[1.65rem] leading-8 font-bold text-ink placeholder:text-pencil-text/65 focus:outline-none sm:text-[1.95rem]"
            />
          ) : (
            <h2
              id={listHeadingId}
              tabIndex={-1}
              className="font-script text-[1.65rem] leading-8 font-bold break-words text-ink sm:text-[1.95rem]"
            >
              {sheet.title.trim() || (isMemoMode ? '无标题备忘录' : '无标题便签')}
            </h2>
          )}

          {editable ? (
            <input
              ref={subtitleInputRef}
              type="text"
              value={sheet.subtitle ?? ''}
              onFocus={() =>
                setActiveEdit({
                  kind: 'meta',
                  field: 'subtitle',
                  label: '副标题备注',
                })
              }
              onBlur={() =>
                setActiveEdit((prev) =>
                  prev?.kind === 'meta' && prev.field === 'subtitle' ? null : prev,
                )
              }
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.nativeEvent.isComposing &&
                  e.nativeEvent.keyCode !== 229
                ) {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              onChange={(e) =>
                onUpdateSheet?.((prev) => ({
                  ...prev,
                  subtitle: e.target.value,
                  updatedAt: Date.now(),
                }))
              }
              placeholder="添加时间、地点或简短备注…"
              aria-label="活页副标题"
              className="mt-1 w-full bg-transparent font-hand text-[14.5px] text-ink-soft placeholder:text-pencil-text focus:outline-none"
            />
          ) : (
            sheet.subtitle && (
              <p className="mt-1 font-hand text-[14.5px] text-ink-soft">{sheet.subtitle}</p>
            )
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <DeadlinePopover
              dueAt={sheet.dueAt}
              onChangeDueAt={(nextDue) =>
                onUpdateSheet?.((prev) => ({
                  ...prev,
                  dueAt: nextDue,
                  updatedAt: Date.now(),
                }))
              }
              leadMinutes={leadMinutes}
              onChangeLeadMinutes={onChangeLeadMinutes}
              disabled={!editable}
              labelPrefix="整页截止"
            />

            {!isMemoMode && todoBlocks.length > 0 && (
              <div className="flex items-center gap-2">
                <Progress
                  value={doneCount}
                  max={todoBlocks.length}
                  size="sm"
                  tone="green"
                  seed={`prog:${sheet.seed}`}
                  aria-label={`清单完成进度 ${doneCount}/${todoBlocks.length}`}
                  className="w-20 sm:w-28"
                />
                <span className="ll-num inline-flex items-center gap-1 font-hand text-xs text-ink-soft">
                  <span>
                    {doneCount}/{todoBlocks.length}
                  </span>
                  {doneCount > 0 && (
                    <Tally
                      count={doneCount}
                      size="sm"
                      tone="green"
                      seed={`tally:${sheet.seed}`}
                      label={`已完成 ${doneCount} 项`}
                    />
                  )}
                </span>
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {sheet.headerStamp && (
              <RubberStamp
                label={sheet.headerStamp.label}
                tone={sheet.headerStamp.tone}
                seed={sheet.seed}
                compact
              />
            )}
            {topRightSticker && (
              <StickerDecoration
                name={topRightSticker.name}
                seed={sheet.seed}
                size={42}
              />
            )}
          </div>
        </div>

        {sheet.stock === 'receipt' && <ReceiptDivider className="mt-3" />}
      </header>

      <ul
        ref={listContainerRef}
        role="list"
        aria-labelledby={editable ? undefined : listHeadingId}
        aria-label={editable ? sheet.title.trim() || '便签内容列表' : undefined}
        className="SwipeableList mt-2 space-y-1.5"
      >
        {sheet.blocks.length === 0 && !editable && (
          <li className="py-4 font-hand text-sm text-pencil-text">暂无内容</li>
        )}
        {sheet.blocks.map((block, index) => {
          const blockSeed = sheet.seed + index * 31;
          const isBeingDragged = dragState?.blockId === block.id;
          const showDropAbove =
            Boolean(dragState) &&
            dragState!.fromIdx !== index &&
            dragState!.toIdx === index &&
            dragState!.toIdx < dragState!.fromIdx;
          const showDropBelow =
            Boolean(dragState) &&
            dragState!.fromIdx !== index &&
            dragState!.toIdx === index &&
            dragState!.toIdx > dragState!.fromIdx;
          const isEditingThisBlock =
            activeEdit?.kind === 'block' && activeEdit.blockId === block.id;

          if (block.type === 'divider') {
            return (
              <li key={block.id} className="py-2" aria-hidden="true">
                <svg viewBox="0 0 480 10" className="h-3 w-full text-pencil-mark">
                  <path
                    d={pencilDividerPath(blockSeed)}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                </svg>
              </li>
            );
          }

          if (block.type === 'polaroid' && block.image) {
            return (
              <li key={block.id} className="py-1">
                <PolaroidFrame
                  image={block.image}
                  seed={blockSeed}
                  editable={editable}
                  onCaptionFocus={() =>
                    setActiveEdit({
                      kind: 'meta',
                      field: 'caption',
                      label: '插图说明',
                      blockId: block.id,
                    })
                  }
                  onCaptionBlur={() =>
                    setActiveEdit((prev) =>
                      prev?.kind === 'meta' && prev.blockId === block.id ? null : prev,
                    )
                  }
                  onUpdateImage={(nextImg) =>
                    onUpdateSheet?.((prev) => ({
                      ...prev,
                      updatedAt: Date.now(),
                      blocks: prev.blocks.map((b) =>
                        b.id === block.id ? { ...b, image: nextImg } : b,
                      ),
                    }))
                  }
                  onDeleteImage={editable ? () => requestDeleteBlock(block) : undefined}
                />
              </li>
            );
          }

          if (block.type === 'callout') {
            const cleanedSpans = (block.spans ?? []).filter(
              (s) => s.kind === 'redacted' || s.masked || s.text !== '写下重点备注…',
            );
            return (
              <li key={block.id} className="my-3.5">
                <StickyNote
                  color={
                    block.calloutTone === 'green'
                      ? 'green'
                      : block.calloutTone === 'pink'
                        ? 'pink'
                        : block.calloutTone === 'blue'
                          ? 'blue'
                          : 'yellow'
                  }
                  tape="top"
                  tilt={-0.45}
                  seed={`callout:${blockSeed}`}
                  className="min-h-0 w-full max-w-none px-4 pt-5 pb-3.5 font-hand text-[16px] leading-7"
                >
                  <StickyNoteContent className="flex items-start justify-between gap-2">
                    <RichBlockEditor
                      ref={(h) => registerEditorHandle(block.id, h)}
                      blockId={block.id}
                      spans={cleanedSpans}
                      seed={blockSeed}
                      editable={editable}
                      canPeekRedacted={canPeekRedacted}
                      isEditing={isEditingThisBlock}
                      multiline
                      placeholder={editable ? '写下重点备注…' : '暂无备注'}
                      ariaLabel="编辑便签贴备注"
                      emptyAriaLabel="点击填写便签内容"
                      initialCaret={isEditingThisBlock ? activeEdit.caret : undefined}
                      onRequestStartEdit={(placement) =>
                        setActiveEdit({ kind: 'block', blockId: block.id, caret: placement })
                      }
                      onChangeSpans={(nextSpans) => updateBlockSpansLive(block.id, nextSpans)}
                      onExitEdit={(finalSpans) => finalizeBlockEdit(block, finalSpans)}
                      onSelectionOrMarksChange={setEditorSelInfo}
                      className="flex-1 font-hand leading-7 text-ink"
                    />

                    {editable && !isEditingThisBlock && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => requestDeleteBlock(block)}
                          aria-label="撕除便签段落"
                          title="撕除便签贴"
                          className="inline-flex size-9 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-red/12 hover:text-red"
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      </div>
                    )}
                  </StickyNoteContent>
                </StickyNote>
              </li>
            );
          }

          if (isMemoMode || block.type === 'note') {
            return (
              <li
                key={block.id}
                className="group/memo relative py-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <RichBlockEditor
                    ref={(h) => registerEditorHandle(block.id, h)}
                    blockId={block.id}
                    spans={block.spans ?? []}
                    seed={blockSeed}
                    editable={editable}
                    canPeekRedacted={canPeekRedacted}
                    isEditing={isEditingThisBlock}
                    multiline
                    placeholder="输入备忘内容…"
                    ariaLabel="编辑备忘录段落"
                    initialCaret={isEditingThisBlock ? activeEdit.caret : undefined}
                    onRequestStartEdit={(placement) =>
                      setActiveEdit({ kind: 'block', blockId: block.id, caret: placement })
                    }
                    onChangeSpans={(nextSpans) => updateBlockSpansLive(block.id, nextSpans)}
                    onExitEdit={(finalSpans) => finalizeBlockEdit(block, finalSpans)}
                    onSelectionOrMarksChange={setEditorSelInfo}
                    onBackspaceAtStart={(curSpans) =>
                      handleBlockBackspaceAtStart(block.id, curSpans)
                    }
                    className="flex-1 font-hand text-[17.5px] leading-8 text-ink"
                  />

                  {editable && !isEditingThisBlock && (
                    <div className="flex shrink-0 items-center opacity-75 transition-opacity group-hover/memo:opacity-100">
                      <button
                        type="button"
                        onClick={() => requestDeleteBlock(block)}
                        aria-label="撕除此段"
                        title="撕除此段"
                        className="inline-flex size-9 cursor-pointer items-center justify-center rounded-xs text-pencil-text hover:bg-red/10 hover:text-red"
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </div>
                  )}
                </div>
              </li>
            );
          }

          const siblingShiftY =
            dragState && !isBeingDragged
              ? dragState.fromIdx < dragState.toIdx &&
                index > dragState.fromIdx &&
                index <= dragState.toIdx
                ? -dragState.draggedHeight
                : dragState.fromIdx > dragState.toIdx &&
                    index >= dragState.toIdx &&
                    index < dragState.fromIdx
                  ? dragState.draggedHeight
                  : 0
              : 0;

          return (
            <SwipeableTodoRow
              key={block.id}
              block={block}
              blockIndex={index}
              seed={blockSeed}
              editable={editable}
              canPeekRedacted={canPeekRedacted}
              isEditing={isEditingThisBlock}
              initialCaret={isEditingThisBlock ? activeEdit.caret : undefined}
              onRegisterEditorHandle={registerEditorHandle}
              onRequestStartEdit={(placement) =>
                setActiveEdit({ kind: 'block', blockId: block.id, caret: placement })
              }
              onChangeSpans={(nextSpans) => updateBlockSpansLive(block.id, nextSpans)}
              onExitEdit={(finalSpans) => finalizeBlockEdit(block, finalSpans)}
              onEditorSelectionChange={setEditorSelInfo}
              onEnterSplit={(beforeSpans, afterSpans) =>
                handleTodoEnterSplit(block.id, beforeSpans, afterSpans)
              }
              onEmptyEnter={() => handleTodoEmptyEnter(block.id)}
              onBackspaceAtStart={(curSpans) =>
                handleBlockBackspaceAtStart(block.id, curSpans)
              }
              leadMinutes={leadMinutes}
              onChangeLeadMinutes={onChangeLeadMinutes}
              isDragging={isBeingDragged}
              anyDragging={Boolean(dragState)}
              dragTranslateY={isBeingDragged ? dragState!.deltaY : 0}
              shiftTranslateY={siblingShiftY}
              showDropLineAbove={showDropAbove}
              showDropLineBelow={showDropBelow}
              onStartDragReorder={editable ? handleStartDragReorder : undefined}
              onToggle={(checked) => handleToggleTodo(block, checked)}
              onChangeDueAt={(nextDueAt) =>
                onUpdateSheet?.((prev) => ({
                  ...prev,
                  updatedAt: Date.now(),
                  blocks: prev.blocks.map((b) =>
                    b.id === block.id ? { ...b, dueAt: nextDueAt } : b,
                  ),
                }))
              }
              onDelete={editable ? () => requestDeleteBlock(block) : undefined}
              onStamp={(label, color, imageDataUrl) =>
                handleStampBlock(block.id, label, color, imageDataUrl)
              }
              canRemoveStamp={canRemoveStampForRow}
              onRemoveStamp={(stampId) => handleRemoveStampBlock(block.id, stampId)}
            />
          );
        })}
      </ul>

      {/* Owner Blank-Paper Tap-to-Write Zone & Clean Stationery Action Strip */}
      {editable && (
        <div className="mt-2">
          <div
            role="button"
            tabIndex={0}
            data-blank-write-zone="true"
            aria-label={
              activeEdit
                ? '点击空白处完成并收起键盘'
                : isMemoMode
                  ? '点击纸面空白处继续写新段落'
                  : '点击纸面空白处添加新待办'
            }
            onPointerDown={(e) => {
              blankZoneTapRef.current = {
                pointerId: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                wasEditingOnDown: Boolean(activeEditRef.current),
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              const bz = blankZoneTapRef.current;
              if (!bz || bz.pointerId !== e.pointerId) return;
              if (Math.hypot(e.clientX - bz.x, e.clientY - bz.y) > 8) {
                bz.moved = true;
              }
            }}
            onPointerUp={(e) => {
              const bz = blankZoneTapRef.current;
              blankZoneTapRef.current = null;
              if (!bz || bz.pointerId !== e.pointerId || bz.moved) return;
              if (bz.wasEditingOnDown || activeEditRef.current) {
                // Priority rule: tapping blank paper while editing ALWAYS saves & closes keyboard first
                finishActiveEdit();
                return;
              }
              const sel = window.getSelection();
              if (sel && !sel.isCollapsed) {
                sel.removeAllRanges();
                setActiveSelection(null);
                return;
              }
              appendInteractiveBlockAndFocus();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (activeEditRef.current) {
                  finishActiveEdit();
                } else {
                  appendInteractiveBlockAndFocus();
                }
              }
            }}
            className="flex min-h-14 w-full cursor-text items-center py-3 font-hand text-[15.5px] text-pencil-text/75 transition-colors hover:text-ink-soft"
          >
            {sheet.blocks.length === 0 ? (
              <span>
                {isMemoMode
                  ? '轻触此处直接写下第一段备忘，或插入图片…'
                  : '轻触此处添加第一条待办事项…'}
              </span>
            ) : !activeEdit ? (
              <span className="inline-flex items-center gap-1.5 text-sm opacity-80">
                <Icon name="plus" size={14} />
                <span>{isMemoMode ? '轻触空白处继续书写…' : '轻触空白处添一行新待办…'}</span>
              </span>
            ) : null}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-dashed border-line-soft pt-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              seed={`add-btn:${sheet.seed}`}
              onClick={appendInteractiveBlockAndFocus}
              className="min-h-10"
            >
              <Icon name="plus" size={15} />
              {isMemoMode ? '添一段' : '添一行'}
            </Button>

            {isMemoMode && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                seed={`callout-btn:${sheet.seed}`}
                onClick={appendCalloutBlock}
                className="min-h-10"
              >
                <Icon name="sticky-note" size={15} />
                贴便签
              </Button>
            )}

            {onRequestAddPhoto && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                seed={`photo-btn:${sheet.seed}`}
                onClick={onRequestAddPhoto}
                className="min-h-10"
              >
                <Icon name="image" size={15} />
                插图
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Collaborator Guest Append Box (kept intact for shared checklists) */}
      {mode === 'collaborator' && allowGuestAppend && !isMemoMode && (
        <form
          onSubmit={submitCollaboratorAppend}
          className="mt-5 flex flex-wrap items-center gap-2 pt-2"
        >
          <div className="min-w-[11rem] flex-1">
            <Input
              type="text"
              seed={`add-in:${sheet.seed}`}
              value={newEntryText}
              onChange={(e) => setNewEntryText(e.target.value)}
              placeholder="补充一条新待办（实时同步给所有人）…"
              aria-label="新增待办事项"
              className="text-[16px]"
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="default"
            seed={`collab-add-btn:${sheet.seed}`}
            className="min-h-10"
          >
            <Icon name="plus" size={15} />
            添一行
          </Button>
        </form>
      )}

      <ConfirmDangerDialog
        open={Boolean(pendingDeleteBlock)}
        onClose={() => setPendingDeleteBlock(null)}
        title={pendingDeleteBlock?.title ?? '确认删除？'}
        description={pendingDeleteBlock?.description ?? '删除后将从当前便签移除。'}
        previewText={pendingDeleteBlock?.preview}
        confirmLabel="确认删除"
        onConfirm={() => {
          if (!pendingDeleteBlock) return;
          const target = pendingDeleteBlock.block;
          setPendingDeleteBlock(null);
          onUndoableDelete?.(target);
          setLiveStatus(
            target.type === 'polaroid'
              ? '已删除一张插图'
              : target.type === 'todo'
                ? '已撕除一条待办'
                : '已删除一段内容',
          );
          onUpdateSheet?.((prev) => ({
            ...prev,
            updatedAt: Date.now(),
            blocks: prev.blocks.filter((b) => b.id !== target.id),
          }));
        }}
      />

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {liveStatus}
      </div>

      {sheet.stock === 'receipt' && (
        <div className="mt-5 pt-1">
          <ReceiptDivider />
        </div>
      )}

      {bottomRightSticker && (
        <footer className="mt-3 flex justify-end pt-1">
          <StickerDecoration
            name={bottomRightSticker.name}
            seed={sheet.seed ^ 0x55aa}
            size={40}
          />
        </footer>
      )}
    </>
  );

  const sheetBgColorInputId = useId();
  const sheetBgInputRef = useRef<HTMLInputElement | null>(null);
  const [bgPanelOpen, setBgPanelOpen] = useState(false);
  const [busySheetBg, setBusySheetBg] = useState(false);

  // Synchronously exit edit mode & restore bottom nav when Android's soft keyboard is dismissed
  useEffect(() => {
    const onNativeImeHidden = () => {
      if (activeEditRef.current) {
        finishActiveEdit();
      }
    };
    window.addEventListener(NATIVE_IME_HIDDEN_EVENT, onNativeImeHidden);
    return () => window.removeEventListener(NATIVE_IME_HIDDEN_EVENT, onNativeImeHidden);
  }, [finishActiveEdit]);

  // Priority 45: Always exit active editing / dismiss selection / close bg panel BEFORE navigating away from sheet
  useEffect(() => {
    if (!activeEdit && !activeSelection && !bgPanelOpen) return;
    return registerBackHandler(45, () => {
      if (activeEdit) {
        finishActiveEdit();
        return true;
      }
      if (activeSelection) {
        setActiveSelection(null);
        window.getSelection()?.removeAllRanges();
        return true;
      }
      if (bgPanelOpen) {
        setBgPanelOpen(false);
        return true;
      }
      return false;
    });
  }, [activeEdit, activeSelection, bgPanelOpen, finishActiveEdit]);

  useEffect(() => {
    if (!tearingAnim && sheetAnimWrapRef.current) {
      sheetAnimWrapRef.current.style.transform = '';
      sheetAnimWrapRef.current.style.transformOrigin = '';
      sheetAnimWrapRef.current.style.transition = '';
    }
  }, [isTornFromTop, sheet.id, tearingAnim]);

  const [sheetBgError, setSheetBgError] = useState<string | null>(null);
  const [resolvedSheetBg, setResolvedSheetBg] = useState<string>(() =>
    sheet.customBgImage?.startsWith('data:')
      ? sheet.customBgImage
      : resolveRelayAssetUrl(sheet.customBgImage),
  );

  useEffect(() => {
    const rawBg = sheet.customBgImage;
    if (!rawBg) {
      setResolvedSheetBg('');
      return;
    }
    if (rawBg.startsWith('data:')) {
      setResolvedSheetBg(rawBg);
      return;
    }
    let cancelled = false;
    setResolvedSheetBg(resolveRelayAssetUrl(rawBg));
    void fetchRelayImageAsDataUrl(rawBg).then((u) => {
      if (!cancelled && u) setResolvedSheetBg(u);
    });
    return () => {
      cancelled = true;
    };
  }, [sheet.customBgImage]);

  const applySheetBgImageDataUrl = (dataUrl: string) => {
    onUpdateSheet?.((prev) => ({
      ...prev,
      customBgImage: dataUrl,
      customBgVeil: prev.customBgVeil ?? 0.72,
      updatedAt: Date.now(),
    }));
  };

  const triggerPickSheetBgImage = async () => {
    setSheetBgError(null);
    if (Capacitor.isNativePlatform()) {
      setBusySheetBg(true);
      try {
        const picked = await pickNativeImageForApp({ maxEdge: 960, preserveAlpha: false });
        if (picked?.cancelled) return;
        if (picked?.picked && picked.dataUrl) {
          const clean = await sanitizeImageToWebP(picked.dataUrl, 960, 0.78);
          applySheetBgImageDataUrl(clean.dataUrl);
          return;
        }
        if (picked?.error) {
          setSheetBgError(picked.error);
          return;
        }
      } catch (err) {
        setSheetBgError(err instanceof Error ? err.message : '读取背景图失败');
      } finally {
        setBusySheetBg(false);
      }
    }
    sheetBgInputRef.current?.click();
  };

  const handleSheetBgFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSheetBgError(null);
    setBusySheetBg(true);
    try {
      const clean = await sanitizeImageToWebP(file, 960, 0.78);
      applySheetBgImageDataUrl(clean.dataUrl);
    } catch (err) {
      setSheetBgError(err instanceof Error ? err.message : '无法解析该背景图片');
    } finally {
      setBusySheetBg(false);
    }
  };

  const renderStockSheet = () => {
    const topFastener = isTornFromTop ? false : ('binder-clip' as const);
    const commonPadding = isTornFromTop
      ? 'relative min-h-[24rem] px-4 pt-6 pb-8 sm:px-7 sm:pt-7'
      : 'relative min-h-[24rem] px-4 pt-8 pb-8 sm:px-7 sm:pt-9';

    const allowCustomPaperLook = sheet.stock !== 'confidential_kraft';
    const customPaperStyle: React.CSSProperties | undefined =
      allowCustomPaperLook && sheet.customBgColor
        ? ({
            '--ts-sheet-custom-bg': sheet.customBgColor,
          } as React.CSSProperties)
        : undefined;

    const wrappedInnerBody =
      allowCustomPaperLook && resolvedSheetBg ? (
        <>
          <span
            aria-hidden="true"
            data-sheet-custom-bg-img="true"
            style={{
              backgroundImage: `url("${resolvedSheetBg.replace(/"/g, '\\"')}")`,
              opacity: Math.max(0.08, Math.min(0.85, 1 - (sheet.customBgVeil ?? 0.72))),
            }}
            className="pointer-events-none absolute inset-1 z-0 rounded-2xs bg-cover bg-center bg-no-repeat"
          />
          <div className="relative z-10">{sheetInnerBody}</div>
        </>
      ) : (
        sheetInnerBody
      );

    switch (sheet.stock) {
      case 'lined':
        return (
          <Paper
            as="article"
            stock="paper"
            rules="pad"
            edge={isTornFromTop ? { top: 'torn', bottom: 'torn' } : { bottom: 'torn' }}
            fastener={topFastener}
            shadow="lift"
            curl
            tilt={isTornFromTop ? false : 0.08}
            seed={sheet.seed}
            style={customPaperStyle}
            className={commonPadding}
          >
            {wrappedInnerBody}
          </Paper>
        );

      case 'grid':
        return (
          <Paper
            as="article"
            stock="graph"
            rules="graph"
            edge={isTornFromTop ? { top: 'torn', bottom: 'torn' } : { bottom: 'torn' }}
            fastener={topFastener}
            shadow="lift"
            curl
            tilt={isTornFromTop ? false : -0.08}
            seed={sheet.seed}
            style={customPaperStyle}
            className={commonPadding}
          >
            {wrappedInnerBody}
          </Paper>
        );

      case 'dot':
        return (
          <Paper
            as="article"
            stock="index-card"
            rules="dots"
            edge={isTornFromTop ? { top: 'torn' } : 'cut'}
            fastener={topFastener}
            shadow="card"
            tilt={isTornFromTop ? false : 0.08}
            seed={sheet.seed}
            style={customPaperStyle}
            className={commonPadding}
          >
            {wrappedInnerBody}
          </Paper>
        );

      case 'receipt':
        return (
          <Paper
            as="article"
            stock="receipt"
            rules="none"
            edge={isTornFromTop ? { top: 'torn', bottom: 'zig' } : { bottom: 'zig' }}
            fastener={topFastener}
            shadow="slip"
            tilt={isTornFromTop ? false : -0.06}
            seed={sheet.seed}
            style={customPaperStyle}
            className={`relative mx-auto min-h-[24rem] max-w-xl px-4 font-type sm:px-7 ${
              isTornFromTop ? 'pt-6 pb-8 sm:pt-7 sm:pb-9' : 'py-8 sm:py-9'
            }`}
          >
            {wrappedInnerBody}
          </Paper>
        );

      case 'confidential_kraft':
        return (
          <Paper
            as="article"
            stock="kraft"
            rules="ruled-hand"
            edge="deckle"
            fastener={isTornFromTop ? false : 'binder-clip'}
            shadow="lift"
            tilt={isTornFromTop ? false : 0.08}
            seed={sheet.seed}
            className={commonPadding}
          >
            {sheetInnerBody}
          </Paper>
        );
    }
  };

  return (
    <div
      ref={sheetRootRef}
      onMouseUp={inspectDomSelection}
      onTouchEnd={() => setTimeout(inspectDomSelection, 60)}
      onKeyUp={inspectDomSelection}
      className="relative mx-auto w-full min-w-0 max-w-2xl"
    >
      <input
        ref={sheetBgInputRef}
        type="file"
        accept="image/*"
        onChange={handleSheetBgFileChange}
        className="hidden"
      />

      {editable && (
        <SelectionStyleTooltip
          selection={activeSelection}
          editorSession={editorToolbarSession}
          onApplyPatch={handleApplySelectionPatch}
          onFinishEdit={finishActiveEdit}
          onEnterEditFromSelection={
            activeSelection
              ? () => {
                  const targetBlockId = activeSelection.blockId;
                  const endPos = activeSelection.endOffset;
                  window.getSelection()?.removeAllRanges();
                  setActiveSelection(null);
                  setActiveEdit({
                    kind: 'block',
                    blockId: targetBlockId,
                    caret: endPos,
                  });
                }
              : undefined
          }
          onClose={() => {
            window.getSelection()?.removeAllRanges();
            setActiveSelection(null);
          }}
        />
      )}

      {editable && showStockSwitcher && (
        <div className="mb-4 space-y-2">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <Paper
              stock="paper"
              rules="none"
              shadow="slip"
              tilt={false}
              seed={`stock-strip:${sheet.seed}`}
              role="group"
              aria-label="切换纸张底纹"
              className="min-w-0 max-w-full px-2 py-1.5"
            >
              <div className="flex max-w-full items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {STOCK_LABELS.filter((st) => allowConfidentialStock || !st.isSecret).map((st) => {
                  const active = sheet.stock === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onUpdateSheet?.((prev) => ({
                          ...prev,
                          stock: st.id,
                          headerStamp:
                            st.id === 'confidential_kraft'
                              ? { label: '机密', tone: 'red' }
                              : prev.headerStamp?.label === '机密'
                                ? { label: isMemoMode ? '通知' : '待办', tone: 'marker' }
                                : prev.headerStamp,
                          updatedAt: Date.now(),
                        }))
                      }
                      className={`inline-flex min-h-8 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-xs px-2.5 font-hand text-[13px] leading-none transition-colors sm:text-sm ${
                        active
                          ? 'bg-hi/75 font-bold text-ink'
                          : 'text-ink-soft hover:bg-paper-shade/70 hover:text-ink'
                      }`}
                    >
                      {st.isSecret && <Icon name="lock" size={13} className="text-red" />}
                      <span>{st.label}</span>
                    </button>
                  );
                })}

                {sheet.stock !== 'confidential_kraft' && (
                  <button
                    type="button"
                    aria-expanded={bgPanelOpen}
                    onClick={() => setBgPanelOpen((v) => !v)}
                    className={`inline-flex min-h-8 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-xs border border-dashed px-2.5 font-hand text-[13px] leading-none transition-colors sm:text-sm ${
                      bgPanelOpen || sheet.customBgColor || sheet.customBgImage
                        ? 'border-marker bg-hi/55 font-bold text-ink'
                        : 'border-pencil-mark/60 text-ink-soft hover:bg-paper-shade/70 hover:text-ink'
                    }`}
                  >
                    <Icon name="palette" size={13} />
                    <span>纸面背景</span>
                  </button>
                )}
              </div>
            </Paper>

            <Paper
              stock="paper"
              rules="none"
              shadow="slip"
              tilt={false}
              seed={`kind-strip:${sheet.seed}`}
              role="group"
              aria-label="切换清单或普通备忘录模式"
              className="inline-flex items-center gap-1 px-1.5 py-1"
            >
              <button
                type="button"
                aria-pressed={!isMemoMode}
                onClick={() => handleToggleSheetKind('checklist')}
                className={`inline-flex min-h-7 cursor-pointer items-center justify-center gap-1 rounded-xs px-2.5 text-xs leading-none transition-colors ${
                  !isMemoMode ? 'bg-ink font-bold text-paper' : 'text-ink-soft hover:text-ink'
                }`}
              >
                <Icon name="square-check" size={14} />
                <span>待办清单</span>
              </button>
              <button
                type="button"
                aria-pressed={isMemoMode}
                onClick={() => handleToggleSheetKind('memo')}
                className={`inline-flex min-h-7 cursor-pointer items-center justify-center gap-1 rounded-xs px-2.5 text-xs leading-none transition-colors ${
                  isMemoMode ? 'bg-ink font-bold text-paper' : 'text-ink-soft hover:text-ink'
                }`}
              >
                <Icon name="file-text" size={14} />
                <span>普通备忘录</span>
              </button>
            </Paper>
          </div>

          {bgPanelOpen && sheet.stock !== 'confidential_kraft' && (
            <Paper
              stock="slip"
              rules="none"
              shadow="slip"
              tilt={false}
              seed={`sheet-bg-panel:${sheet.seed}`}
              className="space-y-2.5 px-3.5 py-2.5 font-hand text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-ink">当前便签纸面背景（导出长图与分享同步生效）</span>
                {(sheet.customBgColor || sheet.customBgImage) && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSheet?.((prev) => ({
                        ...prev,
                        customBgColor: undefined,
                        customBgImage: undefined,
                        customBgVeil: undefined,
                        updatedAt: Date.now(),
                      }))
                    }
                    className="cursor-pointer font-bold text-red hover:underline"
                  >
                    恢复默认纸张
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {SHEET_BG_PRESETS.map((preset) => {
                  const active =
                    (sheet.customBgColor ?? '').toLowerCase() === preset.color.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onUpdateSheet?.((prev) => ({
                          ...prev,
                          customBgColor: preset.color,
                          updatedAt: Date.now(),
                        }))
                      }
                      className={`inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-xs border px-2 py-0.5 transition-transform active:scale-95 ${
                        active
                          ? 'border-ink bg-hi/65 font-bold text-ink'
                          : 'border-line-soft bg-paper text-ink-soft hover:text-ink'
                      }`}
                    >
                      <span
                        style={{ backgroundColor: preset.color }}
                        className="size-3.5 rounded-full border border-ink/25"
                      />
                      <span>{preset.name}</span>
                    </button>
                  );
                })}

                <label
                  htmlFor={sheetBgColorInputId}
                  className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-xs border border-pencil-mark bg-paper px-2 py-0.5 text-ink"
                >
                  <input
                    id={sheetBgColorInputId}
                    type="color"
                    value={sheet.customBgColor || '#f8f5ee'}
                    onChange={(e) =>
                      onUpdateSheet?.((prev) => ({
                        ...prev,
                        customBgColor: e.target.value,
                        updatedAt: Date.now(),
                      }))
                    }
                    className="size-4 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span>自选颜色</span>
                </label>

                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busySheetBg}
                  seed={`sheet-bg-img:${sheet.seed}`}
                  onClick={() => void triggerPickSheetBgImage()}
                >
                  <Icon name="image" size={12} />
                  {busySheetBg
                    ? '处理中…'
                    : sheet.customBgImage
                      ? '更换背景图'
                      : '添加背景图'}
                </Button>

                {sheet.customBgImage && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSheet?.((prev) => ({
                        ...prev,
                        customBgImage: undefined,
                        updatedAt: Date.now(),
                      }))
                    }
                    className="cursor-pointer px-1.5 py-0.5 font-bold text-red hover:underline"
                  >
                    移除背景图
                  </button>
                )}
              </div>

              {sheet.customBgImage && (
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  <label className="flex min-w-[12rem] flex-1 items-center gap-2 text-ink-soft">
                    <span className="shrink-0">底图柔和度：</span>
                    <input
                      type="range"
                      min={0.25}
                      max={0.9}
                      step={0.05}
                      value={sheet.customBgVeil ?? 0.72}
                      onChange={(e) =>
                        onUpdateSheet?.((prev) => ({
                          ...prev,
                          customBgVeil: Number(e.target.value),
                          updatedAt: Date.now(),
                        }))
                      }
                      className="flex-1 cursor-pointer accent-marker"
                    />
                  </label>
                </div>
              )}

              {sheetBgError && (
                <p role="alert" className="font-bold text-red">
                  {sheetBgError}
                </p>
              )}
            </Paper>
          )}
        </div>
      )}

      <div className={isAlreadyTorn && !tearingAnim ? 'relative pt-2.5' : 'relative pt-7'}>
        {tearingAnim && <StationaryTopClipStub seed={sheet.seed} />}

        <div ref={sheetAnimWrapRef} className={tearingAnim ? 'ts-tearing' : ''}>
          <Mascot
            pose={
              allDone
                ? 'celebrate'
                : sheet.stock === 'confidential_kraft'
                  ? 'halt'
                  : 'peek'
            }
            size={54}
            seed={`stubby:${sheet.seed}`}
            className="pointer-events-none absolute -top-5 end-5 z-(--ll-z-prop) max-sm:end-3"
          />

          {renderStockSheet()}
        </div>
      </div>
    </div>
  );
}
