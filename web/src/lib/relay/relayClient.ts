import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { ShareMeta, ShareOp, TearSheet } from '@/types/sheet';
import { assertSheetAllowsNetwork } from '@/lib/privacy/networkGuard';
import { stripSheetForShare } from '@/lib/privacy/piiScrubber';
import { burnMasksIntoWebP } from '@/lib/privacy/imageSanitizer';
import { getApiBaseUrl, getPublicServerOrigin } from '@/lib/native/backendOrigin';

export interface PublishToRelayParams {
  sheet: TearSheet;
  expiresAt?: number;
  ttlSeconds?: number;
  password?: string;
  allowGuestAppend: boolean;
  onProgress?: (stageLabel: string) => void;
}

export interface UpdateRelaySheetParams {
  sheet: TearSheet;
  existingMeta: ShareMeta;
  onProgress?: (stageLabel: string) => void;
}

/**
 * Computes a deterministic fingerprint of a sheet's authored content (title, subtitle,
 * paper stock, sheetKind, dueAt, headerStamp, and block text/styles/photos).
 * Used to detect when the author rewrites or edits a sheet after publishing a QR code
 * so TearShareModal never silently serves a stale QR code from earlier content.
 */
export function computeShareContentFingerprint(sheet: TearSheet): string {
  const safe = stripSheetForShare(sheet);
  const payload = {
    title: safe.title.trim(),
    subtitle: (safe.subtitle ?? '').trim(),
    sheetKind: safe.sheetKind ?? 'checklist',
    stock: safe.stock,
    customBgColor: safe.customBgColor ?? null,
    customBgVeil: safe.customBgVeil ?? null,
    customBgImgSig: safe.customBgImage
      ? safe.customBgImage.startsWith('data:')
        ? `D:${safe.customBgImage.length}:${safe.customBgImage.slice(-32)}`
        : `U:${safe.customBgImage.split('?')[0]}`
      : null,
    dueAt: safe.dueAt ?? null,
    headerStamp: safe.headerStamp ?? null,
    blocks: safe.blocks.map((b) => ({
      id: b.id,
      type: b.type,
      dueAt: b.dueAt ?? null,
      calloutTone: b.calloutTone ?? null,
      spans: b.spans ?? [],
      img: b.image
        ? {
            cap: b.image.caption ?? '',
            flt: b.image.filter ?? 'normal',
            washi: b.image.washiColor ?? 'amber',
            masks: (b.image.masks ?? []).length,
            srcSig: b.image.localDataUrl
              ? `L:${b.image.localDataUrl.length}:${b.image.localDataUrl.slice(-32)}`
              : `R:${(b.image.remoteUrl ?? '').split('?')[0]}`,
          }
        : null,
    })),
  };
  return JSON.stringify(payload);
}

interface RelaySessionResponse {
  shortId: string;
  uploadToken: string;
  ownerToken: string;
  allowGuestAppend: boolean;
  hasPassword?: boolean;
  expiresAt: number;
  uploadAssetUrl: string;
  commitSheetUrl: string;
}

interface RelayAssetUploadResponse {
  assetId: string;
  remoteUrl: string;
  bytes: number;
}

interface RelayCommitResponse {
  shortId: string;
  shareUrl: string;
  rev: number;
  allowGuestAppend: boolean;
  hasPassword?: boolean;
  expiresAt: number;
  sheet: TearSheet;
}

function webpDataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('图片格式无效');
  }
  const b64 = dataUrl.slice(commaIdx + 1);
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/webp' });
}

export function resolveRelayAssetUrl(remoteUrl?: string): string {
  if (!remoteUrl) return '';
  if (/^https?:\/\//i.test(remoteUrl) || remoteUrl.startsWith('data:')) {
    return remoteUrl;
  }
  const base = getApiBaseUrl();
  if (!base) return remoteUrl;
  return `${base}${remoteUrl.startsWith('/') ? '' : '/'}${remoteUrl}`;
}

export async function fetchRelayImageAsDataUrl(remoteUrl?: string): Promise<string> {
  const resolved = resolveRelayAssetUrl(remoteUrl);
  if (!resolved) return '';
  if (resolved.startsWith('data:') || resolved.startsWith('blob:')) return resolved;
  if (!Capacitor.isNativePlatform()) return resolved;
  try {
    const res = await CapacitorHttp.get({
      url: resolved,
      responseType: 'blob',
      connectTimeout: 8000,
      readTimeout: 12000,
    });
    if (
      res.status >= 200 &&
      res.status < 300 &&
      typeof res.data === 'string' &&
      res.data.length > 0
    ) {
      return res.data.startsWith('data:') ? res.data : `data:image/webp;base64,${res.data}`;
    }
  } catch {
    // fall back to resolved URL
  }
  return resolved;
}

