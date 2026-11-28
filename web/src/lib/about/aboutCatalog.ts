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
    markdown: `### 核心功能一览

- **隐私信息自动遮挡**：自动识别手机号、身份证号、学号、邮箱、取件码与自定义保护词，贴上黑色隐私胶带；对外分享时自动隐去。
- **顶端单夹活页与限时密码分享**：活页采用顶端夹子装订并支持从顶端撕下分享；支持设置有效期（到期自动销毁全部图文）与可选**访问密码**。
- **自定义盖章与插图管理**：待办与协作页均支持自定印章文字与任意印泥颜色；插图保持自然比例展示，支持涂抹遮挡、一键删除与撤回恢复。
- **AI + 本地协同整理**：支持「AI + 本地协同」「仅本地整理」「仅 AI 整理」三种模式无缝切换。
- **循环闹铃提醒与桌面小组件**：支持整页与单条待办到期循环响铃（手动按停或超时自动停下），以及 Android 桌面小组件双向同步。

> [!TIP]
> 日常便签默认保存在你的设备本地；切换至 **机密牛皮纸** 时不会向任何服务器上传。

| 模块 | 技术栈 | 许可协议 |
| :--- | :--- | :--- |
| 客户端与网页端 | React 19 + TypeScript + Capacitor 6 | \`AGPL-3.0-only\` |
| 在线分享服务端 | Go 1.24 + WebSocket（单进程零依赖，可选 PostgreSQL） | \`AGPL-3.0-only\` |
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
