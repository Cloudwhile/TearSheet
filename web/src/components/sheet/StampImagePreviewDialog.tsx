import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { StampMark } from '@/types/sheet';
import { rememberCustomStamp } from '@/lib/collab/persona';
import { NativeModalDialog } from '@/components/ui/NativeModalDialog';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';

interface StampImagePreviewDialogProps {
  stamp: StampMark | null;
  onClose: () => void;
  canRemove?: boolean;
  onRemove?: () => void;
  onSavedToPresets?: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;

function clampScale(next: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(next.toFixed(3))));
}

export function StampImagePreviewDialog({
  stamp,
  onClose,
  canRemove = false,
  onRemove,
  onSavedToPresets,
}: StampImagePreviewDialogProps) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [savedNotice, setSavedNotice] = useState(false);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const attachStageRef = useCallback((node: HTMLDivElement | null) => {
    stageRef.current = node;
    setStageEl(node);
  }, []);
  const scaleRef = useRef(1);
  scaleRef.current = scale;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const panStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const hadMultiTouchRef = useRef(false);

  const resetTransform = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    pointersRef.current.clear();
    pinchStartRef.current = null;
    panStartRef.current = null;
    hadMultiTouchRef.current = false;
  }, []);

  const clampPan = useCallback((nextX: number, nextY: number, forScale: number) => {
    if (forScale <= 1.01) return { x: 0, y: 0 };
    const stage = stageRef.current;
    const maxW = ((stage?.clientWidth ?? 280) * (forScale - 1)) / 2 + 24;
    const maxH = ((stage?.clientHeight ?? 240) * (forScale - 1)) / 2 + 24;
    return {
      x: Math.max(-maxW, Math.min(maxW, nextX)),
      y: Math.max(-maxH, Math.min(maxH, nextY)),
    };
  }, []);

  const stepScale = useCallback(
    (delta: number) => {
      const next = clampScale(scaleRef.current + delta);
      setScale(next);
      setOffset((prev) => clampPan(prev.x, prev.y, next));
    },
    [clampPan],
  );

  useEffect(() => {
    resetTransform();
    setSavedNotice(false);
  }, [resetTransform, stamp?.id, stamp?.imageDataUrl]);

  // Intercept trackpad/Ctrl+wheel & Safari gesture events strictly inside the stamp image stage
  useEffect(() => {
    if (!stageEl || !stamp?.imageDataUrl) return;

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      const factor = ev.deltaY < 0 ? 0.22 : -0.22;
      const next = clampScale(scaleRef.current + factor);
      setScale(next);
      setOffset((prev) => clampPan(prev.x, prev.y, next));
    };

    const preventNativeGesture = (ev: Event) => {
      ev.preventDefault();
      ev.stopPropagation();
    };

    stageEl.addEventListener('wheel', onWheel, { passive: false });
    stageEl.addEventListener('gesturestart', preventNativeGesture, {
      passive: false,
    } as AddEventListenerOptions);
    stageEl.addEventListener('gesturechange', preventNativeGesture, {
      passive: false,
    } as AddEventListenerOptions);

    return () => {
      stageEl.removeEventListener('wheel', onWheel);
      stageEl.removeEventListener('gesturestart', preventNativeGesture);
      stageEl.removeEventListener('gesturechange', preventNativeGesture);
    };
  }, [clampPan, stageEl, stamp?.imageDataUrl]);

  const measurePairDistance = (): number => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size >= 2) {
      hadMultiTouchRef.current = true;
      panStartRef.current = null;
      const dist = measurePairDistance();
      if (dist > 4) {
        pinchStartRef.current = { dist, scale: scaleRef.current };
      }
      return;
    }

    hadMultiTouchRef.current = false;
    pinchStartRef.current = null;
    panStartRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: offsetRef.current.x,
      origY: offsetRef.current.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size >= 2 && pinchStartRef.current) {
      const dist = measurePairDistance();
      if (dist > 4 && pinchStartRef.current.dist > 4) {
        const nextScale = clampScale(
          pinchStartRef.current.scale * (dist / pinchStartRef.current.dist),
        );
        setScale(nextScale);
        setOffset((prev) => clampPan(prev.x, prev.y, nextScale));
      }
      return;
    }

    const pan = panStartRef.current;
    if (pan && pan.pointerId === e.pointerId && pointersRef.current.size === 1) {
      const dx = e.clientX - pan.startX;
      const dy = e.clientY - pan.startY;
      if (Math.hypot(dx, dy) > 6) {
        pan.moved = true;
      }
      if (scaleRef.current > 1.02 && pan.moved) {
        setOffset(clampPan(pan.origX + dx, pan.origY + dy, scaleRef.current));
      }
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>, isTapCandidate: boolean) => {
    const pan = panStartRef.current;
    pointersRef.current.delete(e.pointerId);

    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }

    if (
      isTapCandidate &&
      !hadMultiTouchRef.current &&
      pointersRef.current.size === 0 &&
      pan &&
      pan.pointerId === e.pointerId &&
      !pan.moved
    ) {
      if (scaleRef.current > 1.05) {
        setScale(1);
        setOffset({ x: 0, y: 0 });
      } else {
        setScale(2);
        setOffset({ x: 0, y: 0 });
      }
    }

    if (pointersRef.current.size === 1) {
      const [remId, remPt] = Array.from(pointersRef.current.entries())[0];
      panStartRef.current = {
        pointerId: remId,
        startX: remPt.x,
        startY: remPt.y,
        origX: offsetRef.current.x,
        origY: offsetRef.current.y,
        moved: true,
      };
    } else if (pointersRef.current.size === 0) {
      panStartRef.current = null;
      hadMultiTouchRef.current = false;
    }
  };

  const inkColor = stamp?.inkColor || '#c2412d';
  const timeText = stamp?.at
    ? new Date(stamp.at).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  return (
    <NativeModalDialog
      open={Boolean(stamp?.imageDataUrl)}
      onClose={() => {
        resetTransform();
        setSavedNotice(false);
        onClose();
      }}
      title={stamp?.label ? `印章详情：${stamp.label}` : '查看图片印章'}
      subtitle={
        stamp ? `由「${stamp.by || '笔友'}」加盖${timeText ? ` · ${timeText}` : ''}` : undefined
      }
      maxWidthClass="max-w-md"
    >
      {stamp?.imageDataUrl && (
        <div className="touch-none space-y-3.5 select-none">
          <Paper
            stock="photo"
            rules="none"
            shadow="card"
            tilt={false}
            seed={`stamp-preview:${stamp.id}`}
            className="flex touch-none flex-col items-center justify-center p-3.5 select-none"
          >
            <div
              ref={attachStageRef}
              data-stamp-zoom-stage="true"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={(e) => handlePointerUpOrCancel(e, true)}
              onPointerCancel={(e) => handlePointerUpOrCancel(e, false)}
              onLostPointerCapture={(e) => handlePointerUpOrCancel(e, false)}
              style={{
                borderColor: inkColor,
                backgroundColor: `color-mix(in oklab, ${inkColor} 6%, #fffdf8)`,
              }}
              className={`relative flex h-64 w-full touch-none items-center justify-center overflow-hidden rounded-sm border-2 border-dashed p-3 select-none ${
                scale > 1.05 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
              }`}
            >
              <img
                src={stamp.imageDataUrl}
                alt={stamp.label || '印章内图案'}
                draggable={false}
                style={{
                  transform: `translate3d(${offset.x.toFixed(1)}px, ${offset.y.toFixed(1)}px, 0) scale(${scale})`,
                }}
                className="max-h-56 w-auto max-w-full rounded-xs object-contain will-change-transform select-none"
              />
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 self-stretch">
              <p className="font-hand text-xs text-ink-muted">
                支持双指捏合缩放、单指拖移或轻点切换
              </p>
              <div
                role="group"
                aria-label="缩放控制"
                className="inline-flex items-center gap-1 rounded-xs border border-line-soft bg-paper px-1.5 py-0.5 font-hand text-xs"
              >
                <button
                  type="button"
                  onClick={() => stepScale(-0.5)}
                  disabled={scale <= MIN_SCALE}
                  aria-label="缩小印章图案"
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-2xs font-bold text-ink hover:bg-paper-shade disabled:cursor-not-allowed disabled:opacity-40"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={resetTransform}
                  aria-label="重置缩放比例"
                  className="ll-num min-w-11 cursor-pointer px-1 text-center font-bold text-ink hover:text-ink-you"
                >
                  {Math.round(scale * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => stepScale(0.5)}
                  disabled={scale >= MAX_SCALE}
                  aria-label="放大印章图案"
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-2xs font-bold text-ink hover:bg-paper-shade disabled:cursor-not-allowed disabled:opacity-40"
                >
                  +
                </button>
              </div>
            </div>

            {stamp.label && (
              <p
                style={{ color: inkColor }}
                className="mt-1.5 text-center font-script text-xl font-bold"
              >
                「{stamp.label}」
              </p>
            )}
          </Paper>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                seed={`stamp-save-preset:${stamp.id}`}
                onClick={() => {
                  rememberCustomStamp(stamp.label, inkColor, stamp.imageDataUrl);
                  setSavedNotice(true);
                  onSavedToPresets?.();
                }}
              >
                <Icon name={savedNotice ? 'check' : 'plus'} size={14} />
                {savedNotice ? '已存入常用章' : '存入我的常用章'}
              </Button>

              {canRemove && onRemove && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  seed={`stamp-rm-modal:${stamp.id}`}
                  onClick={() => {
                    onRemove();
                    onClose();
                  }}
                >
                  <Icon name="trash" size={14} />
                  撤回此印章
                </Button>
              )}
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              seed={`stamp-close-modal:${stamp.id}`}
              onClick={onClose}
            >
              关闭
            </Button>
          </div>
        </div>
      )}
    </NativeModalDialog>
  );
}
