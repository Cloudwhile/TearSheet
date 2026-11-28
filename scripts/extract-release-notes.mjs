#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

/**
 * Extracts the release notes section for a given tag (e.g. `v0.1.0-alpha.2`) from `CHANGELOG.md`
 * and appends standardized deployment instructions, artifact checksums, and diff links.
 *
 * Usage:
 *   node scripts/extract-release-notes.mjs <versionTag> <distDir> <outputPath> [prevTag]
 */
const [, , rawVersion, distDir, outputPath, prevTagArg] = process.argv;

if (!rawVersion || !outputPath) {
  console.error('Usage: node scripts/extract-release-notes.mjs <version> <distDir> <outputPath> [prevTag]');
  process.exit(1);
}

const version = rawVersion.startsWith('v') ? rawVersion : `v${rawVersion}`;
const bareVersion = version.replace(/^v/, '');
const repoSlug = process.env.GITHUB_REPOSITORY || 'Cloudwhile/TearSheet';
const repoUrl = `https://github.com/${repoSlug}`;
const ghcrImage = `ghcr.io/${repoSlug.toLowerCase()}`;

const changelogPath = path.resolve(process.cwd(), 'CHANGELOG.md');
let extractedBody = '';

if (fs.existsSync(changelogPath)) {
  const raw = fs.readFileSync(changelogPath, 'utf8').replace(/\r\n/g, '\n');
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedBare = bareVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingRe = new RegExp(`^## \\[(?:${escaped}|${escapedBare})\\][^\\n]*\\n`, 'm');
  const match = headingRe.exec(raw);
  if (match) {
    const start = match.index + match[0].length;
    const rest = raw.slice(start);
    const nextHeading = /^## \[/m.exec(rest);
    const linkDefs = /^\[[^\]]+\]:\s+https?:\/\//m.exec(rest);
    let end = rest.length;
    if (nextHeading && nextHeading.index < end) end = nextHeading.index;
    if (linkDefs && linkDefs.index < end) end = linkDefs.index;
    extractedBody = rest.slice(0, end).trim().replace(/\n---\s*$/, '').trim();
  }
}

if (!extractedBody) {
  extractedBody = `### 版本说明 (${version})\n\n本次发版包含功能改进、稳定性提升与多平台构建产物更新。`;
}

const shaMap = new Map();
if (distDir && fs.existsSync(path.join(distDir, 'SHA256SUMS.txt'))) {
  const lines = fs
    .readFileSync(path.join(distDir, 'SHA256SUMS.txt'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    const m = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (m && m[2] !== 'SHA256SUMS.txt') {
      shaMap.set(m[2].trim(), m[1].toLowerCase());
    }
  }
}

const assetMeta = [
  {
    role: '**客户端**',
    file: `TearSheet-${version}-android-release.apk`,
    platform: 'Android 8.0+ (ARM64 / ARMv7 / x86_64)',
    desc: '个人主力活页夹 App（单机离线可用，含闹铃、桌面小组件、离线 OCR 与相册长图）',
  },
  {
    role: '**服务端**',
    file: `tearsheet-${version}-linux-amd64.tar.gz`,
    platform: 'Linux x86_64',
    desc: '可选自建限时在线分享协作中继服 `tearsheetd` + 内置轻量 Web 分享页',
  },
  {
    role: '**服务端**',
    file: `tearsheet-${version}-linux-arm64.tar.gz`,
    platform: 'Linux ARM64',
    desc: '可选自建限时在线分享协作中继服 `tearsheetd` + 内置轻量 Web 分享页',
  },
  {
    role: '**服务端**',
    file: `tearsheet-${version}-darwin-arm64.tar.gz`,
    platform: 'macOS Apple Silicon (ARM64)',
    desc: '可选自建限时在线分享协作中继服 `tearsheetd` + 内置轻量 Web 分享页',
  },
  {
    role: '**服务端**',
    file: `tearsheet-${version}-windows-amd64.zip`,
    platform: 'Windows x64',
    desc: '可选自建限时在线分享协作中继服 `tearsheetd` + 内置轻量 Web 分享页',
  },
];

const rows = assetMeta
  .filter((a) => shaMap.size === 0 || shaMap.has(a.file))
  .map((a) => {
    const sha = shaMap.get(a.file);
    const link = `[${a.file}](${repoUrl}/releases/download/${version}/${a.file})`;
    const shaCell = sha ? `\`${sha}\`` : '见 `SHA256SUMS.txt`';
    return `| ${a.role} | ${a.platform} | ${link} | ${a.desc} | ${shaCell} |`;
  });

const deploySection = [
  '### 客户端与服务端选型及部署说明 (Upgrade & Deployment)',
  '',
  '1. **Android 客户端（普通个人用户仅需下载此项 · 单机离线即可完整使用）**',
  `   - **适用对象**：日常记录活页便签、待办清单、机密牛皮纸、离线图片文字识别、到期循环闹铃、桌面小组件与导出长图保存相册的用户（**无需下载或部署任何服务端**）。`,
  `   - **安装与升级**：下载下方表格第一行 **客户端** 的 \`TearSheet-${version}-android-release.apk\` 直接安装或覆盖升级；已安装 \`v0.1.0-alpha.3\` 及以上版本的设备也可直接在客户端内自动检测更新、后台可视进度下载并自动安装清理。`,
  '2. **限时分享服务端与内置 Web 分享页（仅自建「在线分享链接 / 二维码多人协作」时按需部署）**',
  '   - **适用对象**：需要自建在线分享中继服，以便将撕下的便签生成限时链接/二维码供同伴免登录实时打勾、加盖文字/图片印章的用户（服务端到期自动覆写销毁数据，不存储个人日常活页夹；浏览器直接访问服务端域名仅提供轻量在线分享发布与扫码协作页面）。',
  '   - **方式 A — Docker 容器部署（GHCR 多架构镜像 `linux/amd64`、`linux/arm64`）**：',
  '',
  '```bash',
  `docker pull ${ghcrImage}:${bareVersion}`,
  '```',
  '',
  '   - **方式 B — 独立二进制包部署**：按服务器系统下载下方表格 **服务端** 行的 `.tar.gz` / `.zip` 压缩包，解压后运行单进程 `tearsheetd`（已内置轻量 Web 静态资源，默认纯内存零外部数据库依赖，可选配置 PostgreSQL）。',
  '',
  '### 发行产物与校验摘要 (Artifacts & SHA-256 Checksums)',
  '',
  '| 端侧角色 | 适用平台 | 发行包文件 | 用途说明 | SHA-256 校验值 |',
  '| :---: | :--- | :--- | :--- | :--- |',
  ...rows,
];

if (prevTagArg) {
  deploySection.push(
    '',
    `**完整变更对比 (Full Changelog)**：[${prevTagArg}...${version}](${repoUrl}/compare/${prevTagArg}...${version})`,
  );
} else {
  deploySection.push(
    '',
    `**提交历史 (Commits)**：[${version}](${repoUrl}/commits/${version})`,
  );
}

const fullMarkdown = `${extractedBody}\n\n---\n\n${deploySection.join('\n')}\n`;
fs.writeFileSync(outputPath, fullMarkdown, 'utf8');
console.log(`Wrote canonical release notes (${fullMarkdown.length} chars) to ${outputPath}`);
