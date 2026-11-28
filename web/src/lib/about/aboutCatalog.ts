export const APP_VERSION = '1.0.0';
export const APP_LICENSE = 'AGPL-3.0-only';
export const GITHUB_REPO_SLUG = 'Cloudwhile/TearSheet';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO_SLUG}`;
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases`;
export const GHCR_IMAGE_REF = 'ghcr.io/cloudwhile/tearsheet:latest';

export interface VersionReleaseNote {
  version: string;
  publishedAt: string;
  channel: 'stable' | 'preview';
  htmlUrl?: string;
  apkDownloadUrl?: string;
  markdown: string;
}

export interface OpenSourceComponentItem {
  id: string;
  name: string;
  version: string;
  layer: '字体与排版' | 'Web 前端' | 'Android 原生' | 'Go 服务端';
  license: string;
  homepage: string;
  usage: string;
  copyright: string;
}

export const BUILTIN_RELEASE_NOTES: VersionReleaseNote[] = [
  {
    version: 'v1.0.0',
    publishedAt: '2026-11-28',
    channel: 'stable',
    htmlUrl: `${GITHUB_REPO_URL}/releases`,
    markdown: `### 核心更新摘要

- **端侧四层零明文防线**：支持手机号、18 位身份证（\`ISO 7064 Mod 11-2\` 校验）、学号、邮箱、取件码与自定义敏感词入纸前置拦截，自动贴上手撕黑色隐私胶带。
- **手绘活页夹与左脊撕页**：移动端活页夹采用打孔纸页自然散落叠放与两段式抽起动效；支持从左侧装订孔撕下导出 \`3x DPR\` 高清长图，或将脱敏图文上传至**限时中继服（Relay）**，到达客户端设定的截止时间后自动清零销毁。
- **自由文字批注与普通备忘录**：新增无复选框纯手写普通备忘录；划选任意文字即可弹出悬浮工具栏调整字色、荧光底色、字号、粗斜下划线与红笔圈重点；支持长按待办自由拖拽排序。
- **双粒度截止时间与桌铃提醒**：整张活页与单条待办均可独立设置截止时间，到期前按自定义分钟数自动触发清脆桌铃。
- **Android 桌面小组件与原生桥接**：支持应用内一键固定活页小组件到系统主屏幕，桌面直接勾选并通过 \`WorkManager\` 可靠双向同步。

> [!TIP]
> 所有未主动撕下分享的活页均 100% 保存在本机存储中；切换至 **机密牛皮纸** 时将在代码层硬阻断一切外网连接。

| 模块 | 运行栈 | 许可协议 |
| :--- | :--- | :--- |
| 客户端工作台 | React 19 + TypeScript + Capacitor 6 | \`AGPL-3.0-only\` |
| 限时图文中继服 | Go 1.24 + WebSocket（默认内存零库，可选 PostgreSQL） | \`AGPL-3.0-only\` |
| 全局手写字体 | 霞鹜文楷 LXGW WenKai Lite \`v1.500\` | \`OFL-1.1\` |`,
  },
];

