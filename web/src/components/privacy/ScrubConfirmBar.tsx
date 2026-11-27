import React from 'react';
import type { PIICandidate } from '@/lib/privacy/piiScrubber';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';

interface ScrubConfirmBarProps {
  candidates: PIICandidate[];
  onToggleCandidate: (id: string) => void;
  onConfirmSend: () => void;
  onCancel: () => void;
  busy?: boolean;
}

export function ScrubConfirmBar({
  candidates,
  onToggleCandidate,
  onConfirmSend,
  onCancel,
  busy = false,
}: ScrubConfirmBarProps) {
  const activeCount = candidates.filter((c) => c.enabled).length;

  return (
    <Paper
      stock="sticky-yellow"
      rules="none"
      tape="top"
      shadow="sticky"
      tilt={-0.25}
      seed="scrub-confirm-bar"
      className="mt-3 px-4 pt-4 pb-3.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 font-hand text-sm font-bold text-ink">
          <Icon name="shield-check" size={18} className="shrink-0 text-green" />
          <span>
            端侧拦截到 {candidates.length} 处高置信度隐私（将替换为无意义占位符后再排版，轻点可取消误判）
          </span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="关闭脱敏预览"
          className="inline-flex size-8 cursor-pointer items-center justify-center text-ink-muted hover:text-ink"
        >
          <Icon name="x" size={15} />
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-2">
        {candidates.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onToggleCandidate(item.id)}
            className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 px-2.5 py-1 font-mono text-xs transition-transform active:scale-97 ${
              item.enabled
                ? 'bg-ink text-paper shadow-hair'
                : 'border border-dashed border-pencil-mark bg-paper/75 text-ink-muted line-through'
            }`}
          >
            <span className="bg-white/15 px-1 py-0.5 text-[10px]">{item.label}</span>
            <span>{item.maskedPreview}</span>
            <span className="opacity-80">{item.enabled ? '×取消脱敏' : '↺恢复'}</span>
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-dashed border-ink/15 pt-2.5">
        <span className="me-auto font-hand text-xs text-ink-soft">
          已启用 {activeCount} 项内存级占位符保护 · 原始明文不出本机
        </span>
        <Button
          type="button"
          variant="default"
          size="default"
          seed="confirm-scrub-submit"
          disabled={busy}
          onClick={onConfirmSend}
          className="min-h-11"
        >
          <Icon name="sparkles" size={15} />
          {busy ? '正在手绘落纸…' : '确认脱敏并落纸'}
        </Button>
      </div>
    </Paper>
  );
}
