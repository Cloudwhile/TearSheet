import React, { useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { QRCodeCanvas } from 'qrcode.react';
import type { TearSheet } from '@/types/sheet';
import { NativeModalDialog } from '@/components/ui/NativeModalDialog';
import { Paper } from '@/components/ui/paper';
import { IndexCard } from '@/components/ui/index-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Icon } from '@/components/ui/icon';
import { stripSheetForShare } from '@/lib/privacy/piiScrubber';
import { burnMasksIntoWebP } from '@/lib/privacy/imageSanitizer';
import { assertSheetAllowsNetwork, isConfidentialSheet } from '@/lib/privacy/networkGuard';
import { renderSheetToHighResPng } from '@/lib/export/sheetCanvasExporter';
import {
  getApiBaseUrl,
  getPublicServerOrigin,
  saveConfiguredServerOrigin,
} from '@/lib/native/backendOrigin';

interface TearShareModalProps {
  open: boolean;
  onClose: () => void;
  sheet: TearSheet;
  onShareUpdated: (meta: TearSheet['shareMeta']) => void;
}

export function TearShareModal({
  open,
  onClose,
  sheet,
  onShareUpdated,
}: TearShareModalProps) {
  const [ttlHours, setTtlHours] = useState<24 | 168>(24);
  const [allowGuestAppend, setAllowGuestAppend] = useState(
    sheet.shareMeta?.allowGuestAppend ?? false,
  );
  const [busyShare, setBusyShare] = useState(false);
  const [busyExport, setBusyExport] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [exportedUrl, setExportedUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [serverOriginDraft, setServerOriginDraft] = useState<string>(() =>
    getPublicServerOrigin(),
  );
  const isNativeApp = Capacitor.isNativePlatform();

  const qrWrapRef = useRef<HTMLDivElement | null>(null);
  const confidential = isConfidentialSheet(sheet);
  const activeShare = sheet.shareMeta;

  const handleCreateLiveShare = async () => {
    setErrorMsg(null);
    try {
      assertSheetAllowsNetwork(sheet, 'create_share_link');
      setBusyShare(true);

      const stripped = stripSheetForShare(sheet);

      for (const block of stripped.blocks) {
        if (block.type === 'polaroid' && block.image?.localDataUrl) {
          block.image.localDataUrl = await burnMasksIntoWebP(
            block.image.localDataUrl,
            block.image.masks ?? [],
            block.image.filter ?? 'normal',
            sheet.seed,
          );
          block.image.masks = [];
        }
      }

      if (isNativeApp) {
        saveConfiguredServerOrigin(serverOriginDraft);
      }
      const apiBase = getApiBaseUrl();
      const resp = await fetch(`${apiBase}/api/v1/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sheet: stripped,
          ttlHours,
          allowGuestAppend,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || `创建短链失败 (${resp.status})`);
      }

      const clientShareUrl = `${getPublicServerOrigin()}/s/${data.shortId}`;
      onShareUpdated({
        shortId: data.shortId,
        shareUrl: clientShareUrl,
        ownerToken: data.ownerToken,
        expiresAt: data.expiresAt,
        allowGuestAppend: data.allowGuestAppend,
        rev: data.rev,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '撕页分享失败');
    } finally {
      setBusyShare(false);
    }
  };

  const handleRevokeShare = async () => {
    if (!activeShare?.shortId || !activeShare.ownerToken) return;
    setErrorMsg(null);
    try {
      setBusyShare(true);
      const resp = await fetch(`${getApiBaseUrl()}/api/v1/shares/${activeShare.shortId}`, {
        method: 'DELETE',
        headers: {
          'X-Owner-Token': activeShare.ownerToken,
        },
      });
      if (!resp.ok && resp.status !== 404) {
        const d = await resp.json().catch(() => ({}));
        throw new Error(d.error || '作废失败');
      }
      onShareUpdated(null);
      setConfirmRevoke(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '作废请求失败');
    } finally {
      setBusyShare(false);
    }
  };

  const handleExportLongPng = async () => {
    setErrorMsg(null);
    setBusyExport(true);
    try {
      const qrCanvas = qrWrapRef.current?.querySelector('canvas') ?? null;
      const { dataUrl } = await renderSheetToHighResPng(stripSheetForShare(sheet), {
        qrCanvas: activeShare ? qrCanvas : null,
        dpr: 3,
      });
      setExportedUrl(dataUrl);

      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `落纸_${sheet.title.slice(0, 16)}_${sheet.seed}.png`;
      link.click();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '高清长图绘制失败');
    } finally {
      setBusyExport(false);
    }
  };

  const copyLink = async () => {
    if (!activeShare?.shareUrl) return;
    await navigator.clipboard.writeText(activeShare.shareUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <NativeModalDialog
      open={open}
      onClose={onClose}
      title="撕下这张落纸分享"
      subtitle="所有黑色隐私胶带将在上传或绘图的瞬间被物理剔除，绝不残留原文"
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4 font-hand text-sm">
        {errorMsg && (
          <Paper stock="sticky-pink" rules="none" shadow="slip" tilt={false} className="px-3 py-2 font-bold text-red">
            {errorMsg}
          </Paper>
        )}

        {/* Section 1: Realtime No-Login Collaboration Link (`IndexCard` with authentic flag & stack) */}
        <IndexCard
          hole={false}
          flag="sky"
          stack={1}
          tilt={-0.18}
          seed="share-live-card"
          className="min-h-0 max-w-none px-4 pt-3 pb-4 text-sm leading-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 font-script text-xl font-bold text-ink">
              <Icon name="link" size={17} className="text-ink-you" />
              方式一：免登录微信实时协作页
            </h2>
            <Badge variant="secondary" size="sm" seed="sync-badge">
              毫秒级双向同步
            </Badge>
          </div>

          {confidential ? (
            <Paper stock="kraft" rules="none" edge="deckle" shadow="slip" tilt={false} className="mt-3 flex items-center gap-2 p-3 text-xs text-ink">
              <Icon name="lock" size={16} className="shrink-0 text-red" />
              <span>
                当前为「机密牛皮纸」模式，代码层已硬阻断云端短链生成。你仍可使用下方纯本地 Canvas 2D 引擎导出脱敏长图。
              </span>
            </Paper>
          ) : activeShare ? (
            <div className="mt-3 flex flex-col items-center gap-4 sm:flex-row">
              <Paper
                ref={qrWrapRef}
                stock="photo"
                rules="none"
                shadow="slip"
                tilt={-0.8}
                seed="share-qr-photo"
                className="shrink-0 p-2.5"
              >
                <QRCodeCanvas value={activeShare.shareUrl} size={104} level="M" />
              </Paper>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-xs text-ink-soft">
                  微信扫码或发给室友/队友，点开免登录即可打勾与盖木柄橡胶章：
                </p>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="text"
                    readOnly
                    seed="share-url-input"
                    value={activeShare.shareUrl}
                    aria-label="实时协作短链"
                    className="flex-1 font-mono text-xs"
                  />
                  <Button type="button" variant="default" size="sm" seed="copy-share-url" onClick={copyLink}>
                    <Icon name={copied ? 'check' : 'copy'} size={14} />
                    {copied ? '已复制' : '复制'}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <a
                    href={activeShare.shareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-ink-you underline"
                  >
                    <span>新标签页模拟好友点开</span>
                    <Icon name="arrow-up-right" size={13} />
                  </a>
                  {!confirmRevoke ? (
                    <button
                      type="button"
                      onClick={() => setConfirmRevoke(true)}
                      className="cursor-pointer font-bold text-red hover:underline"
                    >
                      一键撕毁作废短链
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-2">
                      <Button type="button" variant="ghost" size="xs" onClick={() => setConfirmRevoke(false)}>
                        取消
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="xs"
                        disabled={busyShare}
                        onClick={handleRevokeShare}
                      >
                        <Icon name="trash" size={12} />
                        确认物理销毁
                      </Button>
                    </span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              {isNativeApp && (
                <div className="space-y-1">
                  <label
                    htmlFor="native-sync-origin-input"
                    className="block text-xs font-bold text-ink"
                  >
                    协作后端地址（Android 客户端同步服务 BaseURL）：
                  </label>
                  <Input
                    id="native-sync-origin-input"
                    type="url"
                    seed="native-sync-origin"
                    value={serverOriginDraft}
                    onChange={(e) => setServerOriginDraft(e.target.value)}
                    placeholder="http://10.0.2.2:8787"
                    className="font-mono text-xs"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-ink-soft">
                <div className="flex items-center gap-1.5">
                  <span>有效期：</span>
                  <Button
                    type="button"
                    size="xs"
                    variant={ttlHours === 24 ? 'secondary' : 'outline'}
                    seed="ttl-24"
                    onClick={() => setTtlHours(24)}
                  >
                    24 小时销毁
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={ttlHours === 168 ? 'secondary' : 'outline'}
                    seed="ttl-168"
                    onClick={() => setTtlHours(168)}
                  >
                    7 天销毁
                  </Button>
                </div>

                <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-bold text-ink">
                  <Checkbox
                    checked={allowGuestAppend}
                    seed="guest-append-chk"
                    onCheckedChange={(v) => setAllowGuestAppend(v === true)}
                  />
                  <span>允许协作者补充新条目</span>
                </label>
              </div>

              <Button
                type="button"
                variant="default"
                size="lg"
                seed="create-live-share"
                disabled={busyShare}
                onClick={handleCreateLiveShare}
                className="min-h-11 w-full"
              >
                <Icon name="scissors" size={16} />
                {busyShare ? '正在物理剔除隐私并生成短链…' : '撕下生成免登录协作短链'}
              </Button>
            </div>
          )}
        </IndexCard>

        {/* Section 2: Deterministic 3x DPR Canvas 2D Long Image Export */}
        <Paper
          stock="paper"
          rules="none"
          edge={{ bottom: 'torn' }}
          tape="corner"
          shadow="paper"
          tilt={0.2}
          seed="share-png-card"
          className="px-4 pt-4 pb-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-script text-xl font-bold text-ink">
                方式二：导出 3x 高清手账长图（Canvas 2D 原生渲染）
              </h2>
              <p className="mt-0.5 text-xs text-ink-soft">
                不依赖易丢字白屏的 SVG foreignObject，微信与安卓 WebView 100% 字体完整清晰
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="default"
              seed="export-png-btn"
              disabled={busyExport}
              onClick={handleExportLongPng}
              className="min-h-11 shrink-0"
            >
              <Icon name="download" size={16} />
              {busyExport ? '绘制中…' : '导出 PNG 长图'}
            </Button>
          </div>

          {exportedUrl && (
            <div className="mt-3 bg-desk/35 p-2.5 text-center">
              <img
                src={exportedUrl}
                alt="导出的落纸手账长图预览"
                className="mx-auto max-h-52 object-contain shadow-paper"
              />
              <p className="mt-1 text-xs text-ink-muted">已触发下载（手机端亦可长按上方预览图保存）</p>
            </div>
          )}
        </Paper>
      </div>
    </NativeModalDialog>
  );
}
