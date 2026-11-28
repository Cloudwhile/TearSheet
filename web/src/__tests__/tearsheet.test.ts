import { describe, expect, it, vi } from 'vitest';
import {
  applyScrubCandidates,
  detectPIICandidates,
  isValidChineseIDCard,
  rehydrateSheetFromVault,
  stripSheetForShare,
} from '@/lib/privacy/piiScrubber';
import {
  assertSheetAllowsNetwork,
  ConfidentialSheetNetworkBlockedError,
} from '@/lib/privacy/networkGuard';
import { parseTextLocallyToSheet } from '@/lib/ai/localParser';
import { checkTickPath, sketchRectPath, tornEdgeClipPolygon } from '@/lib/ink/seededInk';
import { applyStylePatchToRange } from '@/lib/ink/spanRangeStyler';
import {
  isAlarmRingLoopActive,
  scanDueAlarms,
  startAlarmRingLoop,
  stopAlarmRingLoop,
} from '@/lib/reminder/deadlineAlarm';
import { buildPittedTopTearSvgPath } from '@/components/sheet/TopClipTearEdge';
import { computeBinderSheetScatter } from '@/components/sheet/BinderSheetItem';
import { renderMarkdownToSanitizedHtml } from '@/components/common/PaperMarkdown';
import { compareSemver, OPEN_SOURCE_COMPONENTS } from '@/lib/about/aboutCatalog';
import { adaptReleaseMarkdownForClient } from '@/lib/about/appUpdater';
import {
  computeShareContentFingerprint,
  formatRemainingRelayDuration,
  resolveRelayAssetUrl,
} from '@/lib/relay/relayClient';
import { loadAIConfig, structureScrubbedInput } from '@/lib/ai/aiClient';
import { normalizeServerOrigin, parseRelayShareLink } from '@/lib/native/backendOrigin';
import {
  loadSavedCustomStamps,
  rememberCustomStamp,
  removeSavedCustomStamp,
} from '@/lib/collab/persona';
import {
  applyWorkspaceAppearanceToDom,
  DEFAULT_WORKSPACE_BG_COLOR,
  getDefaultWorkspaceAppearance,
  isLightColor,
  loadWorkspaceAppearance,
  saveWorkspaceAppearance,
} from '@/lib/theme/workspaceTheme';
import { icons } from '@/lib/ink/art/icons';
import { tokenize, validateArt } from '@/lib/ink/art/dsl';
import type { TearSheet } from '@/types/sheet';

