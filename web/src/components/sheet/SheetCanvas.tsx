import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Block, PaperStock, SheetKind, TearSheet } from '@/types/sheet';
import { pencilDividerPath } from '@/lib/ink/seededInk';
import {
  applyStylePatchToRange,
  spanCharLength,
  type SpanStylePatch,
} from '@/lib/ink/spanRangeStyler';
import {
  InlineSpanView,
  PolaroidFrame,
  RubberStamp,
  StickerDecoration,
} from '@/components/ink/PaperPrimitives';
import { Notebook, NotebookPage, NotebookTitle } from '@/components/ui/notebook';
import { Paper } from '@/components/ui/paper';
import { StickyNote, StickyNoteContent } from '@/components/ui/sticky-note';
import { ReceiptDivider } from '@/components/ui/receipt';
import { Progress } from '@/components/ui/progress';
import { Tally } from '@/components/ui/tally';
import { Mascot } from '@/components/ui/mascot';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/ui/icon';
import { SwipeableTodoRow } from './SwipeableTodoRow';
import {
  SelectionStyleTooltip,
  type ActiveTextSelection,
} from './SelectionStyleTooltip';
import { DeadlinePopover } from './DeadlinePopover';
import {
  LeftSpineTearPullHandle,
  TornLeftPaperEdgeOverlay,
} from './LeftTornSpineEdge';

interface SheetCanvasProps {
  sheet: TearSheet;
  mode: 'owner' | 'collaborator';
  allowGuestAppend?: boolean;
  tearingAnim?: boolean;
  tearResetKey?: number;
  showStockSwitcher?: boolean;
  leadMinutes?: number;
  onChangeLeadMinutes?: (mins: number) => void;
  onUpdateSheet?: (updater: (prev: TearSheet) => TearSheet) => void;
  onRequestTearShare?: () => void;
  onCollaboratorToggleTodo?: (blockId: string, checked: boolean) => void;
  onCollaboratorStamp?: (blockId: string, label: string, color?: string) => void;
  onCollaboratorAppendTodo?: (text: string) => void;
  onRequestAddPhoto?: () => void;
  onUndoableDelete?: (deletedBlock: Block) => void;
}

