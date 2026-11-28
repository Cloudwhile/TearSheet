import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDeadlineBadge, toDatetimeLocalValue } from '@/lib/reminder/deadlineAlarm';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/ui/icon';

export const EXCLUSIVE_OVERLAY_EVENT = 'ts:exclusive-overlay';

export function dispatchExclusiveOverlay(sourceId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<{ sourceId: string }>(EXCLUSIVE_OVERLAY_EVENT, {
      detail: { sourceId },
    }),
  );
}

interface DeadlinePopoverProps {
  dueAt?: number | null;
  onChangeDueAt: (nextDueAt: number | null) => void;
  leadMinutes?: number;
  onChangeLeadMinutes?: (mins: number) => void;
  compact?: boolean;
  disabled?: boolean;
  labelPrefix?: string;
  onOpenChange?: (open: boolean) => void;
}

export function DeadlinePopover({
  dueAt,
  onChangeDueAt,
  leadMinutes,
  onChangeLeadMinutes,
  compact = false,
  disabled = false,
  labelPrefix = '截止',
  onOpenChange,
}: DeadlinePopoverProps) {
  const instanceId = useId();
  const sourceId = `deadline-pop:${instanceId}`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpenState] = useState(false);
  const [dtDraft, setDtDraft] = useState<string>(() => toDatetimeLocalValue(dueAt));
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({
    position: 'fixed',
    left: 12,
    top: 64,
    width: 304,
    zIndex: 120,
  });

  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );

  const updateFloatingPosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = Math.min(308, vw - 20);
    const clampedLeft = Math.max(10, Math.min(vw - popW - 10, rect.left));
    const bottomNavReserve = vw < 1024 ? 76 : 16;
    const estimatedPanelH = dueAt ? 248 : 216;
    const spaceBelow = vh - bottomNavReserve - rect.bottom;
    const placeAbove = spaceBelow < estimatedPanelH && rect.top > estimatedPanelH + 12;

    if (placeAbove) {
      setPanelStyle({
        position: 'fixed',
        left: `${Math.round(clampedLeft)}px`,
        bottom: `${Math.max(12, Math.round(vh - rect.top + 8))}px`,
        width: `${Math.round(popW)}px`,
        zIndex: 120,
      });
    } else {
      setPanelStyle({
        position: 'fixed',
        left: `${Math.round(clampedLeft)}px`,
        top: `${Math.max(12, Math.round(Math.min(vh - bottomNavReserve - 180, rect.bottom + 8)))}px`,
        width: `${Math.round(popW)}px`,
        zIndex: 120,
      });
    }
  }, [dueAt]);

  useLayoutEffect(() => {
    if (!open) return;
    updateFloatingPosition();
  }, [open, updateFloatingPosition]);

  useEffect(() => {
    const onOtherOverlay = (ev: Event) => {
      const custom = ev as CustomEvent<{ sourceId?: string }>;
      if (custom.detail?.sourceId && custom.detail.sourceId !== sourceId) {
        setOpen(false);
      }
    };
    window.addEventListener(EXCLUSIVE_OVERLAY_EVENT, onOtherOverlay);
    return () => window.removeEventListener(EXCLUSIVE_OVERLAY_EVENT, onOtherOverlay);
  }, [setOpen, sourceId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onScrollOrResize = () => updateFloatingPosition();

    document.addEventListener('pointerdown', onPointerDownOutside, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDownOutside, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, setOpen, updateFloatingPosition]);

  const badgeInfo = dueAt ? formatDeadlineBadge(dueAt) : null;

  const applyPresetOffsetMin = (mins: number) => {
    const next = Date.now() + mins * 60_000;
    onChangeDueAt(next);
    setDtDraft(toDatetimeLocalValue(next));
    setOpen(false);
  };

  const applyTonight22 = () => {
    const d = new Date();
    d.setHours(22, 0, 0, 0);
    if (d.getTime() <= Date.now()) {
      d.setDate(d.getDate() + 1);
    }
    onChangeDueAt(d.getTime());
    setDtDraft(toDatetimeLocalValue(d.getTime()));
    setOpen(false);
  };

  const applyTomorrow9 = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    onChangeDueAt(d.getTime());
    setDtDraft(toDatetimeLocalValue(d.getTime()));
    setOpen(false);
  };

  if (disabled && !dueAt) return null;

  const togglePopover = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !open;
    if (next) {
      window.getSelection()?.removeAllRanges();
      dispatchExclusiveOverlay(sourceId);
      setDtDraft(toDatetimeLocalValue(dueAt));
    }
    setOpen(next);
  };

  const popoverPanel =
    open && !disabled && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={panelRef}
            data-deadline-popover="true"
            style={panelStyle}
            onClick={(e) => e.stopPropagation()}
            className="animate-pop"
          >
            <Paper
              stock="slip"
              rules="none"
              edge={{ bottom: 'torn' }}
              tape="top"
              shadow="lift"
              tilt={-0.25}
              seed={`due-pop:${labelPrefix}`}
              className="space-y-2.5 px-3.5 pt-4 pb-4 font-hand text-xs text-ink"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-ink">设置{labelPrefix}时间</span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="关闭截止时间面板"
                  className="inline-flex size-6 cursor-pointer items-center justify-center text-ink-muted hover:text-ink"
                >
                  <Icon name="x" size={14} />
                </button>
              </div>

              {/* Quick Presets */}
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  seed="p-5m"
                  onClick={() => applyPresetOffsetMin(5)}
                >
                  +5分钟
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  seed="p-30m"
                  onClick={() => applyPresetOffsetMin(30)}
                >
                  +30分钟
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  seed="p-60m"
                  onClick={() => applyPresetOffsetMin(60)}
                >
                  +1小时
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  seed="p-22h"
                  onClick={applyTonight22}
                >
                  今晚22:00
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  seed="p-9h"
                  onClick={applyTomorrow9}
                >
                  明天09:00
                </Button>
              </div>

              {/* Exact Datetime Input */}
              <div className="flex items-center gap-1.5">
                <Input
                  type="datetime-local"
                  seed={`dt-in:${labelPrefix}`}
                  value={dtDraft}
                  onChange={(e) => setDtDraft(e.target.value)}
                  aria-label={`选择精确${labelPrefix}时间`}
                  className="h-9 min-w-0 flex-1 text-xs"
                />
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  seed={`dt-ok:${labelPrefix}`}
                  onClick={() => {
                    const parsed = Date.parse(dtDraft);
                    if (!Number.isNaN(parsed)) {
                      onChangeDueAt(parsed);
                      setOpen(false);
                    }
                  }}
                  className="h-9 px-2.5"
                >
                  确定
                </Button>
              </div>

              {/* Optional inline leadMinutes quick control */}
              {leadMinutes !== undefined && onChangeLeadMinutes && (
                <div className="flex items-center justify-between gap-1.5 border-t border-dashed border-line-soft pt-2 text-[11.5px] text-ink-soft">
                  <span className="inline-flex items-center gap-1">
                    <Icon name="bell" size={14} className="text-marker" />
                    到期前提前响铃：
                  </span>
                  <div className="inline-flex items-center gap-1">
                    <Input
                      type="text"
                      inputMode="numeric"
                      seed={`lead-in:${labelPrefix}`}
                      value={String(leadMinutes)}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/[^\d]/g, '');
                        onChangeLeadMinutes(Math.max(0, Math.min(1440, Number(digits) || 0)));
                      }}
                      aria-label="提前响铃分钟数"
                      className="ll-num h-7 w-14 text-center text-xs font-bold"
                    />
                    <span>分钟</span>
                  </div>
                </div>
              )}

              {dueAt && (
                <div className="flex justify-end pt-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      onChangeDueAt(null);
                      setOpen(false);
                    }}
                    className="text-red"
                  >
                    <Icon name="trash" size={12} />
                    清除截止时间
                  </Button>
                </div>
              )}
            </Paper>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="relative inline-block">
      <Badge
        asChild
        variant={
          badgeInfo?.overdue
            ? 'destructive'
            : badgeInfo?.urgent
              ? 'secondary'
              : 'outline'
        }
        size={compact ? 'sm' : 'default'}
        seed={`due-chip:${labelPrefix}`}
      >
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          onClick={togglePopover}
          aria-expanded={open}
          aria-label={dueAt ? `${labelPrefix}时间：${badgeInfo?.text}` : `设置${labelPrefix}时间`}
          className="ll-num cursor-pointer"
        >
          <Icon name="timer" size={compact ? 12 : 14} />
          <span>{badgeInfo ? badgeInfo.text : `设${labelPrefix}时间`}</span>
        </button>
      </Badge>

      {popoverPanel}
    </div>
  );
}
