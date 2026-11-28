import { Capacitor, CapacitorHttp } from '@capacitor/core';
import {
  APP_VERSION,
  compareSemver,
  GITHUB_RELEASES_API,
  GITHUB_REPO_SLUG,
  GITHUB_REPO_URL,
  type VersionReleaseNote,
} from './aboutCatalog';

const LAST_FETCHED_RELEASE_CACHE_KEY = 'tearsheet_repo_release_cache_v2';
const RAW_CHANGELOG_URL = `https://raw.githubusercontent.com/${GITHUB_REPO_SLUG}/master/CHANGELOG.md`;

interface GitHubReleaseApiItem {
  tag_name?: string;
  name?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  html_url?: string;
  assets?: Array<{
    name?: string;
    size?: number;
    browser_download_url?: string;
  }>;
}

/**
 * Adapts raw GitHub Release Markdown into clean, mobile-friendly user-facing release notes:
 * - Removes server-only deployment blocks (`docker pull`, `GHCR`, Linux/macOS/Windows `.tar.gz`/`.zip`
 *   artifact checksum tables, raw `Full Changelog` compare URLs) that do not belong inside the
 *   Android client UI and would blow out mobile layout widths.
 * - Simplifies bilingual developer headings (`### 新增功能 (Added)` -> `### 新增功能`) for everyday clarity.
 */
