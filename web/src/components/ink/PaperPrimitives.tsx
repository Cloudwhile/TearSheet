import React, { useEffect, useRef, useState } from 'react';
import type {
  HighlightColor,
  ImageBlock,
  ImageMask,
  Span,
  StampTone,
  StickerName as TearStickerName,
} from '@/types/sheet';
import { Checkbox } from '@/components/ui/checkbox';
import { Annotate } from '@/components/ui/annotate';
import { Tape } from '@/components/ui/tape';
import { Stamp } from '@/components/ui/stamp';
import { Sticker, type StickerName as InkStickerName } from '@/components/ui/sticker';
import { Mascot, type MascotPose } from '@/components/ui/mascot';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { fetchRelayImageAsDataUrl, resolveRelayAssetUrl } from '@/lib/relay/relayClient';

export function HandCheckbox({
  checked,
  onChange,
  seed,
  labelForA11y,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  seed: number;
  labelForA11y: string;
  disabled?: boolean;
}) {
  return (
    <span className="inline-flex min-h-[44px] min-w-[40px] shrink-0 items-center justify-center">
      <Checkbox
        checked={checked}
        disabled={disabled}
        seed={seed}
        aria-label={labelForA11y}
        onCheckedChange={(v) => onChange(v === true)}
        className="size-5 cursor-pointer"
      />
    </span>
  );
}

const ANNOTATE_TONES: Record<HighlightColor, 'yellow' | 'green' | 'pink' | 'blue' | 'orange'> = {
  yellow: 'yellow',
  green: 'green',
  pink: 'pink',
  blue: 'blue',
  orange: 'orange',
};

const FONT_SIZE_CLASS: Record<string, string> = {
  sm: 'text-[13.5px] leading-5',
  normal: '',
  lg: 'text-[20px] leading-8',
  xl: 'text-[24px] leading-9',
};

