import React, { useEffect, useRef } from 'react';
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
 * Zero-re-render 120fps interactive pull-to-tear perforation line:
 * Drives the sheet wrapper's GPU `translate3d` + `rotate` directly via `requestAnimationFrame`
 * during touch/mouse pull so React never re-renders mid-gesture.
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
  const startRef = useRef<{ id: number; y: number } | null>(null);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const latestPullRef = useRef(0);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  if (!enabled || !onTearFromTop) {
    return null;
  }

  const applyDomPull = (dy: number) => {
    latestPullRef.current = dy;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const pull = latestPullRef.current;
      const targetEl = pullTargetRef?.current;
      const barEl = progressFillRef.current;
      if (pull <= 0) {
        if (targetEl) {
          targetEl.style.transform = '';
          targetEl.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
        }
        if (barEl) {
          barEl.style.transform = 'scaleX(0)';
          barEl.style.opacity = '0';
        }
        return;
      }
      const clamped = Math.min(64, pull);
      const ratio = Math.min(1, clamped / 42);
      const translateY = (clamped * 0.42).toFixed(1);
      const rotDeg = (-ratio * 1.15).toFixed(2);
      if (targetEl) {
        targetEl.style.transition = 'none';
        targetEl.style.transformOrigin = '22% top';
        targetEl.style.transform = `translate3d(${(ratio * 2).toFixed(1)}px, ${translateY}px, 0) rotate(${rotDeg}deg)`;
      }
      if (barEl) {
        barEl.style.opacity = String((0.35 + ratio * 0.65).toFixed(2));
        barEl.style.transform = `scaleX(${ratio.toFixed(3)})`;
      }
    });
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="向下拉动虚线撕下便签"
      title="向下拉动此虚线撕下便签"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onTearFromTop();
        }
      }}
      onPointerDown={(e) => {
        startRef.current = { id: e.pointerId, y: e.clientY };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }}
      onPointerMove={(e) => {
        const st = startRef.current;
        if (!st || st.id !== e.pointerId) return;
        const dy = Math.max(0, e.clientY - st.y);
        applyDomPull(dy);
      }}
      onPointerUp={(e) => {
        const st = startRef.current;
        startRef.current = null;
        const dy = st ? e.clientY - st.y : 0;
        applyDomPull(0);
        if (dy >= 38) {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([14, 24, 18]);
          }
          onTearFromTop();
        }
      }}
      onPointerCancel={() => {
        startRef.current = null;
        applyDomPull(0);
      }}
      className="group relative -mx-1 mb-2.5 flex cursor-grab touch-none select-none items-center gap-2 py-1.5 active:cursor-grabbing"
    >
      <span className="inline-flex items-center gap-1 font-hand text-[11px] text-pencil-text/80 transition-colors group-hover:text-ink-soft">
        <Icon name="scissors" size={12} className="text-marker/85" />
        <span>下拉撕下</span>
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
