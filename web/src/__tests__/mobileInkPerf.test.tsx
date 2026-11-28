import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Ink, setDefaultInkGrain } from '@/lib/ink/builder';
import { DEFAULT_KNOBS } from '@/lib/ink/recipes';
import { frameSvg, inkFrame } from '@/lib/ink/react/cache';
import { InkProvider } from '@/lib/ink/react';
import { buttonRecipe } from '@/lib/ink/recipes/button-ink';
import { Icon } from '@/components/ui/icon';
import { Sticker } from '@/components/ui/sticker';
import { Stamp } from '@/components/ui/stamp';
import { Mascot } from '@/components/ui/mascot';

describe('Android & Mobile Ink Pipeline Performance Optimizations', () => {
  it('omits 8192x8192 SVG luminance masks and multiply FBOs when grain is disabled', () => {
    const mobileInk = new Ink('perf-mobile', { tier: 'lo', grain: false });
    mobileInk.stroke(
      [
        [4, 8],
        [96, 8],
      ],
      'ink',
    );
    mobileInk.stroke(
      [
        [4, 20],
        [96, 20],
      ],
      'm_lemon',
    );
    const mobileSvg = mobileInk.toSvg({ w: 100, h: 30 }).svg;
    expect(mobileSvg).toContain('<path ');
    expect(mobileSvg).not.toContain('mask="url(#ll-');
    expect(mobileSvg).not.toContain('mix-blend-mode:multiply');

    const desktopInk = new Ink('perf-desktop', { tier: 'hi', grain: true });
    desktopInk.stroke(
      [
        [4, 8],
        [96, 8],
      ],
      'ink',
    );
    const desktopSvg = desktopInk.toSvg({ w: 100, h: 30 }).svg;
    expect(desktopSvg).toContain('mask="url(#ll-');
  });

  it('defers button hover layer on mobile lo tier and omits mask attributes', () => {
    const mobileFrame = inkFrame(buttonRecipe, {
      box: { w: 120, h: 40 },
      params: { variant: 'default', size: 'default' },
      seed: 'btn-mobile',
      tier: 'lo',
      grain: false,
      density: 'comfortable',
      dir: 'ltr',
      knobs: DEFAULT_KNOBS,
    });
    expect(mobileFrame.layers).toEqual(['rest']);
    const svg = frameSvg(mobileFrame);
    expect(svg).not.toContain('mask="url(#ll-');
    expect(svg).not.toContain('mix-blend-mode:multiply');
  });

  it('renders mobile InkProvider icons, stickers, mascots, and stamps without SVG mask FBOs and hits deterministic cache', () => {
    const html1 = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <Icon name="sparkles" size={18} seed="perf-ic" />
        <Sticker name="coffee-to-go" size={42} peel seed="perf-st" />
        <Mascot pose="peek" size={54} seed="perf-mc" />
        <Stamp text="待办" shape="rect" w={92} h={32} seed="perf-stamp" />
      </InkProvider>,
    );
    const html2 = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <Sticker name="coffee-to-go" size={42} peel seed="perf-st" />
        <Mascot pose="peek" size={54} seed="perf-mc" />
      </InkProvider>,
    );

    expect(html1).not.toContain('mask="url(#ll-');
    expect(html1).not.toContain('mix-blend-mode:multiply');
    expect(html1).not.toContain('data-ll-defs');
    // Deterministic idPrefix across mounts ensures 100% memo cache hit rate
    expect(html1).toContain(html2.replace(/^<div[^>]*>|<\/div>$/g, ''));

    setDefaultInkGrain(true);
  });
});
