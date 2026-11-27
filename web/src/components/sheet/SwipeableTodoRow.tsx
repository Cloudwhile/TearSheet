import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Block } from '@/types/sheet';
import { spanCharLength } from '@/lib/ink/spanRangeStyler';
import { HandCheckbox, InlineSpanView, RubberStamp } from '@/components/ink/PaperPrimitives';
import { DeadlinePopover } from './DeadlinePopover';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Paper } from '@/components/ui/paper';
import { STAMP_PRESETS } from '@/lib/collab/persona';

const needsScrollWorkaround =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? !CSS.supports('scroll-initial-target', 'nearest')
    : true;

interface SwipeableTodoRowProps {
  block: Block;
  blockIndex: number;
  seed: number;
  editable: boolean;
  canPeekRedacted: boolean;
  leadMinutes?: number;
  onChangeLeadMinutes?: (mins: number) => void;
  isDragging?: boolean;
  anyDragging?: boolean;
  dragTranslateY?: number;
  showDropLineAbove?: boolean;
  showDropLineBelow?: boolean;
  onStartDragReorder?: (blockId: string, pointerId: number, clientY: number) => void;
  onToggle: (checked: boolean) => void;
  onChangeDueAt?: (nextDueAt: number | null) => void;
  onDelete?: () => void;
  onStamp: (label: string, color?: string) => void;
  onEditPlainText?: (newText: string) => void;
  onInputTextSelect?: (
    blockId: string,
    start: number,
    end: number,
    selectedText: string,
    rect: DOMRect,
  ) => void;
}

