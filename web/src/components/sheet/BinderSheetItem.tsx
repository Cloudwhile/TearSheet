import React from 'react';
import type { Block, PaperStock, TearSheet } from '@/types/sheet';
import type { EdgeSpec } from '@/lib/ink/paper/edges';
import type { RuleName, StockName } from '@/lib/ink/paper/stocks';
import { createSeededRng } from '@/lib/ink/seededInk';
import { Paper } from '@/components/ui/paper';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import { StickerDecoration } from '@/components/ink/PaperPrimitives';
import { formatDeadlineBadge } from '@/lib/reminder/deadlineAlarm';

export const BINDER_STOCK_BADGE: Record<PaperStock, string> = {
  lined: '横线活页',
  grid: '方格活页',
  dot: '点阵便笺',
  receipt: '锯齿小票',
  confidential_kraft: '机密牛皮',
};

const BINDER_SHEET_SPEC: Record<
  PaperStock,
  {
    stock: StockName;
    rules: RuleName;
    edge: EdgeSpec;
  }
> = {
  lined: { stock: 'paper', rules: 'pad', edge: { bottom: 'torn' } },
  grid: { stock: 'graph', rules: 'graph', edge: { bottom: 'torn' } },
  dot: { stock: 'dot-grid', rules: 'dots', edge: { bottom: 'torn' } },
  receipt: { stock: 'pad', rules: 'pad', edge: { top: 'perf', bottom: 'zig' } },
  confidential_kraft: { stock: 'kraft', rules: 'ruled-hand', edge: 'deckle' },
};

export interface BinderSheetScatter {
  angleDeg: number;
  offsetX: number;
  peekStepPx: number;
  hasCornerTape: boolean;
  hasClip: boolean;
}

export function computeBinderSheetScatter(seed: number, index: number): BinderSheetScatter {
  const rng = createSeededRng((seed ^ ((index + 1) * 0x9e3779b1)) >>> 0);
  const sign = index % 2 === 0 ? -1 : 1;
  const magDeg = 1.2 + rng() * 1.25;
  const angleDeg = Number((sign * magDeg).toFixed(2));

  const xSign = index % 2 === 0 ? -1 : 1;
  const offsetX = Math.round(xSign * (3 + rng() * 7) + (rng() - 0.5) * 3);

  const peekStepPx = Math.round(62 + rng() * 12);
  const propRoll = (seed + index * 7) % 5;

  return {
    angleDeg,
    offsetX,
    peekStepPx,
    hasCornerTape: propRoll === 1,
    hasClip: propRoll === 3,
  };
}

export function plainBinderBlockText(block: Block): string {
  return (
    (block.spans ?? [])
      .map((s) => (s.kind === 'redacted' || s.masked ? '▪▪▪' : s.text ?? ''))
      .join('')
      .trim() || '待办事项'
  );
}

interface BinderSheetItemProps {
  sheet: TearSheet;
  index: number;
  variant: 'cascade' | 'shelf';
  isActive?: boolean;
  isPeeking?: boolean;
  isFrontMost?: boolean;
  onActivate: () => void;
}

