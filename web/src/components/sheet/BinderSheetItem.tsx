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
  receipt: '手撕便条',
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
  lined: { stock: 'paper', rules: 'ruled', edge: { bottom: 'torn' } },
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
  const magDeg = 1.25 + rng() * 1.35;
  const angleDeg = Number((sign * magDeg).toFixed(2));

  const xSign = index % 2 === 0 ? -1 : 1;
  const offsetX = Math.round(xSign * (4 + rng() * 8) + (rng() - 0.5) * 3);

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

function BinderPunchHoles({ count = 3 }: { count?: 2 | 3 }) {
  const positions = count === 3 ? ['18px', '50%', 'calc(100% - 22px)'] : ['20px', 'calc(100% - 24px)'];
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 start-2.5 z-10 w-5 select-none"
    >
      {positions.map((topPos, i) => (
        <span
          key={i}
          style={{
            top: topPos,
            transform: i === 1 && count === 3 ? 'translateY(-50%)' : undefined,
            boxShadow:
              '0 0 0 3px var(--ll-photo), 0 0 0 3.7px rgb(58 44 30 / 0.18), inset 1px 1.5px 2.5px rgb(42 36 32 / 0.42)',
            backgroundColor: 'var(--ll-desk-deep)',
          }}
          className="absolute start-1 block size-2.5 rounded-full"
        />
      ))}
    </div>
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

  return (
    <Paper
      stock={spec.stock}
      rules={spec.rules}
      edge={spec.edge}
      curl={isFrontMost || isActive}
      tape={isKraft ? 'corner' : scatter.hasCornerTape && variant === 'shelf' ? 'top' : false}
      tapeKind={isKraft ? 'kraft' : 'washi-dots'}
      fastener={scatter.hasClip && (isFrontMost || variant === 'shelf') ? 'clip' : false}
      fastenerTone="tomato"
      shadow={isPeeking || isActive ? 'lift' : 'paper'}
      tilt={false}
      seed={`binder-${variant}:${sheet.id}`}
      className={`relative flex flex-col justify-between ps-10 pe-4 ${
        variant === 'cascade' ? 'h-full pt-2.5 pb-4' : 'min-h-[7.25rem] pt-3 pb-4'
      }`}
    >
      <BinderPunchHoles count={variant === 'cascade' ? 3 : 2} />
      {sheet.stock !== 'lined' && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-2 start-8 border-s border-rule-red/55"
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
            {sheet.title}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {variant === 'cascade' && isPeeking ? (
            <Badge variant="secondary" size="sm" seed={`peek-go:${sheet.id}`}>
              再点打开整张纸 →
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
                  ? `协作 v${sheet.shareMeta.rev}`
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
                <span>随笔备忘 · {sheet.blocks.length} 段</span>
              ) : (
                <span>
                  已勾 {done}/{todos.length} 项
                </span>
              )}
              {sheet.dueAt && (
                <span className="inline-flex items-center gap-0.5 font-bold text-marker">
                  <Icon name="timer" size={12} />
                  {formatDeadlineBadge(sheet.dueAt).text.split(' ')[0]}
                </span>
              )}
            </span>

            {variant === 'cascade' && (
              <span className="font-hand text-xs font-bold text-ink-you">
                {isPeeking ? '再次轻点铺开活页 →' : '轻点抽起看内容'}
              </span>
            )}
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
              ? `再次点击进入活页：${sheet.title}`
              : `抽起预览活页：${sheet.title}`
            : `切换到活页：${sheet.title}`
        }
        onClick={onActivate}
        className="absolute inset-0 z-20 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
      />
    </Paper>
  );
}
