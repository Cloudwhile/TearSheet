export const APP_VERSION = '0.1.0-alpha.2';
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
    version: 'v0.1.0-alpha.2',
    publishedAt: '2026-11-28',
    channel: 'preview',
    htmlUrl: `${GITHUB_REPO_URL}/releases/tag/v0.1.0-alpha.2`,
    markdown: `本次预览版聚焦 **Android 端高分屏渲染流畅度重构** 与 **到期闹铃系统通知栏联动**，消除移动端滚动掉帧与切页停顿，并补齐响铃来源提示与通知栏快捷控制。

> [!IMPORTANT]
> 本版本为 \`Alpha\` 预览版（\`versionCode 2\`）。已安装 \`v0.1.0-alpha.1\` 的 Android 设备可直接覆盖升级，本地活页便签与配置数据完整保留。

### 新增功能 (Added)

- **Android 系统通知栏闹铃联动**：到期闹铃触发时同步发送高优先级常驻系统通知，明确展示「落纸 · 到期闹铃响铃中」及对应待办或便签标题。
- **通知栏快捷静音与直达操作**：系统通知卡片内置 **「停止响铃」** 与 **「查看便签」** 按钮，无需进入应用即可一键静音清除通知或直达目标活页。
- **通知权限引导与后台静音保护**：适配 Android 13+ 通知运行时权限；响铃满 1 分钟超时自动停下后转为普通可划除提醒，且在无通知权限并处于后台时不播放无来源声音。

### 性能优化 (Performance)

- **移动端手绘墨迹管线重构**：关闭移动端高开销 \`8192×8192\` 位图蒙版与离屏混合回读，改用单通道矢量直绘并保留手绘笔触与撕纸质感。
- **消除双倍挂载与页签瞬时切换**：按视口条件单路挂载工作台（移动端节点减少约 50%），并使用 \`content-visibility: hidden\` 缓存已访问页签，二次切页耗时缩短至单帧以内。
- **原生滚动手势与存储防抖**：以 \`touch-action: pan-y\` 轻量左滑手势替代嵌套横向吸附容器，并对本地自动保存与桌面小组件同步启用防抖合并。

### 问题修复 (Fixed)

- **贴纸与吉祥物缓存命中修复**：移除混入记忆化缓存键的动态实例标识，实现跨页切换 100% 矢量缓存复用。
- **编辑态选区测量节流**：过滤输入框打字期间的全局选区重排计算，消除连续输入抖动。`,
  },
  {
    version: 'v0.1.0-alpha.1',
    publishedAt: '2026-11-28',
    channel: 'preview',
    htmlUrl: `${GITHUB_REPO_URL}/releases/tag/v0.1.0-alpha.1`,
    markdown: `**落纸（TearSheet）** 首个公开预览版发布，提供隐私优先的手绘活页便签工作台、限时自毁在线协作中继服（Relay）与 Android 原生客户端。

> [!NOTE]
> 日常便签默认保存在设备本地；切换至 **机密牛皮纸** 底纹时，网络分享与外发通道将被硬性阻断。

### 新增功能 (Added)

- **手绘活页便签与多款纸张底纹**：内置横线活页、锯齿小票、抹茶方格、点阵卡片与机密牛皮纸五种样式，集成霞鹜文楷手写体、荧光笔、红圈批注、贴纸与印章交互。
- **端侧隐私自动遮挡**：自动识别手机号、身份证号、学号、邮箱、取件码与自定义保护词并贴上黑色隐私胶带；对外分享时自动隐去，插图自动清除定位信息并支持涂抹打码。
- **AI + 本地协同整理**：支持「AI + 本地协同」「仅本地整理」「仅 AI 整理」三种模式无缝切换。
- **顶端撕页与限时密码分享**：采用顶端夹子装订与撕页动效，支持设置分享有效期（到期自动销毁全部图文）及可选访问密码，支持多人实时勾选与自定义印章颜色和文字。
- **循环闹铃提醒与 Android 原生能力**：支持整页与单条待办到期循环响铃、系统分享接收、离线中文图片文字识别与桌面小组件双向同步。`,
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

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemverFull(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

export function normalizeSemverTuple(raw: string): [number, number, number] | null {
  const p = parseSemverFull(raw);
  return p ? [p.major, p.minor, p.patch] : null;
}

/**
 * Compares two SemVer 2.0.0 version strings (`a` vs `b`), including prerelease identifiers
 * (e.g. `0.1.0-alpha.1` < `0.1.0-alpha.2` < `0.1.0`).
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemverFull(a);
  const pb = parseSemverFull(b);
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  const preA = pa.prerelease;
  const preB = pb.prerelease;
  if (preA.length === 0 && preB.length === 0) return 0;
  if (preA.length === 0) return 1; // Normal version has higher precedence than prerelease
  if (preB.length === 0) return -1;

  const len = Math.max(preA.length, preB.length);
  for (let i = 0; i < len; i++) {
    const idA = preA[i];
    const idB = preB[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    if (idA === idB) continue;

    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) {
      return Number(idA) > Number(idB) ? 1 : -1;
    }
    if (numA) return -1;
    if (numB) return 1;
    return idA > idB ? 1 : -1;
  }
  return 0;
}
