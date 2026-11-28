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
import { registerBackHandler } from '@/lib/native/backNavigation';
import {
  saveImageToAndroidGallery,
  shareImageNatively,
  triggerBrowserBlobDownload,
} from '@/lib/native/nativeBridge';
import {
  computeShareContentFingerprint,
  destroyRelaySheet,
  formatRemainingRelayDuration,
  publishSheetToRelay,
  updateRelaySheet,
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
  onOpenCollabShortId?: (shortId: string) => void;
  onStartNewDraft?: () => void;
}

export function TearShareModal({
  open,
  onClose,
  sheet,
  onShareUpdated,
  onRequestAddPhoto,
  onOpenCollabShortId,
  onStartNewDraft,
}: TearShareModalProps) {
  const formHeadingId = useId();
  const customDeadlineId = useId();
  const originInputId = useId();
  const sharePwdInputId = useId();

  const validSheetDue = Boolean(sheet.dueAt && sheet.dueAt > Date.now() + 10_000);
  const [deadlineChoice, setDeadlineChoice] = useState<RelayDeadlineChoice>(() =>
    validSheetDue ? 'sheet_due' : '24h',
  );
  const [customDeadlineDraft, setCustomDeadlineDraft] = useState<string>(() =>
    toLocalDatetimeInputValue(Date.now() + 2 * 3600_000),
  );
  const [sharePasswordDraft, setSharePasswordDraft] = useState('');
  const [showSharePwd, setShowSharePwd] = useState(false);
  const [allowGuestAppend, setAllowGuestAppend] = useState(
    sheet.shareMeta?.allowGuestAppend ?? false,
  );
  const [busyShare, setBusyShare] = useState(false);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [busyExport, setBusyExport] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [forceNewShareForm, setForceNewShareForm] = useState(false);
  const [exportedUrl, setExportedUrl] = useState<string | null>(null);
  const [exportedBlob, setExportedBlob] = useState<Blob | null>(null);
  const [savedGalleryHint, setSavedGalleryHint] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [serverOriginDraft, setServerOriginDraft] = useState<string>(() =>
    getPublicServerOrigin(),
  );
  const isNativeApp = Capacitor.isNativePlatform();

  const qrWrapRef = useRef<HTMLDivElement | null>(null);
  const previewCardRef = useRef<HTMLDivElement | null>(null);
  const confidential = isConfidentialSheet(sheet);
  const activeShare = sheet.shareMeta;
  const currentFingerprint = useMemo(() => computeShareContentFingerprint(sheet), [sheet]);
  const isModifiedSincePublish = Boolean(
    activeShare &&
      (!activeShare.publishedFingerprint ||
        activeShare.publishedFingerprint !== currentFingerprint),
  );

  useEffect(() => {
    if (open) {
      setServerOriginDraft(getPublicServerOrigin());
    } else {
      setSavedGalleryHint(null);
      setForceNewShareForm(false);
      setConfirmRevoke(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !confirmRevoke) return;
    return registerBackHandler(105, () => {
      setConfirmRevoke(false);
      return true;
    });
  }, [confirmRevoke, open]);

  // Clear stale exported long PNG & transient states whenever sheet content or active link changes
  useEffect(() => {
    setExportedUrl(null);
    setExportedBlob(null);
    setSavedGalleryHint(null);
    setConfirmRevoke(false);
  }, [sheet.id, currentFingerprint, activeShare?.shortId]);

  useEffect(() => {
    if (!errorMsg) return;
    const timer = setTimeout(() => setErrorMsg(null), 4500);
    return () => clearTimeout(timer);
  }, [errorMsg]);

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
        setErrorMsg('已到设定的截止时间，分享内容已自动销毁。');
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
        throw new Error('当前便签截止时间已过或未设置，请重新选择有效时长');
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
        const normalized = saveConfiguredServerOrigin(serverOriginDraft);
        if (normalized) setServerOriginDraft(normalized);
      }

      const meta = await publishSheetToRelay({
        sheet,
        expiresAt: deadlineReq.expiresAt,
        ttlSeconds: deadlineReq.ttlSeconds,
        password: sharePasswordDraft.trim() || undefined,
        allowGuestAppend,
        onProgress: (stage) => setUploadStage(stage),
      });
      setSharePasswordDraft('');
      setForceNewShareForm(false);
      onShareUpdated(meta);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成分享链接失败，请检查服务器设置');
    } finally {
      setBusyShare(false);
      setUploadStage(null);
    }
  };

  const handleSyncExistingShare = async () => {
    if (!activeShare?.shortId || !activeShare.ownerToken) return;
    setErrorMsg(null);
    setUploadStage(null);
    try {
      setBusyShare(true);
      if (isNativeApp) {
        const normalized = saveConfiguredServerOrigin(serverOriginDraft);
        if (normalized) setServerOriginDraft(normalized);
      }
      const updatedMeta = await updateRelaySheet({
        sheet,
        existingMeta: activeShare,
        onProgress: (stage) => setUploadStage(stage),
      });
      setForceNewShareForm(false);
      onShareUpdated(updatedMeta);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : '同步更新原二维码失败，可直接点击下方生成全新分享链接',
      );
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
      setErrorMsg(err instanceof Error ? err.message : '停止分享失败');
    } finally {
      setBusyShare(false);
    }
  };

  const exportFileName = `落纸_${(sheet.title.trim() || '便签').slice(0, 16)}_${sheet.seed}.png`;

  const saveDataUrlLocally = async (dataUrl: string, blob: Blob | null) => {
    if (isNativeApp) {
      const res = await saveImageToAndroidGallery(dataUrl, exportFileName);
      if (res.saved) {
        setSavedGalleryHint('已保存到手机相册（Pictures/TearSheet）');
      } else if (res.permissionDenied) {
        setErrorMsg('未授予本地存储权限，请允许权限后再试');
      } else {
        setErrorMsg(res.error || '保存到手机相册失败');
      }
      return;
    }
    triggerBrowserBlobDownload(dataUrl, blob, exportFileName);
    setSavedGalleryHint('已下载到本地，也可右键保存预览图');
  };

  const handleExportLongPng = async () => {
    setErrorMsg(null);
    setSavedGalleryHint(null);
    setBusyExport(true);
    try {
      const qrCanvas = qrWrapRef.current?.querySelector('canvas') ?? null;
      const validCurrentShare =
        activeShare && !isModifiedSincePublish && !forceNewShareForm ? qrCanvas : null;
      const { dataUrl, blob } = await renderSheetToHighResPng(stripSheetForShare(sheet), {
        qrCanvas: validCurrentShare,
        dpr: 3,
      });
      setExportedUrl(dataUrl);
      setExportedBlob(blob);
      await saveDataUrlLocally(dataUrl, blob);
      requestAnimationFrame(() => {
        previewCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '长图生成失败');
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
    { id: 'custom', label: '指定时间' },
  ];

  return (
    <NativeModalDialog
      open={open}
      onClose={onClose}
      title="撕下分享"
      subtitle="生成限时分享链接与同伴实时勾选盖章，或直接保存高清长图"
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

        {/* Section 1: Online Share & Collaboration */}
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
              在线分享与协作
            </h2>
            <div className="flex items-center gap-1.5">
              {activeShare?.hasPassword && (
                <Badge variant="default" size="sm" seed="pwd-badge">
                  <Icon name="lock" size={11} />
                  已设密码
                </Badge>
              )}
              <Badge variant="secondary" size="sm" seed="sync-badge">
                到期自动销毁
              </Badge>
            </div>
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
                机密牛皮纸仅保存在本机，不支持生成在线链接；如需保存可使用下方导出长图。
              </span>
            </Paper>
          ) : activeShare && !isModifiedSincePublish && !forceNewShareForm ? (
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
                    已分享：{textBlockCount} 条内容 · {imageBlockCount} 张图片
                  </span>
                  <span className="ll-num rounded-xs bg-hi/70 px-2 py-0.5 font-bold text-ink">
                    剩余 {formatRemainingRelayDuration(activeShare.expiresAt, nowTick)} 销毁
                  </span>
                </div>
                <p className="ll-num text-xs text-ink-muted">
                  到期时间：{new Date(activeShare.expiresAt).toLocaleString('zh-CN')}
                </p>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="text"
                    readOnly
                    name="relayShareUrl"
                    seed="share-url-input"
                    value={activeShare.shareUrl}
                    aria-label="分享链接"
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
                  <div className="flex flex-wrap items-center gap-3">
                    {onOpenCollabShortId && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenCollabShortId(activeShare.shortId);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 font-bold text-ink-you underline"
                      >
                        <span>预览协作页</span>
                        <Icon name="arrow-right" size={13} />
                      </button>
                    )}
                    <a
                      href={activeShare.shareUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-bold text-ink-soft underline"
                    >
                      <span>浏览器打开</span>
                      <Icon name="arrow-up-right" size={13} />
                    </a>
                    <button
                      type="button"
                      onClick={() => setForceNewShareForm(true)}
                      className="inline-flex cursor-pointer items-center gap-1 font-bold text-ink underline"
                    >
                      <span>重新生成新二维码</span>
                    </button>
                    {onStartNewDraft && (
                      <button
                        type="button"
                        onClick={onStartNewDraft}
                        className="inline-flex cursor-pointer items-center gap-1 font-bold text-green underline"
                      >
                        <Icon name="plus" size={12} />
                        <span>写新便签</span>
                      </button>
                    )}
                  </div>

                  {!confirmRevoke ? (
                    <button
                      type="button"
                      onClick={() => setConfirmRevoke(true)}
                      className="cursor-pointer font-bold text-red hover:underline"
                    >
                      停止分享并销毁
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
                        确认销毁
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
              {activeShare && (
                <Paper
                  stock="sticky-yellow"
                  rules="none"
                  shadow="slip"
                  tilt={false}
                  seed="modified-share-banner"
                  className="space-y-2 px-3 py-2.5 text-xs text-ink"
                >
                  <p className="font-bold">
                    {isModifiedSincePublish
                      ? '检测到便签内容已修改：点击下方主按钮可为当前新内容生成全新分享二维码。'
                      : '正在基于当前内容生成全新的独立分享二维码（原链接不受影响）。'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {isModifiedSincePublish && activeShare.ownerToken && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        disabled={busyShare}
                        seed="sync-existing-qr-btn"
                        onClick={() => void handleSyncExistingShare()}
                      >
                        <Icon name="rotate-ccw-clock" size={12} />
                        同步更新到原二维码
                      </Button>
                    )}
                    {!isModifiedSincePublish && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setForceNewShareForm(false)}
                      >
                        返回查看当前二维码
                      </Button>
                    )}
                  </div>
                </Paper>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xs bg-slip/80 px-3 py-2 text-xs text-ink-soft">
                <span>
                  将分享：<strong className="text-ink">{textBlockCount}</strong> 条内容 ·{' '}
                  <strong className="text-ink">{imageBlockCount}</strong> 张图片（隐私胶带内容会自动隐去）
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
                    分享服务器地址（如 https://note.example.com）：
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
                    onChange={(e) => {
                      setServerOriginDraft(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="https://note.example.com"
                    className="font-mono text-xs"
                  />
                </div>
              )}

              <fieldset className="space-y-2">
                <legend className="text-xs font-bold text-ink">
                  有效期（到期后自动清空销毁）：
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
                    将于本页截止时间{' '}
                    <strong className="text-ink">
                      {new Date(sheet.dueAt).toLocaleString('zh-CN')}
                    </strong>{' '}
                    自动销毁
                  </p>
                )}

                {deadlineChoice === 'custom' && (
                  <div className="space-y-1 pt-1">
                    <Label
                      htmlFor={customDeadlineId}
                      className="block text-xs font-bold text-ink"
                    >
                      选择销毁时间：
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

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label htmlFor={sharePwdInputId} className="text-xs font-bold text-ink">
                    访问密码（选填，留空则拿到链接即可查看）：
                  </Label>
                  <button
                    type="button"
                    aria-pressed={showSharePwd}
                    onClick={() => setShowSharePwd((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 font-hand text-xs text-ink-you hover:underline"
                  >
                    <Icon name={showSharePwd ? 'eye-off' : 'eye'} size={13} />
                    <span>{showSharePwd ? '隐藏密码' : '显示密码'}</span>
                  </button>
                </div>
                <Input
                  id={sharePwdInputId}
                  name="sharePassword"
                  type={showSharePwd ? 'text' : 'password'}
                  autoComplete="new-password"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={64}
                  seed="share-password-input"
                  value={sharePasswordDraft}
                  onChange={(e) => setSharePasswordDraft(e.target.value)}
                  placeholder="设置访问密码（选填）…"
                  className="text-xs"
                />
              </div>

              <div className="flex items-center justify-between pt-0.5 text-xs">
                <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-bold text-ink">
                  <Checkbox
                    checked={allowGuestAppend}
                    seed="guest-append-chk"
                    onCheckedChange={(v) => setAllowGuestAppend(v === true)}
                  />
                  <span>允许打开链接的同伴补充新待办</span>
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
                {busyShare ? uploadStage || '正在生成分享链接…' : '生成限时分享链接'}
              </Button>
            </form>
          )}
        </IndexCard>

        {/* Section 2: High-Res Long Image Export */}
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
                保存高清长图
              </h2>
              <p className="mt-0.5 text-xs text-ink-soft">
                在本机直接生成整张便签图片，方便发到聊天软件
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
              {busyExport ? '生成中…' : '生成长图'}
            </Button>
          </div>

          {exportedUrl && (
            <div
              ref={previewCardRef}
              className="mt-3 flex items-center gap-3 rounded-xs bg-desk/35 p-2.5 text-left"
            >
              <img
                src={exportedUrl}
                alt="生成的便签长图预览"
                className="h-24 w-16 shrink-0 rounded-2xs bg-paper object-contain shadow-xs"
              />
              <div className="min-w-0 flex-1 space-y-2">
                {savedGalleryHint && (
                  <p role="status" className="text-xs font-bold text-green">
                    ✓ {savedGalleryHint}
                  </p>
                )}
                {isNativeApp ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      seed="native-save-gallery-btn"
                      onClick={() => void saveDataUrlLocally(exportedUrl, exportedBlob)}
                    >
                      <Icon name="download" size={13} />
                      保存到相册
                    </Button>
                    <Button
                      type="button"
                      variant="default"
                      size="xs"
                      seed="native-share-png-btn"
                      onClick={() =>
                        void shareImageNatively(
                          exportedUrl,
                          exportFileName,
                          `分享落纸 · ${(sheet.title.trim() || '便签').slice(0, 16)}`,
                        )
                      }
                    >
                      <Icon name="arrow-up-right" size={13} />
                      发送给好友
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      seed="web-redownload-png-btn"
                      onClick={() => void saveDataUrlLocally(exportedUrl, exportedBlob)}
                    >
                      <Icon name="download" size={13} />
                      保存到本地
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </Paper>
      </div>
    </NativeModalDialog>
  );
}
