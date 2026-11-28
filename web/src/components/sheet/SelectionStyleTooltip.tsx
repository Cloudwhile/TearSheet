import React, { useState } from 'react';
import type { HighlightColor, SpanFontSize } from '@/types/sheet';
import type { SpanStylePatch } from '@/lib/ink/spanRangeStyler';
import { Paper } from '@/components/ui/paper';
import { Icon } from '@/components/ui/icon';

export interface ActiveTextSelection {
  blockId: string;
  startOffset: number;
  endOffset: number;
  selectedText: string;
  anchorRect: {
    left: number;
    top: number;
    width: number;
    bottom: number;
  };
}

interface SelectionStyleTooltipProps {
  selection: ActiveTextSelection | null;
  onApplyPatch: (patch: SpanStylePatch, closeAfter?: boolean) => void;
  onClose: () => void;
}

const INK_SWATCHES: Array<{ label: string; color: string }> = [
  { label: '炭黑原墨', color: '#2a2420' },
  { label: '圆珠笔蓝', color: '#2c4f9e' },
  { label: '朱砂批红', color: '#c2412d' },
  { label: '松针墨绿', color: '#3b7a4b' },
  { label: '赤陶暖橙', color: '#df6b3c' },
  { label: '梅子紫墨', color: '#6d4cab' },
];

const HIGHLIGHT_SWATCHES: Array<{ label: string; id: HighlightColor; bg: string }> = [
  { label: '柠檬黄荧光', id: 'yellow', bg: '#f8dc4c' },
  { label: '抹茶绿荧光', id: 'green', bg: '#a7e294' },
  { label: '樱花粉荧光', id: 'pink', bg: '#f6b2ac' },
  { label: '晴空蓝荧光', id: 'blue', bg: '#a6d0f4' },
  { label: '琥珀橙荧光', id: 'orange', bg: '#f7b87e' },
];

const SIZE_OPTIONS: Array<{ id: SpanFontSize; label: string }> = [
  { id: 'sm', label: '小' },
  { id: 'normal', label: '标' },
  { id: 'lg', label: '大' },
  { id: 'xl', label: '特大' },
];

