import React, { useState } from 'react';
import type { StampMark } from '@/types/sheet';
import { rememberCustomStamp } from '@/lib/collab/persona';
import { NativeModalDialog } from '@/components/ui/NativeModalDialog';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';

interface StampImagePreviewDialogProps {
  stamp: StampMark | null;
  onClose: () => void;
  canRemove?: boolean;
  onRemove?: () => void;
  onSavedToPresets?: () => void;
}

export function StampImagePreviewDialog({
  stamp,
  onClose,
  canRemove = false,
  onRemove,
  onSavedToPresets,
}: StampImagePreviewDialogProps) {
  const [zoomed, setZoomed] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const inkColor = stamp?.inkColor || '#c2412d';
  const timeText = stamp?.at
    ? new Date(stamp.at).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  return (
    <NativeModalDialog
      open={Boolean(stamp?.imageDataUrl)}
      onClose={() => {
        setZoomed(false);
        setSavedNotice(false);
        onClose();
      }}
      title={stamp?.label ? `印章详情：${stamp.label}` : '查看图片印章'}
      subtitle={
        stamp ? `由「${stamp.by || '笔友'}」加盖${timeText ? ` · ${timeText}` : ''}` : undefined
      }
      maxWidthClass="max-w-md"
    >
      {stamp?.imageDataUrl && (
        <div className="space-y-3.5">
          <Paper
            stock="photo"
            rules="none"
            shadow="card"
            tilt={false}
            seed={`stamp-preview:${stamp.id}`}
            className="flex flex-col items-center justify-center overflow-auto p-4"
          >
            <button
              type="button"
              onClick={() => setZoomed((v) => !v)}
              aria-pressed={zoomed}
              aria-label={zoomed ? '还原印章图案大小' : '放大查看印章图案'}
              style={{
                borderColor: inkColor,
                backgroundColor: `color-mix(in oklab, ${inkColor} 6%, #fffdf8)`,
              }}
              className={`flex min-h-48 w-full items-center justify-center overflow-auto rounded-sm border-2 border-dashed p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
                zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'
              }`}
            >
              <img
                src={stamp.imageDataUrl}
                alt={stamp.label || '印章内图案'}
                className={`rounded-xs object-contain transition-transform duration-200 select-none ${
                  zoomed ? 'max-h-[26rem] scale-150' : 'max-h-64 w-auto max-w-full'
                }`}
              />
            </button>

            {stamp.label && (
              <p
                style={{ color: inkColor }}
                className="mt-2.5 text-center font-script text-xl font-bold"
              >
                「{stamp.label}」
              </p>
            )}
            <p className="mt-1 text-center font-hand text-xs text-ink-muted">
              轻点上方图案可{zoomed ? '还原大小' : '放大查看细节'}
            </p>
          </Paper>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                seed={`stamp-save-preset:${stamp.id}`}
                onClick={() => {
                  rememberCustomStamp(stamp.label, inkColor, stamp.imageDataUrl);
                  setSavedNotice(true);
                  onSavedToPresets?.();
                }}
              >
                <Icon name={savedNotice ? 'check' : 'plus'} size={14} />
                {savedNotice ? '已存入常用章' : '存入我的常用章'}
              </Button>

              {canRemove && onRemove && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  seed={`stamp-rm-modal:${stamp.id}`}
                  onClick={() => {
                    onRemove();
                    onClose();
                  }}
                >
                  <Icon name="trash" size={14} />
                  撤回此印章
                </Button>
              )}
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              seed={`stamp-close-modal:${stamp.id}`}
              onClick={onClose}
            >
              关闭
            </Button>
          </div>
        </div>
      )}
    </NativeModalDialog>
  );
}