export function BinderSheetItem({
  sheet,
  index,
  variant,
  isActive = false,
  isPeeking = false,
  isFrontMost = false,
  onActivate,
}: BinderSheetItemProps) {
  const spec = BINDER_SHEET_SPEC[sheet.stock];
  const scatter = computeBinderSheetScatter(sheet.seed, index);
  const todos = sheet.blocks.filter((b) => b.type === 'todo');
  const done = todos.filter((b) => b.checked).length;
  const previewRows = sheet.blocks
    .filter((b) => b.type !== 'divider' && b.type !== 'polaroid')
    .slice(0, 2);
  const stickerName = sheet.stickers?.[0]?.name ?? 'stubby_wave';
  const isKraft = sheet.stock === 'confidential_kraft';
  const displayTitle =
    sheet.title.trim() || (sheet.sheetKind === 'memo' ? '无标题备忘录' : '无标题待办');
  const showTopBinderClip =
    !sheet.shareMeta && (isFrontMost || (variant === 'shelf' && isActive));
  const customTintVars: React.CSSProperties | undefined =
    !isKraft && sheet.customBgColor
      ? ({
          '--ll-paper': sheet.customBgColor,
          '--ll-graph': sheet.customBgColor,
          '--ll-card': sheet.customBgColor,
          '--ll-pad': sheet.customBgColor,
          '--ll-slip': sheet.customBgColor,
          '--ll-stock': sheet.customBgColor,
        } as React.CSSProperties)
      : undefined;

  return (
    <Paper
      stock={spec.stock}
      rules={spec.rules}
      edge={sheet.shareMeta ? { top: 'torn', bottom: 'torn' } : spec.edge}
      curl={isFrontMost || isActive}
      tape={isKraft ? 'corner' : scatter.hasCornerTape && variant === 'shelf' && !showTopBinderClip ? 'top' : false}
      tapeKind={isKraft ? 'kraft' : 'washi-dots'}
      fastener={showTopBinderClip ? 'binder-clip' : false}
      fastenerClassName="-top-8 left-1/2 -ml-[22px] scale-85"
      shadow={isPeeking || isActive ? 'lift' : 'paper'}
      tilt={false}
      seed={`binder-${variant}:${sheet.id}`}
      style={customTintVars}
      className={`relative flex flex-col justify-between overflow-hidden px-4 ${
        variant === 'cascade' ? 'h-full pt-3 pb-4' : 'min-h-[7.25rem] pt-3.5 pb-4'
      }`}
    >
      {!isKraft && sheet.customBgImage && (
        <span
          aria-hidden="true"
          style={{
            backgroundImage: `url("${sheet.customBgImage.replace(/"/g, '\\"')}")`,
            opacity: Math.max(0.08, Math.min(0.65, 1 - (sheet.customBgVeil ?? 0.72))),
          }}
          className="pointer-events-none absolute inset-0 z-0 bg-cover bg-center bg-no-repeat"
        />
      )}
      {variant === 'shelf' && isActive && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute end-3 top-2.5 rounded-xs bg-hi/85 px-1.5 py-0.5 font-hand text-[11px] font-bold text-ink"
        >
          当前展阅
        </span>
      )}

      <div className="relative z-10 flex min-h-9 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {isKraft && <Icon name="lock" size={14} className="shrink-0 text-red" />}
          <span
            className={`truncate font-script leading-snug font-bold text-ink ${
              variant === 'cascade' ? 'text-[1.18rem]' : 'text-[1.14rem]'
            } ${isPeeking || (variant === 'shelf' && isActive) ? 'bg-hi/65 px-1' : ''}`}
          >
            {displayTitle}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {variant === 'cascade' && isPeeking ? (
            <Badge variant="secondary" size="sm" seed={`peek-go:${sheet.id}`}>
              再点展开 →
            </Badge>
          ) : (
            !(variant === 'shelf' && isActive) && (
              <Badge
                variant={
                  sheet.shareMeta
                    ? 'secondary'
                    : sheet.sheetKind === 'memo'
                      ? 'secondary'
                      : 'outline'
                }
                size="sm"
                seed={`b-chip:${sheet.id}`}
              >
                {sheet.shareMeta
                  ? sheet.shareMeta.hasPassword
                    ? '密码分享中'
                    : '在线分享中'
                  : sheet.sheetKind === 'memo'
                    ? '普通备忘'
                    : BINDER_STOCK_BADGE[sheet.stock]}
              </Badge>
            )
          )}
        </div>
      </div>

      <div className="relative z-10 flex items-end justify-between gap-2 pt-1">
        <div className="min-w-0 flex-1 space-y-1">
          {previewRows.length === 0 && (
            <div className="font-hand text-[13.5px] text-pencil-text">暂无条目，点击开始记录</div>
          )}
          {previewRows.map((row) => (
            <div key={row.id} className="flex min-w-0 items-center gap-1.5">
              {row.type === 'todo' ? (
                <Icon
                  name={row.checked ? 'square-check' : 'square'}
                  size={13}
                  seed={`chk:${row.id}`}
                  className={row.checked ? 'shrink-0 text-check-ink' : 'shrink-0 text-ink-soft'}
                />
              ) : (
                <Icon name="minus" size={12} className="shrink-0 text-pencil-mark" />
              )}
              <span
                className={`truncate font-hand text-[14px] leading-5.5 ${
                  row.checked ? 'text-ink-muted line-through' : 'text-ink-soft'
                }`}
              >
                {plainBinderBlockText(row)}
              </span>
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-1 pt-1 text-xs">
            <span className="ll-num inline-flex items-center gap-1.5 text-ink-muted">
              {sheet.sheetKind === 'memo' ? (
                <span>{sheet.blocks.length} 段内容</span>
              ) : (
                <span>
                  已完成 {done}/{todos.length}
                </span>
              )}
              {sheet.dueAt && (
                <span className="inline-flex items-center gap-0.5 font-bold text-marker">
                  <Icon name="timer" size={12} />
                  {formatDeadlineBadge(sheet.dueAt).text.split(' ')[0]}
                </span>
              )}
            </span>
          </div>
        </div>

        {variant === 'cascade' && (
          <div className="shrink-0 pb-0.5">
            <StickerDecoration name={stickerName} seed={sheet.seed} size={38} />
          </div>
        )}
      </div>

      <button
        type="button"
        aria-expanded={variant === 'cascade' ? isPeeking : undefined}
        aria-current={variant === 'shelf' && isActive ? 'true' : undefined}
        aria-label={
          variant === 'cascade'
            ? isPeeking
              ? `打开活页：${displayTitle}`
              : `预览活页：${displayTitle}`
            : `切换到活页：${displayTitle}`
        }
        onClick={onActivate}
        className="absolute inset-0 z-20 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
      />
    </Paper>
  );
}
