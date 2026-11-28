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
    file: `TearSheet-${version}-android-release.apk`,
    platform: 'Android 8.0+ (ARM64 / ARMv7 / x86_64)',
    desc: '签名版原生客户端安装包（含离线中文 OCR 与桌面小组件）',
  },
  {
    file: `tearsheet-${version}-linux-amd64.tar.gz`,
    platform: 'Linux x86_64',
    desc: '单进程服务端 + Web 静态资源独立部署包',
  },
  {
    file: `tearsheet-${version}-linux-arm64.tar.gz`,
    platform: 'Linux ARM64',
    desc: '单进程服务端 + Web 静态资源独立部署包',
  },
  {
    file: `tearsheet-${version}-darwin-arm64.tar.gz`,
    platform: 'macOS Apple Silicon (ARM64)',
    desc: '单进程服务端 + Web 静态资源独立部署包',
  },
  {
    file: `tearsheet-${version}-windows-amd64.zip`,
    platform: 'Windows x64',
    desc: '单进程服务端 + Web 静态资源独立部署包',
  },
];

const rows = assetMeta
  .filter((a) => shaMap.size === 0 || shaMap.has(a.file))
  .map((a) => {
    const sha = shaMap.get(a.file);
    const link = `[${a.file}](${repoUrl}/releases/download/${version}/${a.file})`;
    const shaCell = sha ? `\`${sha}\`` : '见 `SHA256SUMS.txt`';
    return `| ${a.platform} | ${link} | ${shaCell} |`;
  });

const deploySection = [
  '### 升级与部署说明 (Upgrade & Deployment)',
  '',
  '- **Android 客户端**：下载下方 `.apk` 安装包覆盖安装；`v0.1.0-alpha.3` 及后续版本客户端支持启动自动检测新版本、应用内底部轻量进度后台下载、自动调起系统安装并在升级完成后自动清理安装包。',
  '- **Docker 容器部署（GHCR 多架构镜像 `linux/amd64`、`linux/arm64`）**：',
  '',
  '```bash',
  `docker pull ${ghcrImage}:${bareVersion}`,
  '```',
  '',
  '### 发行产物与校验摘要 (Artifacts & SHA-256 Checksums)',
  '',
  '| 适用平台 | 发行包文件 | SHA-256 校验值 |',
  '| :--- | :--- | :--- |',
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
