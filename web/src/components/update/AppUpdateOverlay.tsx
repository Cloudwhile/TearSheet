import React from 'react';
import { Capacitor } from '@capacitor/core';
import { APP_VERSION, type VersionReleaseNote } from '@/lib/about/aboutCatalog';
import { formatByteSize } from '@/lib/about/appUpdater';
import type { ApkUpdateProgressPayload } from '@/lib/native/nativeBridge';
import { NativeModalDialog } from '@/components/ui/NativeModalDialog';
import { Paper } from '@/components/ui/paper';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { PaperMarkdown } from '@/components/common/PaperMarkdown';

interface AppUpdatePromptModalProps {
  open: boolean;
  release: VersionReleaseNote | null;
  onDismiss: () => void;
  onStartBackgroundUpdate: (release: VersionReleaseNote) => void;
}

export function AppUpdatePromptModal({
  open,
  release,
  onDismiss,
  onStartBackgroundUpdate,
}: AppUpdatePromptModalProps) {
  if (!release) return null;
  const isNative = Capacitor.isNativePlatform();
  const sizeLabel = formatByteSize(release.apkSizeBytes);

  return (
    <NativeModalDialog
      open={open}
      onClose={onDismiss}
      title={`发现新版本 ${release.version}`}
      subtitle={`当前版本 v${APP_VERSION} · 发布于 ${release.publishedAt}`}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-3.5 font-hand text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Badge variant="default" size="sm" seed={`upd-ver:${release.version}`}>
              {release.version}
            </Badge>
            <Badge variant="outline" size="sm" seed={`upd-ch:${release.channel}`}>
              {release.channel === 'stable' ? '正式版' : '预览版'}
            </Badge>
          </div>
          {sizeLabel && (
            <span className="ll-num text-xs text-ink-muted">安装包约 {sizeLabel}</span>
          )}
        </div>

        <Paper
          stock="slip"
          rules="none"
          shadow="slip"
          tilt={false}
          seed={`upd-modal-md:${release.version}`}
          className="max-h-[46dvh] overflow-y-auto px-4 py-3"
        >
          <PaperMarkdown markdown={release.markdown} />
        </Paper>

        <p className="text-xs text-ink-soft">
          点击「后台下载并安装」后窗口将自动收起，你可以在底部轻巧进度条随时查看下载进度，继续正常编辑便签；安装完成后会自动清理安装包。
        </p>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="ghost"
            size="default"
            seed="upd-later-btn"
            onClick={onDismiss}
          >
            稍后再说
          </Button>
          {isNative && release.apkDownloadUrl ? (
            <Button
              type="button"
              variant="default"
              size="default"
              seed="upd-start-bg-btn"
              onClick={() => onStartBackgroundUpdate(release)}
            >
              <Icon name="download" size={15} />
              后台下载并安装{sizeLabel ? ` (${sizeLabel})` : ''}
            </Button>
          ) : (
            <Button asChild variant="default" size="default" seed="upd-browser-dl">
              <a
                href={release.apkDownloadUrl || release.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="download" size={15} />
                前往下载 {release.version}
              </a>
            </Button>
          )}
        </div>
      </div>
    </NativeModalDialog>
  );
}

interface FloatingUpdateProgressBarProps {
  progress: ApkUpdateProgressPayload | null;
  onCancel: () => void;
  onInstallNow: () => void;
  onDismiss: () => void;
}

export function FloatingUpdateProgressBar({
  progress,
  onCancel,
  onInstallNow,
  onDismiss,
}: FloatingUpdateProgressBarProps) {
  if (!progress || progress.status === 'cancelled') return null;

  const isDownloading = progress.status === 'downloading';
  const isAwaitingPerm = progress.status === 'awaiting_permission';
  const isError = progress.status === 'error';
  const isInstalling = progress.status === 'installing' || progress.status === 'downloaded';

  const dlText =
    progress.totalBytes > 0
      ? `${formatByteSize(progress.downloadedBytes)} / ${formatByteSize(progress.totalBytes)}`
      : progress.downloadedBytes > 0
        ? formatByteSize(progress.downloadedBytes)
        : '';

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-2.5 bottom-[4.75rem] z-35 mx-auto max-w-md lg:inset-x-auto lg:right-5 lg:bottom-5 lg:w-96"
    >
      <Paper
        stock={isError ? 'sticky-pink' : 'slip'}
        rules="none"
        shadow="lift"
        tilt={false}
        seed="floating-apk-progress"
        className="pointer-events-auto px-3 py-2 font-hand text-xs text-ink"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Icon
              name={isError ? 'info' : isInstalling ? 'check' : 'download'}
              size={14}
              className={
                isError ? 'shrink-0 text-red' : 'shrink-0 text-green'
              }
            />
            <span className="truncate font-bold">
              {isDownloading
                ? `正在下载 ${progress.version || '新版本'} · ${progress.percent}%`
                : progress.message}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isDownloading && dlText && (
              <span className="ll-num text-[11px] text-ink-muted">{dlText}</span>
            )}
            {isDownloading && (
              <button
                type="button"
                onClick={onCancel}
                className="cursor-pointer rounded-xs px-1.5 py-0.5 text-[11px] font-bold text-ink-soft hover:bg-paper-shade hover:text-ink"
              >
                取消
              </button>
            )}
            {isAwaitingPerm && (
              <button
                type="button"
                onClick={onInstallNow}
                className="cursor-pointer rounded-xs bg-marker px-2 py-0.5 text-[11px] font-bold text-ink"
              >
                立即安装
              </button>
            )}
            {(isError || isInstalling) && (
              <button
                type="button"
                onClick={onDismiss}
                aria-label="收起更新提示"
                className="cursor-pointer rounded-xs px-1.5 py-0.5 text-[11px] text-ink-soft hover:text-ink"
              >
                收起
              </button>
            )}
          </div>
        </div>

        {(isDownloading || isAwaitingPerm || isInstalling) && (
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-paper-shade">
            <div
              style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
              className="h-full rounded-full bg-green transition-[width] duration-150 ease-out"
            />
          </div>
        )}
      </Paper>
    </div>
  );
}