export const STOCK_LABELS: Array<{ id: PaperStock; label: string; isSecret?: boolean }> = [
  { id: 'lined', label: '螺旋活页' },
  { id: 'receipt', label: '锯齿小票' },
  { id: 'grid', label: '抹茶方格' },
  { id: 'dot', label: '点阵卡片' },
  { id: 'confidential_kraft', label: '机密牛皮纸', isSecret: true },
];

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
  // Count code points from start of `el` up to `(node, nodeOffset)`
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
  allowGuestAppend = false,
  tearingAnim = false,
  showStockSwitcher = true,
  leadMinutes,
  onChangeLeadMinutes,
  onUpdateSheet,
  onRequestTearShare,
  onCollaboratorToggleTodo,
  onCollaboratorStamp,
  onCollaboratorAppendTodo,
  onRequestAddPhoto,
  onUndoableDelete,
}: SheetCanvasProps) {
  const listHeadingId = useId();
  const sheetRootRef = useRef<HTMLDivElement | null>(null);
  const listContainerRef = useRef<HTMLUListElement | null>(null);

  const [newEntryText, setNewEntryText] = useState('');
  const [liveStatus, setLiveStatus] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [activeSelection, setActiveSelection] = useState<ActiveTextSelection | null>(null);

  // Long-press Drag-to-Reorder state (snapshots untransformed row midpoints on start so both upward AND downward drags work!)
  const [dragState, setDragState] = useState<{
    blockId: string;
    fromIdx: number;
    toIdx: number;
    startY: number;
    deltaY: number;
    midpoints: number[];
  } | null>(null);

  const editable = mode === 'owner';
  const canPeekRedacted = mode === 'owner';
  const sheetKind: SheetKind = sheet.sheetKind ?? 'checklist';
  const isMemoMode = sheetKind === 'memo';
  const isTornFromLeft =
    tearingAnim || mode === 'collaborator' || Boolean(sheet.shareMeta);

  const todoBlocks = sheet.blocks.filter((b) => b.type === 'todo');
  const doneCount = todoBlocks.filter((b) => b.checked).length;
  const allDone = !isMemoMode && todoBlocks.length > 0 && doneCount === todoBlocks.length;

  // Detect DOM text selection inside any `[data-block-id]` block to pop up SelectionStyleTooltip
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
    const onSelChange = () => {
      const sel = window.getSelection();
      // If user clicked outside tooltip and collapsed selection (not inside an input with selection), dismiss
      const activeEl = document.activeElement;
      const inInput =
        activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;
      if ((!sel || sel.isCollapsed) && !inInput) {
        setActiveSelection(null);
        return;
      }
      inspectDomSelection();
    };
    document.addEventListener('selectionchange', onSelChange);
    return () => document.removeEventListener('selectionchange', onSelChange);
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

  // Long-press Drag-to-Reorder pointer move/up listeners
  const handleStartDragReorder = useCallback(
    (blockId: string, _pointerId: number, clientY: number) => {
      const fromIdx = sheet.blocks.findIndex((b) => b.id === blockId);
      if (fromIdx === -1) return;
      const ul = listContainerRef.current;
      const midpoints = ul
        ? (Array.from(ul.children) as HTMLElement[]).map((el) => {
            const r = el.getBoundingClientRect();
            return r.top + r.height / 2;
          })
        : [];
      setActiveSelection(null);
      setDragState({
        blockId,
        fromIdx,
        toIdx: fromIdx,
        startY: clientY,
        deltaY: 0,
        midpoints,
      });
    },
    [sheet.blocks],
  );

  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: PointerEvent) => {
      e.preventDefault();
      const dy = e.clientY - dragState.startY;
      let nextToIdx = dragState.fromIdx;

      const mids = dragState.midpoints;
      if (mids.length > 0) {
        if (dy > 0) {
          // Dragging downward: advance past every row whose untransformed midpoint is above pointer
          for (let i = dragState.fromIdx + 1; i < mids.length; i++) {
            if (e.clientY > mids[i]) {
              nextToIdx = i;
            }
          }
        } else if (dy < 0) {
          // Dragging upward: move above every row whose untransformed midpoint is below pointer
          for (let i = dragState.fromIdx - 1; i >= 0; i--) {
            if (e.clientY < mids[i]) {
              nextToIdx = i;
            }
          }
        }
      }

      setDragState((prev) =>
        prev ? { ...prev, deltaY: dy, toIdx: nextToIdx } : null,
      );
    };

    const onEnd = () => {
      setDragState((curr) => {
        if (curr && curr.fromIdx !== curr.toIdx && onUpdateSheet) {
          onUpdateSheet((prev) => {
            const nextBlocks = [...prev.blocks];
            const [moved] = nextBlocks.splice(curr.fromIdx, 1);
            if (moved) {
              nextBlocks.splice(curr.toIdx, 0, moved);
            }
            return {
              ...prev,
              updatedAt: Date.now(),
              blocks: nextBlocks,
            };
          });
          setLiveStatus(`已拖动调整至第 ${curr.toIdx + 1} 行`);
        }
        return null;
      });
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
  }, [dragState, onUpdateSheet]);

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
                ? { nickname: '机主', inkColor: '#3b7a4b', at: Date.now() }
                : null,
            }
          : b,
      ),
    }));
  };

  const handleStampBlock = (blockId: string, label: string, color = '#c2412d') => {
    if (mode === 'collaborator') {
      onCollaboratorStamp?.(blockId, label, color);
      return;
    }
    onUpdateSheet?.((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: prev.blocks.map((b) =>
        b.id === blockId
          ? {
              ...b,
              stamps: [
                ...(b.stamps ?? []),
                {
                  id: `stm_${Date.now().toString(36)}`,
                  label,
                  by: '机主',
                  inkColor: color,
                  seedOffset: (Date.now() % 89) + 1,
                  at: Date.now(),
                },
              ],
            }
          : b,
      ),
    }));
  };

  const submitAddEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = newEntryText.trim();
    if (!txt) return;
    setNewEntryText('');

    if (mode === 'collaborator') {
      onCollaboratorAppendTodo?.(txt);
      return;
    }

    onUpdateSheet?.((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: [
        ...prev.blocks,
        isMemoMode
          ? {
              id: `n_${Date.now().toString(36)}`,
              type: 'note',
              spans: [{ kind: 'text', text: txt }],
            }
          : {
              id: `b_${Date.now().toString(36)}`,
              type: 'todo',
              checked: false,
              spans: [{ kind: 'text', text: txt }],
              stamps: [],
            },
      ],
    }));
  };

  const appendCalloutBlock = () => {
    onUpdateSheet?.((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: [
        ...prev.blocks,
        {
          id: `cal_${Date.now().toString(36)}`,
          type: 'callout',
          calloutTone: 'yellow',
          spans: [{ kind: 'text', text: '重点便签备注（双击编辑文字，选中文字可自由调色与字号）' }],
        },
      ],
    }));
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
      {/* Confidential Kraft hard network-lock banner */}
      {sheet.stock === 'confidential_kraft' && (
        <Paper
          stock="sticky-orange"
          rules="none"
          shadow="sticky"
          tilt={-0.3}
          seed={`kraft-lock:${sheet.seed}`}
          className="mb-4 flex items-center gap-2.5 px-3.5 py-2.5 font-hand text-sm font-bold text-ink"
        >
          <Icon name="lock" size={16} className="shrink-0 text-red" />
          <span>私密活页锁已锁定：代码层硬阻断一切 AI 外发与短链上传，100% 留存本机</span>
        </Paper>
      )}

      {/* Header: Title + Subtitle + Sheet Deadline + Checklist/Memo Mode Switch + Stamp */}
      <header className="relative pb-2">
        <div className="min-w-0">
          {sheet.stock === 'lined' && !isTornFromLeft ? (
            <NotebookTitle className="text-[1.65rem] sm:text-[1.95rem]">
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
                  aria-label="活页标题"
                  className="block w-full resize-none overflow-hidden field-sizing-content bg-transparent font-script text-[1.65rem] leading-8 font-bold text-ink focus:outline-none sm:text-[1.95rem]"
                />
              ) : (
                <span id={listHeadingId} tabIndex={-1} className="block break-words">
                  {sheet.title}
                </span>
              )}
            </NotebookTitle>
          ) : editable ? (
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
              aria-label="活页标题"
              className="block w-full resize-none overflow-hidden field-sizing-content bg-transparent font-script text-[1.65rem] leading-8 font-bold text-ink focus:outline-none sm:text-[1.95rem]"
            />
          ) : (
            <h2
              id={listHeadingId}
              tabIndex={-1}
              className="font-script text-[1.65rem] leading-8 font-bold break-words text-ink sm:text-[1.95rem]"
            >
              {sheet.title}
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
              placeholder="写下时间、地点或轻备注…"
              aria-label="活页副标题"
              className="mt-1 w-full bg-transparent font-hand text-[14.5px] text-ink-soft placeholder:text-pencil-text focus:outline-none"
            />
          ) : (
            sheet.subtitle && (
              <p className="mt-1 font-hand text-[14.5px] text-ink-soft">{sheet.subtitle}</p>
            )
          )}
        </div>

        {/* Sheet-Level Deadline + Progress/Memo Mode Row */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* Sheet-level Deadline Picker (`为每张活页可以选择设置截止时间`) */}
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

            {/* Progress bar only in Checklist mode (hidden in Plain Memo mode!) */}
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

      {/* Content Blocks (Checklist Todo Rows OR Plain Memo Paragraphs) */}
      <ul
        ref={listContainerRef}
        role="list"
        aria-labelledby={editable ? undefined : listHeadingId}
        aria-label={editable ? sheet.title : undefined}
        className="SwipeableList mt-2 space-y-1.5"
      >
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
                />
              </li>
            );
          }

          if (block.type === 'callout') {
            const plainTxt = (block.spans ?? []).map((s) => s.text ?? '').join('');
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
                          onChange={(e) => setNoteDraft(e.target.value)}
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
                          className="w-full resize-none field-sizing-content border-b border-ink-you bg-transparent font-hand text-[16px] leading-7 text-ink focus:outline-none"
                        />
                      ) : (
                        renderOffsetSpans(block, blockSeed)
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
                        {sheet.blocks.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSheet?.((prev) => ({
                                ...prev,
                                updatedAt: Date.now(),
                                blocks: prev.blocks.filter((b) => b.id !== block.id),
                              }))
                            }
                            aria-label="移除此便签块"
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-xs text-red/80 hover:bg-black/8 hover:text-red"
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

          if (block.type === 'note') {
            const hasRedacted = (block.spans ?? []).some(
              (s) => s.kind === 'redacted' || s.masked,
            );
            const plainTxt = (block.spans ?? []).map((s) => s.text ?? '').join('');
            const isEditingThis = editingNoteId === block.id;
            return (
              <li
                key={block.id}
                className="group my-1.5 py-1 font-hand text-[17px] leading-8 text-ink"
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    data-block-id={block.id}
                    onDoubleClick={() => {
                      if (!editable || hasRedacted) return;
                      setNoteDraft(plainTxt);
                      setEditingNoteId(block.id);
                    }}
                    className="min-w-0 flex-1 whitespace-pre-wrap"
                  >
                    {isEditingThis ? (
                      <textarea
                        rows={2}
                        autoFocus
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        onSelect={(e) => {
                          const el = e.currentTarget;
                          const s = el.selectionStart ?? 0;
                          const end = el.selectionEnd ?? 0;
                          if (end > s) {
                            setActiveSelection({
                              blockId: block.id,
                              startOffset: s,
                              endOffset: end,
                              selectedText: el.value.slice(s, end),
                              anchorRect: el.getBoundingClientRect(),
                            });
                          }
                        }}
                        onBlur={() => {
                          setEditingNoteId(null);
                          if (noteDraft.trim() && noteDraft !== plainTxt) {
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
                        aria-label="编辑备忘录正文段落"
                        className="w-full resize-none field-sizing-content border-b border-ink-you bg-transparent font-hand text-[17px] leading-8 text-ink focus:outline-none"
                      />
                    ) : (
                      renderOffsetSpans(block, blockSeed)
                    )}
                  </div>

                  {editable && !isEditingThis && (
                    <div className="flex shrink-0 items-center gap-0.5 opacity-75 group-hover:opacity-100">
                      {!hasRedacted && (
                        <button
                          type="button"
                          onClick={() => {
                            setNoteDraft(plainTxt);
                            setEditingNoteId(block.id);
                          }}
                          title="编辑此段文字（选中文字可弹出悬浮样式工具栏）"
                          aria-label="编辑备忘段落"
                          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-xs text-pencil-text hover:bg-ink/6 hover:text-ink"
                        >
                          <Icon name="pencil" size={14} />
                        </button>
                      )}
                      {sheet.blocks.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSheet?.((prev) => ({
                              ...prev,
                              updatedAt: Date.now(),
                              blocks: prev.blocks.filter((b) => b.id !== block.id),
                            }))
                          }
                          title="撕除此段"
                          aria-label="删除备忘段落"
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
              dragTranslateY={isBeingDragged ? dragState?.deltaY ?? 0 : 0}
              showDropLineAbove={showDropAbove}
              showDropLineBelow={showDropBelow}
              onStartDragReorder={editable ? handleStartDragReorder : undefined}
              onToggle={(next) => handleToggleTodo(block, next)}
              onChangeDueAt={
                editable
                  ? (nextDue) =>
                      onUpdateSheet?.((prev) => ({
                        ...prev,
                        updatedAt: Date.now(),
                        blocks: prev.blocks.map((b) =>
                          b.id === block.id ? { ...b, dueAt: nextDue } : b,
                        ),
                      }))
                  : undefined
              }
              onStamp={(label, color) => handleStampBlock(block.id, label, color)}
              onDelete={
                editable
                  ? () => {
                      setLiveStatus('已撕除条目');
                      onUndoableDelete?.(block);
                      onUpdateSheet?.((prev) => ({
                        ...prev,
                        updatedAt: Date.now(),
                        blocks: prev.blocks.filter((b) => b.id !== block.id),
                      }));
                    }
                  : undefined
              }
              onEditPlainText={
                editable
                  ? (newText) =>
                      onUpdateSheet?.((prev) => ({
                        ...prev,
                        updatedAt: Date.now(),
                        blocks: prev.blocks.map((b) =>
                          b.id === block.id
                            ? { ...b, spans: [{ kind: 'text', text: newText }] }
                            : b,
                        ),
                      }))
                  : undefined
              }
              onInputTextSelect={(bId, s, end, selText, rect) =>
                setActiveSelection({
                  blockId: bId,
                  startOffset: s,
                  endOffset: end,
                  selectedText: selText,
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

      <p role="status" className="sr-only">
        {liveStatus}
      </p>

      {/* Inline quick append bar (Adapts seamlessly between Checklist Mode & Plain Memo Mode!) */}
      {(editable || allowGuestAppend) && (
        <form onSubmit={submitAddEntry} className="mt-5 flex flex-wrap items-center gap-2 pt-1">
          <div className="min-w-[12rem] flex-1">
            <Input
              type="text"
              seed={`append:${sheet.seed}`}
              value={newEntryText}
              onChange={(e) => setNewEntryText(e.target.value)}
              placeholder={
                mode === 'collaborator'
                  ? '顺手补一行采买/分工…'
                  : isMemoMode
                    ? '继续手写新一段随笔备忘（回车落纸）…'
                    : '手写添一行待办（回车落纸）…'
              }
              aria-label={isMemoMode ? '新增备忘录段落' : '新增待办事项'}
              className="h-10"
            />
          </div>
          <Button
            type="submit"
            variant="outline"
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
              拍立得
            </Button>
          )}
        </form>
      )}

      {sheet.stock === 'receipt' && (
        <div className="mt-5 pt-1">
          <ReceiptDivider />
        </div>
      )}

      {/* Footer metadata */}
      <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-2 font-hand text-xs text-ink-muted">
        <span className="ll-num text-[11.5px]">
          落纸 #{sheet.seed}
          {isTornFromLeft ? ' · 已从左侧装订孔撕下' : ''}
        </span>
        <div className="flex items-center gap-2">
          <span>
            {editable
              ? isMemoMode
                ? '选中任意文字弹出样式工具栏 · 双击段落改字'
                : '选中文字改任意样式 · 长按拖动排序 · 左滑撕除'
              : '免登录实时协作落纸 · 勾选或盖章毫秒级回传'}
          </span>
          {bottomRightSticker && (
            <StickerDecoration
              name={bottomRightSticker.name}
              seed={sheet.seed ^ 0x55aa}
              size={42}
            />
          )}
        </div>
      </footer>
    </>
  );

  const renderStockSheet = () => {
    // When torn off from the left spine (`isTornFromLeft`), even `lined` sheds its wire spiral binding
    // and exposes its deeply jagged, pitted ripped-punch-hole left edge (`TornLeftPaperEdgeOverlay`)!
    if (sheet.stock === 'lined' && !isTornFromLeft) {
      return (
        <Notebook
          as="article"
          binding="spiral"
          side="start"
          pages={2}
          curl
          tilt={0.15}
          seed={sheet.seed}
          className="ms-2 min-h-[24rem] pt-5 pe-4 pb-8 ps-12 sm:ms-3 sm:pe-7 sm:ps-14"
        >
          <NotebookPage className="relative">{sheetInnerBody}</NotebookPage>
        </Notebook>
      );
    }

    switch (sheet.stock) {
      case 'lined':
        return (
          <Paper
            as="article"
            stock="paper"
            rules="ruled"
            edge={{ bottom: 'torn' }}
            shadow="lift"
            curl
            tilt={0.22}
            seed={sheet.seed}
            className="relative min-h-[24rem] pt-6 pe-5 pb-8 ps-10 sm:pe-8 sm:ps-12"
          >
            <TornLeftPaperEdgeOverlay seed={sheet.seed} visible />
            {sheetInnerBody}
          </Paper>
        );

      case 'grid':
        return (
          <Paper
            as="article"
            stock="graph"
            rules="graph"
            edge={{ bottom: 'torn' }}
            tape="both"
            tapeKind="washi-stripes"
            shadow="lift"
            curl
            tilt={-0.18}
            seed={sheet.seed}
            className="relative min-h-[24rem] pt-7 pe-5 pb-9 ps-8 sm:pe-9 sm:ps-11"
          >
            <TornLeftPaperEdgeOverlay seed={sheet.seed} visible={isTornFromLeft} />
            {sheetInnerBody}
          </Paper>
        );

      case 'dot':
        return (
          <Paper
            as="article"
            stock="index-card"
            rules="dots"
            fastener="clip"
            fastenerTone="sky"
            shadow="card"
            tilt={0.2}
            seed={sheet.seed}
            className="relative min-h-[24rem] pt-8 pe-5 pb-9 ps-8 sm:pe-9 sm:ps-11"
          >
            <TornLeftPaperEdgeOverlay seed={sheet.seed} visible={isTornFromLeft} />
            {sheetInnerBody}
          </Paper>
        );

      case 'receipt':
        return (
          <Paper
            as="article"
            stock="receipt"
            rules="none"
            edge={{ top: 'zig', bottom: 'zig' }}
            tape="top"
            tapeKind="washi-dots"
            shadow="slip"
            tilt={-0.15}
            seed={sheet.seed}
            className="relative mx-auto min-h-[24rem] max-w-xl py-9 pe-5 ps-8 font-type sm:pe-8 sm:ps-10"
          >
            <TornLeftPaperEdgeOverlay seed={sheet.seed} visible={isTornFromLeft} />
            {sheetInnerBody}
          </Paper>
        );

      case 'confidential_kraft':
        return (
          <Paper
            as="article"
            stock="kraft"
            rules="ruled-hand"
            edge="deckle"
            tape="corner"
            tapeKind="kraft"
            fastener="binder-clip"
            shadow="lift"
            tilt={0.14}
            seed={sheet.seed}
            className="relative min-h-[24rem] pt-10 pe-5 pb-9 ps-8 sm:pe-9 sm:ps-11"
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
      {/* Floating Rich Selection Formatting Tooltip */}
      {editable && (
        <SelectionStyleTooltip
          selection={activeSelection}
          onApplyPatch={handleApplySelectionPatch}
          onClose={() => setActiveSelection(null)}
        />
      )}

      {/* Top Strip: Stock Switcher + Checklist/Plain-Memo Mode Toggle */}
      {editable && showStockSwitcher && (
        <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-2">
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
              {STOCK_LABELS.map((st) => {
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
                    className={`inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xs px-2.5 font-hand text-sm transition-colors ${
                      active
                        ? 'bg-hi/75 font-bold text-ink'
                        : 'text-ink-soft hover:bg-paper-shade/70 hover:text-ink'
                    }`}
                  >
                    {st.isSecret && <Icon name="lock" size={13} className="text-red" />}
                    {st.label}
                  </button>
                );
              })}
            </div>
          </Paper>

          {/* Sheet Kind Switcher: Checklist vs Plain Memo (无 TodoList 普通备忘录) */}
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
              className={`inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-xs px-2.5 text-xs transition-colors ${
                !isMemoMode ? 'bg-ink font-bold text-paper' : 'text-ink-soft hover:text-ink'
              }`}
            >
              <Icon name="square-check" size={14} />
              待办清单
            </button>
            <button
              type="button"
              aria-pressed={isMemoMode}
              onClick={() => handleToggleSheetKind('memo')}
              className={`inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-xs px-2.5 text-xs transition-colors ${
                isMemoMode ? 'bg-ink font-bold text-paper' : 'text-ink-soft hover:text-ink'
              }`}
            >
              <Icon name="file-text" size={14} />
              普通备忘录
            </button>
          </Paper>
        </div>
      )}

      {/* Stubby Mascot + Left-Spine Rip Stage */}
      <div className="relative pt-4">
        {/* Ghost stationary spiral wire loops left behind on the desk during left-spine rip! */}
        {tearingAnim && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-8 start-0 z-10 flex w-6 flex-col justify-around py-4"
          >
            {Array.from({ length: 10 }).map((_, idx) => (
              <span
                key={idx}
                className="h-3 w-5 rounded-full border-2 border-ink/75 bg-transparent"
              />
            ))}
          </div>
        )}

        <div className={tearingAnim ? 'ts-tearing' : ''}>
          <Mascot
            pose={
              allDone
                ? 'celebrate'
                : sheet.stock === 'confidential_kraft'
                  ? 'halt'
                  : 'peek'
            }
            size={58}
            tier="hi"
            seed={`stubby:${sheet.seed}`}
            className="pointer-events-none absolute -top-5 end-8 z-(--ll-z-prop) max-sm:end-4"
          />

          {renderStockSheet()}
        </div>
      </div>

      {/* Left-Spine Tear-Off Handle (`从本子左侧撕下`) */}
      {editable && onRequestTearShare && sheet.stock !== 'confidential_kraft' && (
        <LeftSpineTearPullHandle seed={sheet.seed} onTearFromLeft={onRequestTearShare} />
      )}
    </div>
  );
}
