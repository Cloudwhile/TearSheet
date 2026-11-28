import React, { useMemo, useRef, useState } from 'react';
import { createSeededRng } from '@/lib/ink/seededInk';
import { Fastener, Paper } from '@/components/ui/paper';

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

export function TornTopPaperEdgeOverlay({
  seed,
  visible,
}: {
  seed: number;
  visible: boolean;
}) {
  const tearCutoutPath = useMemo(() => buildPittedTopTearSvgPath(seed, 680), [seed]);
  const fiberHighlightPath = useMemo(
    () => buildPittedTopTearSvgPath(seed + 19, 680),
    [seed],
  );

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-30 h-6 overflow-hidden select-none"
    >
      <svg
        viewBox="0 0 680 24"
        preserveAspectRatio="none"
        className="h-full w-full"
      >
        <path
          d={fiberHighlightPath}
          transform="translate(0, 2.3)"
          fill="rgba(255, 253, 246, 0.76)"
        />
        <path
          d={tearCutoutPath}
          transform="translate(0.5, 1.1)"
          fill="rgba(42, 36, 32, 0.25)"
        />
        <path d={tearCutoutPath} fill="var(--ll-desk)" />
      </svg>
    </div>
  );
}

export function StationaryTopClipStub({ seed }: { seed: number }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-30 flex flex-col items-center"
    >
      <Fastener
        kind="binder-clip"
        size={54}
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
        className="h-4 w-36"
      />
    </div>
  );
}

export function TopPerforationPullZone({
  enabled,
  onTearFromTop,
}: {
  enabled: boolean;
  onTearFromTop?: () => void;
}) {
  const [pullY, setPullY] = useState(0);
  const startRef = useRef<{ id: number; y: number } | null>(null);

  if (!enabled || !onTearFromTop) {
    return (
      <div
        aria-hidden="true"
        className="mb-3 border-b border-dashed border-pencil-mark/40"
      />
    );
  }

  return (
    <div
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
        setPullY(Math.max(0, Math.min(48, e.clientY - st.y)));
      }}
      onPointerUp={(e) => {
        const st = startRef.current;
        startRef.current = null;
        const dy = st ? e.clientY - st.y : 0;
        setPullY(0);
        if (dy >= 34) {
          onTearFromTop();
        }
      }}
      onPointerCancel={() => {
        startRef.current = null;
        setPullY(0);
      }}
      style={pullY > 0 ? { transform: `translateY(${(pullY * 0.3).toFixed(1)}px)` } : undefined}
      className="mb-3 cursor-grab touch-pan-x border-b border-dashed border-pencil-mark/50 pb-1 transition-transform active:cursor-grabbing"
    />
  );
}