describe('TearSheet (落纸) Privacy & Seeded Ink Core', () => {
  it('validates 18-digit Chinese ID checksum and never false-positives on 18-digit order numbers', () => {
    expect(isValidChineseIDCard('110105199901012310')).toBe(true);
    // 18-digit Taobao / SF order number fails Mod 11-2 checksum
    expect(isValidChineseIDCard('202611270088991122')).toBe(false);

    const sample =
      '核验身份证 110105199901012310，普通订单号 202611270088991122 与群号 88442211 不应误伤，学号：2023010842 需脱敏';
    const hits = detectPIICandidates(sample);
    const rawValues = hits.map((h) => h.raw);

    expect(rawValues).toContain('110105199901012310');
    expect(rawValues).toContain('2023010842');
    expect(rawValues).not.toContain('202611270088991122');
    expect(rawValues).not.toContain('88442211');
  });

  it('tolerates LLM placeholder drift (missing brackets, fullwidth brackets, lowercase) during rehydration', () => {
    const raw = '联系手机 13812345678，宿舍：紫荆3栋302室，取件码：9-2-1048';
    const candidates = detectPIICandidates(raw);
    const { vaultMap } = applyScrubCandidates(raw, candidates);

    // Simulate small LLM mutating [PHONE_1] -> PHONE_1, [ADDR_1] -> 【ADDR_1】, [PICKUP_1] -> (pickup_1)
    const driftedSheet: TearSheet = {
      id: 's1',
      seed: 12345,
      title: '代取便签',
      stock: 'lined',
      headerStamp: null,
      blocks: [
        {
          id: 'b1',
          type: 'todo',
          checked: false,
          spans: [
            {
              kind: 'text',
              text: '到 【ADDR_1】 找 PHONE_1，柜机输入 (pickup_1) 即可',
            },
          ],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    const rehydrated = rehydrateSheetFromVault(driftedSheet, vaultMap);
    const redactedSpans = (rehydrated.blocks[0].spans ?? []).filter(
      (s) => s.kind === 'redacted',
    );
    expect(redactedSpans).toHaveLength(3);
    expect(redactedSpans.map((s) => s.text)).toEqual([
      '紫荆3栋302室',
      '13812345678',
      '9-2-1048',
    ]);

    // Now physically strip for Tear & Share and verify ZERO plaintext survives in JSON!
    const stripped = stripSheetForShare(rehydrated);
    const serialized = JSON.stringify(stripped);
    expect(serialized).not.toContain('13812345678');
    expect(serialized).not.toContain('紫荆3栋302室');
    expect(serialized).not.toContain('9-2-1048');
    expect(serialized).not.toContain('PHONE_1');
    expect(serialized).toContain('"masked":true');
  });

  it('hard-blocks network operations on confidential_kraft sheets', () => {
    const privateSheet = parseTextLocallyToSheet('服务器门禁密码：665544', {
      preferredStock: 'confidential_kraft',
    });
    expect(privateSheet.stock).toBe('confidential_kraft');
    expect(() => assertSheetAllowsNetwork(privateSheet, 'share')).toThrow(
      ConfidentialSheetNetworkBlockedError,
    );
  });

  it('produces 100% deterministic SVG ink paths for identical seeds across Android and WeChat', () => {
    const seed = 20261127;
    expect(sketchRectPath(seed, 22, 22)).toBe(sketchRectPath(seed, 22, 22));
    expect(checkTickPath(seed, 22)).toBe(checkTickPath(seed, 22));
    expect(tornEdgeClipPolygon(seed, 640, true)).toBe(
      tornEdgeClipPolygon(seed, 640, true),
    );
    expect(sketchRectPath(seed, 22, 22)).not.toBe(sketchRectPath(seed + 1, 22, 22));
    const topTear = buildPittedTopTearSvgPath(seed, 680);
    expect(topTear).toBe(buildPittedTopTearSvgPath(seed, 680));
    expect(topTear.startsWith('M0.0,0.0')).toBe(true);
  });

  it('splits inline Span ranges accurately for arbitrary text styling while protecting redacted spans', () => {
    const initial = [
      { kind: 'text' as const, text: '今晚八点前提交软件工程报告' },
    ];
    // Style substring "软件工程" (chars 7..11) with bold + crimson ink + xl font size
    const styled = applyStylePatchToRange(initial, 7, 11, {
      toggleBold: true,
      textColor: '#c2412d',
      fontSize: 'xl',
    });
    expect(styled).toHaveLength(3);
    expect(styled[0].text).toBe('今晚八点前提交');
    expect(styled[1]).toMatchObject({
      text: '软件工程',
      bold: true,
      textColor: '#c2412d',
      fontSize: 'xl',
    });
    expect(styled[2].text).toBe('报告');
  });

  it('triggers sheet and per-task alarms within user-configured X minutes before deadline', () => {
    const now = 1_700_000_000_000;
    const sheet: TearSheet = {
      id: 'alarm_sheet_1',
      seed: 101,
      title: '答辩倒计时',
      dueAt: now + 10 * 60_000, // due in 10 mins
      stock: 'lined',
      headerStamp: null,
      blocks: [
        {
          id: 'todo_due_soon',
          type: 'todo',
          checked: false,
          dueAt: now + 12 * 60_000, // due in 12 mins
          spans: [{ kind: 'text', text: '检查投影转接头' }],
        },
        {
          id: 'todo_far',
          type: 'todo',
          checked: false,
          dueAt: now + 90 * 60_000, // due in 90 mins (should NOT ring at X=15)
          spans: [{ kind: 'text', text: '归档材料' }],
        },
      ],
      createdAt: now - 60_000,
      updatedAt: now,
    };

    const hits = scanDueAlarms([sheet], { enabled: true, leadMinutes: 15 }, now);
    expect(hits).toHaveLength(2);
    expect(hits.map((h) => h.isSheetLevel)).toEqual([true, false]);
  });

  it('validates all hand-drawn stationery icons and organic binder scatter', () => {
    const customGlyphs = [
      'scissors',
      'pin',
      'strikethrough',
      'eraser',
      'palette',
      'sticky-note',
      'wifi',
      'wifi-off',
      'scan-line',
    ] as const;

    for (const name of customGlyphs) {
      const def = icons[name];
      expect(def).toBeDefined();
      for (const part of def.parts) {
        if (part[0] === 's') expect(tokenize(part[1]).bad).toBe('');
        if (part[0] === 'f') expect(tokenize(part[2]).bad).toBe('');
      }
      expect(validateArt(def, { id: name, kind: 'icon' })).toEqual([]);
    }

    const s0 = computeBinderSheetScatter(102400, 0);
    const s1 = computeBinderSheetScatter(204800, 1);
    const s2 = computeBinderSheetScatter(309600, 2);
    // Alternating organic tilt signs and non-zero scatter so sheets never line up rigidly
    expect(s0.angleDeg).toBeLessThan(0);
    expect(s1.angleDeg).toBeGreaterThan(0);
    expect(s2.angleDeg).toBeLessThan(0);
    expect(s0.offsetX).not.toBe(s1.offsetX);
  });

  it('renders release-note Markdown cleanly while stripping XSS elements and unsafe URLs', () => {
    const md = [
      '## v1.1.0 更新日志',
      '- 新增 **关于页** 与 `Markdown` 渲染',
      '- [x] 已完成安全消毒',
      '- [危险链接](javascript:alert(1)) 与 [正常仓库](https://github.com/Cloudwhile/TearSheet)',
      '',
      '<script>window.__xss = 1</script><img src="x" onerror="alert(1)" />',
      '',
      '| 组件 | 协议 |',
      '| :--- | ---: |',
      '| 霞鹜文楷 | OFL-1.1 |',
    ].join('\n');

    const html = renderMarkdownToSanitizedHtml(md);
    expect(html).toContain('<h3');
    expect(html).toContain('<strong>关于页</strong>');
    expect(html).toContain('<code class="ts-md-inline-code">Markdown</code>');
    expect(html).toContain('<div class="ts-md-table-wrap"><table class="ts-md-table">');
    expect(html).toContain('href="https://github.com/Cloudwhile/TearSheet"');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');

    expect(compareSemver('v1.2.0', '1.0.0')).toBe(1);
    expect(compareSemver('v1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('0.9.5', '1.0.0')).toBe(-1);
    expect(compareSemver('v0.1.0', '0.1.0-alpha.1')).toBe(1);
    expect(compareSemver('v0.1.0-alpha.2', '0.1.0-alpha.1')).toBe(1);
    expect(compareSemver('v0.1.0-alpha.1', '0.1.0-alpha.1')).toBe(0);

    // Client release notes adapter strips server GHCR/Docker/Server-API & 64-hex SHA256 tables while keeping client changes & role boundary note
    const rawGitHubRelease = [
      '> [!IMPORTANT]',
      '> - **客户端与服务端边界说明**：Android 客户端可纯单机离线独立使用，无需部署任何服务端。',
      '',
      '### 客户端新增功能 (Client Added)',
      '- **自定义图片印章**：支持选图入章与保存常用章。',
      '',
      '### 性能优化 (Performance)',
      '- **移动端流畅度大幅提升**：重写高频渲染路径。',
      '',
      '### 客户端问题修复 (Client Fixed)',
      '- **到期闹铃挂载通知栏**：随时点击停止响铃。',
      '',
      '### 服务端与内置 Web 分享端更新 (Server & Web)',
      '- 新增 `PUT /api/v1/relay/{shortId}` 与 PostgreSQL 连接池兼容优化。',
      '',
      '### 客户端与服务端选型及部署说明 (Upgrade & Deployment)',
      '```bash',
      'docker pull ghcr.io/cloudwhile/tearsheet:0.1.0-alpha.4',
      '```',
      '',
      '### 发行产物与校验摘要 (Artifacts & SHA-256 Checksums)',
      '| 角色 | 平台 | 文件 | 说明 | SHA-256 |',
      '| :---: | :--- | :--- | :--- | :--- |',
      '| **服务端** | Windows x64 | [tearsheet-v0.1.0-alpha.4-windows-amd64.zip](https://example.com/a.zip) | 服务端 | `a3714a94888af48aa4ee2581b675c1e362c128d4370000000000000000000000` |',
      '',
      '**完整变更对比 (Full Changelog)**: https://github.com/Cloudwhile/TearSheet/compare/v0.1.0-alpha.3...v0.1.0-alpha.4',
    ].join('\n');

    const adapted = adaptReleaseMarkdownForClient(rawGitHubRelease);
    expect(adapted).toContain('客户端与服务端边界说明');
    expect(adapted).toContain('### 客户端新增功能');
    expect(adapted).not.toContain('(Client Added)');
    expect(adapted).toContain('### 性能优化');
    expect(adapted).toContain('移动端流畅度大幅提升');
    expect(adapted).toContain('### 客户端问题修复');
    expect(adapted).not.toContain('PUT /api/v1/relay');
    expect(adapted).not.toContain('PostgreSQL');
    expect(adapted).not.toContain('docker pull');
    expect(adapted).not.toContain('ghcr.io');
    expect(adapted).not.toContain('windows-amd64.zip');
    expect(adapted).not.toContain('a3714a94888af48aa4ee2581b675c1e362c128d437');
    expect(adapted).not.toContain('Full Changelog');

    // Client OSS catalog never exposes server-only Go/GHCR entries
    const serializedOss = JSON.stringify(OPEN_SOURCE_COMPONENTS);
    expect(serializedOss).not.toContain('go-backend-deps');
    expect(serializedOss).not.toContain('pgx');
    expect(serializedOss).not.toContain('GHCR');
  });

  it('formats Relay countdowns accurately and migrates legacy AI routing away from server proxy', () => {
    const base = 1_700_000_000_000;
    expect(formatRemainingRelayDuration(base + 45_000, base)).toBe('45秒');
    expect(formatRemainingRelayDuration(base + 125_000, base)).toBe('2分 05秒');
    expect(formatRemainingRelayDuration(base - 1_000, base)).toBe('已到期销毁');
    expect(resolveRelayAssetUrl('/uploads/abc12345/img_1.webp')).toContain('/uploads/abc12345/img_1.webp');

    localStorage.setItem(
      'tearsheet_ai_config_v1',
      JSON.stringify({ mode: 'server_default', customBaseUrl: '' }),
    );
    expect(loadAIConfig().mode).toBe('hybrid');
  });

  it('loops deadline alarm chimes until manual stop or automatic timeout', () => {
    vi.useFakeTimers();
    try {
      let timedOut = false;
      startAlarmRingLoop({
        intervalMs: 1000,
        timeoutMs: 4500,
        onTimeout: () => {
          timedOut = true;
        },
      });
      expect(isAlarmRingLoopActive()).toBe(true);

      vi.advanceTimersByTime(3000);
      expect(isAlarmRingLoopActive()).toBe(true);
      expect(timedOut).toBe(false);

      // Manual stop before timeout
      stopAlarmRingLoop();
      expect(isAlarmRingLoopActive()).toBe(false);
      vi.advanceTimersByTime(3000);
      expect(timedOut).toBe(false);

      // Auto-timeout when left ringing
      startAlarmRingLoop({
        intervalMs: 1000,
        timeoutMs: 2500,
        onTimeout: () => {
          timedOut = true;
        },
      });
      expect(isAlarmRingLoopActive()).toBe(true);
      vi.advanceTimersByTime(2600);
      expect(isAlarmRingLoopActive()).toBe(false);
      expect(timedOut).toBe(true);
    } finally {
      stopAlarmRingLoop();
      vi.useRealTimers();
    }
  });

  it('normalizes self-hosted Relay URLs, parses share links, saves custom stamps, and runs hybrid structuring', async () => {
    expect(normalizeServerOrigin('note.example.com/')).toBe('https://note.example.com');
    expect(normalizeServerOrigin('192.168.1.25:8787')).toBe('http://192.168.1.25:8787');
    expect(parseRelayShareLink('https://note.example.com/s/ab12cd34')).toEqual({
      origin: 'https://note.example.com',
      shortId: 'ab12cd34',
    });
    expect(parseRelayShareLink('note.example.com/s/xy98zw12')).toEqual({
      origin: 'https://note.example.com',
      shortId: 'xy98zw12',
    });

    const stamps = rememberCustomStamp('我带冰块', '#6d3fa0');
    expect(stamps[0]).toMatchObject({ label: '我带冰块', color: '#6d3fa0' });
    expect(loadSavedCustomStamps()[0]).toMatchObject({ label: '我带冰块', color: '#6d3fa0' });

    const imgStamp = rememberCustomStamp('猫爪章', '#3b7a4b', 'data:image/png;base64,iVBORw0KGgo=');
    expect(imgStamp[0]).toMatchObject({
      label: '猫爪章',
      color: '#3b7a4b',
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    const afterRemove = removeSavedCustomStamp(imgStamp[0]);
    expect(afterRemove.some((s) => s.label === '猫爪章')).toBe(false);

    // Large crisp stamp image (>128KB, <=384KB) is preserved in presets without being dropped
    const crispStampDataUrl = 'data:image/webp;base64,' + 'A'.repeat(180_000);
    const savedCrisp = rememberCustomStamp('高清图章', '#c2412d', crispStampDataUrl);
    expect(savedCrisp[0]?.imageDataUrl).toBe(crispStampDataUrl);

    // Custom workspace background color & background image apply cleanly to root CSS variables
    const savedApp = saveWorkspaceAppearance({
      bgColor: '#d5c2a5',
      bgImageDataUrl: 'data:image/webp;base64,UklGRggAAABXRUJQVlA4IA==',
      bgVeilOpacity: 0.25,
      bgBlurPx: 4,
    });
    expect(loadWorkspaceAppearance()).toEqual(savedApp);
    applyWorkspaceAppearanceToDom(savedApp);
    expect(document.documentElement.style.getPropertyValue('--ll-desk')).toBe('#d5c2a5');
    expect(document.documentElement.dataset.hasCustomDeskBg).toBe('true');
    expect(isLightColor('#d5c2a5')).toBe(true);
    expect(isLightColor('#483f38')).toBe(false);
    saveWorkspaceAppearance(getDefaultWorkspaceAppearance());
    expect(document.documentElement.style.getPropertyValue('--ll-desk')).toBe(
      DEFAULT_WORKSPACE_BG_COLOR,
    );
    expect(document.documentElement.dataset.hasCustomDeskBg).toBeUndefined();

    // Verify computeShareContentFingerprint detects rewritten content while ignoring check/stamp mutations
    const baseSheet: TearSheet = {
      id: 'fp_sheet_1',
      seed: 1001,
      title: '第一版内容',
      stock: 'lined',
      headerStamp: null,
      blocks: [
        {
          id: 'b_1',
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '买牛奶' }],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    const fp1 = computeShareContentFingerprint(baseSheet);
    const checkedSameContent = computeShareContentFingerprint({
      ...baseSheet,
      updatedAt: 999,
      blocks: [
        {
          ...baseSheet.blocks[0],
          checked: true,
          stamps: [{ id: 's1', label: '已买好', by: '青雀', inkColor: '#3b7a4b', seedOffset: 3, at: 5 }],
        },
      ],
    });
    expect(checkedSameContent).toBe(fp1);

    const rewrittenFp = computeShareContentFingerprint({
      ...baseSheet,
      title: '重写后的第二版内容',
      blocks: [
        {
          id: 'b_2',
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '全新的采购事项' }],
        },
      ],
    });
    expect(rewrittenFp).not.toBe(fp1);

    const hybridRes = await structureScrubbedInput({
      scrubbedText: '周五火锅采购\n1. 肥牛卷2盒\n2. 冰镇酸梅汤',
      config: {
        mode: 'hybrid',
        customBaseUrl: '',
        customApiKey: '',
        customModel: 'qwen2.5:7b',
      },
    });
    expect(hybridRes.sheet.blocks.length).toBeGreaterThanOrEqual(2);

    // Verify hierarchical hardware/gesture back stack peels open dialogs -> inner overlays -> sub-pages -> root
    const { dispatchHardwareBack, registerBackHandler } = await import(
      '@/lib/native/backNavigation'
    );
    const events: string[] = [];
    const mockDialog = document.createElement('dialog');
    mockDialog.setAttribute('open', '');
    mockDialog.close = () => {
      mockDialog.removeAttribute('open');
      events.push('dialog-closed');
    };
    document.body.appendChild(mockDialog);

    let drawerOpen = true;
    let pageDepth = 2;
    const unregPage = registerBackHandler(10, () => {
      if (pageDepth > 0) {
        pageDepth -= 1;
        events.push(`page-back-to-${pageDepth}`);
        return true;
      }
      return false;
    });
    const unregDrawer = registerBackHandler(30, () => {
      if (drawerOpen) {
        drawerOpen = false;
        events.push('drawer-closed');
        return true;
      }
      return false;
    });

    try {
      expect(dispatchHardwareBack()).toBe(true); // 1st back closes topmost <dialog[open]>
      expect(dispatchHardwareBack()).toBe(true); // 2nd back closes priority-30 drawer
      expect(dispatchHardwareBack()).toBe(true); // 3rd back steps sub-page 2 -> 1
      expect(dispatchHardwareBack()).toBe(true); // 4th back steps sub-page 1 -> 0 (root)
      expect(dispatchHardwareBack()).toBe(false); // 5th back at root allows app exit
      expect(events).toEqual([
        'dialog-closed',
        'drawer-closed',
        'page-back-to-1',
        'page-back-to-0',
      ]);
    } finally {
      unregDrawer();
      unregPage();
      mockDialog.remove();
    }
  });
});
