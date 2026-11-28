import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';

interface NativeModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  closedBy?: 'any' | 'closerequest';
  children: React.ReactNode;
  maxWidthClass?: string;
}

export function NativeModalDialog({
  open,
  onClose,
  title,
  subtitle,
  closedBy = 'any',
  children,
  maxWidthClass = 'max-w-lg',
}: NativeModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [dialogShown, setDialogShown] = useState(false);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      setDialogShown(true);
    } else {
      setDialogShown(false);
      if (dialog.open) {
        dialog.close();
      }
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    // Fallback for browsers without native HTMLDialogElement.prototype.closedBy support
    let cleanupBackdropFallback: (() => void) | undefined;
    if (closedBy === 'any' && !('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        );
      };
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = e.target === dialog && isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && e.target === dialog && isOutside(e)) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupBackdropFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupBackdropFallback?.();
    };
  }, [closedBy, onClose]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: closedBy } as React.DialogHTMLAttributes<HTMLDialogElement>)}
      className={`${maxWidthClass} w-[94vw] overflow-visible p-2.5 pt-4 sm:p-3 sm:pt-5`}
    >
      {open && dialogShown && (
        <Paper
          stock="slip"
          rules="none"
          tilt={false}
          tape="top"
          tapeKind="masking"
          edge="cut"
          shadow="lift"
          seed={`dialog:${title}`}
          className="flex max-h-[calc(100dvh-2.25rem)] flex-col p-4 pb-5 text-ink sm:max-h-[88dvh] sm:p-6 sm:pb-6"
        >
          <div className="mb-3 flex shrink-0 items-start justify-between gap-3 border-b border-dashed border-pencil-mark/60 pb-2.5">
            <div className="min-w-0">
              <h1
                id={titleId}
                className="font-script text-[1.55rem] leading-tight font-bold text-ink sm:text-[1.65rem]"
              >
                {title}
              </h1>
              {subtitle && (
                <p className="mt-1 font-hand text-xs text-ink-soft sm:text-sm">{subtitle}</p>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              seed={`close:${title}`}
              onClick={() => dialogRef.current?.close()}
              aria-label="关闭窗口"
              className="min-h-10 min-w-10 shrink-0"
            >
              <Icon name="x" size={18} />
            </Button>
          </div>
          <div
            data-modal-scroll-body="true"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5"
          >
            {children}
          </div>
        </Paper>
      )}
    </dialog>
  );
}