export function adaptReleaseMarkdownForClient(rawMarkdown: string): string {
  if (!rawMarkdown || !rawMarkdown.trim()) {
    return '暂无该版本的详细更新说明。';
  }

  const lines = rawMarkdown.replace(/\r\n/g, '\n').split('\n');
  const kept: string[] = [];
  let skipSection = false;

  const SERVER_HEADING_RE =
    /^(#{1,6})\s+.*(升级与部署|选型及部署|发行产物|校验摘要|构建产物|部署说明|服务端更新|服务端变更|服务端与内置\s*Web|Artifacts|Checksums|Upgrade\s*&\s*Deployment|Server(?:\s*&\s*Web)?|SHA-?256)/i;

  for (const line of lines) {
    const trimmed = line.trim();

    if (/^(#{1,6})\s+/.test(trimmed)) {
      if (SERVER_HEADING_RE.test(trimmed)) {
        skipSection = true;
        continue;
      }
      skipSection = false;
      // Clean bilingual English suffixes like `(Added)` / `(Client Fixed)` / `(Performance)`
      const cleanedHeading = trimmed.replace(
        /\s*[（(](?:Client\s+)?(?:Added(?:\s*&\s*Changed)?|Changed|Performance|Fixed|Security|Deprecated|Removed)[)）]\s*$/i,
        '',
      );
      kept.push(cleanedHeading);
      continue;
    }

    if (skipSection) {
      continue;
    }

    // Drop standalone Full Changelog / Commits footer lines & docker pull snippets
    if (
      /^\*\*(?:完整变更对比|Full Changelog|提交历史|Commits)/i.test(trimmed) ||
      /^Full Changelog:/i.test(trimmed)
    ) {
      continue;
    }

    // Drop any stray raw 64-hex SHA256 table rows for desktop/server archives
    if (
      trimmed.startsWith('|') &&
      (/\.(?:tar\.gz|zip)\b/i.test(trimmed) || /[a-f0-9]{40,64}/i.test(trimmed))
    ) {
      continue;
    }

    kept.push(line);
  }

  // Collapse trailing horizontal rules or excessive blank lines
  const normalized = kept
    .join('\n')
    .replace(/(?:\n---\s*)+$/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return normalized || '包含功能体验优化与问题修复。';
}

export function loadCachedRepoRelease(): VersionReleaseNote | null {
  try {
    const raw = localStorage.getItem(LAST_FETCHED_RELEASE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VersionReleaseNote;
    if (parsed && typeof parsed.version === 'string' && typeof parsed.markdown === 'string') {
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

function saveCachedRepoRelease(note: VersionReleaseNote): void {
  try {
    localStorage.setItem(LAST_FETCHED_RELEASE_CACHE_KEY, JSON.stringify(note));
  } catch {
    // ignore
  }
}

async function fetchTextUrl(url: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await CapacitorHttp.get({
        url,
        headers: { 'User-Agent': 'TearSheet-Android-Client' },
        connectTimeout: 8000,
        readTimeout: 10000,
      });
      if (res.status >= 200 && res.status < 300 && typeof res.data === 'string') {
        return res.data;
      }
    } catch {
      // fall through to standard fetch
    }
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

async function fetchJsonArray(url: string): Promise<GitHubReleaseApiItem[]> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await CapacitorHttp.get({
        url,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'TearSheet-Android-Client',
        },
        connectTimeout: 8000,
        readTimeout: 10000,
      });
      if (res.status >= 200 && res.status < 300) {
        const parsed = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
        if (Array.isArray(parsed)) return parsed as GitHubReleaseApiItem[];
      }
    } catch {
      // fall through to standard fetch
    }
  }

  const res = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = (await res.json()) as unknown;
  return Array.isArray(data) ? (data as GitHubReleaseApiItem[]) : [];
}

function parseLatestFromRepoChangelog(rawChangelog: string): VersionReleaseNote | null {
  const norm = rawChangelog.replace(/\r\n/g, '\n');
  const m = /^## \[([^\]]+)\](?:\s*-\s*([0-9-]+))?\s*\n/m.exec(norm);
  if (!m) return null;
  const rawVer = m[1].trim();
  const version = rawVer.startsWith('v') ? rawVer : `v${rawVer}`;
  const publishedAt = m[2]?.trim() || '近期发布';
  const start = m.index + m[0].length;
  const rest = norm.slice(start);
  const nextHeading = /^## \[/m.exec(rest);
  const linkDefs = /^\[[^\]]+\]:\s+https?:\/\//m.exec(rest);
  let end = rest.length;
  if (nextHeading && nextHeading.index < end) end = nextHeading.index;
  if (linkDefs && linkDefs.index < end) end = linkDefs.index;
  const sectionBody = rest.slice(0, end).trim();

  return {
    version,
    publishedAt,
    channel: version.includes('-') ? 'preview' : 'stable',
    htmlUrl: `${GITHUB_REPO_URL}/releases/tag/${version}`,
    apkDownloadUrl: `${GITHUB_REPO_URL}/releases/download/${version}/TearSheet-${version}-android-release.apk`,
    markdown: adaptReleaseMarkdownForClient(sectionBody),
  };
}

export interface RepoUpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestRelease: VersionReleaseNote | null;
  checkedAt: string;
}

export async function checkRepositoryReleaseUpdate(): Promise<RepoUpdateCheckResult> {
  const checkedAt = new Date().toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });

  let adaptedNote: VersionReleaseNote | null = null;
  try {
    const releases = await fetchJsonArray(GITHUB_RELEASES_API);
    const published = releases.filter((r) => !r.draft && (r.tag_name || r.name));
    if (published.length > 0) {
      published.sort((a, b) =>
        compareSemver(b.tag_name || b.name || '0.0.0', a.tag_name || a.name || '0.0.0'),
      );
      const top = published[0];
      const rawTag = (top.tag_name || top.name || `v${APP_VERSION}`).trim();
      const normalizedVersion = rawTag.startsWith('v') ? rawTag : `v${rawTag}`;
      const apkAsset = (top.assets ?? []).find((a) =>
        (a.name ?? '').toLowerCase().endsWith('.apk'),
      );
      adaptedNote = {
        version: normalizedVersion,
        publishedAt: top.published_at ? top.published_at.slice(0, 10) : '近期发布',
        channel: top.prerelease ? 'preview' : 'stable',
        htmlUrl: top.html_url || `${GITHUB_REPO_URL}/releases`,
        apkDownloadUrl: apkAsset?.browser_download_url,
        apkSizeBytes: typeof apkAsset?.size === 'number' ? apkAsset.size : undefined,
        markdown: adaptReleaseMarkdownForClient(top.body ?? ''),
      };
    }
  } catch {
    // Fallback to fetching live CHANGELOG.md from GitHub repository when API is rate-limited
    const rawMd = await fetchTextUrl(RAW_CHANGELOG_URL);
    adaptedNote = parseLatestFromRepoChangelog(rawMd);
  }

  if (!adaptedNote) {
    return {
      hasUpdate: false,
      currentVersion: APP_VERSION,
      latestRelease: null,
      checkedAt,
    };
  }

  saveCachedRepoRelease(adaptedNote);

  const hasUpdate = compareSemver(adaptedNote.version, APP_VERSION) > 0;
  return {
    hasUpdate,
    currentVersion: APP_VERSION,
    latestRelease: adaptedNote,
    checkedAt,
  };
}

export function formatByteSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