export async function publishSheetToRelay(params: PublishToRelayParams): Promise<ShareMeta> {
  const { sheet, expiresAt, ttlSeconds, password, allowGuestAppend, onProgress } = params;
  assertSheetAllowsNetwork(sheet, 'create_share_link');

  const apiBase = getApiBaseUrl();
  const cleanPassword = password?.trim() ?? '';
  onProgress?.('正在准备分享连接…');

  const sessResp = await fetch(`${apiBase}/api/v1/relay/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expiresAt,
      ttlSeconds,
      password: cleanPassword || undefined,
      allowGuestAppend,
    }),
  });
  const sessData = (await sessResp.json().catch(() => ({}))) as Partial<RelaySessionResponse> & {
    error?: string;
  };
  if (!sessResp.ok || !sessData.shortId || !sessData.uploadToken || !sessData.ownerToken) {
    throw new Error(sessData.error || `创建分享失败 (${sessResp.status})`);
  }

  const stripped = stripSheetForShare(sheet);
  if (stripped.customBgImage && stripped.customBgImage.startsWith('data:image/')) {
    onProgress?.('正在上传便签背景图…');
    const bgWebP = await burnMasksIntoWebP(stripped.customBgImage, [], 'normal', sheet.seed ^ 0x1357);
    const bgBlob = webpDataUrlToBlob(bgWebP);
    const bgForm = new FormData();
    bgForm.append('file', bgBlob, 'sheet_bg.webp');
    const bgResp = await fetch(`${apiBase}${sessData.uploadAssetUrl}`, {
      method: 'POST',
      headers: { 'X-Upload-Token': sessData.uploadToken },
      body: bgForm,
    });
    const bgData = (await bgResp.json().catch(() => ({}))) as Partial<RelayAssetUploadResponse>;
    if (bgResp.ok && bgData.remoteUrl) {
      stripped.customBgImage = bgData.remoteUrl;
    }
  }

  const imageBlocks = stripped.blocks.filter(
    (b) => b.type === 'polaroid' && Boolean(b.image?.localDataUrl),
  );

  for (let i = 0; i < imageBlocks.length; i++) {
    const block = imageBlocks[i];
    if (!block.image?.localDataUrl) continue;

    onProgress?.(`正在上传图片 (${i + 1}/${imageBlocks.length})…`);
    const burnedWebP = await burnMasksIntoWebP(
      block.image.localDataUrl,
      block.image.masks ?? [],
      block.image.filter ?? 'normal',
      sheet.seed + i * 17,
    );
    const blob = webpDataUrlToBlob(burnedWebP);
    const formData = new FormData();
    formData.append('file', blob, `sheet_${i + 1}.webp`);

    const upResp = await fetch(`${apiBase}${sessData.uploadAssetUrl}`, {
      method: 'POST',
      headers: {
        'X-Upload-Token': sessData.uploadToken,
      },
      body: formData,
    });
    const upData = (await upResp.json().catch(() => ({}))) as Partial<RelayAssetUploadResponse> & {
      error?: string;
    };
    if (!upResp.ok || !upData.remoteUrl) {
      throw new Error(upData.error || `上传第 ${i + 1} 张图片失败 (${upResp.status})`);
    }

    block.image.remoteUrl = upData.remoteUrl;
    block.image.localDataUrl = undefined;
    block.image.masks = [];
  }

  onProgress?.('正在生成分享链接…');
  const commitResp = await fetch(`${apiBase}${sessData.commitSheetUrl}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Upload-Token': sessData.uploadToken,
    },
    body: JSON.stringify({
      sheet: stripped,
    }),
  });
  const commitData = (await commitResp.json().catch(() => ({}))) as Partial<RelayCommitResponse> & {
    error?: string;
  };
  if (!commitResp.ok || !commitData.shortId) {
    throw new Error(commitData.error || `上传便签文字失败 (${commitResp.status})`);
  }

  const clientShareUrl = `${getPublicServerOrigin()}/s/${commitData.shortId}`;
  return {
    shortId: commitData.shortId,
    shareUrl: clientShareUrl,
    ownerToken: sessData.ownerToken,
    hasPassword: Boolean(commitData.hasPassword || sessData.hasPassword || cleanPassword),
    expiresAt: commitData.expiresAt ?? sessData.expiresAt ?? Date.now() + 86400_000,
    allowGuestAppend: commitData.allowGuestAppend ?? allowGuestAppend,
    rev: commitData.rev ?? 1,
    publishedFingerprint: computeShareContentFingerprint(sheet),
  };
}