export function SwipeableTodoRow({
  block,
  blockIndex,
  seed,
  editable,
  canPeekRedacted,
  leadMinutes,
  onChangeLeadMinutes,
  isDragging = false,
  anyDragging = false,
  dragTranslateY = 0,
  showDropLineAbove = false,
  showDropLineBelow = false,
  onStartDragReorder,
  onToggle,
  onChangeDueAt,
  onDelete,
  onStamp,
  onEditPlainText,
  onInputTextSelect,
}: SwipeableTodoRowProps) {
  const itemRef = useRef<HTMLLIElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressOriginRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  const [trayOpen, setTrayOpen] = useState(false);
  const [editingText, setEditingText] = useState(false);
  const [draftText, setDraftText] = useState('');

  const plainSummary = (block.spans ?? [])
    .map((s) => (s.kind === 'redacted' || s.masked ? '[隐私胶带]' : s.text ?? ''))
    .join('');

  const anyDraggingRef = useRef(anyDragging);
  anyDraggingRef.current = anyDragging;
  const userHorizSwipeRef = useRef(false);
  const swipeGestureOriginRef = useRef<{ x: number; y: number } | null>(null);

  // Synchronously restore `track.scrollLeft = track.clientWidth` whenever React reorders `<li>` in DOM (`blockIndex` changes)!
  useLayoutEffect(() => {
    const item = itemRef.current;
    const track = trackRef.current;
    if (!item || !track || item.classList.contains('is-removing')) return;
    userHorizSwipeRef.current = false;
    if (track.clientWidth > 0 && Math.abs(track.scrollLeft - track.clientWidth) > 2) {
      track.scrollLeft = track.clientWidth;
    }
  }, [blockIndex, isDragging, anyDragging]);

  // Setup CSS Scroll-Snap swipe-to-remove in owner editable mode
  useEffect(() => {
    if (!editable || !onDelete) return;
    const item = itemRef.current;
    const track = trackRef.current;
    const content = contentRef.current;
    if (!item || !track || !content || typeof IntersectionObserver === 'undefined') return;

    item.classList.add('is-initialized');
    if (track.clientWidth > 0) {
      track.scrollLeft = track.clientWidth;
    }

    let resizeObs: ResizeObserver | null = null;
    if (needsScrollWorkaround && typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => {
        if (!item.classList.contains('is-removing') && track.clientWidth > 0) {
          track.scrollLeft = track.clientWidth;
        }
      });
      resizeObs.observe(track);
    }

    let committed = false;
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry || committed) return;
        // Guard: NEVER commit delete during vertical drag-reorder or if DOM move reset scrollLeft without a horizontal swipe!
        if (anyDraggingRef.current || !userHorizSwipeRef.current) {
          if (track.clientWidth > 0 && !userHorizSwipeRef.current) {
            track.scrollLeft = track.clientWidth;
          }
          return;
        }
        if (entry.intersectionRatio < 0.22 && entry.rootBounds && entry.rootBounds.width > 40) {
          committed = true;
          item.classList.add('is-removing');
          resizeObs?.disconnect();
          io.disconnect();
          onDelete();
        }
      },
      {
        root: track,
        threshold: [0.22, 0.8],
      },
    );
    io.observe(content);

    return () => {
      resizeObs?.disconnect();
      io.disconnect();
    };
  }, [editable, onDelete]);

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pressOriginRef.current = null;
  };

  useEffect(() => cancelLongPress, []);

  const handleRowPointerDown = (e: React.PointerEvent<HTMLDivElement>, immediate = false) => {
    if (!editable || !onStartDragReorder || editingText) return;
    const target = e.target as HTMLElement;
    if (!immediate && target.closest('button, input, textarea, label, [data-selection-tooltip]')) {
      return;
    }
    // Check if user already has an active text selection inside this row; don't hijack selection handles
    const sel = window.getSelection();
    if (!immediate && sel && !sel.isCollapsed) return;

    cancelLongPress();
    const pid = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    pressOriginRef.current = { pointerId: pid, x: startX, y: startY };

    if (immediate) {
      e.preventDefault();
      onStartDragReorder(block.id, pid, startY);
      return;
    }

    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      if (!pressOriginRef.current) return;
      // Only trigger drag if user didn't start selecting text during the hold
      const activeSel = window.getSelection();
      if (activeSel && !activeSel.isCollapsed) return;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(18);
      }
      onStartDragReorder(block.id, pid, startY);
    }, 300);
  };

  const handleRowPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = pressOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 8) {
      cancelLongPress();
    }
  };

  const startInlineEdit = () => {
    if (!editable || !onEditPlainText) return;
    const hasRedacted = (block.spans ?? []).some((s) => s.kind === 'redacted' || s.masked);
    if (hasRedacted) return;
    setDraftText(plainSummary);
    setEditingText(true);
    setTrayOpen(false);
  };

  const commitInlineEdit = () => {
    setEditingText(false);
    if (draftText.trim() && draftText !== plainSummary) {
      onEditPlainText?.(draftText.trim());
    }
  };

  // Build spans with cumulative character offsets for exact selection range styling
  let runningOffset = 0;
  const spansWithOffsets = (block.spans ?? []).map((sp) => {
    const len = spanCharLength(sp);
    const start = runningOffset;
    const end = runningOffset + len;
    runningOffset = end;
    return { sp, start, end };
  });

  return (
    <li
      ref={itemRef}
      data-todo-row-id={block.id}
      style={
        isDragging
          ? { transform: `translate3d(0, ${dragTranslateY}px, 0) scale(1.02) rotate(-0.4deg)` }
          : undefined
      }
      className={`SwipeableList-item ${isDragging ? 'ts-todo-dragging' : ''}`}
    >
      {showDropLineAbove && (
        <div
          aria-hidden="true"
          className="my-0.5 h-0.5 w-full rounded-full border-t-2 border-dashed border-marker bg-marker/25"
        />
      )}

      <div
        ref={trackRef}
        onPointerDown={(e) => {
          swipeGestureOriginRef.current = { x: e.clientX, y: e.clientY };
          userHorizSwipeRef.current = false;
        }}
        onPointerMove={(e) => {
          const orig = swipeGestureOriginRef.current;
          if (!orig || anyDraggingRef.current) return;
          const dx = Math.abs(e.clientX - orig.x);
          const dy = Math.abs(e.clientY - orig.y);
          if (dx > 22 && dx > dy * 1.4) {
            userHorizSwipeRef.current = true;
          }
        }}
        className="SwipeableList-track"
      >
        <div
          ref={contentRef}
          onPointerDown={(e) => handleRowPointerDown(e, false)}
          onPointerMove={handleRowPointerMove}
          onPointerUp={cancelLongPress}
          onPointerCancel={cancelLongPress}
          className="SwipeableList-content flex flex-col gap-1 py-1 pr-0.5"
        >
          <div className="flex items-start gap-1">
            {/* Subtle Long-Press / Drag Grip Handle */}
            {editable && onStartDragReorder && (
              <button
                type="button"
                tabIndex={-1}
                aria-label={`长按或按住拖动排序：${plainSummary}`}
                title="长按整行或按住此处上下拖动到任意位置"
                onPointerDown={(e) => handleRowPointerDown(e as unknown as React.PointerEvent<HTMLDivElement>, true)}
                className="mt-2.5 inline-flex size-6 shrink-0 cursor-grab items-center justify-center rounded-xs text-pencil-mark/75 hover:text-ink active:cursor-grabbing"
              >
                <Icon name="grip-vertical" size={15} seed={`grip:${seed}`} />
              </button>
            )}

            {block.type === 'todo' && (
              <HandCheckbox
                checked={Boolean(block.checked)}
                onChange={onToggle}
                seed={seed}
                labelForA11y={`勾选待办：${plainSummary || '条目'}`}
              />
            )}

            <div className="min-w-0 flex-1 pt-2">
              <div
                data-block-id={block.id}
                className={`font-hand text-[17px] leading-7 ${
                  block.checked
                    ? 'text-ink-muted line-through decoration-pencil-mark decoration-2'
                    : 'text-ink'
                }`}
                onDoubleClick={startInlineEdit}
              >
                {editingText ? (
                  <input
                    type="text"
                    autoFocus
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    onSelect={(e) => {
                      const el = e.currentTarget;
                      const s = el.selectionStart ?? 0;
                      const end = el.selectionEnd ?? 0;
                      if (end > s && onInputTextSelect) {
                        onInputTextSelect(
                          block.id,
                          s,
                          end,
                          el.value.slice(s, end),
                          el.getBoundingClientRect(),
                        );
                      }
                    }}
                    onBlur={commitInlineEdit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitInlineEdit();
                      if (e.key === 'Escape') setEditingText(false);
                    }}
                    aria-label="编辑待办文字"
                    className="w-full border-b border-ink-you bg-transparent py-0.5 font-hand text-[17px] text-ink focus:outline-none"
                  />
                ) : (
                  spansWithOffsets.map(({ sp, start, end }, idx) => (
                    <InlineSpanView
                      key={idx}
                      span={sp}
                      seed={seed + idx * 17}
                      canPeekRedacted={canPeekRedacted}
                      charStart={start}
                      charEnd={end}
                    />
                  ))
                )}
              </div>

              {/* Per-Task Independent Deadline Chip (always shown if set, or editable via tray) */}
              {(Boolean(block.dueAt) || trayOpen) && onChangeDueAt && (
                <div className="mt-1">
                  <DeadlinePopover
                    dueAt={block.dueAt}
                    onChangeDueAt={onChangeDueAt}
                    leadMinutes={leadMinutes}
                    onChangeLeadMinutes={onChangeLeadMinutes}
                    compact
                    disabled={!editable}
                    labelPrefix="任务截止"
                  />
                </div>
              )}
            </div>

            {/* Single clean stationery trigger */}
            <div className="flex shrink-0 items-center">
              {editable ? (
                <button
                  type="button"
                  onClick={() => setTrayOpen((v) => !v)}
                  aria-expanded={trayOpen}
                  aria-label={`展开任务工具栏：${plainSummary}`}
                  title="设置截止时间 / 改字 / 盖章 / 删除（选中文字可直接弹出样式框）"
                  className={`inline-flex min-h-11 min-w-9 cursor-pointer items-center justify-center rounded transition-colors ${
                    trayOpen
                      ? 'bg-hi-select text-ink'
                      : 'text-pencil-text hover:bg-ink/6 hover:text-ink'
                  }`}
                >
                  <Icon name="ellipsis" size={18} />
                </button>
              ) : (
                <Button
                  type="button"
                  variant={trayOpen ? 'secondary' : 'outline'}
                  size="xs"
                  seed={`collab-stamp:${seed}`}
                  onClick={() => setTrayOpen((v) => !v)}
                  aria-expanded={trayOpen}
                  aria-label={`给「${plainSummary}」盖互动印章`}
                  className="mt-1 min-h-9 px-2.5"
                >
                  盖章
                </Button>
              )}
            </div>
          </div>

          {/* Expandable Paper Slip Stationery Tray */}
          {trayOpen && (
            <Paper
              stock="slip"
              rules="none"
              shadow="slip"
              tilt={-0.15}
              seed={`tray:${seed}`}
              className="ms-9 mb-1.5 flex flex-wrap items-center gap-1.5 px-3 py-2"
            >
              {editable && (
                <>
                  {onEditPlainText &&
                    !(block.spans ?? []).some((s) => s.kind === 'redacted' || s.masked) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        seed={`edit-btn:${seed}`}
                        onClick={startInlineEdit}
                      >
                        <Icon name="pencil" size={12} />
                        编辑文字
                      </Button>
                    )}

                  <span className="text-[11.5px] text-ink-muted">
                    提示：直接划选文字可改任意颜色/字号/加粗
                  </span>
                </>
              )}

              <div className="flex flex-wrap items-center gap-1">
                {STAMP_PRESETS.map((preset) => (
                  <Button
                    key={preset.label}
                    type="button"
                    variant="secondary"
                    size="xs"
                    seed={`st-btn:${seed}:${preset.label}`}
                    onClick={() => {
                      onStamp(preset.label, preset.color);
                      setTrayOpen(false);
                    }}
                  >
                    盖「{preset.label}」
                  </Button>
                ))}
              </div>

              {editable && onDelete && (
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  seed={`del-btn:${seed}`}
                  onClick={() => {
                    setTrayOpen(false);
                    onDelete();
                  }}
                  aria-label={`删除条目：${plainSummary}`}
                  className="ms-auto"
                >
                  <Icon name="trash" size={13} />
                  撕除此行
                </Button>
              )}
            </Paper>
          )}

          {/* Collaborator signature & authentic worn rubber stamps */}
          {(Boolean(block.checked && block.checkedBy) ||
            (block.stamps && block.stamps.length > 0)) && (
            <div className="flex flex-wrap items-center gap-2.5 ps-10 pb-1">
              {block.checked && block.checkedBy && (
                <span
                  style={{ color: block.checkedBy.inkColor }}
                  className="font-hand text-sm font-bold"
                >
                  ✓ {block.checkedBy.nickname} 已勾
                </span>
              )}
              {(block.stamps ?? []).map((st) => (
                <RubberStamp
                  key={st.id}
                  label={st.label}
                  subLabel={st.by}
                  customColor={st.inkColor}
                  seed={seed + st.seedOffset}
                  compact
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {showDropLineBelow && (
        <div
          aria-hidden="true"
          className="my-0.5 h-0.5 w-full rounded-full border-t-2 border-dashed border-marker bg-marker/25"
        />
      )}
    </li>
  );
}