export function InlineSpanView({
  span,
  seed,
  canPeekRedacted,
  charStart,
  charEnd,
  onUnredact,
  onRemoveRedacted,
}: {
  span: Span;
  seed: number;
  canPeekRedacted: boolean;
  charStart?: number;
  charEnd?: number;
  onUnredact?: () => void;
  onRemoveRedacted?: () => void;
}) {
  const [peeked, setPeeked] = useState(false);

  if (span.kind === 'redacted' || span.masked) {
    const charLen = Math.max(4, Math.min(24, span.len ?? span.text?.length ?? 8));
    const tapeLength = Math.min(176, Math.max(76, Math.round(charLen * 9.5)));
    const hasLocalPlaintext = canPeekRedacted && Boolean(span.text);

    if (hasLocalPlaintext && peeked) {
      return (
        <span className="mx-0.5 inline-flex min-h-[30px] items-center gap-1 rounded border border-dashed border-pencil-mark bg-sticky-yellow/65 px-2 py-0.5 align-middle font-hand text-[15px] font-bold text-ink">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPeeked(false);
            }}
            title="点击重新贴上隐私胶带遮住"
            className="inline-flex cursor-pointer items-center gap-1 text-ink active:scale-95"
          >
            <span>{span.text}</span>
            <Icon name="eye-off" size={13} className="text-ink-soft" />
          </button>
          {onUnredact && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setPeeked(false);
                onUnredact();
              }}
              title="撕掉隐私胶带，恢复为普通文字"
              aria-label="撕掉隐私胶带恢复原文"
              className="ms-0.5 inline-flex min-h-6 cursor-pointer items-center rounded-2xs border border-pencil-mark/60 bg-paper px-1.5 font-hand text-xs font-bold text-ink-soft hover:border-ink hover:text-ink active:scale-95"
            >
              撕掉胶带
            </button>
          )}
          {onRemoveRedacted && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setPeeked(false);
                onRemoveRedacted();
              }}
              title="连同文字整块删除"
              aria-label="删除此块隐私内容"
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-2xs text-red hover:bg-red/12 active:scale-95"
            >
              <Icon name="x" size={13} />
            </button>
          )}
        </span>
      );
    }

    const darkTapeVars = {
      '--ll-tape': '#1c1815',
      '--ll-kraft': '#1c1815',
      '--ll-tape-edge': 'rgba(255, 248, 236, 0.24)',
    } as React.CSSProperties;

    if (hasLocalPlaintext) {
      return (
        <button
          type="button"
          onClick={() => setPeeked(true)}
          title="点击查看被遮住的内容（对外分享时会自动隐去）"
          aria-label="已遮住隐私内容，点击查看"
          style={darkTapeVars}
          className="group relative mx-1 inline-flex h-7 items-center justify-center align-middle transition-transform hover:-rotate-1 active:scale-95"
        >
          <Tape
            kind="masking"
            ends="saw"
            length={tapeLength}
            height={24}
            angle={-0.8}
            seed={`redacted:${seed}`}
          />
          <span className="pointer-events-none absolute inset-0 z-10 inline-flex items-center justify-center gap-1 font-mono text-[11px] font-medium tracking-wider text-[#f7f2e8] opacity-90 group-hover:opacity-100">
            <Icon name="eye" size={12} />
            查看
          </span>
        </button>
      );
    }

    return (
      <span
        role="img"
        aria-label="已遮住的隐私内容"
        style={darkTapeVars}
        className="relative mx-1 inline-flex h-6 items-center justify-center align-middle select-none"
      >
        <Tape
          kind="masking"
          ends="saw"
          length={tapeLength}
          height={23}
          angle={-0.6}
          seed={`stripped:${seed}`}
        />
      </span>
    );
  }

  const decorations: string[] = [];
  if (span.underline) decorations.push('underline');
  if (span.strikethrough) decorations.push('line-through');

  const richClass = [
    span.bold ? 'font-bold' : '',
    span.italic ? 'italic' : '',
    decorations.join(' '),
    span.underline ? 'decoration-2 underline-offset-4' : '',
    FONT_SIZE_CLASS[span.fontSize ?? 'normal'] ?? '',
    span.bgColor ? 'rounded-[2px] px-0.5' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const inlineStyle: React.CSSProperties = {};
  if (span.textColor) inlineStyle.color = span.textColor;
  if (span.bgColor) inlineStyle.backgroundColor = span.bgColor;

  const offsetAttrs =
    charStart !== undefined && charEnd !== undefined
      ? { 'data-char-start': charStart, 'data-char-end': charEnd }
      : {};

  if (span.kind === 'highlight') {
    return (
      <Annotate
        type="highlight"
        color={ANNOTATE_TONES[span.color ?? 'yellow'] ?? 'yellow'}
        seed={`hi:${seed}`}
        className="mx-0.5 px-0.5"
      >
        <span {...offsetAttrs} style={inlineStyle} className={richClass || undefined}>
          {span.text}
        </span>
      </Annotate>
    );
  }

  if (span.kind === 'circled') {
    return (
      <Annotate
        type="circle"
        color="red"
        seed={`cir:${seed}`}
        className="mx-1 px-1 font-bold"
      >
        <span {...offsetAttrs} style={inlineStyle} className={richClass || undefined}>
          {span.text}
        </span>
      </Annotate>
    );
  }

  return (
    <span {...offsetAttrs} style={inlineStyle} className={richClass || undefined}>
      {span.text}
    </span>
  );
}

const STAMP_INK_MAP: Record<StampTone, 'red' | 'ink-you' | 'green' | 'ink'> = {
  red: 'red',
  marker: 'red',
  green: 'green',
  blue: 'ink-you',
};

function inferInkFromColor(color?: string, fallback: StampTone = 'red'): 'red' | 'ink-you' | 'green' | 'ink' {
  if (!color) return STAMP_INK_MAP[fallback];
  const lower = color.toLowerCase();
  if (lower.includes('2b69') || lower.includes('2a64') || lower.includes('3b7a') || lower.includes('5ec2')) {
    return 'green';
  }
  if (lower.includes('2340') || lower.includes('2c4f') || lower.includes('7ba3') || lower.includes('1f5f')) {
    return 'ink-you';
  }
  if (lower.includes('6b4c') || lower.includes('2621') || lower.includes('2a24')) {
    return 'ink';
  }
  return 'red';
}

