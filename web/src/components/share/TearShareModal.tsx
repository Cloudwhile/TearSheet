import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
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
import { Label } from '@/components/ui/label';
import { Icon } from '@/components/ui/icon';
import { stripSheetForShare } from '@/lib/privacy/piiScrubber';
import { isConfidentialSheet } from '@/lib/privacy/networkGuard';
import { renderSheetToHighResPng } from '@/lib/export/sheetCanvasExporter';
import {
  getPublicServerOrigin,
  saveConfiguredServerOrigin,
} from '@/lib/native/backendOrigin';
import { shareImageNatively } from '@/lib/native/nativeBridge';
import {
  destroyRelaySheet,
  formatRemainingRelayDuration,
  publishSheetToRelay,
} from '@/lib/relay/relayClient';

type RelayDeadlineChoice = '15m' | '1h' | '24h' | '7d' | 'sheet_due' | 'custom';

function toLocalDatetimeInputValue(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

interface TearShareModalProps {
  open: boolean;
  onClose: () => void;
  sheet: TearSheet;
  onShareUpdated: (meta: TearSheet['shareMeta']) => void;
  onRequestAddPhoto?: () => void;
}

export function TearShareModal({
  open,
  onClose,
  sheet,
  onShareUpdated,
  onRequestAddPhoto,
}: TearShareModalProps) {
  const formHeadingId = useId();
  const customDeadlineId = useId();
  const originInputId = useId();

  const validSheetDue = Boolean(sheet.dueAt && sheet.dueAt > Date.now() + 10_000);
  const [deadlineChoice, setDeadlineChoice] = useState<RelayDeadlineChoice>(() =>
    validSheetDue ? 'sheet_due' : '24h',
  );
  const [customDeadlineDraft, setCustomDeadlineDraft] = useState<string>(() =>
    toLocalDatetimeInputValue(Date.now() + 2 * 3600_000),
  );
  const [allowGuestAppend, setAllowGuestAppend] = useState(
    sheet.shareMeta?.allowGuestAppend ?? false,
  );
  const [busyShare, setBusyShare] = useState(false);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [busyExport, setBusyExport] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [exportedUrl, setExportedUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [serverOriginDraft, setServerOriginDraft] = useState<string>(() =>
    getPublicServerOrigin(),
  );
  const isNativeApp = Capacitor.isNativePlatform();

  const qrWrapRef = useRef<HTMLDivElement | null>(null);
  const confidential = isConfidentialSheet(sheet);
  const activeShare = sheet.shareMeta;

  const { textBlockCount, imageBlockCount } = useMemo(() => {
    let txt = 0;
    let img = 0;
    for (const b of sheet.blocks) {
      if (b.type === 'polaroid' && (b.image?.localDataUrl || b.image?.remoteUrl)) {
        img++;
      } else if (b.type !== 'divider') {
        txt++;
      }
    }
    return { textBlockCount: txt, imageBlockCount: img };
  }, [sheet.blocks]);

  useEffect(() => {
    if (!open || !activeShare?.expiresAt) return;
    setNowTick(Date.now());
    const timer = setInterval(() => {
      const current = Date.now();
      setNowTick(current);
      if (current >= activeShare.expiresAt) {
        onShareUpdated(null);
        setErrorMsg('已到达设定的截止时间，中继服已自动销毁该活页的全部图片与文字。');
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [open, activeShare?.expiresAt, onShareUpdated]);

  const computeRequestedDeadline = (): { expiresAt?: number; ttlSeconds?: number } => {
    switch (deadlineChoice) {
      case '15m':
        return { ttlSeconds: 15 * 60 };
      case '1h':
        return { ttlSeconds: 3600 };
      case '24h':
        return { ttlSeconds: 24 * 3600 };
      case '7d':
        return { ttlSeconds: 7 * 24 * 3600 };
      case 'sheet_due':
        if (sheet.dueAt && sheet.dueAt > Date.now() + 5000) {
          return { expiresAt: sheet.dueAt };
        }
        throw new Error('当前活页截止时间已过或未设置，请重新选择限时时长');
      case 'custom': {
        const parsed = new Date(customDeadlineDraft).getTime();
        if (!Number.isFinite(parsed) || parsed <= Date.now() + 5000) {
          throw new Error('自定义截止时间必须晚于当前时间');
        }
        return { expiresAt: parsed };
      }
    }
  };

  const handleCreateLiveShare = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setUploadStage(null);
    try {
      const deadlineReq = computeRequestedDeadline();
      setBusyShare(true);

      if (isNativeApp) {
        saveConfiguredServerOrigin(serverOriginDraft);
      }

      const meta = await publishSheetToRelay({
        sheet,
        expiresAt: deadlineReq.expiresAt,
        ttlSeconds: deadlineReq.ttlSeconds,
        allowGuestAppend,
        onProgress: (stage) => setUploadStage(stage),
      });
      onShareUpdated(meta);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '图文中继上传失败');
    } finally {
      setBusyShare(false);
      setUploadStage(null);
    }
  };

  const handleRevokeShare = async () => {
    if (!activeShare?.shortId || !activeShare.ownerToken) return;
    setErrorMsg(null);
    try {
      setBusyShare(true);
      await destroyRelaySheet(activeShare.shortId, activeShare.ownerToken);
      onShareUpdated(null);
      setConfirmRevoke(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '销毁请求失败');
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

  const presetOptions: Array<{ id: RelayDeadlineChoice; label: string }> = [
    { id: '15m', label: '15 分钟' },
    { id: '1h', label: '1 小时' },
    { id: '24h', label: '24 小时' },
    { id: '7d', label: '7 天' },
    ...(validSheetDue ? [{ id: 'sheet_due' as const, label: '跟随本页截止' }] : []),
    { id: 'custom', label: '指定截止时间' },
  ];

  return (
    <NativeModalDialog
      open={open}
      onClose={onClose}
      title="撕下分享"
      subtitle="上传图文生成限时中继链接，到达截止时间后自动销毁；或直接导出长图"
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4 font-hand text-sm">
        {errorMsg && (
          <Paper
            stock="sticky-pink"
            rules="none"
            shadow="slip"
            tilt={false}
            role="alert"
            className="px-3 py-2 font-bold text-red"
          >
            {errorMsg}
          </Paper>
        )}

        {/* Section 1: Ephemeral Relay Upload & Realtime Collaboration */}
        <IndexCard
          hole={false}
          flag="sky"
          stack={1}
          tilt={-0.18}
          seed="share-live-card"
          className="min-h-0 max-w-none px-4 pt-3 pb-4 text-sm leading-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id={formHeadingId}
              className="flex items-center gap-1.5 font-script text-xl font-bold text-ink"
            >
              <Icon name="link" size={17} className="text-ink-you" />
              限时图文中继
            </h2>
            <Badge variant="secondary" size="sm" seed="sync-badge">
              到期销毁
            </Badge>
          </div>

          {confidential ? (
            <Paper
              stock="kraft"
              rules="none"
              edge="deckle"
              shadow="slip"
              tilt={false}
              className="mt-3 flex items-center gap-2 p-3 text-xs text-ink"
            >
              <Icon name="lock" size={16} className="shrink-0 text-red" />
              <span>
                机密牛皮纸仅保存在本机，不支持上传生成在线链接，可使用下方导出本地长图。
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
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                  <span className="font-bold text-ink">
                    已上传中继：{textBlockCount} 段文字 · {imageBlockCount} 张图片
                  </span>
                  <span className="ll-num rounded-xs bg-hi/70 px-2 py-0.5 font-bold text-ink">
                    剩余 {formatRemainingRelayDuration(activeShare.expiresAt, nowTick)} 销毁
                  </span>
                </div>
                <p className="ll-num text-xs text-ink-muted">
                  精确销毁时刻：{new Date(activeShare.expiresAt).toLocaleString('zh-CN')}
                </p>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="text"
                    readOnly
                    name="relayShareUrl"
                    seed="share-url-input"
                    value={activeShare.shareUrl}
                    aria-label="限时中继短链"
                    className="flex-1 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    seed="copy-share-url"
                    onClick={copyLink}
                  >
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
                    <span>新标签页打开中继页</span>
                    <Icon name="arrow-up-right" size={13} />
                  </a>
                  {!confirmRevoke ? (
                    <button
                      type="button"
                      onClick={() => setConfirmRevoke(true)}
                      className="cursor-pointer font-bold text-red hover:underline"
                    >
                      立即销毁全部中继内容
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setConfirmRevoke(false)}
                      >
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
                        确认清零销毁
                      </Button>
                    </span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleCreateLiveShare}
              aria-labelledby={formHeadingId}
              className="mt-3 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xs bg-slip/80 px-3 py-2 text-xs text-ink-soft">
                <span>
                  待上传内容：<strong className="text-ink">{textBlockCount}</strong> 段文字 ·{' '}
                  <strong className="text-ink">{imageBlockCount}</strong> 张脱敏 WebP 图片
                </span>
                {onRequestAddPhoto && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    seed="relay-add-photo"
                    onClick={onRequestAddPhoto}
                  >
                    <Icon name="image" size={13} />
                    添加图片
                  </Button>
                )}
              </div>

              {isNativeApp && (
                <div className="space-y-1">
                  <Label htmlFor={originInputId} className="block text-xs font-bold text-ink">
                    中继服务器地址（Relay BaseURL）：
                  </Label>
                  <Input
                    id={originInputId}
                    name="relayServerOrigin"
                    type="url"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    seed="native-sync-origin"
                    value={serverOriginDraft}
                    onChange={(e) => setServerOriginDraft(e.target.value)}
                    placeholder="http://10.0.2.2:8787"
                    className="font-mono text-xs"
                  />
                </div>
              )}

              <fieldset className="space-y-2">
                <legend className="text-xs font-bold text-ink">
                  设定中继保留时限（到达截止时间后服务器立即销毁图文）：
                </legend>
                <div className="flex flex-wrap items-center gap-1.5">
                  {presetOptions.map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="xs"
                      variant={deadlineChoice === opt.id ? 'secondary' : 'outline'}
                      seed={`ttl-${opt.id}`}
                      onClick={() => setDeadlineChoice(opt.id)}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>

                {deadlineChoice === 'sheet_due' && sheet.dueAt && (
                  <p className="ll-num text-xs text-ink-soft">
                    将于本页截止时刻{' '}
                    <strong className="text-ink">
                      {new Date(sheet.dueAt).toLocaleString('zh-CN')}
                    </strong>{' '}
                    自动清零销毁
                  </p>
                )}

                {deadlineChoice === 'custom' && (
                  <div className="space-y-1 pt-1">
                    <Label
                      htmlFor={customDeadlineId}
                      className="block text-xs font-bold text-ink"
                    >
                      精确销毁截止时间：
                    </Label>
                    <Input
                      id={customDeadlineId}
                      name="customExpiresAt"
                      type="datetime-local"
                      required
                      seed="relay-custom-deadline"
                      value={customDeadlineDraft}
                      onChange={(e) => setCustomDeadlineDraft(e.target.value)}
                      className="ll-num text-xs"
                    />
                  </div>
                )}
              </fieldset>

              <div className="flex items-center justify-between pt-0.5 text-xs">
                <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-bold text-ink">
                  <Checkbox
                    checked={allowGuestAppend}
                    seed="guest-append-chk"
                    onCheckedChange={(v) => setAllowGuestAppend(v === true)}
                  />
                  <span>允许协作者在有效期内补充待办条目</span>
                </label>
              </div>

              {uploadStage && (
                <p role="status" className="text-xs font-bold text-ink-you">
                  {uploadStage}
                </p>
              )}

              <Button
                type="submit"
                variant="default"
                size="lg"
                seed="create-live-share"
                disabled={busyShare}
                className="min-h-11 w-full"
              >
                <Icon name="scissors" size={16} />
                {busyShare ? uploadStage || '正在上传图文至中继服…' : '上传图文并生成限时中继短链'}
              </Button>
            </form>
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
                导出高清长图
              </h2>
              <p className="mt-0.5 text-xs text-ink-soft">
                在本地直接生成高清纸页图片并保存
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
            <div className="mt-3 space-y-2 bg-desk/35 p-2.5 text-center">
              <img
                src={exportedUrl}
                alt="导出的落纸手账长图预览"
                className="mx-auto max-h-52 object-contain shadow-paper"
              />
              {isNativeApp ? (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    seed="native-share-png-btn"
                    onClick={() =>
                      void shareImageNatively(
                        exportedUrl,
                        `落纸_${sheet.title.slice(0, 16)}_${sheet.seed}.png`,
                        `分享落纸 · ${sheet.title.slice(0, 16)}`,
                      )
                    }
                  >
                    <Icon name="arrow-up-right" size={14} />
                    调用系统分享长图
                  </Button>
                </div>
              ) : (
                <p className="mt-1 text-xs text-ink-muted">已触发下载，也可右键或长按预览图保存</p>
              )}
            </div>
          )}
        </Paper>
      </div>
    </NativeModalDialog>
  );
}
