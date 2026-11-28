export const APP_VERSION = '0.1.0-alpha.5';
export const APP_LICENSE = 'AGPL-3.0-only';
export const GITHUB_REPO_SLUG = 'Cloudwhile/TearSheet';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO_SLUG}`;
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases`;

export interface VersionReleaseNote {
  version: string;
  publishedAt: string;
  channel: 'stable' | 'preview';
  htmlUrl?: string;
  apkDownloadUrl?: string;
  apkSizeBytes?: number;
  markdown: string;
}

export interface OpenSourceComponentItem {
  id: string;
  name: string;
  version: string;
  layer: '字体与排版' | '客户端界面' | 'Android 原生';
  license: string;
  homepage: string;
  usage: string;
  copyright: string;
}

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
    usage: '将手写楷体按字形分片打包，加快客户端首次打开时的文字显示速度。',
    copyright: 'Copyright (c) KonghaYao (Apache License 2.0)',
  },
  {
    id: 'react',
    name: 'React & React DOM',
    version: '19.0.0',
    layer: '客户端界面',
    license: 'MIT',
    homepage: 'https://github.com/facebook/react',
    usage: '构建活页便签编辑、手绘笔迹展示与多人协作界面。',
    copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.',
  },
  {
    id: 'tailwindcss',
    name: 'Tailwind CSS & tw-animate-css',
    version: '4.0.9 / 1.4.0',
    layer: '客户端界面',
    license: 'MIT',
    homepage: 'https://github.com/tailwindlabs/tailwindcss',
    usage: '驱动纸张配色、文字排版与撕页动效样式。',
    copyright: 'Copyright (c) Tailwind Labs, Inc.',
  },
  {
    id: 'radix-vaul',
    name: 'Radix UI & Vaul',
    version: '1.8.1 / 1.1.2',
    layer: '客户端界面',
    license: 'MIT',
    homepage: 'https://github.com/radix-ui/primitives',
    usage: '提供无障碍开关、弹窗与底部抽屉手势交互。',
    copyright: 'Copyright (c) WorkOS & Emil Kowalski',
  },
  {
    id: 'qrcode-react',
    name: 'qrcode.react',
    version: '4.2.0',
    layer: '客户端界面',
    license: 'ISC',
    homepage: 'https://github.com/zpao/qrcode.react',
    usage: '在撕下分享窗口与导出长图底部生成分享二维码。',
    copyright: 'Copyright (c) Paul O’Shannessy',
  },
  {
    id: 'capacitor',
    name: 'Capacitor Core & Android',
    version: '6.2.0',
    layer: 'Android 原生',
    license: 'MIT',
    homepage: 'https://github.com/ionic-team/capacitor',
    usage: '连接 Android 系统分享接收、通知栏闹铃提醒与桌面小组件同步。',
    copyright: 'Copyright (c) Drifty Co.',
  },
  {
    id: 'mlkit-workmanager',
    name: 'ML Kit Text Recognition Chinese & AndroidX WorkManager',
    version: '16.0.1 / 2.9.0',
    layer: 'Android 原生',
    license: 'Apache-2.0',
    homepage: 'https://developers.google.com/ml-kit/vision/text-recognition/v2',
    usage: '提供无需联网的本机中文图片文字识别与桌面小组件状态刷新。',
    copyright: 'Copyright (c) Google LLC / The Android Open Source Project',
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