export async function updateRelaySheet(params: UpdateRelaySheetParams): Promise<ShareMeta> {
  const { sheet, existingMeta, onProgress } = params;
  assertSheetAllowsNetwork(sheet, 'update_share_link');
  if (!existingMeta.shortId || !existingMeta.ownerToken) {
    throw new Error('缺少原分享链接凭证，请直接生成新分享链接');
  }

  const apiBase = getApiBaseUrl();
  const stripped = stripSheetForShare(sheet);
  if (stripped.customBgImage && stripped.customBgImage.startsWith('data:image/')) {
    onProgress?.('正在同步便签背景图…');
    const bgWebP = await burnMasksIntoWebP(stripped.customBgImage, [], 'normal', sheet.seed ^ 0x2468);
    const bgBlob = webpDataUrlToBlob(bgWebP);
    const bgForm = new FormData();
    bgForm.append('file', bgBlob, 'sheet_bg_upd.webp');
    const bgResp = await fetch(
      `${apiBase}/api/v1/relay/${encodeURIComponent(existingMeta.shortId)}/assets`,
      {
        method: 'POST',
        headers: { 'X-Owner-Token': existingMeta.ownerToken },
        body: bgForm,
      },
    );
    const bgData = (await bgResp.json().catch(() => ({}))) as Partial<RelayAssetUploadResponse>;
    if (bgResp.ok && bgData.remoteUrl) {
      stripped.customBgImage = bgData.remoteUrl;
    }
  }
  const newImageBlocks = stripped.blocks.filter(
    (b) => b.type === 'polaroid' && Boolean(b.image?.localDataUrl),
  );

  for (let i = 0; i < newImageBlocks.length; i++) {
    const block = newImageBlocks[i];
    if (!block.image?.localDataUrl) continue;

    onProgress?.(`正在同步新图片 (${i + 1}/${newImageBlocks.length})…`);
    const burnedWebP = await burnMasksIntoWebP(
      block.image.localDataUrl,
      block.image.masks ?? [],
      block.image.filter ?? 'normal',
      sheet.seed + i * 19,
    );
    const blob = webpDataUrlToBlob(burnedWebP);
    const formData = new FormData();
    formData.append('file', blob, `sheet_upd_${i + 1}.webp`);

    const upResp = await fetch(
      `${apiBase}/api/v1/relay/${encodeURIComponent(existingMeta.shortId)}/assets`,
      {
        method: 'POST',
        headers: {
          'X-Owner-Token': existingMeta.ownerToken,
        },
        body: formData,
      },
    );
    const upData = (await upResp.json().catch(() => ({}))) as Partial<RelayAssetUploadResponse> & {
      error?: string;
    };
    if (!upResp.ok || !upData.remoteUrl) {
      throw new Error(upData.error || `上传第 ${i + 1} 张新图片失败 (${upResp.status})`);
    }
    block.image.remoteUrl = upData.remoteUrl;
    block.image.localDataUrl = undefined;
    block.image.masks = [];
  }

  onProgress?.('正在同步更新二维码内容…');
  const putResp = await fetch(
    `${apiBase}/api/v1/relay/${encodeURIComponent(existingMeta.shortId)}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Owner-Token': existingMeta.ownerToken,
      },
      body: JSON.stringify({ sheet: stripped }),
    },
  );
  const putData = (await putResp.json().catch(() => ({}))) as Partial<RelayCommitResponse> & {
    error?: string;
  };
  if (!putResp.ok || !putData.shortId) {
    throw new Error(putData.error || `同步更新失败 (${putResp.status})，原链接可能已到期`);
  }

  return {
    shortId: existingMeta.shortId,
    shareUrl: existingMeta.shareUrl || `${getPublicServerOrigin()}/s/${existingMeta.shortId}`,
    ownerToken: existingMeta.ownerToken,
    hasPassword: Boolean(putData.hasPassword ?? existingMeta.hasPassword),
    expiresAt: putData.expiresAt ?? existingMeta.expiresAt,
    allowGuestAppend: putData.allowGuestAppend ?? existingMeta.allowGuestAppend,
    rev: putData.rev ?? existingMeta.rev + 1,
    publishedFingerprint: computeShareContentFingerprint(sheet),
  };
}

export async function postRelayShareOp(
  shortId: string,
  partial: Omit<ShareOp, 'opId'>,
  auth?: { ownerToken?: string; password?: string },
): Promise<void> {
  const op: ShareOp = {
    ...partial,
    opId: `own_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
  };
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (auth?.ownerToken) headers['X-Owner-Token'] = auth.ownerToken;
  if (auth?.password) headers['X-Share-Password'] = auth.password;
  await fetch(`${getApiBaseUrl()}/api/v1/relay/${encodeURIComponent(shortId)}/ops`, {
    method: 'POST',
    headers,
    body: JSON.stringify(op),
  });
}

export async function destroyRelaySheet(shortId: string, ownerToken: string): Promise<void> {
  const resp = await fetch(`${getApiBaseUrl()}/api/v1/relay/${encodeURIComponent(shortId)}`, {
    method: 'DELETE',
    headers: {
      'X-Owner-Token': ownerToken,
    },
  });
  if (!resp.ok && resp.status !== 404) {
    const d = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(d.error || '停止分享失败');
  }
}

export function formatRemainingRelayDuration(expiresAtMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
  if (diffSec <= 0) return '已到期销毁';
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (days > 0) return `${days}天 ${hours}小时`;
  if (hours > 0) return `${hours}小时 ${mins}分`;
  if (mins > 0) return `${mins}分 ${String(secs).padStart(2, '0')}秒`;
  return `${secs}秒`;
}
