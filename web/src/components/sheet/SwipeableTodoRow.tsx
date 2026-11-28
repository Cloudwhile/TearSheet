import React, { useEffect, useRef, useState } from 'react';
import type { Block, Span, StampMark } from '@/types/sheet';
import {
  isScreenEdgeSwipeOrigin,
  registerBackHandler,
} from '@/lib/native/backNavigation';
import { HandCheckbox, RubberStamp } from '@/components/ink/PaperPrimitives';
import {
  DeadlinePopover,
  dispatchExclusiveOverlay,
  EXCLUSIVE_OVERLAY_EVENT,
} from './DeadlinePopover';
import { CustomStampBar } from './CustomStampBar';
import { StampImagePreviewDialog } from './StampImagePreviewDialog';
import {
  RichBlockEditor,
  type CaretPlacementTarget,
  type RichBlockEditorHandle,
  type RichEditorSelectionInfo,
} from './RichBlockEditor';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Paper } from '@/components/ui/paper';

const SWIPE_DELETE_THRESHOLD_PX = -88;
const SWIPE_MAX_OFFSET_PX = -132;

interface SwipeableTodoRowProps {
  block: Block;
  blockIndex: number;
  seed: number;
  editable: boolean;
  canPeekRedacted: boolean;
  isEditing?: boolean;
  initialCaret?: CaretPlacementTarget;
  onRegisterEditorHandle?: (blockId: string, handle: RichBlockEditorHandle | null) => void;
  onRequestStartEdit?: (placement: CaretPlacementTarget) => void;
  onChangeSpans?: (nextSpans: Span[]) => void;
  onExitEdit?: (finalSpans: Span[]) => void;
  onEditorSelectionChange?: (info: RichEditorSelectionInfo) => void;
  onEnterSplit?: (beforeSpans: Span[], afterSpans: Span[]) => void;
  onEmptyEnter?: () => void;
  onBackspaceAtStart?: (currentSpans: Span[]) => void;
  leadMinutes?: number;
  onChangeLeadMinutes?: (mins: number) => void;
  isDragging?: boolean;
  anyDragging?: boolean;
  dragTranslateY?: number;
  shiftTranslateY?: number;
  showDropLineAbove?: boolean;
  showDropLineBelow?: boolean;
  onStartDragReorder?: (blockId: string, pointerType: string, clientY: number) => void;
  onToggle: (checked: boolean) => void;
  onChangeDueAt?: (nextDueAt: number | null) => void;
  onDelete?: () => void;
  onStamp: (label: string, color?: string, imageDataUrl?: string) => void;
  canRemoveStamp?: (stamp: StampMark) => boolean;
  onRemoveStamp?: (stampId: string) => void;
}