export const OPEN_SOURCE_COMPONENTS: OpenSourceComponentItem[] = [
  {
    id: 'lxgw-wenkai',
    name: 'LXGW WenKai Lite（霞鹜文楷）',
    version: '1.500',
    layer: '字体与排版',
    license: 'OFL-1.1',
    homepage: 'https://github.com/lxgw/LxgwWenKai-Lite',
    usage: '提供全局中文与西文手写楷体字形，构建安静温润的纸上书写阅读体验。',
    copyright: 'Copyright (c) Fontworks Inc. & LXGW (SIL Open Font License 1.1)',
  },
  {
    id: 'cn-font-split',
    name: 'cn-font-split',
    version: '7.1.5',
    layer: '字体与排版',
    license: 'Apache-2.0',
    homepage: 'https://github.com/KonghaYao/cn-font-split',
    usage: '在构建阶段将霞鹜文楷字体按 Unicode-Range 切分为细粒度 WOFF2 切片按需加载。',
    copyright: 'Copyright (c) KonghaYao (Apache License 2.0)',
  },
  {
    id: 'react',
    name: 'React & React DOM',
    version: '19.0.0',
    layer: 'Web 前端',
    license: 'MIT',
    homepage: 'https://github.com/facebook/react',
    usage: '驱动双端同构的活页夹工作台、手绘 SVG 笔迹渲染与免登录实时协作视图。',
    copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.',
  },
  {
    id: 'tailwindcss',
    name: 'Tailwind CSS & tw-animate-css',
    version: '4.0.9 / 1.4.0',
    layer: 'Web 前端',
    license: 'MIT',
    homepage: 'https://github.com/tailwindlabs/tailwindcss',
    usage: '承载纸张底色、墨色语义变量契约与物理弹簧过渡动画。',
    copyright: 'Copyright (c) Tailwind Labs, Inc.',
  },
  {
    id: 'radix-vaul',
    name: 'Radix UI & Vaul',
    version: '1.8.1 / 1.1.2',
    layer: 'Web 前端',
    license: 'MIT',
    homepage: 'https://github.com/radix-ui/primitives',
    usage: '提供键盘可访问的表单开关、标签页切换与移动端「乱序入纸」抽屉手势。',
    copyright: 'Copyright (c) WorkOS & Emil Kowalski',
  },
  {
    id: 'qrcode-react',
    name: 'qrcode.react',
    version: '4.2.0',
    layer: 'Web 前端',
    license: 'ISC',
    homepage: 'https://github.com/zpao/qrcode.react',
    usage: '在撕页分享弹窗与 3x DPR 导出长图底部绘制免登录实时协作二维码。',
    copyright: 'Copyright (c) Paul O’Shannessy',
  },
  {
    id: 'capacitor',
    name: 'Capacitor Core & Android',
    version: '6.2.0',
    layer: 'Android 原生',
    license: 'MIT',
    homepage: 'https://github.com/ionic-team/capacitor',
    usage: '连接 Android 系统级分享 Intent、原生 HTTP 直连与桌面小组件本地存储桥接。',
    copyright: 'Copyright (c) Drifty Co.',
  },
  {
    id: 'mlkit-workmanager',
    name: 'ML Kit Text Recognition Chinese & AndroidX WorkManager',
    version: '16.0.1 / 2.9.0',
    layer: 'Android 原生',
    license: 'Apache-2.0',
    homepage: 'https://developers.google.com/ml-kit/vision/text-recognition/v2',
    usage: '提供无需联网的端侧中文图片 OCR 识别，以及桌面小组件勾选状态的可靠后台同步。',
    copyright: 'Copyright (c) Google LLC / The Android Open Source Project',
  },
  {
    id: 'go-backend-deps',
    name: 'chi/v5 · pgx/v5 · coder/websocket',
    version: '5.2.1 / 5.7.2 / 1.8.13',
    layer: 'Go 服务端',
    license: 'MIT / ISC',
    homepage: 'https://github.com/go-chi/chi',
    usage: '构建轻量零日志限时图文中继服（Relay）、精确截止时间自毁调度、多端 WebSocket 同步与可选 PostgreSQL 存储。',
    copyright: 'Copyright (c) Peter Kieltyka, Jack Christensen, Coder Technologies Inc.',
  },
];

export function normalizeSemverTuple(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Compares two version strings (`a` vs `b`).
 * Returns `1` if `a > b`, `-1` if `a < b`, and `0` if equal or non-semver.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const ta = normalizeSemverTuple(a);
  const tb = normalizeSemverTuple(b);
  if (!ta || !tb) return 0;
  for (let i = 0; i < 3; i++) {
    if (ta[i] > tb[i]) return 1;
    if (ta[i] < tb[i]) return -1;
  }
  return 0;
}