export function RubberStamp({
  label,
  tone = 'red',
  subLabel,
  customColor,
  imageDataUrl,
  seed = 1,
  compact = false,
  onInspectImage,
}: {
  label: string;
  tone?: StampTone;
  subLabel?: string;
  customColor?: string;
  imageDataUrl?: string;
  seed?: number;
  compact?: boolean;
  onInspectImage?: () => void;
}) {
  if (imageDataUrl) {
    const borderInk = customColor || '#c2412d';
    const deg = (((seed * 37) % 36) - 18) / 10;
    const inner = (
      <>
        <img
          src={imageDataUrl}
          alt={label || '印章图案'}
          className={`${compact ? 'size-9' : 'size-11'} shrink-0 rounded-2xs object-contain`}
        />
        {(Boolean(label.trim()) || Boolean(subLabel)) && (
          <span className="flex flex-col pr-0.5 text-left leading-tight">
            {Boolean(label.trim()) && (
              <span className="font-hand text-xs font-bold">{label}</span>
            )}
            {subLabel && (
              <span className="font-hand text-[10px] opacity-85">{subLabel}</span>
            )}
          </span>
        )}
      </>
    );

    if (onInspectImage) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onInspectImage();
          }}
          title="点击查看印章内大图"
          aria-label={label ? `点击查看图片印章大图：${label}` : '点击查看图片印章大图'}
          style={{
            borderColor: borderInk,
            color: borderInk,
            transform: `rotate(${deg.toFixed(1)}deg)`,
            backgroundColor: `color-mix(in oklab, ${borderInk} 8%, #fffdf8)`,
          }}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border-2 px-1.5 py-1 align-middle shadow-2xs transition-transform select-none hover:scale-105 active:scale-95"
        >
          {inner}
        </button>
      );
    }

    return (
      <span
        role="img"
        aria-label={label ? `图片印章：${label}` : '图片印章'}
        style={{
          borderColor: borderInk,
          color: borderInk,
          transform: `rotate(${deg.toFixed(1)}deg)`,
          backgroundColor: `color-mix(in oklab, ${borderInk} 8%, #fffdf8)`,
        }}
        className="inline-flex items-center gap-1.5 rounded-sm border-2 px-1.5 py-1 align-middle shadow-2xs select-none"
      >
        {inner}
      </span>
    );
  }

  const ink = customColor ? 'red' : inferInkFromColor(customColor, tone);
  const charCount = Array.from(label).length;
  const baseW = compact ? 92 : 112;
  const w = Math.max(baseW, charCount * (compact ? 17 : 20) + 28);
  const h = compact ? (subLabel ? 38 : 32) : subLabel ? 46 : 40;

  return (
    <Stamp
      text={label}
      sub={subLabel}
      shape="rect"
      ink={ink}
      w={w}
      h={h}
      ghost={!compact}
      dashed={label === '存疑' || label === '待办'}
      seed={`stamp:${seed}:${label}:${subLabel ?? ''}`}
      style={
        customColor
          ? ({
              '--ll-red': customColor,
              '--ll-stamp-fill-red': `color-mix(in srgb, ${customColor} 28%, transparent)`,
            } as React.CSSProperties)
          : undefined
      }
      className="inline-block align-middle"
    />
  );
}

const STICKER_MAP: Record<
  TearStickerName,
  { kind: 'sticker'; name: InkStickerName } | { kind: 'mascot'; pose: MascotPose }
> = {
  stubby_wave: { kind: 'mascot', pose: 'wave' },
  lock_wax: { kind: 'mascot', pose: 'halt' },
  pin: { kind: 'sticker', name: 'tape-roll' },
  star: { kind: 'sticker', name: 'rating-five' },
  coffee: { kind: 'sticker', name: 'coffee-to-go' },
  cart: { kind: 'sticker', name: 'boba-tea' },
  clock: { kind: 'sticker', name: 'wip' },
  book: { kind: 'sticker', name: 'notebook' },
  sparkle: { kind: 'sticker', name: 'new' },
  check_seal: { kind: 'sticker', name: 'done' },
  paperclip: { kind: 'sticker', name: 'stapler' },
  bulb: { kind: 'sticker', name: 'desk-lamp' },
  megaphone: { kind: 'sticker', name: 'party-popper' },
  box_package: { kind: 'mascot', pose: 'carry' },
  key: { kind: 'sticker', name: 'magnifier' },
  heart: { kind: 'sticker', name: 'envelope-heart' },
  flag: { kind: 'sticker', name: 'number-one' },
  rice_bowl: { kind: 'sticker', name: 'pizza-slice' },
  camera: { kind: 'mascot', pose: 'sketch' },
  calendar: { kind: 'sticker', name: 'notebook' },
  tag: { kind: 'sticker', name: 'highlighter' },
  scissors: { kind: 'sticker', name: 'scissors' },
  lightning: { kind: 'sticker', name: 'rocket' },
  umbrella: { kind: 'sticker', name: 'cloud-smile' },
  leaf: { kind: 'sticker', name: 'potted-plant' },
  coin: { kind: 'sticker', name: 'calculator' },
  headphones: { kind: 'sticker', name: 'cat-loaf' },
  pencil: { kind: 'sticker', name: 'pencil-cup' },
  paper_plane: { kind: 'sticker', name: 'rocket' },
  bell: { kind: 'sticker', name: 'party-popper' },
  thumbtack: { kind: 'sticker', name: 'cactus' },
  moon: { kind: 'mascot', pose: 'sleep' },
  sun: { kind: 'sticker', name: 'sun-shades' },
  chat_note: { kind: 'sticker', name: 'smiley' },
  folder: { kind: 'sticker', name: 'ruler' },
  trophy: { kind: 'sticker', name: 'first-place' },
};

