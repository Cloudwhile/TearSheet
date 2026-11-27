import { Capacitor, registerPlugin } from '@capacitor/core';
import type { TearSheet } from '@/types/sheet';
import { stripSheetForShare } from '@/lib/privacy/piiScrubber';

export interface IncomingSharePayload {
  hasShare: boolean;
  text?: string;
  imageDataUrl?: string;
  mimeType?: string;
}

export interface OfflineOCRResult {
  text: string;
  blocks: Array<{ text: string }>;
}

export interface WidgetDeltaOp {
  opId: string;
  sheetId: string;
  blockId: string;
  checked: boolean;
  at: number;
}

export interface TearSheetNativePluginContract {
  consumePendingShare(): Promise<IncomingSharePayload>;
  recognizeTextOffline(options: { imageDataUrl: string }): Promise<OfflineOCRResult>;
  syncPinnedWidgetSheet(options: {
    sheetJson: string;
    serverBaseUrl: string;
  }): Promise<{ synced: boolean }>;
  consumeWidgetLocalDeltas(): Promise<{ deltas: WidgetDeltaOp[] }>;
  addListener(
    eventName: 'shareIntentReceived',
    listenerFunc: (payload: IncomingSharePayload) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

export const TearSheetNative = registerPlugin<TearSheetNativePluginContract>('TearSheetNative');

export async function checkPendingAndroidShare(): Promise<IncomingSharePayload | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await TearSheetNative.consumePendingShare();
    return res?.hasShare ? res : null;
  } catch {
    return null;
  }
}

export async function runOfflineChineseOCR(imageDataUrl: string): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await TearSheetNative.recognizeTextOffline({ imageDataUrl });
    return res?.text?.trim() || null;
  } catch {
    return null;
  }
}

export async function pushSheetToAndroidWidget(
  sheet: TearSheet,
  serverBaseUrl = '',
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    // Strip masked plaintext before persisting into Android SharedPreferences widget store
    const safeForWidget: TearSheet = {
      ...stripSheetForShare(sheet),
      shareMeta: sheet.shareMeta
        ? {
            shortId: sheet.shareMeta.shortId,
            shareUrl: sheet.shareMeta.shareUrl,
            expiresAt: sheet.shareMeta.expiresAt,
            allowGuestAppend: sheet.shareMeta.allowGuestAppend,
            rev: sheet.shareMeta.rev,
          }
        : null,
    };
    const res = await TearSheetNative.syncPinnedWidgetSheet({
      sheetJson: JSON.stringify(safeForWidget),
      serverBaseUrl,
    });
    return Boolean(res?.synced);
  } catch {
    return false;
  }
}

export async function pullAndroidWidgetDeltas(): Promise<WidgetDeltaOp[]> {
  if (!Capacitor.isNativePlatform()) return [];
  try {
    const res = await TearSheetNative.consumeWidgetLocalDeltas();
    return res?.deltas ?? [];
  } catch {
    return [];
  }
}
