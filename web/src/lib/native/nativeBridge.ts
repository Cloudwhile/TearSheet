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

export interface WidgetSyncResult {
  synced: boolean;
  placedCount?: number;
  pinRequested?: boolean;
}

export interface AlarmNotificationActionPayload {
  hasAction: boolean;
  action?: 'stop' | 'open' | 'timeout';
  alarmKey?: string;
  sheetId?: string;
}

export interface ApkUpdateProgressPayload {
  status:
    | 'downloading'
    | 'downloaded'
    | 'awaiting_permission'
    | 'installing'
    | 'cancelled'
    | 'error';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  version: string;
  message: string;
}

export interface TearSheetNativePluginContract {
  consumePendingShare(): Promise<IncomingSharePayload>;
  recognizeTextOffline(options: { imageDataUrl: string }): Promise<OfflineOCRResult>;
  syncPinnedWidgetSheet(options: {
    sheetJson: string;
    serverBaseUrl: string;
    requestPin?: boolean;
  }): Promise<WidgetSyncResult>;
  consumeWidgetLocalDeltas(): Promise<{ deltas: WidgetDeltaOp[] }>;
  shareExportedImage(options: {
    imageDataUrl: string;
    fileName?: string;
    title?: string;
  }): Promise<{ shared: boolean }>;
  ensureNotificationPermission(): Promise<{ granted: boolean }>;
  startAlarmNotification(options: {
    alarmKey: string;
    sheetId: string;
    title: string;
    body: string;
    timeoutMs?: number;
  }): Promise<{ posted: boolean; notificationsEnabled: boolean }>;
  stopAlarmNotification(): Promise<{ stopped: boolean }>;
  consumePendingAlarmAction(): Promise<AlarmNotificationActionPayload>;
  startApkUpdateDownload(options: {
    apkUrl: string;
    version?: string;
  }): Promise<{ started: boolean }>;
  cancelApkUpdateDownload(): Promise<{ cancelled: boolean }>;
  installPendingUpdateApk(): Promise<{ launched: boolean }>;
  cleanupUpdateApks(): Promise<{ freedBytes: number }>;
  addListener(
    eventName: 'shareIntentReceived',
    listenerFunc: (payload: IncomingSharePayload) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'alarmNotificationAction',
    listenerFunc: (payload: AlarmNotificationActionPayload) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'apkUpdateProgress',
    listenerFunc: (payload: ApkUpdateProgressPayload) => void,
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
  sheet: TearSheet | null,
  serverBaseUrl = '',
  requestPin = false,
): Promise<WidgetSyncResult> {
  if (!Capacitor.isNativePlatform()) return { synced: false };
  try {
    if (!sheet) {
      return await TearSheetNative.syncPinnedWidgetSheet({
        sheetJson: '',
        serverBaseUrl,
        requestPin: false,
      });
    }
    const safeForWidget: TearSheet = {
      ...stripSheetForShare(sheet),
      shareMeta: sheet.shareMeta
        ? {
            shortId: sheet.shareMeta.shortId,
            shareUrl: sheet.shareMeta.shareUrl,
            ownerToken: sheet.shareMeta.ownerToken,
            hasPassword: sheet.shareMeta.hasPassword,
            expiresAt: sheet.shareMeta.expiresAt,
            allowGuestAppend: sheet.shareMeta.allowGuestAppend,
            rev: sheet.shareMeta.rev,
          }
        : null,
    };
    const res = await TearSheetNative.syncPinnedWidgetSheet({
      sheetJson: JSON.stringify(safeForWidget),
      serverBaseUrl,
      requestPin,
    });
    return {
      synced: Boolean(res?.synced),
      placedCount: res?.placedCount ?? 0,
      pinRequested: Boolean(res?.pinRequested),
    };
  } catch {
    return { synced: false };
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

export async function shareImageNatively(
  imageDataUrl: string,
  fileName: string,
  title = '分享落纸长图',
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const res = await TearSheetNative.shareExportedImage({
      imageDataUrl,
      fileName,
      title,
    });
    return Boolean(res?.shared);
  } catch {
    return false;
  }
}

export async function ensureAndroidNotificationPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) {
    if (typeof Notification !== 'undefined') {
      if (Notification.permission === 'granted') return true;
      if (Notification.permission === 'default') {
        const p = await Notification.requestPermission();
        return p === 'granted';
      }
    }
    return false;
  }
  try {
    const res = await TearSheetNative.ensureNotificationPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function startAndroidAlarmNotification(options: {
  alarmKey: string;
  sheetId: string;
  title: string;
  body: string;
  timeoutMs?: number;
}): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const res = await TearSheetNative.startAlarmNotification(options);
    return Boolean(res?.posted);
  } catch {
    return false;
  }
}

export async function stopAndroidAlarmNotification(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await TearSheetNative.stopAlarmNotification();
  } catch {
    // ignore
  }
}

export async function checkPendingAndroidAlarmAction(): Promise<AlarmNotificationActionPayload | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await TearSheetNative.consumePendingAlarmAction();
    return res?.hasAction ? res : null;
  } catch {
    return null;
  }
}

export async function startAndroidApkUpdate(apkUrl: string, version: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const res = await TearSheetNative.startApkUpdateDownload({ apkUrl, version });
    return Boolean(res?.started);
  } catch {
    return false;
  }
}

export async function cancelAndroidApkUpdate(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await TearSheetNative.cancelApkUpdateDownload();
  } catch {
    // ignore
  }
}

export async function installPendingAndroidUpdateApk(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const res = await TearSheetNative.installPendingUpdateApk();
    return Boolean(res?.launched);
  } catch {
    return false;
  }
}

export async function cleanupAndroidUpdateApks(): Promise<number> {
  if (!Capacitor.isNativePlatform()) return 0;
  try {
    const res = await TearSheetNative.cleanupUpdateApks();
    return Number(res?.freedBytes ?? 0);
  } catch {
    return 0;
  }
}
