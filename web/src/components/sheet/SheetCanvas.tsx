import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import type { Block, PaperStock, SheetKind, StampMark, TearSheet } from '@/types/sheet';
import { pencilDividerPath } from '@/lib/ink/seededInk';
import {
  applyStylePatchToRange,
  spanCharLength,
  type SpanStylePatch,
} from '@/lib/ink/spanRangeStyler';
import { pickNativeImageForApp } from '@/lib/native/nativeBridge';
import { registerBackHandler } from '@/lib/native/backNavigation';
import { sanitizeImageToWebP } from '@/lib/privacy/imageSanitizer';
import { SHEET_BG_PRESETS } from '@/lib/theme/workspaceTheme';
import {
  InlineSpanView,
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
  SelectionStyleTooltip,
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
  if (!el || !el.hasAttribute('data-char-start')) return null;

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

  const [newEntryText, setNewEntryText] = useState('');
  const [liveStatus, setLiveStatus] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [activeSelection, setActiveSelection] = useState<ActiveTextSelection | null>(null);
  const [pendingDeleteBlock, setPendingDeleteBlock] = useState<{
    block: Block;
    title: string;
    description: string;
    preview: string;
  } | null>(null);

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
    if (activeSelection) {
      dispatchExclusiveOverlay('selection-style-tooltip');
    }
  }, [activeSelection]);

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
    if (!editable) return;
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

    setActiveSelection({
      blockId,
      startOffset: Math.min(startOff, endOff),
      endOffset: Math.max(startOff, endOff),
      selectedText: text,
      anchorRect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        bottom: rect.bottom,
      },
    });
  }, [editable]);

  useEffect(() => {
    if (!editable) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onSelChange = () => {
      const curDrag = dragStateRef.current;
      if (curDrag) {
        if (curDrag.hasMoved) {
          window.getSelection()?.removeAllRanges();
          return;
        }
        const selCheck = window.getSelection();
        if (selCheck && !selCheck.isCollapsed && selCheck.toString().trim().length > 0) {
          // User held stationary directly on a word to select text rather than dragging
          dragStateRef.current = null;
          setDragState(null);
        } else {
          return;
        }
      }
      const activeEl = document.activeElement;
      const inInput =
        activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;
      if (inInput) return;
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
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        Boolean(target.closest('input, textarea'));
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
  }, [editable, inspectDomSelection]);

  const handleApplySelectionPatch = (patch: SpanStylePatch, closeAfter = false) => {
    if (!activeSelection || !onUpdateSheet) return;
    const { blockId, startOffset, endOffset } = activeSelection;
    onUpdateSheet((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: prev.blocks.map((b) => {
        if (b.id !== blockId || !b.spans) return b;
        return {
          ...b,
          spans: applyStylePatchToRange(b.spans, startOffset, endOffset, patch),
        };
      }),
    }));
    if (closeAfter) {
      window.getSelection()?.removeAllRanges();
      setActiveSelection(null);
    }
  };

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

      // Direct GPU DOM transform update at full 120fps without waiting on React reconciliation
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

  const submitAddEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = newEntryText.trim();
    if (!txt) return;
    setNewEntryText('');

    if (mode === 'collaborator') {
      onCollaboratorAppendTodo?.(txt);
      return;
    }

    const newBlockId = `${isMemoMode ? 'n' : 'b'}_${Date.now().toString(36)}`;
    onUpdateSheet?.((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: [
        ...prev.blocks,
        isMemoMode
          ? {
              id: newBlockId,
              type: 'note',
              spans: [{ kind: 'text', text: txt }],
            }
          : {
              id: newBlockId,
              type: 'todo',
              checked: false,
              spans: [{ kind: 'text', text: txt }],
              stamps: [],
            },
      ],
    }));
    if (
      !isMemoMode &&
      sheet.shareMeta?.shortId &&
      sheet.shareMeta.allowGuestAppend &&
      sheet.stock !== 'confidential_kraft'
    ) {
      void postRelayShareOp(
        sheet.shareMeta.shortId,
        {
          type: 'append_todo',
          blockId: newBlockId,
          todoText: txt,
          actor: { nickname: ownerNick, inkColor: ownerInk },
        },
        { ownerToken: sheet.shareMeta.ownerToken },
      ).catch(() => {});
    }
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
    setNoteDraft('');
    setEditingNoteId(newCalloutId);
  };

  const topRightSticker = sheet.stickers?.find((s) => s.anchor === 'top-right');
  const bottomRightSticker = sheet.stickers?.find((s) => s.anchor === 'bottom-right');

  const renderOffsetSpans = (block: Block, blockSeed: number) => {
    let cursor = 0;
    return (block.spans ?? []).map((sp, sIdx) => {
      const len = spanCharLength(sp);
      const start = cursor;
      const end = cursor + len;
      cursor = end;
      return (
        <InlineSpanView
          key={sIdx}
          span={sp}
          seed={blockSeed + sIdx * 13}
          canPeekRedacted={canPeekRedacted}
          charStart={start}
          charEnd={end}
        />
      );
    });
  };

  const sheetInnerBody = (
    <>
      {!isTornFromTop && (
        <TopPerforationPullZone
          enabled={editable && sheet.stock !== 'confidential_kraft'}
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
              type="text"
              value={sheet.subtitle ?? ''}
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
        {sheet.blocks.length === 0 && (
          <li className="py-4 font-hand text-sm text-pencil-text">
            {editable
              ? isMemoMode
                ? '在下方输入框写下第一段内容，或添加插图…'
                : '在下方输入框添加第一条待办事项…'
              : '暂无内容'}
          </li>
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
            const rawPlainTxt = (block.spans ?? []).map((s) => s.text ?? '').join('');
            const plainTxt = rawPlainTxt === '写下重点备注…' ? '' : rawPlainTxt;
            const hasRealContent = Boolean(plainTxt.trim());
            const isEditingThis = editingNoteId === block.id;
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
                    <div
                      data-block-id={block.id}
                      onDoubleClick={() => {
                        if (!editable) return;
                        setNoteDraft(plainTxt);
                        setEditingNoteId(block.id);
                      }}
                      className="min-w-0 flex-1 font-hand leading-7 whitespace-pre-wrap"
                    >
                      {isEditingThis ? (
                        <textarea
                          rows={2}
                          autoFocus
                          value={noteDraft}
                          placeholder="写下重点备注…"
                          aria-label="编辑便签内容"
                          onChange={(e) => setNoteDraft(e.target.value)}
                          onBlur={() => {
                            setEditingNoteId(null);
                            const trimmed = noteDraft.trim();
                            onUpdateSheet?.((prev) => ({
                              ...prev,
                              updatedAt: Date.now(),
                              blocks: prev.blocks.map((b) =>
                                b.id === block.id
                                  ? {
                                      ...b,
                                      spans: trimmed ? [{ kind: 'text', text: noteDraft }] : [],
                                    }
                                  : b,
                              ),
                            }));
                          }}
                          className="w-full resize-none field-sizing-content border-b border-ink-you bg-transparent font-hand text-[16px] leading-7 text-ink placeholder:text-pencil-text/65 focus:outline-none"
                        />
                      ) : hasRealContent ? (
                        renderOffsetSpans(block, blockSeed)
                      ) : editable ? (
                        <button
                          type="button"
                          onClick={() => {
                            setNoteDraft('');
                            setEditingNoteId(block.id);
                          }}
                          aria-label="点击填写便签内容"
                          className="w-full cursor-text text-left font-hand text-[16px] leading-7 text-pencil-text/65 hover:text-ink-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                        >
                          写下重点备注…
                        </button>
                      ) : (
                        <span className="text-pencil-text/65">暂无备注</span>
                      )}
                    </div>

                    {editable && !isEditingThis && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setNoteDraft(plainTxt);
                            setEditingNoteId(block.id);
                          }}
                          aria-label="编辑便签段落"
                          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-black/8 hover:text-ink"
                        >
                          <Icon name="pencil" size={14} />
                        </button>
                        {editable && (
                          <button
                            type="button"
                            onClick={() => requestDeleteBlock(block)}
                            aria-label="撕除便签段落"
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-red/12 hover:text-red"
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        )}
                      </div>
                    )}
                  </StickyNoteContent>
                </StickyNote>
              </li>
            );
          }

          if (isMemoMode || block.type === 'note') {
            const plainTxt = (block.spans ?? []).map((s) => s.text ?? '').join('');
            const isEditingThis = editingNoteId === block.id;
            const hasRedacted = (block.spans ?? []).some(
              (s) => s.kind === 'redacted' || s.masked,
            );
            return (
              <li
                key={block.id}
                className="group/memo relative py-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    data-block-id={block.id}
                    onDoubleClick={() => {
                      if (!editable || hasRedacted) return;
                      setNoteDraft(plainTxt);
                      setEditingNoteId(block.id);
                    }}
                    className="min-w-0 flex-1 font-hand text-[17.5px] leading-8 whitespace-pre-wrap text-ink"
                  >
                    {isEditingThis ? (
                      <textarea
                        rows={3}
                        autoFocus
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        onSelect={(e) => {
                          const el = e.currentTarget;
                          const s = el.selectionStart ?? 0;
                          const end = el.selectionEnd ?? 0;
                          if (end > s) {
                            const rect = el.getBoundingClientRect();
                            setActiveSelection({
                              blockId: block.id,
                              startOffset: s,
                              endOffset: end,
                              selectedText: el.value.slice(s, end),
                              anchorRect: {
                                left: rect.left,
                                top: rect.top,
                                width: rect.width,
                                bottom: rect.bottom,
                              },
                            });
                          }
                        }}
                        onBlur={() => {
                          setEditingNoteId(null);
                          if (noteDraft.trim()) {
                            onUpdateSheet?.((prev) => ({
                              ...prev,
                              updatedAt: Date.now(),
                              blocks: prev.blocks.map((b) =>
                                b.id === block.id
                                  ? { ...b, spans: [{ kind: 'text', text: noteDraft }] }
                                  : b,
                              ),
                            }));
                          }
                        }}
                        aria-label="编辑备忘录段落"
                        className="w-full resize-none field-sizing-content border-b border-ink-you bg-transparent font-hand text-[17.5px] leading-8 text-ink focus:outline-none"
                      />
                    ) : (
                      renderOffsetSpans(block, blockSeed)
                    )}
                  </div>

                  {editable && !isEditingThis && (
                    <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity group-hover/memo:opacity-100">
                      {!hasRedacted && (
                        <button
                          type="button"
                          onClick={() => {
                            setNoteDraft(plainTxt);
                            setEditingNoteId(block.id);
                          }}
                          aria-label="编辑段落文字"
                          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-xs text-pencil-text hover:bg-ink/6 hover:text-ink"
                        >
                          <Icon name="pencil" size={14} />
                        </button>
                      )}
                      {editable && (
                        <button
                          type="button"
                          onClick={() => requestDeleteBlock(block)}
                          aria-label="撕除此段"
                          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-xs text-pencil-text hover:bg-red/10 hover:text-red"
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      )}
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
              onEditPlainText={(newTxt) =>
                onUpdateSheet?.((prev) => ({
                  ...prev,
                  updatedAt: Date.now(),
                  blocks: prev.blocks.map((b) =>
                    b.id === block.id ? { ...b, spans: [{ kind: 'text', text: newTxt }] } : b,
                  ),
                }))
              }
              onInputTextSelect={(bId, s, end, txt, rect) =>
                setActiveSelection({
                  blockId: bId,
                  startOffset: s,
                  endOffset: end,
                  selectedText: txt,
                  anchorRect: {
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    bottom: rect.bottom,
                  },
                })
              }
            />
          );
        })}
      </ul>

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

      {(editable || (mode === 'collaborator' && allowGuestAppend && !isMemoMode)) && (
        <form onSubmit={submitAddEntry} className="mt-5 flex flex-wrap items-center gap-2 pt-2">
          <div className="min-w-[11rem] flex-1">
            <Input
              type="text"
              seed={`add-in:${sheet.seed}`}
              value={newEntryText}
              onChange={(e) => setNewEntryText(e.target.value)}
              placeholder={
                editable
                  ? isMemoMode
                    ? '写下新的一段随笔备忘…'
                    : '添一行新待办…'
                  : '补充一条新待办（实时同步给所有人）…'
              }
              aria-label={isMemoMode ? '新增备忘录段落' : '新增待办事项'}
              className="text-[16px]"
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="default"
            seed={`add-btn:${sheet.seed}`}
            className="min-h-10"
          >
            <Icon name="plus" size={15} />
            {isMemoMode ? '添一段' : '添一行'}
          </Button>
          {editable && isMemoMode && (
            <Button
              type="button"
              variant="outline"
              size="default"
              seed={`callout-btn:${sheet.seed}`}
              onClick={appendCalloutBlock}
              className="min-h-10"
            >
              <Icon name="sticky-note" size={16} />
              贴便签
            </Button>
          )}
          {editable && onRequestAddPhoto && (
            <Button
              type="button"
              variant="outline"
              size="default"
              seed={`photo-btn:${sheet.seed}`}
              onClick={onRequestAddPhoto}
              className="min-h-10"
            >
              <Icon name="image" size={16} />
              插图
            </Button>
          )}
        </form>
      )}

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

  useEffect(() => {
    if (!activeSelection && !editingNoteId && !bgPanelOpen) return;
    return registerBackHandler(40, () => {
      if (activeSelection) {
        setActiveSelection(null);
        window.getSelection()?.removeAllRanges();
        return true;
      }
      if (editingNoteId) {
        (document.activeElement as HTMLElement | null)?.blur?.();
        setEditingNoteId(null);
        return true;
      }
      if (bgPanelOpen) {
        setBgPanelOpen(false);
        return true;
      }
      return false;
    });
  }, [activeSelection, bgPanelOpen, editingNoteId]);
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
            '--ll-paper': sheet.customBgColor,
            '--ll-graph': sheet.customBgColor,
            '--ll-card': sheet.customBgColor,
            '--ll-pad': sheet.customBgColor,
            '--ll-slip': sheet.customBgColor,
            '--ll-stock': sheet.customBgColor,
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
            tilt={0.16}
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
            tilt={-0.16}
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
            tilt={0.18}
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
            tilt={-0.14}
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
            tilt={0.14}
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
          onApplyPatch={handleApplySelectionPatch}
          onClose={() => setActiveSelection(null)}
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