export function StickerDecoration({
  name,
  seed,
  size = 56,
  className = '',
}: {
  name: TearStickerName;
  seed: number;
  size?: number;
  className?: string;
}) {
  const mapped = STICKER_MAP[name] ?? { kind: 'sticker', name: 'smiley' };
  if (mapped.kind === 'mascot') {
    return (
      <Mascot
        pose={mapped.pose}
        size={size}
        seed={`mascot:${seed}:${name}`}
        className={className}
      />
    );
  }
  return (
    <Sticker
      name={mapped.name}
      size={size}
      peel
      seed={`sticker:${seed}:${name}`}
      className={className}
    />
  );
}

const WASHI_TAPE_MAP: Record<
  NonNullable<ImageBlock['washiColor']>,
  { kind: 'washi-dots' | 'washi-stripes' | 'washi-gingham' | 'kraft'; color?: 'lemon' | 'grass' | 'bubblegum' | 'sky' }
> = {
  amber: { kind: 'washi-stripes', color: 'lemon' },
  sage: { kind: 'washi-gingham', color: 'grass' },
  rose: { kind: 'washi-dots', color: 'bubblegum' },
  sky: { kind: 'washi-gingham', color: 'sky' },
  kraft: { kind: 'kraft' },
};

export function PolaroidFrame({
  image,
  seed,
  editable,
  onUpdateImage,
  onDeleteImage,
  onCaptionFocus,
  onCaptionBlur,
}: {
  image: ImageBlock;
  seed: number;
  editable: boolean;
  onUpdateImage?: (next: ImageBlock) => void;
  onDeleteImage?: () => void;
  onCaptionFocus?: () => void;
  onCaptionBlur?: () => void;
}) {
  const [maskMode, setMaskMode] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [draftRect, setDraftRect] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );
  const [resolvedRemoteSrc, setResolvedRemoteSrc] = useState<string>(() =>
    resolveRelayAssetUrl(image.remoteUrl),
  );
  const viewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (image.localDataUrl || !image.remoteUrl) {
      setResolvedRemoteSrc('');
      return;
    }
    let cancelled = false;
    setResolvedRemoteSrc(resolveRelayAssetUrl(image.remoteUrl));
    void fetchRelayImageAsDataUrl(image.remoteUrl).then((u) => {
      if (!cancelled && u) setResolvedRemoteSrc(u);
    });
    return () => {
      cancelled = true;
    };
  }, [image.localDataUrl, image.remoteUrl]);

  const src = image.localDataUrl || resolvedRemoteSrc || '';
  const masks = image.masks ?? [];
  const tapeSpec = WASHI_TAPE_MAP[image.washiColor ?? 'amber'] ?? WASHI_TAPE_MAP.amber;

  const relCoords = (e: React.PointerEvent) => {
    const el = viewportRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!editable || !maskMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = relCoords(e);
    setDragStart(pt);
    setDraftRect({ x: pt.x, y: pt.y, w: 0.02, h: 0.02 });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragStart || !maskMode) return;
    const pt = relCoords(e);
    const x = Math.min(dragStart.x, pt.x);
    const y = Math.min(dragStart.y, pt.y);
    const w = Math.max(0.04, Math.abs(pt.x - dragStart.x));
    const h = Math.max(0.04, Math.abs(pt.y - dragStart.y));
    setDraftRect({ x, y, w, h });
  };

  const handlePointerUp = () => {
    if (dragStart && draftRect && onUpdateImage) {
      const nextMask: ImageMask = {
        id: `msk_${Date.now().toString(36)}`,
        ...draftRect,
      };
      onUpdateImage({
        ...image,
        masks: [...masks, nextMask],
      });
    }
    setDragStart(null);
    setDraftRect(null);
  };

  return (
    <div className="my-3.5 flex flex-col items-center">
      <Paper
        stock="photo"
        rules="none"
        tape="top"
        tapeKind={tapeSpec.kind}
        shadow="slip"
        tilt={-0.35}
        seed={`photo-card:${seed}`}
        className="w-full max-w-md px-2.5 pt-3.5 pb-2.5 sm:px-3"
      >
        <div
          ref={viewportRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className={`relative overflow-hidden rounded-xs bg-paper-shade/25 ${
            maskMode ? 'cursor-crosshair touch-none ring-2 ring-red' : ''
          }`}
        >
          {src && (
            <img
              src={src}
              alt={image.caption || '便签插图'}
              draggable={false}
              className={`mx-auto block max-h-80 w-full object-contain select-none ${
                image.filter === 'paper_scan' ? 'contrast-125 grayscale-[0.82]' : ''
              }`}
            />
          )}

          {masks.map((m) => (
            <div
              key={m.id}
              style={{
                left: `${m.x * 100}%`,
                top: `${m.y * 100}%`,
                width: `${m.w * 100}%`,
                height: `${m.h * 100}%`,
              }}
              className="pointer-events-none absolute z-10 bg-[#191613] shadow-xs"
            />
          ))}

          {draftRect && (
            <div
              style={{
                left: `${draftRect.x * 100}%`,
                top: `${draftRect.y * 100}%`,
                width: `${draftRect.w * 100}%`,
                height: `${draftRect.h * 100}%`,
              }}
              className="pointer-events-none absolute z-10 border border-dashed border-white bg-[#191613]/85"
            />
          )}
        </div>

        {editable ? (
          <div className="mt-2 px-1">
            <input
              type="text"
              value={image.caption ?? ''}
              onFocus={onCaptionFocus}
              onBlur={onCaptionBlur}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.nativeEvent.isComposing &&
                  e.nativeEvent.keyCode !== 229
                ) {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              onChange={(e) => onUpdateImage?.({ ...image, caption: e.target.value })}
              placeholder="添加图片说明（选填）…"
              aria-label="图片说明"
              className="w-full bg-transparent text-center font-hand text-[15px] text-ink placeholder:text-pencil-text focus:outline-none"
            />
          </div>
        ) : (
          Boolean(image.caption?.trim()) && (
            <p className="mt-2 px-1 text-center font-hand text-[15px] text-ink-soft">
              {image.caption}
            </p>
          )
        )}
      </Paper>

      {editable && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant={maskMode ? 'default' : 'outline'}
            seed={`pol-mask:${seed}`}
            onClick={() => setMaskMode((v) => !v)}
          >
            <Icon name="eraser" size={12} />
            {maskMode ? '手指框选遮挡中' : '涂抹遮挡'}
          </Button>
          {masks.length > 0 && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              seed={`pol-undo:${seed}`}
              onClick={() =>
                onUpdateImage?.({
                  ...image,
                  masks: masks.slice(0, -1),
                })
              }
            >
              <Icon name="undo-2" size={12} />
              撤销遮挡
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant={image.filter === 'paper_scan' ? 'secondary' : 'outline'}
            seed={`pol-scan:${seed}`}
            onClick={() =>
              onUpdateImage?.({
                ...image,
                filter: image.filter === 'paper_scan' ? 'normal' : 'paper_scan',
              })
            }
          >
            <Icon name="scan-line" size={12} />
            黑白扫描
          </Button>
          {onDeleteImage && (
            <Button
              type="button"
              size="xs"
              variant="destructive"
              seed={`pol-del:${seed}`}
              onClick={onDeleteImage}
            >
              <Icon name="trash" size={12} />
              删除图片
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
