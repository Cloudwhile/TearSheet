import React from 'react';
import { NativeModalDialog } from './NativeModalDialog';
import { Paper } from './paper';
import { Button } from './button';
import { Icon } from './icon';

export interface ConfirmDangerDialogProps {
  open: boolean;
  title: string;
  description: string;
  previewText?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDangerDialog({
  open,
  title,
  description,
  previewText,
  confirmLabel = '确认删除',
  cancelLabel = '取消',
  busy = false,
  onConfirm,
  onClose,
}: ConfirmDangerDialogProps) {
  return (
    <NativeModalDialog
      open={open}
      onClose={onClose}
      title={title}
      maxWidthClass="max-w-sm"
    >
      <div className="space-y-4 font-hand text-sm">
        <p className="leading-6 text-ink-soft">{description}</p>

        {previewText && previewText.trim().length > 0 && (
          <Paper
            stock="sticky-pink"
            rules="none"
            shadow="slip"
            tilt={false}
            seed={`danger-preview:${title}`}
            className="px-3 py-2 text-xs font-bold break-words text-ink"
          >
            「{previewText.trim().slice(0, 64)}
            {previewText.trim().length > 64 ? '…' : ''}」
          </Paper>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <Button
            type="button"
            variant="outline"
            size="default"
            disabled={busy}
            seed={`danger-cancel:${title}`}
            onClick={onClose}
            className="min-h-10 px-4"
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="default"
            disabled={busy}
            seed={`danger-confirm:${title}`}
            onClick={onConfirm}
            className="min-h-10 px-4"
          >
            <Icon name="trash" size={15} />
            {busy ? '处理中…' : confirmLabel}
          </Button>
        </div>
      </div>
    </NativeModalDialog>
  );
}