const SwipeableTodoRowImpl = function SwipeableTodoRow({
  block,
  seed,
  editable,
  canPeekRedacted,
  isEditing = false,
  initialCaret,
  onRegisterEditorHandle,
  onRequestStartEdit,
  onChangeSpans,
  onExitEdit,
  onEditorSelectionChange,
  onEnterSplit,
  onEmptyEnter,
  onBackspaceAtStart,
  leadMinutes,
  onChangeLeadMinutes,
  isDragging = false,
  anyDragging = false,
  dragTranslateY = 0,
  shiftTranslateY = 0,
  showDropLineAbove = false,
  showDropLineBelow = false,
  onStartDragReorder,
  onToggle,
  onChangeDueAt,
  onDelete,
  onStamp,
  canRemoveStamp,
  onRemoveStamp,
}: SwipeableTodoRowProps) {
  const swipeStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    axis: 'h' | 'v' | null;
  } | null>(null);

  const [trayOpen, setTrayOpen] = useState(false);
  const [deadlineOpen, setDeadlineOpen] = useState(false);
  const [swipeDx, setSwipeDx] = useState(0);
  const [inspectingStamp, setInspectingStamp] = useState<StampMark | null>(null);
  const traySourceId = `tray:${block.id}`;

  useEffect(() => {
    const onExclusiveOverlay = (ev: Event) => {
      const custom = ev as CustomEvent<{ sourceId?: string }>;
      if (custom.detail?.sourceId && custom.detail.sourceId !== traySourceId) {
        setTrayOpen(false);
      }
    };
    window.addEventListener(EXCLUSIVE_OVERLAY_EVENT, onExclusiveOverlay);
    return () => window.removeEventListener(EXCLUSIVE_OVERLAY_EVENT, onExclusiveOverlay);
  }, [traySourceId]);

  useEffect(() => {
    if (!trayOpen) return;
    return registerBackHandler(50, () => {
      setTrayOpen(false);
      return true;
    });
  }, [trayOpen]);

  const plainSummary = (block.spans ?? [])
    .map((s) => (s.kind === 'redacted' || s.masked ? '[隐私胶带]' : s.text ?? ''))
    .join('');

  const anyDraggingRef = useRef(anyDragging);
  anyDraggingRef.current = anyDragging;

  useEffect(() => {
    if ((anyDragging || isEditing) && swipeDx !== 0) {
      setSwipeDx(0);
    }
  }, [anyDragging, isEditing, swipeDx]);

  const hasActiveDomSelection = (): boolean => {
    if (typeof window === 'undefined') return false;
    const sel = window.getSelection();
    return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (
      !editable ||
      !onDelete ||
      isEditing ||
      anyDraggingRef.current ||
      hasActiveDomSelection() ||
      isScreenEdgeSwipeOrigin(e.clientX)
    ) {
      return;
    }
    const target = e.target as HTMLElement;
    if (
      target.closest(
        'button, input, textarea, [contenteditable="true"], [data-selection-tooltip]',
      )
    ) {
      return;
    }
    swipeStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      axis: null,
    };
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = swipeStateRef.current;
    if (!st || st.pointerId !== e.pointerId || anyDraggingRef.current || isEditing) return;
    if (hasActiveDomSelection()) {
      swipeStateRef.current = null;
      if (swipeDx !== 0) setSwipeDx(0);
      return;
    }
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (st.axis === null) {
      if (Math.abs(dy) > 12 && Math.abs(dy) >= Math.abs(dx)) {
        st.axis = 'v';
        return;
      }
      if (dx < -22 && Math.abs(dx) > Math.abs(dy) * 1.7) {
        st.axis = 'h';
      } else {
        return;
      }
    }
    if (st.axis === 'h') {
      const clamped = Math.max(SWIPE_MAX_OFFSET_PX, Math.min(0, Math.round(dx)));
      setSwipeDx(clamped);
    }
  };

  const finishTrackSwipe = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const st = swipeStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    swipeStateRef.current = null;
    if (!cancelled && st.axis === 'h' && swipeDx <= SWIPE_DELETE_THRESHOLD_PX && onDelete) {
      setSwipeDx(0);
      onDelete();
      return;
    }
    if (swipeDx !== 0) {
      setSwipeDx(0);
    }
  };

  const handleGripPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!editable || !onStartDragReorder) return;
    e.preventDefault();
    e.stopPropagation();
    if (isEditing) {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(14);
    }
    onStartDragReorder(block.id, e.pointerType || 'touch', e.clientY);
  };

  const itemStyle: React.CSSProperties | undefined = isDragging
    ? { transform: `translate3d(0, ${dragTranslateY}px, 0) scale(1.02) rotate(-0.4deg)` }
    : shiftTranslateY !== 0
      ? { transform: `translate3d(0, ${shiftTranslateY}px, 0)` }
      : undefined;

  return (
    <li
      data-todo-row-id={block.id}
      style={itemStyle}
      className={`SwipeableList-item ${
        isDragging
          ? 'ts-todo-dragging select-none'
          : anyDragging
            ? 'select-none transition-transform duration-150 ease-out'
            : ''
      }`}
    >
      {showDropLineAbove && (
        <div
          aria-hidden="true"
          className="my-0.5 h-0.5 w-full rounded-full border-t-2 border-dashed border-marker bg-marker/25"
        />
      )}

      <div
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={(e) => finishTrackSwipe(e, false)}
        onPointerCancel={(e) => finishTrackSwipe(e, true)}
        className="SwipeableList-track overflow-x-clip"
      >
        {swipeDx < -12 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-1 end-0 flex items-center rounded-xs bg-red/14 px-2.5 font-hand text-xs font-bold text-red"
          >
            {swipeDx <= SWIPE_DELETE_THRESHOLD_PX ? '松手确认删除' : '左滑删除'}
          </div>
        )}

        <div
          style={
            swipeDx !== 0
              ? { transform: `translate3d(${swipeDx}px, 0, 0)` }
              : undefined
          }
          className={`SwipeableList-content flex flex-col gap-1 py-1 pr-0.5 ${
            swipeDx === 0 ? 'transition-transform duration-150 ease-out' : ''
          }`}
        >
          <div className="flex items-start gap-1">
            {/* Dedicated Drag Grip Handle (`⋮⋮`) — sole drag trigger so text taps & native long-press selection never conflict */}
            {editable && onStartDragReorder && (
              <button
                type="button"
                tabIndex={-1}
                aria-label={`按住上下拖动排序：${plainSummary || '待办条目'}`}
                title="按住此处上下拖动排序"
                onPointerDown={handleGripPointerDown}
                onContextMenu={(e) => e.preventDefault()}
                className="-ms-1 mt-0.5 inline-flex min-h-11 w-8 shrink-0 touch-none select-none cursor-grab items-center justify-center rounded-xs text-pencil-mark/80 hover:text-ink active:cursor-grabbing"
              >
                <Icon name="grip-vertical" size={16} seed={`grip:${seed}`} />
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
              <RichBlockEditor
                ref={(handle) => onRegisterEditorHandle?.(block.id, handle)}
                blockId={block.id}
                spans={block.spans ?? []}
                seed={seed}
                editable={editable}
                canPeekRedacted={canPeekRedacted}
                isEditing={isEditing}
                multiline={false}
                placeholder="输入待办事项…"
                ariaLabel="编辑待办文字"
                initialCaret={initialCaret}
                onRequestStartEdit={(placement) => {
                  setTrayOpen(false);
                  onRequestStartEdit?.(placement);
                }}
                onChangeSpans={(nextSpans) => onChangeSpans?.(nextSpans)}
                onExitEdit={(finalSpans) => onExitEdit?.(finalSpans)}
                onSelectionOrMarksChange={onEditorSelectionChange}
                onEnterSplit={onEnterSplit}
                onEmptyEnter={onEmptyEnter}
                onBackspaceAtStart={onBackspaceAtStart}
                className={`font-hand text-[17px] leading-7 ${
                  block.checked && !isEditing
                    ? 'text-ink-muted line-through decoration-pencil-mark decoration-2'
                    : 'text-ink'
                }`}
              />

              {/* Per-Task Independent Deadline Chip (always shown if set, or while tray/popover is open) */}
              {(Boolean(block.dueAt) || trayOpen || deadlineOpen) && onChangeDueAt && (
                <div className="mt-1">
                  <DeadlinePopover
                    dueAt={block.dueAt}
                    onChangeDueAt={onChangeDueAt}
                    leadMinutes={leadMinutes}
                    onChangeLeadMinutes={onChangeLeadMinutes}
                    compact
                    disabled={!editable}
                    labelPrefix="任务截止"
                    onOpenChange={(nextOpen) => {
                      setDeadlineOpen(nextOpen);
                      if (nextOpen) {
                        setTrayOpen(false);
                      }
                    }}
                  />
                </div>
              )}
            </div>

            {/* Single clean stationery trigger */}
            <div className="flex shrink-0 items-center">
              {editable ? (
                <button
                  type="button"
                  onClick={() => {
                    if (isEditing) {
                      (document.activeElement as HTMLElement | null)?.blur?.();
                    }
                    setTrayOpen((prev) => {
                      const next = !prev;
                      if (next) {
                        window.getSelection()?.removeAllRanges();
                        dispatchExclusiveOverlay(traySourceId);
                      }
                      return next;
                    });
                  }}
                  aria-expanded={trayOpen}
                  aria-label={`展开任务工具栏：${plainSummary}`}
                  title="设置截止时间 / 改字 / 盖章 / 删除"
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
                  onClick={() => {
                    setTrayOpen((prev) => {
                      const next = !prev;
                      if (next) {
                        dispatchExclusiveOverlay(traySourceId);
                      }
                      return next;
                    });
                  }}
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
              className="ms-9 mb-1.5 space-y-2 px-3 py-2.5"
            >
              <CustomStampBar
                seed={seed}
                onApplyStamp={(label, color, imageDataUrl) => {
                  onStamp(label, color, imageDataUrl);
                  setTrayOpen(false);
                }}
              />

              {onRemoveStamp &&
                (block.stamps ?? []).some((st) =>
                  canRemoveStamp ? canRemoveStamp(st) : editable,
                ) && (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-dashed border-pencil-mark/50 pt-1.5 font-hand text-xs">
                    <span className="text-ink-soft">撤回我的印章：</span>
                    {(block.stamps ?? [])
                      .filter((st) => (canRemoveStamp ? canRemoveStamp(st) : editable))
                      .map((st) => (
                        <button
                          key={`tray-rm:${st.id}`}
                          type="button"
                          onClick={() => onRemoveStamp(st.id)}
                          className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-xs border border-red/40 bg-red/8 px-2 py-0.5 font-bold text-red hover:bg-red/15"
                        >
                          <span>×</span>
                          <span>{st.label || '图片章'}</span>
                        </button>
                      ))}
                  </div>
                )}

              {editable && (onRequestStartEdit || onDelete) && (
                <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-dashed border-pencil-mark/50 pt-1.5">
                  {onRequestStartEdit ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      seed={`edit-btn:${seed}`}
                      onClick={() => {
                        setTrayOpen(false);
                        onRequestStartEdit('end');
                      }}
                    >
                      <Icon name="pencil" size={12} />
                      编辑文字
                    </Button>
                  ) : (
                    <span />
                  )}

                  {onDelete && (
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
                    >
                      <Icon name="trash" size={13} />
                      删除此条
                    </Button>
                  )}
                </div>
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
              {(block.stamps ?? []).map((st) => {
                const removable = Boolean(
                  onRemoveStamp && (canRemoveStamp ? canRemoveStamp(st) : editable),
                );
                return (
                  <span key={st.id} className="relative inline-flex items-center">
                    <RubberStamp
                      label={st.label}
                      subLabel={st.by}
                      customColor={st.inkColor}
                      imageDataUrl={st.imageDataUrl}
                      seed={seed + st.seedOffset}
                      compact
                      onInspectImage={
                        st.imageDataUrl ? () => setInspectingStamp(st) : undefined
                      }
                    />
                    {removable && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveStamp?.(st.id);
                        }}
                        title="删除此印章"
                        aria-label={`删除印章：${st.label || '图片章'}`}
                        className="-ms-2 -mt-5 z-10 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full border border-pencil-mark/75 bg-paper text-[12px] leading-none font-bold text-ink-soft shadow-2xs transition-colors hover:border-red hover:bg-red hover:text-white active:scale-95"
                      >
                        ×
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {inspectingStamp && (
        <StampImagePreviewDialog
          stamp={inspectingStamp}
          onClose={() => setInspectingStamp(null)}
          canRemove={Boolean(
            onRemoveStamp &&
              (canRemoveStamp ? canRemoveStamp(inspectingStamp) : editable),
          )}
          onRemove={
            onRemoveStamp ? () => onRemoveStamp(inspectingStamp.id) : undefined
          }
        />
      )}

      {showDropLineBelow && (
        <div
          aria-hidden="true"
          className="my-0.5 h-0.5 w-full rounded-full border-t-2 border-dashed border-marker bg-marker/25"
        />
      )}
    </li>
  );
};

export const SwipeableTodoRow = React.memo(SwipeableTodoRowImpl);
