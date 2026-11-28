import React, { useEffect, useRef } from 'react';
import { isScreenEdgeSwipeOrigin } from '@/lib/native/backNavigation';
import { createSeededRng } from '@/lib/ink/seededInk';
import { Fastener, Paper } from '@/components/ui/paper';
import { Icon } from '@/components/ui/icon';

export function buildPittedTopTearSvgPath(seed: number, width = 680): string {
  const rng = createSeededRng(seed ^ 0x5f3759df);
  const pts: Array<[number, number]> = [[0, 0]];

  const clipLeft = width * 0.43;
  const clipRight = width * 0.57;

  let x = 0;
  while (x < width) {
    if (x >= clipLeft && x <= clipRight) {
      const notchDepth = 11 + rng() * 6.5;
      pts.push([x, notchDepth]);
      x += 7 + rng() * 6;
      continue;
    }

    const toothY = 2.5 + rng() * 6.8 + (rng() > 0.74 ? 3.4 : 0);
    pts.push([x, toothY]);
    x += 6 + rng() * 7.5;
  }

  pts.push([width, 4.2]);
  pts.push([width, 0]);

  return (
    pts
      .map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`)
      .join(' ') + ' Z'
  );
}

/**
 * Shown ONLY during the 0.48s tear-off animation: the binder clip + narrow torn paper stub
 * recoils upward and fades away cleanly while a progressive rip line sweeps across the seam,
 * leaving ZERO clip and ZERO top residue once the sheet is torn loose.
 */
export function StationaryTopClipStub({ seed }: { seed: number }) {
  return (
    <div
      aria-hidden="true"
      className="ts-tear-stub-exit pointer-events-none absolute inset-x-0 -top-3 z-30 flex flex-col items-center"
    >
      <Fastener
        kind="binder-clip"
        size={52}
        seed={`tear-stub-clip:${seed}`}
        className="-mb-3"
      />
      <Paper
        stock="paper"
        rules="none"
        edge={{ bottom: 'torn' }}
        shadow="slip"
        tilt={false}
        seed={`tear-stub-paper:${seed}`}
        className="h-3.5 w-44"
      />
      <div className="ts-tear-rip-line mt-0.5 h-0.5 w-4/5 rounded-full bg-gradient-to-r from-marker via-hi to-transparent" />
    </div>
  );
}

/**
 * Zero-re-render 120fps interactive perforation tear line:
 * Supports BOTH horizontal swipe-to-rip (left-to-right or right-to-left along the seam)
 * AND downward pull-to-tear, driving GPU `translate3d` + `rotate` via `requestAnimationFrame`
 * so React never re-renders mid-gesture.
 */
export function TopPerforationPullZone({
  enabled,
  pullTargetRef,
  onTearFromTop,
}: {
  enabled: boolean;
  pullTargetRef?: React.RefObject<HTMLDivElement | null>;
  onTearFromTop?: () => void;
}) {
  const startRef = useRef<{
    id: number;
    x: number;
    y: number;
    width: number;
    dir: 'horiz' | 'vert' | null;
    tickedHalf: boolean;
  } | null>(null);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const scissorsLeadRef = useRef<HTMLSpanElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const latestGestureRef = useRef<{ dx: number; dy: number; width: number; dir: 'horiz' | 'vert' | null }>({
    dx: 0,
    dy: 0,
    width: 240,
    dir: null,
  });

  const clearDomTearTransformNow = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    latestGestureRef.current = { dx: 0, dy: 0, width: 240, dir: null };
    const targetEl = pullTargetRef?.current;
    if (targetEl) {
      targetEl.style.transform = '';
      targetEl.style.transformOrigin = '';
      targetEl.style.transition = '';
    }
    const barEl = progressFillRef.current;
    if (barEl) {
      barEl.style.transform = 'scaleX(0)';
      barEl.style.opacity = '0';
    }
    const scEl = scissorsLeadRef.current;
    if (scEl) {
      scEl.style.transform = '';
      scEl.style.transition = '';
    }
  };

  useEffect(() => {
    return () => {
      clearDomTearTransformNow();
    };
  }, []);

  if (!enabled || !onTearFromTop) {
    return null;
  }

  const scheduleDomTearPreview = (
    dx: number,
    dy: number,
    width: number,
    dir: 'horiz' | 'vert' | null,
  ) => {
    latestGestureRef.current = { dx, dy, width, dir };
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const g = latestGestureRef.current;
      const targetEl = pullTargetRef?.current;
      const barEl = progressFillRef.current;
      const scEl = scissorsLeadRef.current;

      if (!g.dir || (Math.abs(g.dx) <= 0 && g.dy <= 0)) {
        if (targetEl) {
          targetEl.style.transform = '';
          targetEl.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
        }
        if (barEl) {
          barEl.style.transform = 'scaleX(0)';
          barEl.style.opacity = '0';
        }
        if (scEl) {
          scEl.style.transform = '';
          scEl.style.transition = 'transform 0.18s ease-out';
        }
        return;
      }

      if (g.dir === 'horiz') {
        const thresholdX = Math.min(132, Math.max(68, g.width * 0.32));
        const absDx = Math.abs(g.dx);
        const ratio = Math.min(1, absDx / thresholdX);
        const sign = g.dx >= 0 ? 1 : -1;

        if (targetEl) {
          targetEl.style.transition = 'none';
          targetEl.style.transformOrigin = sign >= 0 ? '14% top' : '86% top';
          targetEl.style.transform = `translate3d(${(sign * ratio * 8).toFixed(1)}px, ${(ratio * 15).toFixed(1)}px, 0) rotate(${(-sign * ratio * 1.45).toFixed(2)}deg)`;
        }
        if (barEl) {
          barEl.style.transformOrigin = sign >= 0 ? 'left center' : 'right center';
          barEl.style.opacity = String((0.4 + ratio * 0.6).toFixed(2));
          barEl.style.transform = `scaleX(${ratio.toFixed(3)})`;
        }
        if (scEl) {
          scEl.style.transition = 'none';
          scEl.style.transform = `translate3d(${(sign * ratio * 14).toFixed(1)}px, 0, 0)`;
        }
        return;
      }

      const clamped = Math.min(64, Math.max(0, g.dy));
      const ratio = Math.min(1, clamped / 42);
      const translateY = (clamped * 0.42).toFixed(1);
      const rotDeg = (-ratio * 1.15).toFixed(2);
      if (targetEl) {
        targetEl.style.transition = 'none';
        targetEl.style.transformOrigin = '22% top';
        targetEl.style.transform = `translate3d(${(ratio * 2).toFixed(1)}px, ${translateY}px, 0) rotate(${rotDeg}deg)`;
      }
      if (barEl) {
        barEl.style.transformOrigin = 'left center';
        barEl.style.opacity = String((0.35 + ratio * 0.65).toFixed(2));
        barEl.style.transform = `scaleX(${ratio.toFixed(3)})`;
      }
    });
  };

  return (
    <div
      role="button"
      tabIndex={0}
      data-tear-perforation="true"
      aria-label="横向滑动或向下拉动虚线撕开便签"
      title="沿虚线横向划过或向下拉动即可撕下便签"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onTearFromTop();
        }
      }}
      onPointerDown={(e) => {
        if (isScreenEdgeSwipeOrigin(e.clientX)) return;
        const rect = e.currentTarget.getBoundingClientRect();
        startRef.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          width: Math.max(160, rect.width),
          dir: null,
          tickedHalf: false,
        };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }}
      onPointerMove={(e) => {
        const st = startRef.current;
        if (!st || st.id !== e.pointerId) return;
        const dx = e.clientX - st.x;
        const dy = Math.max(0, e.clientY - st.y);
        const absDx = Math.abs(dx);

        if (!st.dir && (absDx > 6 || dy > 6)) {
          st.dir = absDx >= dy * 0.85 ? 'horiz' : 'vert';
        }
        if (!st.dir) return;

        const thresholdX = Math.min(132, Math.max(68, st.width * 0.32));
        const progress = st.dir === 'horiz' ? absDx / thresholdX : dy / 38;
        if (!st.tickedHalf && progress >= 0.55) {
          st.tickedHalf = true;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(8);
          }
        }

        scheduleDomTearPreview(dx, dy, st.width, st.dir);
      }}
      onPointerUp={(e) => {
        const st = startRef.current;
        startRef.current = null;
        clearDomTearTransformNow();
        if (!st) return;

        const dx = e.clientX - st.x;
        const dy = e.clientY - st.y;
        const thresholdX = Math.min(132, Math.max(68, st.width * 0.32));
        const shouldTear =
          st.dir === 'horiz'
            ? Math.abs(dx) >= thresholdX
            : st.dir === 'vert'
              ? dy >= 38
              : false;

        if (shouldTear) {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([14, 24, 18]);
          }
          onTearFromTop();
        }
      }}
      onPointerCancel={() => {
        startRef.current = null;
        clearDomTearTransformNow();
      }}
      className="group relative -mx-1 mb-2.5 flex cursor-grab touch-none select-none items-center gap-2 py-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:cursor-grabbing"
    >
      <span
        ref={scissorsLeadRef}
        className="inline-flex items-center gap-1 font-hand text-[11px] text-pencil-text/85 transition-colors group-hover:text-ink-soft"
      >
        <Icon name="scissors" size={12} className="text-marker/85" />
        <span>横滑或下拉撕开</span>
      </span>
      <div className="relative h-0.5 flex-1 border-b border-dashed border-pencil-mark/55">
        <div
          ref={progressFillRef}
          style={{ transform: 'scaleX(0)', opacity: 0, transformOrigin: 'left center' }}
          className="absolute inset-x-0 -top-px h-0.5 rounded-full bg-marker transition-opacity duration-75"
        />
      </div>
    </div>
  );
}