export function SelectionStyleTooltip({
  selection,
  onApplyPatch,
  onClose,
}: SelectionStyleTooltipProps) {
  const [copied, setCopied] = useState(false);

  if (!selection) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const isCompactMobile = vw < 640;
  const tooltipW = Math.min(356, vw - 16);

  // On mobile/Android, dock the toolbar away from the selected line (bottom dock, or top dock if
  // the selected text itself is near the bottom) so neither native selection handles nor OS popups
  // ever overlap the formatting buttons.
  let posStyle: React.CSSProperties;
  if (isCompactMobile) {
    const nearBottom = selection.anchorRect.bottom > vh - 230;
    posStyle = {
      position: 'fixed',
      left: `${Math.max(8, Math.round((vw - tooltipW) / 2))}px`,
      ...(nearBottom
        ? { top: 'max(0.75rem, env(safe-area-inset-top, 0px))' }
        : { bottom: 'calc(4.9rem + env(safe-area-inset-bottom, 0px))' }),
      width: `${tooltipW}px`,
      zIndex: 95,
    };
  } else {
    const centerX = selection.anchorRect.left + selection.anchorRect.width / 2;
    const clampedLeft = Math.max(8, Math.min(vw - tooltipW - 8, centerX - tooltipW / 2));
    // Prefer placing BELOW the selected text on desktop too so browser popups above never collide
    const placeAbove = selection.anchorRect.bottom + 168 > vh && selection.anchorRect.top > 168;
    const topPx = placeAbove
      ? Math.max(8, selection.anchorRect.top - 154)
      : Math.min(vh - 158, selection.anchorRect.bottom + 14);
    posStyle = {
      position: 'fixed',
      left: `${clampedLeft}px`,
      top: `${topPx}px`,
      width: `${tooltipW}px`,
      zIndex: 95,
    };
  }

  const keepSelectionOnPress = (e: React.PointerEvent | React.MouseEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag !== 'INPUT') {
      e.preventDefault();
    }
    e.stopPropagation();
  };

  const handleCopyText = () => {
    if (!selection.selectedText) return;
    void navigator.clipboard?.writeText(selection.selectedText).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      role="toolbar"
      aria-label={`文字样式工具栏（已选：${selection.selectedText.slice(0, 12)}）`}
      data-selection-tooltip="true"
      onPointerDown={keepSelectionOnPress}
      onMouseDown={keepSelectionOnPress}
      onClick={(e) => e.stopPropagation()}
      style={posStyle}
      className="animate-pop select-none"
    >
      <Paper
        stock="slip"
        rules="none"
        edge={{ bottom: 'torn' }}
        tape="top"
        shadow="lift"
        tilt={false}
        seed="selection-style-tooltip"
        className="space-y-2 px-3.5 pt-3.5 pb-3.5"
      >
        {/* Selected text excerpt + Copy + Clear + Close */}
        <div className="flex items-center justify-between gap-1.5 text-xs text-ink-soft">
          <span className="min-w-0 flex-1 truncate font-hand">
            已选：<strong className="text-ink">「{selection.selectedText.slice(0, 14)}」</strong>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleCopyText}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-xs bg-paper-shade/85 px-2 font-hand text-xs font-bold text-ink active:scale-95"
            >
              <Icon name={copied ? 'check' : 'copy'} size={13} />
              <span>{copied ? '已复制' : '复制'}</span>
            </button>
            <button
              type="button"
              onClick={() => onApplyPatch({ clearAll: true })}
              title="清除选中文字样式"
              aria-label="清除文字样式"
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-xs text-ink-muted hover:bg-paper-shade hover:text-ink active:scale-95"
            >
              <Icon name="eraser" size={14} />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="完成并关闭工具栏"
              aria-label="关闭样式工具栏"
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-xs text-ink-muted hover:bg-paper-shade hover:text-ink active:scale-95"
            >
              <Icon name="x" size={15} />
            </button>
          </div>
        </div>

        {/* Row 1: Style Toggles + Special Marks */}
        <div className="flex items-center justify-between gap-1 border-y border-dashed border-line-soft py-1.5">
          <button
            type="button"
            onClick={() => onApplyPatch({ toggleBold: true })}
            title="加粗"
            aria-label="加粗选中文字"
            className="inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-xs text-ink hover:bg-hi/55 active:bg-hi/75"
          >
            <Icon name="bold" size={16} />
          </button>
          <button
            type="button"
            onClick={() => onApplyPatch({ toggleItalic: true })}
            title="斜体"
            aria-label="斜体选中文字"
            className="inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-xs text-ink hover:bg-hi/55 active:bg-hi/75"
          >
            <Icon name="italic" size={16} />
          </button>
          <button
            type="button"
            onClick={() => onApplyPatch({ toggleUnderline: true })}
            title="下划线"
            aria-label="下划线选中文字"
            className="inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-xs text-ink hover:bg-hi/55 active:bg-hi/75"
          >
            <Icon name="underline" size={16} />
          </button>
          <button
            type="button"
            onClick={() => onApplyPatch({ toggleStrikethrough: true })}
            title="删除线"
            aria-label="删除线选中文字"
            className="inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-xs text-ink hover:bg-hi/55 active:bg-hi/75"
          >
            <Icon name="strikethrough" size={16} />
          </button>
          <button
            type="button"
            onClick={() => onApplyPatch({ toggleCircled: true })}
            title="手绘红圈重点"
            aria-label="手绘红圈重点"
            className="inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-xs text-red hover:bg-hi/55 active:bg-hi/75"
          >
            <Icon name="circle-dot" size={16} />
          </button>
          <button
            type="button"
            onClick={() => onApplyPatch({ makeRedacted: true }, true)}
            title="贴隐私黑胶带遮住"
            aria-label="贴隐私黑胶带"
            className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-xs bg-ink/8 px-2.5 text-xs font-bold text-ink hover:bg-ink hover:text-paper active:scale-95"
          >
            <Icon name="eye-off" size={14} />
            <span>贴胶带</span>
          </button>
        </div>

        {/* Row 2: Font Size + Ink Color Swatches & Arbitrary Color Picker */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="inline-flex shrink-0 items-center rounded-xs bg-paper-shade/70 p-0.5 text-xs">
            {SIZE_OPTIONS.map((sz) => (
              <button
                key={sz.id}
                type="button"
                onClick={() => onApplyPatch({ fontSize: sz.id })}
                className="min-h-7 shrink-0 cursor-pointer rounded-xs px-1.5 py-0.5 font-hand text-xs font-bold whitespace-nowrap text-ink hover:bg-paper active:bg-hi/65"
              >
                {sz.label}
              </button>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-1" aria-label="文字墨水颜色">
            <span className="shrink-0 text-[11px] whitespace-nowrap text-ink-muted">字色</span>
            {INK_SWATCHES.map((sw) => (
              <button
                key={sw.color}
                type="button"
                onClick={() =>
                  onApplyPatch({
                    textColor: sw.color === '#2a2420' ? null : sw.color,
                  })
                }
                title={sw.label}
                aria-label={sw.label}
                style={{ backgroundColor: sw.color }}
                className="size-5 shrink-0 cursor-pointer rounded-full border border-ink/25 transition-transform hover:scale-115 active:scale-95"
              />
            ))}
            <label
              title="自定义任意文字颜色"
              className="relative inline-flex size-5 cursor-pointer items-center justify-center rounded-full bg-paper-shade text-ink"
            >
              <Icon name="palette" size={13} />
              <input
                type="color"
                aria-label="自定义文字颜色"
                defaultValue="#2c4f9e"
                onChange={(e) => onApplyPatch({ textColor: e.target.value })}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>
          </div>
        </div>

        {/* Row 3: Highlighter / Arbitrary Background Color */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[11px] text-ink-muted">荧光底色</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onApplyPatch({ highlightColor: null, bgColor: null })}
              title="无底色"
              className="cursor-pointer rounded-xs border border-line px-1.5 py-0.5 text-[11px] text-ink-muted hover:text-ink"
            >
              无
            </button>
            {HIGHLIGHT_SWATCHES.map((hi) => (
              <button
                key={hi.id}
                type="button"
                onClick={() => onApplyPatch({ highlightColor: hi.id })}
                title={hi.label}
                aria-label={hi.label}
                style={{ backgroundColor: hi.bg }}
                className="h-5.5 w-6 cursor-pointer rounded-xs ring-1 ring-ink/20 transition-transform hover:scale-110 active:scale-95"
              />
            ))}
            <label
              title="自定义任意背景高亮色"
              className="relative inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-xs bg-paper-shade px-1.5 text-[11px] text-ink ring-1 ring-ink/20"
            >
              <span>自选</span>
              <input
                type="color"
                aria-label="自定义背景底色"
                defaultValue="#ffe58f"
                onChange={(e) => onApplyPatch({ bgColor: `${e.target.value}99` })}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>
          </div>
        </div>
      </Paper>
    </div>
  );
}
