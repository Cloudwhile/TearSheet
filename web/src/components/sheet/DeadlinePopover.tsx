import React, { useState } from 'react';
import { formatDeadlineBadge, toDatetimeLocalValue } from '@/lib/reminder/deadlineAlarm';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/ui/icon';

interface DeadlinePopoverProps {
  dueAt?: number | null;
  onChangeDueAt: (nextDueAt: number | null) => void;
  leadMinutes?: number;
  onChangeLeadMinutes?: (mins: number) => void;
  compact?: boolean;
  disabled?: boolean;
  labelPrefix?: string;
}

export function DeadlinePopover({
  dueAt,
  onChangeDueAt,
  leadMinutes,
  onChangeLeadMinutes,
  compact = false,
  disabled = false,
  labelPrefix = '截止',
}: DeadlinePopoverProps) {
  const [open, setOpen] = useState(false);
  const [dtDraft, setDtDraft] = useState<string>(() => toDatetimeLocalValue(dueAt));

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
          type="button"
          disabled={disabled}
          onClick={() => {
            setDtDraft(toDatetimeLocalValue(dueAt));
            setOpen((v) => !v);
          }}
          aria-expanded={open}
          aria-label={dueAt ? `${labelPrefix}时间：${badgeInfo?.text}` : `设置${labelPrefix}时间`}
          className="ll-num cursor-pointer"
        >
          <Icon name="timer" size={compact ? 12 : 14} />
          <span>{badgeInfo ? badgeInfo.text : `设${labelPrefix}时间`}</span>
        </button>
      </Badge>

      {open && !disabled && (
        <Paper
          stock="slip"
          rules="none"
          edge={{ bottom: 'torn' }}
          tape="top"
          shadow="lift"
          tilt={-0.35}
          seed={`due-pop:${labelPrefix}`}
          className="absolute start-0 top-full z-50 mt-2.5 w-76 space-y-2.5 px-3.5 pt-4 pb-4 text-xs"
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
            <Button type="button" variant="outline" size="xs" seed="p-5m" onClick={() => applyPresetOffsetMin(5)}>
              +5分钟
            </Button>
            <Button type="button" variant="outline" size="xs" seed="p-30m" onClick={() => applyPresetOffsetMin(30)}>
              +30分钟
            </Button>
            <Button type="button" variant="outline" size="xs" seed="p-60m" onClick={() => applyPresetOffsetMin(60)}>
              +1小时
            </Button>
            <Button type="button" variant="outline" size="xs" seed="p-22h" onClick={applyTonight22}>
              今晚22:00
            </Button>
            <Button type="button" variant="outline" size="xs" seed="p-9h" onClick={applyTomorrow9}>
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
      )}
    </div>
  );
}
