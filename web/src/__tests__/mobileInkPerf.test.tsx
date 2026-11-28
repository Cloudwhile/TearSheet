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
import { OPEN_SOURCE_COMPONENTS } from '@/lib/about/aboutCatalog';
import { adaptReleaseMarkdownForClient } from '@/lib/about/appUpdater';
import { StudioPage } from '@/pages/StudioPage';
import { WebSharePortalPage } from '@/pages/WebSharePortalPage';
import { SheetCanvas } from '@/components/sheet/SheetCanvas';
import { SettingsWorkspace } from '@/components/settings/SettingsWorkspace';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { RubberStamp } from '@/components/ink/PaperPrimitives';
import { StampImagePreviewDialog } from '@/components/sheet/StampImagePreviewDialog';
import type { TearSheet } from '@/types/sheet';

describe('Android & Mobile Ink Pipeline Performance & Production Release Standards', () => {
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
    expect(html1).toContain(html2.replace(/^<div[^>]*>|<\/div>$/g, ''));

    setDefaultInkGrain(true);
  });

  it('adapts repository GitHub Release markdown cleanly for client display without server SHA256 tables or GHCR/Go noise', () => {
    const rawGithubBody = [
      '本次版本优化移动端流畅度。',
      '',
      '### 新增功能 (Added)',
      '- 支持后台下载更新包并自动清理',
      '',
      '---',
      '',
      '### 升级与部署说明 (Upgrade & Deployment)',
      '```bash',
      'docker pull ghcr.io/cloudwhile/tearsheet:0.1.0-alpha.2',
      '```',
      '',
      '### 发行产物与校验摘要 (Artifacts & SHA-256 Checksums)',
      '| 适用平台 | 发行包文件 | SHA-256 校验值 |',
      '| :--- | :--- | :--- |',
      '| Windows x64 | tearsheet-v0.1.0-alpha.2-windows-amd64.zip | `a3714a94888af48aa4ee2581b675c1e362c128d437391403434d066eca8377a0` |',
      '',
      '**完整变更对比 (Full Changelog)**：https://github.com/Cloudwhile/TearSheet/compare/v0.1.0-alpha.1...v0.1.0-alpha.2',
    ].join('\n');

    const adapted = adaptReleaseMarkdownForClient(rawGithubBody);
    expect(adapted).toContain('### 新增功能');
    expect(adapted).toContain('支持后台下载更新包并自动清理');
    expect(adapted).not.toContain('(Added)');
    expect(adapted).not.toContain('docker pull');
    expect(adapted).not.toContain('windows-amd64.zip');
    expect(adapted).not.toContain('a3714a94888af48aa4ee2581b675c1e362c128d437391403434d066eca8377a0');
    expect(adapted).not.toContain('Full Changelog');

    // Client OSS catalog must not contain Go backend dependencies
    expect(OPEN_SOURCE_COMPONENTS.some((c) => c.name.includes('pgx') || c.name.includes('chi'))).toBe(false);
  });

  it('ships zero pre-filled demo sheets on fresh install for both StudioPage and WebSharePortalPage', () => {
    localStorage.clear();
    const studioHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <StudioPage />
      </InkProvider>,
    );
    expect(studioHtml).toContain('还没有便签');
    expect(studioHtml).not.toContain('302 宿舍周五火锅采买单');
    expect(studioHtml).not.toContain('实验室维护手记');

    const webHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <WebSharePortalPage onOpenCollabShortId={() => {}} />
      </InkProvider>,
    );
    expect(webHtml).toContain('生成分享链接');
    expect(webHtml).not.toContain('302 宿舍周五火锅采买单');
    expect(webHtml).not.toContain('打开我的落纸活页本');

    // Clipped sheet shows binder-clip & pull perforation; torn sheet removes binder-clip and pull zone cleanly
    const baseSheet: TearSheet = {
      id: 's_tear_test',
      seed: 202611,
      title: '测试撕纸',
      stock: 'lined',
      headerStamp: null,
      blocks: [],
      createdAt: 1,
      updatedAt: 1,
    };
    const clippedHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <SheetCanvas sheet={baseSheet} mode="owner" onRequestTearShare={() => {}} />
      </InkProvider>,
    );
    expect(clippedHtml).toContain('data-kind="binder-clip"');
    expect(clippedHtml).toContain('data-tear-perforation="true"');
    expect(clippedHtml).toContain('横滑或下拉撕开');

    const tornHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <SheetCanvas
          sheet={{ ...baseSheet, tornAt: 1700000000000 }}
          mode="owner"
          onRequestTearShare={() => {}}
        />
      </InkProvider>,
    );
    expect(tornHtml).not.toContain('data-kind="binder-clip"');
    expect(tornHtml).not.toContain('横滑或下拉撕开');

    // Empty or legacy-placeholder sticky callout renders as clickable placeholder button, never entity span text
    const memoCalloutSheet: TearSheet = {
      ...baseSheet,
      sheetKind: 'memo',
      blocks: [
        { id: 'cal_empty', type: 'callout', calloutTone: 'yellow', spans: [] },
        {
          id: 'cal_legacy',
          type: 'callout',
          calloutTone: 'yellow',
          spans: [{ kind: 'text', text: '写下重点备注…' }],
        },
      ],
    };
    const calloutHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <SheetCanvas sheet={memoCalloutSheet} mode="owner" onUpdateSheet={() => {}} />
      </InkProvider>,
    );
    expect(calloutHtml).toContain('aria-label="点击填写便签内容"');
    expect(calloutHtml).not.toContain('data-char-start');

    // SettingsWorkspace exposes username/persona configuration entry
    const settingsHubHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <SettingsWorkspace
          subPage="hub"
          onChangeSubPage={() => {}}
          onBackToWorkspace={() => {}}
          sheets={[]}
          onJumpToSheet={() => {}}
          persona={{ clientId: 'c1', nickname: '松针·白鹭', inkColor: '#3b7a4b' }}
          aiConfig={{ mode: 'hybrid', customBaseUrl: '', customApiKey: '', customModel: '' }}
          customWords={[]}
          reminderSettings={{ enabled: true, leadMinutes: 15 }}
          lastAudit={null}
          onSaveReminder={() => {}}
          onSaveAIConfig={() => {}}
          onSaveCustomWords={() => {}}
          onImportBackupSheets={() => {}}
          onClearAllSheets={() => {}}
        />
      </InkProvider>,
    );
    expect(settingsHubHtml).toContain('个人署名与墨水');
    expect(settingsHubHtml).toContain('松针·白鹭');

    setDefaultInkGrain(true);
  });

  it('centers NativeSelect paper-stock labels, enables clickable stamp image preview, and renders custom background controls', () => {
    const selectHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <NativeSelect size="sm" value="lined" onChange={() => {}} aria-label="纸张样式">
          <NativeSelectOption value="lined">横线活页</NativeSelectOption>
          <NativeSelectOption value="grid">方格手账</NativeSelectOption>
        </NativeSelect>
      </InkProvider>,
    );
    expect(selectHtml).toContain('inline-flex');
    expect(selectHtml).toContain('items-center');
    expect(selectHtml).toContain('justify-center');
    expect(selectHtml).toContain('text-center');
    expect(selectHtml).toContain('[text-align-last:center]');
    expect(selectHtml).toContain('[font-size-adjust:none]');
    expect(selectHtml).toContain('横线活页');

    const sampleDataUrl =
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const stampMark = {
      id: 'st_img_1',
      label: '已阅猫猫',
      tone: 'green' as const,
      by: '青苔·山雀',
      byClientId: 'c1',
      inkColor: '#2d6a4f',
      imageDataUrl: sampleDataUrl,
      seedOffset: 3,
      at: 1730000000000,
    };

    const stampHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <RubberStamp
          label={stampMark.label}
          subLabel={stampMark.by}
          customColor={stampMark.inkColor}
          imageDataUrl={stampMark.imageDataUrl}
          seed={42}
          onInspectImage={() => {}}
        />
      </InkProvider>,
    );
    expect(stampHtml).toContain('点击查看印章内大图');
    expect(stampHtml).toContain('#2d6a4f');
    expect(stampHtml).toContain(sampleDataUrl);

    const previewDialogHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <StampImagePreviewDialog stamp={stampMark} onClose={() => {}} canRemove onRemove={() => {}} />
      </InkProvider>,
    );
    expect(previewDialogHtml).toContain('<dialog');

    const customBgSheet: TearSheet = {
      id: 's_bg_test',
      seed: 202612,
      title: '自定义背景便签',
      stock: 'lined',
      customBgColor: '#eef5ec',
      customBgImage: sampleDataUrl,
      customBgVeil: 0.65,
      headerStamp: { label: '已核对', tone: 'green' },
      blocks: [
        {
          id: 'b_st_1',
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '测试印章点击大图' }],
          stamps: [stampMark],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    const sheetWithBgHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <SheetCanvas sheet={customBgSheet} mode="owner" onUpdateSheet={() => {}} />
      </InkProvider>,
    );
    expect(sheetWithBgHtml).toContain('纸面背景');
    expect(sheetWithBgHtml).toContain('--ts-sheet-custom-bg:#eef5ec');
    expect(sheetWithBgHtml).not.toContain('--ll-slip:#eef5ec');
    expect(sheetWithBgHtml).toContain('data-sheet-custom-bg-img="true"');

    const webPortalHtml = renderToStaticMarkup(
      <InkProvider tier="lo" grain={false} defs={false} textures={false}>
        <WebSharePortalPage onOpenCollabShortId={() => {}} />
      </InkProvider>,
    );
    expect(webPortalHtml).toContain('桌面背景');

    setDefaultInkGrain(true);
  });
});
