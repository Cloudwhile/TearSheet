import React, { useEffect, useRef, useState } from 'react';
import type { HighlightColor, SpanFontSize } from '@/types/sheet';
import type { RichMarkState, SpanStylePatch } from '@/lib/ink/spanRangeStyler';
import { registerBackHandler } from '@/lib/native/backNavigation';
import { useVisualViewportKeyboard } from '@/hooks/useVisualViewportKeyboard';
import { Paper } from '@/components/ui/paper';
import { Icon } from '@/components/ui/icon';

export interface ActiveTextSelection {
  blockId: string;
  startOffset: number;
  endOffset: number;
  selectedText: string;
  activeMarks?: RichMarkState;
  anchorRect: {
    left: number;
    top: number;
    width: number;
    bottom: number;
  };
}

export interface ActiveEditorToolbarSession {
  kind: 'rich-block' | 'plain-meta';
  label: string;
  hasSelection: boolean;
  selectedText?: string;
  activeMarks: RichMarkState;
}

interface SelectionStyleTooltipProps {
  selection: ActiveTextSelection | null;
  editorSession?: ActiveEditorToolbarSession | null;
  onApplyPatch: (patch: SpanStylePatch, closeAfter?: boolean) => void;
  onFinishEdit?: () => void;
  onEnterEditFromSelection?: () => void;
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
  editorSession = null,
  onApplyPatch,
  onFinishEdit,
  onEnterEditFromSelection,
  onClose,
}: SelectionStyleTooltipProps) {
  const { keyboardOffsetBottom } = useVisualViewportKeyboard();
  const [copied, setCopied] = useState(false);
  const [liveMsg, setLiveMsg] = useState('');
  const [openSubPanel, setOpenSubPanel] = useState<'highlight' | 'ink-size' | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  const isEditorDocked = Boolean(editorSession);
  const visible = isEditorDocked || Boolean(selection);

  useEffect(() => {
    if (!visible) {
      setOpenSubPanel(null);
    }
  }, [visible, editorSession?.kind]);

  useEffect(() => {
    if (!visible || !openSubPanel) return;
    return registerBackHandler(55, () => {
      setOpenSubPanel(null);
      return true;
    });
  }, [openSubPanel, visible]);

  // Roving tabindex fallback when native `focusgroup` is not supported in older WebViews
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || !visible) return;
    if ('focusGroup' in HTMLElement.prototype) return;

    const getButtons = () =>
      Array.from(bar.querySelectorAll<HTMLButtonElement>('button[data-tb-item="1"]'));
    const items = getButtons();
    items.forEach((b, i) => {
      b.tabIndex = i === 0 ? 0 : -1;
    });

    const onFocusIn = (ev: FocusEvent) => {
      const target = ev.target as HTMLButtonElement | null;
      const curItems = getButtons();
      if (target && curItems.includes(target)) {
        curItems.forEach((b) => {
          b.tabIndex = b === target ? 0 : -1;
        });
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      const curItems = getButtons();
      if (curItems.length === 0) return;
      const activeIdx = curItems.indexOf(document.activeElement as HTMLButtonElement);
      if (activeIdx === -1) return;
      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx = -1;
      if (ev.key === 'ArrowRight') {
        nextIdx = (activeIdx + (rtl ? -1 : 1) + curItems.length) % curItems.length;
      } else if (ev.key === 'ArrowLeft') {
        nextIdx = (activeIdx + (rtl ? 1 : -1) + curItems.length) % curItems.length;
      } else if (ev.key === 'Home') {
        nextIdx = 0;
      } else if (ev.key === 'End') {
        nextIdx = curItems.length - 1;
      }
      if (nextIdx !== -1) {
        ev.preventDefault();
        curItems.forEach((b, i) => {
          b.tabIndex = i === nextIdx ? 0 : -1;
        });
        curItems[nextIdx]?.focus();
      }
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, editorSession?.kind, openSubPanel]);

  if (!visible) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const isCompactMobile = vw < 1024;

  const keepFocusAndSelection = (e: React.PointerEvent | React.MouseEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag !== 'INPUT') {
      e.preventDefault();
    }
    e.stopPropagation();
  };

  const marks: RichMarkState = isEditorDocked
    ? editorSession!.activeMarks
    : (selection?.activeMarks ?? {});

  const canRedact =
    Boolean(marks.hasRedacted) ||
    (isEditorDocked ? editorSession!.hasSelection : Boolean(selection));
  const currentHighlightSwatch = HIGHLIGHT_SWATCHES.find((h) => h.id === marks.highlightColor);
  const currentInkColor = marks.textColor || '#2a2420';
  const currentSize = marks.fontSize ?? 'normal';

  const handleCopyText = async () => {
    const txt = isEditorDocked ? editorSession?.selectedText : selection?.selectedText;
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopied(true);
      setLiveMsg('已复制选中文字');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setLiveMsg('复制失败');
    }
  };

  // 1. Plain-text metadata field accessory bar (Title / Subtitle / Polaroid Caption)
  if (isEditorDocked && editorSession!.kind === 'plain-meta') {
    const dockStyle: React.CSSProperties = isCompactMobile
      ? {
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: `${keyboardOffsetBottom}px`,
          zIndex: 98,
        }
      : {
          position: 'fixed',
          right: '1.5rem',
          bottom: '1.5rem',
          zIndex: 98,
        };

    return (
      <>
        <p role="status" className="sr-only">
          {liveMsg}
        </p>
        <div
          ref={toolbarRef}
          role="toolbar"
          {...({ focusgroup: 'toolbar wrap' } as React.HTMLAttributes<HTMLDivElement>)}
          aria-label="输入辅助栏"
          data-selection-tooltip="true"
          onPointerDown={keepFocusAndSelection}
          onMouseDown={keepFocusAndSelection}
          onClick={(e) => e.stopPropagation()}
          style={dockStyle}
          className="select-none"
        >
          <div
            className={`flex items-center justify-between gap-3 border-t border-pencil-mark/65 bg-slip/98 px-3.5 py-1.5 shadow-lift backdrop-blur-xs ${
              isCompactMobile
                ? keyboardOffsetBottom === 0
                  ? 'pb-[max(0.4rem,env(safe-area-inset-bottom,0px))]'
                  : ''
                : 'rounded-sm border'
            }`}
          >
            <span className="truncate font-hand text-xs text-ink-soft">
              正在编辑：<strong className="text-ink">{editorSession!.label}</strong>
            </span>
            <button
              type="button"
              data-tb-item="1"
              onClick={() => onFinishEdit?.()}
              aria-label="完成编辑并收起键盘"
              className="inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1 rounded-xs bg-ink px-3.5 font-hand text-sm font-bold text-paper shadow-2xs active:scale-95"
            >
              <Icon name="check" size={15} />
              <span>完成</span>
            </button>
          </div>
        </div>
      </>
    );
  }

  // 2. Rich formatting bar (Keyboard-Docked Editor Mode OR Reading Selection Mode)
  let containerStyle: React.CSSProperties;
  if (isEditorDocked) {
    if (isCompactMobile) {
      containerStyle = {
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: `${keyboardOffsetBottom}px`,
        zIndex: 98,
      };
    } else {
      containerStyle = {
        position: 'fixed',
        left: '50%',
        bottom: '1.25rem',
        transform: 'translateX(-50%)',
        width: `${Math.min(540, vw - 24)}px`,
        zIndex: 98,
      };
    }
  } else {
    const tooltipW = Math.min(420, vw - 16);
    if (isCompactMobile) {
      containerStyle = {
        position: 'fixed',
        left: `${Math.max(8, Math.round((vw - tooltipW) / 2))}px`,
        bottom: 'max(0.85rem, calc(0.6rem + env(safe-area-inset-bottom, 0px)))',
        width: `${tooltipW}px`,
        zIndex: 96,
      };
    } else {
      const rect = selection!.anchorRect;
      const centerX = rect.left + rect.width / 2;
      const clampedLeft = Math.max(8, Math.min(vw - tooltipW - 8, centerX - tooltipW / 2));
      const placeAbove = rect.bottom + 140 > vh && rect.top > 140;
      const topPx = placeAbove
        ? Math.max(8, rect.top - 118)
        : Math.min(vh - 122, rect.bottom + 12);
      containerStyle = {
        position: 'fixed',
        left: `${clampedLeft}px`,
        top: `${topPx}px`,
        width: `${tooltipW}px`,
        zIndex: 96,
      };
    }
  }

  return (
    <>
      <p role="status" className="sr-only">
        {liveMsg}
      </p>
      <div
        ref={toolbarRef}
        role="toolbar"
        {...({ focusgroup: 'toolbar wrap' } as React.HTMLAttributes<HTMLDivElement>)}
        aria-label="富文本排版工具栏"
        data-selection-tooltip="true"
        onPointerDown={keepFocusAndSelection}
        onMouseDown={keepFocusAndSelection}
        onClick={(e) => e.stopPropagation()}
        style={containerStyle}
        className="select-none"
      >
        {/* Secondary Pop-Up Swatch Drawer (only shown when Highlight or Aa/Ink button is toggled) */}
        {openSubPanel && (
          <div className="px-2 pb-1.5">
            <Paper
              stock="slip"
              rules="none"
              shadow="lift"
              tilt={false}
              seed="fmt-sub-palette"
              className="mx-auto max-w-lg space-y-2 border border-pencil-mark/55 px-3 py-2.5"
            >
              {openSubPanel === 'highlight' ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-hand text-xs font-bold text-ink-soft">荧光底色</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-tb-item="1"
                      aria-pressed={!marks.highlightColor && !marks.bgColor}
                      onClick={() => {
                        onApplyPatch({ highlightColor: null, bgColor: null });
                        setOpenSubPanel(null);
                      }}
                      className="inline-flex min-h-8 cursor-pointer items-center rounded-xs border border-line px-2.5 font-hand text-xs text-ink-soft aria-[pressed=true]:border-ink aria-[pressed=true]:bg-paper-shade aria-[pressed=true]:font-bold aria-[pressed=true]:text-ink"
                    >
                      无底色
                    </button>
                    {HIGHLIGHT_SWATCHES.map((hi) => (
                      <button
                        key={hi.id}
                        type="button"
                        data-tb-item="1"
                        aria-pressed={marks.highlightColor === hi.id}
                        aria-label={hi.label}
                        title={hi.label}
                        onClick={() => {
                          onApplyPatch({
                            highlightColor: marks.highlightColor === hi.id ? null : hi.id,
                          });
                          setOpenSubPanel(null);
                        }}
                        style={{ backgroundColor: hi.bg }}
                        className="size-8 cursor-pointer rounded-xs ring-1 ring-ink/25 transition-transform active:scale-95 aria-[pressed=true]:ring-2 aria-[pressed=true]:ring-ink"
                      />
                    ))}
                    <label
                      title="自选荧光底色"
                      className="relative inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-xs bg-paper-shade px-2 font-hand text-xs text-ink ring-1 ring-ink/20"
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
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-hand text-xs font-bold text-ink-soft">字号大小</span>
                    <div
                      role="group"
                      aria-label="字号大小"
                      className="inline-flex items-center gap-1 rounded-xs bg-paper-shade/80 p-0.5"
                    >
                      {SIZE_OPTIONS.map((sz) => (
                        <button
                          key={sz.id}
                          type="button"
                          data-tb-item="1"
                          aria-pressed={currentSize === sz.id}
                          onClick={() =>
                            onApplyPatch({
                              fontSize: currentSize === sz.id ? 'normal' : sz.id,
                            })
                          }
                          className="min-h-8 min-w-10 cursor-pointer rounded-xs px-2.5 font-hand text-xs font-bold text-ink-soft transition-colors aria-[pressed=true]:bg-ink aria-[pressed=true]:text-paper"
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-line-soft pt-2">
                    <span className="font-hand text-xs font-bold text-ink-soft">墨水字色</span>
                    <div className="flex items-center gap-2" role="group" aria-label="墨水字色">
                      {INK_SWATCHES.map((sw) => {
                        const isSelected =
                          currentInkColor.toLowerCase() === sw.color.toLowerCase();
                        return (
                          <button
                            key={sw.color}
                            type="button"
                            data-tb-item="1"
                            aria-pressed={isSelected}
                            title={sw.label}
                            aria-label={sw.label}
                            onClick={() =>
                              onApplyPatch({
                                textColor:
                                  isSelected || sw.color === '#2a2420' ? null : sw.color,
                              })
                            }
                            style={{ backgroundColor: sw.color }}
                            className="size-7 cursor-pointer rounded-full border border-ink/25 transition-transform active:scale-95 aria-[pressed=true]:scale-110 aria-[pressed=true]:ring-2 aria-[pressed=true]:ring-ink aria-[pressed=true]:ring-offset-1"
                          />
                        );
                      })}
                      <label
                        title="自定义文字颜色"
                        className="relative inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-paper-shade text-ink ring-1 ring-ink/25"
                      >
                        <Icon name="palette" size={14} />
                        <input
                          type="color"
                          aria-label="自定义文字颜色"
                          defaultValue={currentInkColor}
                          onChange={(e) => onApplyPatch({ textColor: e.target.value })}
                          className="absolute inset-0 cursor-pointer opacity-0"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </Paper>
          </div>
        )}

        {/* Reading-Mode Header Strip (Copy + Edit + Excerpt) */}
        {!isEditorDocked && selection && (
          <div className="mb-1 flex items-center justify-between gap-1.5 rounded-t-xs border border-b-0 border-pencil-mark/60 bg-paper px-3 py-1.5 text-xs shadow-slip">
            <span className="min-w-0 flex-1 truncate font-hand text-ink-soft">
              已选：<strong className="text-ink">「{selection.selectedText.slice(0, 14)}」</strong>
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-tb-item="1"
                onClick={() => void handleCopyText()}
                className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-xs bg-paper-shade px-2 font-hand text-xs font-bold text-ink active:scale-95"
              >
                <Icon name={copied ? 'check' : 'copy'} size={13} />
                <span>{copied ? '已复制' : '复制'}</span>
              </button>
              {onEnterEditFromSelection && (
                <button
                  type="button"
                  data-tb-item="1"
                  onClick={onEnterEditFromSelection}
                  className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-xs bg-hi/65 px-2 font-hand text-xs font-bold text-ink active:scale-95"
                >
                  <Icon name="pencil" size={12} />
                  <span>改字</span>
                </button>
              )}
              <button
                type="button"
                data-tb-item="1"
                onClick={onClose}
                aria-label="关闭样式工具栏"
                title="关闭工具栏"
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-xs text-ink-muted hover:bg-paper-shade hover:text-ink"
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Primary Single-Row Formatting Strip */}
        <div
          className={`flex items-center justify-between gap-1 border-t border-pencil-mark/70 bg-slip/98 px-1.5 py-1 shadow-lift backdrop-blur-xs sm:gap-1.5 sm:px-2 ${
            isEditorDocked && isCompactMobile
              ? keyboardOffsetBottom === 0
                ? 'pb-[max(0.35rem,env(safe-area-inset-bottom,0px))]'
                : ''
              : 'rounded-xs border'
          }`}
        >
          <div
            role="group"
            aria-label="文字样式与重点标记"
            className="flex min-w-0 flex-1 snap-x snap-proximity items-center gap-0.5 overflow-x-auto pe-2 [mask-image:linear-gradient(to_right,black_calc(100%-10px),transparent)] [scrollbar-width:none] sm:pe-0 sm:[mask-image:none] [&::-webkit-scrollbar]:hidden"
          >
            <button
              type="button"
              data-tb-item="1"
              aria-pressed={Boolean(marks.bold)}
              onClick={() => onApplyPatch({ toggleBold: true })}
              title="加粗"
              aria-label="加粗"
              className="inline-flex min-h-10 min-w-9 shrink-0 snap-start cursor-pointer items-center justify-center rounded-xs text-ink transition-colors sm:min-w-10 aria-[pressed=true]:bg-hi/85 aria-[pressed=true]:ring-1 aria-[pressed=true]:ring-ink/40"
            >
              <Icon name="bold" size={16} />
            </button>

            <button
              type="button"
              data-tb-item="1"
              aria-pressed={Boolean(marks.italic)}
              onClick={() => onApplyPatch({ toggleItalic: true })}
              title="斜体"
              aria-label="斜体"
              className="inline-flex min-h-10 min-w-9 shrink-0 snap-start cursor-pointer items-center justify-center rounded-xs text-ink transition-colors sm:min-w-10 aria-[pressed=true]:bg-hi/85 aria-[pressed=true]:ring-1 aria-[pressed=true]:ring-ink/40"
            >
              <Icon name="italic" size={16} />
            </button>

            <button
              type="button"
              data-tb-item="1"
              aria-pressed={Boolean(marks.underline)}
              onClick={() => onApplyPatch({ toggleUnderline: true })}
              title="下划线"
              aria-label="下划线"
              className="inline-flex min-h-10 min-w-9 shrink-0 snap-start cursor-pointer items-center justify-center rounded-xs text-ink transition-colors sm:min-w-10 aria-[pressed=true]:bg-hi/85 aria-[pressed=true]:ring-1 aria-[pressed=true]:ring-ink/40"
            >
              <Icon name="underline" size={16} />
            </button>

            <button
              type="button"
              data-tb-item="1"
              aria-pressed={Boolean(marks.strikethrough)}
              onClick={() => onApplyPatch({ toggleStrikethrough: true })}
              title="删除线"
              aria-label="删除线"
              className="inline-flex min-h-10 min-w-9 shrink-0 snap-start cursor-pointer items-center justify-center rounded-xs text-ink transition-colors sm:min-w-10 aria-[pressed=true]:bg-hi/85 aria-[pressed=true]:ring-1 aria-[pressed=true]:ring-ink/40"
            >
              <Icon name="strikethrough" size={16} />
            </button>

            <span
              role="separator"
              aria-orientation="vertical"
              className="mx-0.5 h-5 shrink-0 border-l border-dashed border-line-soft"
            />

            {/* Highlighter Swatch Drawer Trigger */}
            <button
              type="button"
              data-tb-item="1"
              aria-pressed={Boolean(marks.highlightColor || marks.bgColor)}
              aria-expanded={openSubPanel === 'highlight'}
              onClick={() =>
                setOpenSubPanel((prev) => (prev === 'highlight' ? null : 'highlight'))
              }
              title="荧光笔底色"
              aria-label="荧光笔底色"
              className="inline-flex min-h-10 shrink-0 snap-start cursor-pointer items-center gap-1 rounded-xs px-1.5 font-hand text-xs font-bold text-ink transition-colors sm:px-2 aria-[expanded=true]:bg-paper-shade aria-[pressed=true]:bg-hi/60"
            >
              <span
                style={{
                  backgroundColor:
                    currentHighlightSwatch?.bg || marks.bgColor || '#f8dc4c',
                }}
                className="size-3.5 rounded-2xs border border-ink/35 sm:size-4"
              />
              <span>荧光</span>
            </button>

            {/* Font Size & Ink Color Drawer Trigger */}
            <button
              type="button"
              data-tb-item="1"
              aria-expanded={openSubPanel === 'ink-size'}
              onClick={() =>
                setOpenSubPanel((prev) => (prev === 'ink-size' ? null : 'ink-size'))
              }
              title="字号与字色"
              aria-label="字号与字色"
              className="inline-flex min-h-10 shrink-0 snap-start cursor-pointer items-center gap-1 rounded-xs px-1.5 font-hand text-sm font-bold text-ink transition-colors sm:px-2 aria-[expanded=true]:bg-paper-shade"
            >
              <span
                style={{
                  color: currentInkColor,
                  borderBottom: `2.5px solid ${currentInkColor}`,
                }}
                className="leading-none"
              >
                Aa
              </span>
              {currentSize !== 'normal' && (
                <span className="rounded-2xs bg-ink/10 px-1 text-[10px] text-ink">
                  {SIZE_OPTIONS.find((s) => s.id === currentSize)?.label}
                </span>
              )}
            </button>

            {/* Hand-Drawn Red Circle Toggle */}
            <button
              type="button"
              data-tb-item="1"
              aria-pressed={Boolean(marks.circled)}
              onClick={() => onApplyPatch({ toggleCircled: true })}
              title="手绘红圈重点"
              aria-label="手绘红圈重点"
              className="inline-flex min-h-10 min-w-9 shrink-0 snap-start cursor-pointer items-center justify-center rounded-xs text-red transition-colors sm:min-w-10 aria-[pressed=true]:bg-red/15 aria-[pressed=true]:ring-1 aria-[pressed=true]:ring-red/45"
            >
              <Icon name="circle-dot" size={16} />
            </button>

            {/* Privacy Masking Tape (active when text is selected OR touching/selecting existing tape) */}
            <button
              type="button"
              data-tb-item="1"
              aria-pressed={Boolean(marks.hasRedacted)}
              aria-disabled={!canRedact}
              onClick={() => {
                if (!canRedact) {
                  setLiveMsg('请先选中需要遮住的文字再贴隐私胶带');
                  return;
                }
                onApplyPatch({ makeRedacted: true }, !isEditorDocked);
              }}
              title={
                marks.hasRedacted
                  ? '撕掉隐私黑胶带恢复文字'
                  : canRedact
                    ? '给选中文字贴隐私黑胶带'
                    : '请先选中文字再贴胶带'
              }
              aria-label={marks.hasRedacted ? '撕掉隐私胶带' : '贴隐私黑胶带'}
              className={`inline-flex min-h-10 shrink-0 snap-start cursor-pointer items-center gap-1 rounded-xs px-1.5 font-hand text-xs font-bold transition-colors sm:px-2 ${
                marks.hasRedacted
                  ? 'bg-ink text-paper ring-1 ring-ink'
                  : canRedact
                    ? 'bg-ink/8 text-ink hover:bg-ink hover:text-paper active:scale-95'
                    : 'text-ink-muted/45'
              }`}
            >
              <Icon name="eye-off" size={14} />
              <span>{marks.hasRedacted ? '撕胶带' : '胶带'}</span>
            </button>

            {/* Clear Styles */}
            <button
              type="button"
              data-tb-item="1"
              onClick={() => onApplyPatch({ clearAll: true })}
              title="清除文字样式"
              aria-label="清除文字样式"
              className="inline-flex min-h-10 min-w-9 shrink-0 snap-start cursor-pointer items-center justify-center rounded-xs text-ink-muted hover:bg-paper-shade hover:text-ink"
            >
              <Icon name="eraser" size={15} />
            </button>
          </div>

          {isEditorDocked && (
            <>
              <span
                role="separator"
                aria-orientation="vertical"
                className="h-6 shrink-0 border-l border-pencil-mark/50"
              />
              <button
                type="button"
                data-tb-item="1"
                onClick={() => {
                  setOpenSubPanel(null);
                  onFinishEdit?.();
                }}
                aria-label="完成编辑并收起键盘"
                title="完成编辑并收起键盘"
                className="inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1 rounded-xs bg-ink px-2.5 font-hand text-sm font-bold text-paper shadow-2xs active:scale-95 sm:px-3"
              >
                <Icon name="check" size={15} />
                <span>完成</span>
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
