import React, { useMemo, useRef, useState } from 'react';
import { createSeededRng } from '@/lib/ink/seededInk';
import { Paper } from '@/components/ui/paper';
import { Icon } from '@/components/ui/icon';

export function buildPittedLeftTearSvgPath(seed: number, height = 760): string {
  const rng = createSeededRng(seed ^ 0x5f3759df);
  const pts: Array<[number, number]> = [[0, 0]];

  let y = 0;
  let holeIndex = 0;
  while (y < height) {
    // Every ~46px place a ripped-open spiral punch hole crater ("坑坑洼洼的撕拉孔")
    const nextHoleY = 26 + holeIndex * 46;
    if (Math.abs(y - nextHoleY) < 9) {
      holeIndex++;
      const topLip = Math.max(2, y - 2);
      const midY = topLip + 8;
      const botLip = topLip + 16;
      const depth = 14 + rng() * 5.5;
      pts.push([4 + rng() * 3.5, topLip]);
      // Ragged upper tear channel into the punch hole
      pts.push([9 + rng() * 3, topLip + 2.5]);
      pts.push([depth, topLip + 4.8]);
      // Jagged back wall of ripped binder hole
      pts.push([depth + 2.2 + rng() * 2.5, midY - 1.2]);
      pts.push([depth - 1.2 + rng() * 3, midY + 1.8]);
      pts.push([depth + 1.5, botLip - 4.2]);
      // Ragged lower tear channel exiting the punch hole
      pts.push([8.5 + rng() * 3.2, botLip - 2]);
      pts.push([3.5 + rng() * 4, botLip]);
      y = botLip + 3 + rng() * 4;
      continue;
    }

    // Irregular fibrous paper teeth between punch holes ("坑坑洼洼的毛边")
    const toothX = 2.2 + rng() * 6.8 + (rng() > 0.72 ? 3.5 : 0);
    pts.push([toothX, y]);
    y += 4.5 + rng() * 5.5;
  }

  pts.push([4.5, height]);
  pts.push([0, height]);

  return (
    pts
      .map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`)
      .join(' ') + ' Z'
  );
}

export function TornLeftPaperEdgeOverlay({
  seed,
  visible,
}: {
  seed: number;
  visible: boolean;
}) {
  const tearCutoutPath = useMemo(() => buildPittedLeftTearSvgPath(seed, 920), [seed]);
  const fiberHighlightPath = useMemo(
    () => buildPittedLeftTearSvgPath(seed + 13, 920),
    [seed],
  );

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 start-0 z-30 w-7 overflow-hidden select-none"
    >
      <svg
        viewBox="0 0 26 920"
        preserveAspectRatio="none"
        className="h-full w-full"
      >
        {/* Soft white/cream inner paper fiber fuzz right beside the ripped craters */}
        <path
          d={fiberHighlightPath}
          transform="translate(2.4, 0)"
          fill="rgba(255, 253, 246, 0.72)"
        />
        {/* Subtle ink/shadow edge along every jagged crater */}
        <path
          d={tearCutoutPath}
          transform="translate(1.1, 0.6)"
          fill="rgba(42, 36, 32, 0.28)"
        />
        {/* Desk color cutout eating raggedly into the left edge of the paper! */}
        <path d={tearCutoutPath} fill="var(--ll-desk)" />
      </svg>
    </div>
  );
}

export function LeftSpineTearPullHandle({
  seed = 101,
  onTearFromLeft,
}: {
  seed?: number;
  onTearFromLeft: () => void;
}) {
  const [pullX, setPullX] = useState(0);
  const startRef = useRef<{ id: number; x: number; y: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    startRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = startRef.current;
    if (!st || st.id !== e.pointerId) return;
    const dx = Math.max(0, Math.min(72, e.clientX - st.x));
    setPullX(dx);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = startRef.current;
    startRef.current = null;
    const dx = st ? e.clientX - st.x : 0;
    setPullX(0);
    if (dx >= 42) {
      onTearFromLeft();
    }
  };

  return (
    <div className="mt-3 flex items-center justify-start">
      <div
        role="button"
        tabIndex={0}
        aria-label="向右拉扯或点击从本子左侧撕下此页分享"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          startRef.current = null;
          setPullX(0);
        }}
        onClick={onTearFromLeft}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onTearFromLeft();
          }
        }}
        style={{
          transform:
            pullX > 0
              ? `translateX(${pullX * 0.45}px) rotate(${(pullX * 0.03).toFixed(2)}deg)`
              : undefined,
        }}
        className="group cursor-grab transition-transform active:cursor-grabbing"
      >
        <Paper
          stock="slip"
          rules="none"
          edge={{ left: 'perf', right: 'torn' }}
          shadow="slip"
          tilt={-0.35}
          seed={`tear-handle:${seed}`}
          className="inline-flex min-h-10 items-center gap-2 px-4 py-2 font-hand text-xs text-ink sm:text-sm"
        >
          <Icon
            name="scissors"
            size={16}
            seed={`scis:${seed}`}
            className="-rotate-90 text-red transition-transform group-hover:translate-x-0.5"
          />
          <span className="font-bold text-ink">
            向右拉扯或轻点：从活页本左侧撕下此页分享
          </span>
          <span className="hidden text-xs text-ink-muted sm:inline">
            （留下真实左侧坑洼撕孔毛边）
          </span>
        </Paper>
      </div>
    </div>
  );
}
