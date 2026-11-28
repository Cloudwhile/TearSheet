import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import type {
  AIConfig,
  Block,
  PaperStock,
  PrivacyAuditSnapshot,
  ReminderSettings,
  TearSheet,
  WSOutboundEvent,
} from '@/types/sheet';
import {
  ALARM_RING_TIMEOUT_MS,
  loadReminderSettings,
  markAlarmFired,
  saveReminderSettings,
  scanDueAlarms,
  startAlarmRingLoop,
  stopAlarmRingLoop,
  unlockAlarmAudio,
  type ActiveAlarmAlert,
} from '@/lib/reminder/deadlineAlarm';
import {
  getOrCreatePersona,
  savePersona,
  type StationeryPersona,
} from '@/lib/collab/persona';
import type { VersionReleaseNote } from '@/lib/about/aboutCatalog';
import { checkRepositoryReleaseUpdate } from '@/lib/about/appUpdater';
import {
  applyScrubCandidates,
  detectPIICandidates,
  rehydrateSheetFromVault,
  type PIICandidate,
} from '@/lib/privacy/piiScrubber';
import { burnMasksIntoWebP, sanitizeImageToWebP } from '@/lib/privacy/imageSanitizer';
import { loadAIConfig, saveAIConfig, structureScrubbedInput } from '@/lib/ai/aiClient';
import {
  type ApkUpdateProgressPayload,
  cancelAndroidApkUpdate,
  checkPendingAndroidAlarmAction,
  checkPendingAndroidShare,
  cleanupAndroidUpdateApks,
  ensureAndroidNotificationPermission,
  installPendingAndroidUpdateApk,
  openAndroidWidgetPermissionSettings,
  pickNativeImageForApp,
  pullAndroidWidgetDeltas,
  pushSheetToAndroidWidget,
  runOfflineChineseOCR,
  startAndroidApkUpdate,
  TearSheetNative,
} from '@/lib/native/nativeBridge';
import {
  getPublicServerOrigin,
  parseRelayShareLink,
  saveConfiguredServerOrigin,
} from '@/lib/native/backendOrigin';
import {
  dispatchHardwareBack,
  registerBackHandler,
} from '@/lib/native/backNavigation';
import { TearSheetLogo } from '@/components/common/TearSheetLogo';
import { NativeModalDialog } from '@/components/ui/NativeModalDialog';
import {
  MobileBinderWorkspace,
  type MobileTabView,
} from '@/components/mobile/MobileBinderWorkspace';
import {
  BinderSheetItem,
  computeBinderSheetScatter,
} from '@/components/sheet/BinderSheetItem';
import {
  SettingsWorkspace,
  type SettingsSubPage,
} from '@/components/settings/SettingsWorkspace';
import { Desk } from '@/components/ui/desk';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { ConfirmDangerDialog } from '@/components/ui/ConfirmDangerDialog';
import { Icon } from '@/components/ui/icon';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { SheetCanvas } from '@/components/sheet/SheetCanvas';
import { ScrubConfirmBar } from '@/components/privacy/ScrubConfirmBar';
import { TearShareModal } from '@/components/share/TearShareModal';
import {
  AppUpdatePromptModal,
  FloatingUpdateProgressBar,
} from '@/components/update/AppUpdateOverlay';

const SHEETS_STORAGE_KEY = 'tearsheet_local_binder_v7';
const LEGACY_SHEETS_STORAGE_KEY = 'tearsheet_local_binder_v6';
const WORDS_STORAGE_KEY = 'tearsheet_custom_pii_words_v1';

type DesktopStageView = 'sheet' | 'settings';

function loadSavedSheets(): TearSheet[] {
  try {
    const raw = localStorage.getItem(SHEETS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TearSheet[];
      if (Array.isArray(parsed)) return parsed;
    }
    const legacyRaw = localStorage.getItem(LEGACY_SHEETS_STORAGE_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw) as TearSheet[];
      if (Array.isArray(legacyParsed)) {
        const userSheetsOnly = legacyParsed.filter(
          (s) => s && typeof s.id === 'string' && !s.id.startsWith('sheet_demo_'),
        );
        localStorage.setItem(SHEETS_STORAGE_KEY, JSON.stringify(userSheetsOnly));
        localStorage.removeItem(LEGACY_SHEETS_STORAGE_KEY);
        return userSheetsOnly;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)';

function detectDesktopViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function buildWidgetFingerprint(sheet: TearSheet | undefined): string {
  if (!sheet) return '';
  const todos = sheet.blocks
    .filter((b) => b.type === 'todo')
    .map(
      (b) =>
        `${b.id}:${b.checked ? 1 : 0}:${(b.spans ?? [])
          .map((sp) => (sp.kind === 'redacted' || sp.masked ? '#' : sp.text ?? ''))
          .join('')}`,
    )
    .join('|');
  return `${sheet.id}::${sheet.title}::${sheet.dueAt ?? ''}::${todos}`;
}

interface StudioPageProps {
  onOpenCollabShortId?: (shortId: string) => void;
}

export function StudioPage({ onOpenCollabShortId }: StudioPageProps = {}) {
  const initialSheetsRef = useRef<TearSheet[] | null>(null);
  if (initialSheetsRef.current === null) {
    initialSheetsRef.current = loadSavedSheets();
  }
  const [sheets, setSheets] = useState<TearSheet[]>(() => initialSheetsRef.current!);
  const [activeId, setActiveId] = useState<string>(() => initialSheetsRef.current![0]?.id ?? '');
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(detectDesktopViewport);
  const [mobileView, setMobileView] = useState<MobileTabView>('binder');
  const [desktopStage, setDesktopStage] = useState<DesktopStageView>('sheet');
  const [settingsSubPage, setSettingsSubPage] = useState<SettingsSubPage>('hub');

  const [persona, setPersona] = useState<StationeryPersona>(() => getOrCreatePersona());
  const [aiConfig, setAiConfig] = useState<AIConfig>(() => loadAIConfig());
  const [customWords, setCustomWords] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(WORDS_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  // Composer Drawer state
  const [composerOpen, setComposerOpen] = useState(false);
  const [rawInput, setRawInput] = useState('');
  const [preferredStock, setPreferredStock] = useState<PaperStock>('lined');
  const [pendingCandidates, setPendingCandidates] = useState<PIICandidate[] | null>(null);
  const [attachedSanitizedImg, setAttachedSanitizedImg] = useState<{
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [busyStructuring, setBusyStructuring] = useState(false);
  const [statusToast, setStatusToast] = useState<{ id: number; text: string } | null>(null);
  const statusBanner = statusToast?.text ?? null;
  const setStatusBanner = useCallback((next: string | null) => {
    setStatusToast(next ? { id: Date.now() + Math.random(), text: next } : null);
  }, []);

  // Share Modal & Destructive Action Confirmation
  const [shareOpen, setShareOpen] = useState(false);
  const [confirmDeleteSheetOpen, setConfirmDeleteSheetOpen] = useState(false);
  const [confirmClearComposer, setConfirmClearComposer] = useState(false);
  const [hyperOsWidgetGuideOpen, setHyperOsWidgetGuideOpen] = useState(false);
  const [tearingAnim, setTearingAnim] = useState(false);
  const [tearResetKey, setTearResetKey] = useState(0);
  const [lastAudit, setLastAudit] = useState<PrivacyAuditSnapshot | null>(null);
  const [undoDelete, setUndoDelete] = useState<{
    id: number;
    sheetId: string;
    block: Block;
  } | null>(null);
  const [reminderSettings, setReminderSettings] = useState<ReminderSettings>(() =>
    loadReminderSettings(),
  );
  const [activeAlarms, setActiveAlarms] = useState<ActiveAlarmAlert[]>([]);
  const [isAlarmRinging, setIsAlarmRinging] = useState(false);
  const [promptedRelease, setPromptedRelease] = useState<VersionReleaseNote | null>(null);
  const [updatePromptOpen, setUpdatePromptOpen] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<ApkUpdateProgressPayload | null>(null);

  // Auto-retract transient status toasts, undo delete slips, and terminal APK update notices
  useEffect(() => {
    if (!statusToast) return;
    const timer = setTimeout(() => {
      setStatusToast(null);
    }, 3200);
    return () => clearTimeout(timer);
  }, [statusToast]);

  useEffect(() => {
    if (!undoDelete) return;
    const timer = setTimeout(() => {
      setUndoDelete(null);
    }, 4500);
    return () => clearTimeout(timer);
  }, [undoDelete]);

  useEffect(() => {
    const st = updateProgress?.status;
    if (st !== 'installing' && st !== 'downloaded' && st !== 'error') return;
    const delayMs = st === 'error' ? 5500 : 4000;
    const timer = setTimeout(() => {
      setUpdateProgress(null);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [updateProgress?.status, updateProgress?.message]);

  const composerFileRef = useRef<HTMLInputElement | null>(null);
  const polaroidFileRef = useRef<HTMLInputElement | null>(null);
  const latestSheetsRef = useRef<TearSheet[]>(sheets);
  latestSheetsRef.current = sheets;
  const storageDirtyRef = useRef(false);
  const isFirstStoragePassRef = useRef(true);
  const lastWidgetFingerprintRef = useRef<string>('');

  const activeSheet = sheets.find((s) => s.id === activeId) ?? sheets[0];

  // Hierarchical navigation history stack for Android hardware/gesture back & browser back
  const navStackRef = useRef<
    Array<{
      mobileView: MobileTabView;
      desktopStage: DesktopStageView;
      settingsSubPage: SettingsSubPage;
    }>
  >([]);
  const prevNavStateRef = useRef<{
    mobileView: MobileTabView;
    desktopStage: DesktopStageView;
    settingsSubPage: SettingsSubPage;
  }>({
    mobileView,
    desktopStage,
    settingsSubPage,
  });
  const isPoppingNavRef = useRef(false);
  const historyDepthRef = useRef(0);
  const handlingPopStateRef = useRef(false);

  useEffect(() => {
    const prev = prevNavStateRef.current;
    const unchanged =
      prev.mobileView === mobileView &&
      prev.desktopStage === desktopStage &&
      prev.settingsSubPage === settingsSubPage;
    if (unchanged) return;

    prevNavStateRef.current = { mobileView, desktopStage, settingsSubPage };

    if (isPoppingNavRef.current) {
      isPoppingNavRef.current = false;
      return;
    }

    const jumpedToMobileRoot = !isDesktopViewport && mobileView === 'binder';
    const jumpedToDesktopRoot =
      isDesktopViewport && desktopStage === 'sheet' && settingsSubPage === 'hub';

    if (jumpedToMobileRoot || jumpedToDesktopRoot) {
      navStackRef.current = [];
      return;
    }

    const stack = navStackRef.current;
    const tail = stack[stack.length - 1];
    if (
      !tail ||
      tail.mobileView !== prev.mobileView ||
      tail.desktopStage !== prev.desktopStage ||
      tail.settingsSubPage !== prev.settingsSubPage
    ) {
      stack.push(prev);
      if (stack.length > 24) {
        stack.shift();
      }
    }

    if (typeof window !== 'undefined' && !handlingPopStateRef.current) {
      const nextDepth = historyDepthRef.current + 1;
      historyDepthRef.current = nextDepth;
      try {
        window.history.pushState({ tsStudioDepth: nextDepth }, '');
      } catch {
        // ignore in restricted environments
      }
    }
  }, [desktopStage, isDesktopViewport, mobileView, settingsSubPage]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (window.history.state?.tsStudioDepth === undefined) {
        window.history.replaceState({ ...window.history.state, tsStudioDepth: 0 }, '');
      }
    } catch {
      // ignore
    }

    const onPopState = (ev: PopStateEvent) => {
      const nextDepth =
        typeof ev.state?.tsStudioDepth === 'number' ? ev.state.tsStudioDepth : 0;
      if (nextDepth < historyDepthRef.current) {
        historyDepthRef.current = nextDepth;
        handlingPopStateRef.current = true;
        try {
          dispatchHardwareBack();
        } finally {
          handlingPopStateRef.current = false;
        }
      } else {
        historyDepthRef.current = nextDepth;
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Priority 30: Close Smart Ingest Drawer (peeling PII preview / clear confirm first)
  useEffect(() => {
    if (!composerOpen) return;
    return registerBackHandler(30, () => {
      if (confirmClearComposer) {
        setConfirmClearComposer(false);
        return true;
      }
      if (pendingCandidates !== null) {
        setPendingCandidates(null);
        return true;
      }
      setComposerOpen(false);
      return true;
    });
  }, [composerOpen, confirmClearComposer, pendingCandidates]);

  // Priority 10: Pop Studio page / settings sub-page navigation stack before allowing app exit
  useEffect(() => {
    return registerBackHandler(10, () => {
      const stack = navStackRef.current;
      while (stack.length > 0) {
        const target = stack.pop()!;
        if (
          target.mobileView !== mobileView ||
          target.desktopStage !== desktopStage ||
          target.settingsSubPage !== settingsSubPage
        ) {
          isPoppingNavRef.current = true;
          setMobileView(target.mobileView);
          setDesktopStage(target.desktopStage);
          setSettingsSubPage(target.settingsSubPage);
          return true;
        }
      }

      if (!isDesktopViewport) {
        if (mobileView === 'settings' && settingsSubPage !== 'hub') {
          isPoppingNavRef.current = true;
          setSettingsSubPage('hub');
          return true;
        }
        if (mobileView !== 'binder') {
          isPoppingNavRef.current = true;
          setMobileView('binder');
          setSettingsSubPage('hub');
          return true;
        }
      } else {
        if (desktopStage === 'settings' && settingsSubPage !== 'hub') {
          isPoppingNavRef.current = true;
          setSettingsSubPage('hub');
          return true;
        }
        if (desktopStage !== 'sheet') {
          isPoppingNavRef.current = true;
          setDesktopStage('sheet');
          setSettingsSubPage('hub');
          return true;
        }
      }

      return false;
    });
  }, [desktopStage, isDesktopViewport, mobileView, settingsSubPage]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const onViewportChange = () => setIsDesktopViewport(mql.matches);
    mql.addEventListener('change', onViewportChange);
    return () => mql.removeEventListener('change', onViewportChange);
  }, []);

  useEffect(() => {
    document.documentElement.classList.remove('dark');
    try {
      localStorage.removeItem('tearsheet_dark_lamp_v1');
    } catch {
      // ignore
    }
    if (reminderSettings.enabled) {
      void ensureAndroidNotificationPermission();
    }
    return () => {
      stopAlarmRingLoop();
    };
  }, []);

  useEffect(() => {
    const unlockOnce = () => unlockAlarmAudio();
    window.addEventListener('pointerdown', unlockOnce, { once: true });
    return () => window.removeEventListener('pointerdown', unlockOnce);
  }, []);

  const stopAndDismissAlarm = useCallback((alarmKey: string) => {
    stopAlarmRingLoop();
    setIsAlarmRinging(false);
    setActiveAlarms((prev) => prev.filter((a) => a.alarmKey !== alarmKey));
  }, []);

  const alarmScheduleFingerprint = sheets
    .map(
      (s) =>
        `${s.id}:${s.dueAt ?? 0}:${s.blocks
          .map((b) => (b.dueAt && !b.checked ? `${b.id}@${b.dueAt}` : ''))
          .filter(Boolean)
          .join(',')}`,
    )
    .join('|');

  useEffect(() => {
    const checkAlarms = () => {
      const due = scanDueAlarms(latestSheetsRef.current, reminderSettings);
      if (due.length === 0) return;
      due.forEach((a) => markAlarmFired(a.alarmKey));
      const primary = due[0];
      const bodyText =
        primary.leadMinutes > 0
          ? `${primary.title} 将在 ${primary.leadMinutes} 分钟内截止`
          : `${primary.title} 已到达截止时间`;
      setIsAlarmRinging(true);
      startAlarmRingLoop({
        timeoutMs: ALARM_RING_TIMEOUT_MS,
        alarmKey: primary.alarmKey,
        sheetId: primary.sheetId,
        notificationTitle: '落纸 · 到期闹铃响铃中',
        notificationBody: bodyText,
        onTimeout: () => {
          setIsAlarmRinging(false);
        },
      });
      setActiveAlarms((prev) => {
        const existing = new Set(prev.map((p) => p.alarmKey));
        const fresh = due.filter((d) => !existing.has(d.alarmKey));
        return fresh.length > 0 ? [...fresh, ...prev] : prev;
      });
    };

    checkAlarms();
    const timer = setInterval(checkAlarms, 5000);
    return () => clearInterval(timer);
  }, [alarmScheduleFingerprint, reminderSettings]);

  const updateLeadMinutes = useCallback((mins: number) => {
    void ensureAndroidNotificationPermission();
    setReminderSettings((prev) => {
      const next = { ...prev, enabled: true, leadMinutes: mins };
      saveReminderSettings(next);
      return next;
    });
  }, []);

  const handleSaveReminder = useCallback((next: ReminderSettings) => {
    setReminderSettings(next);
    saveReminderSettings(next);
    if (next.enabled) {
      void ensureAndroidNotificationPermission();
    } else {
      stopAlarmRingLoop();
      setIsAlarmRinging(false);
    }
    setStatusBanner(
      next.enabled
        ? `已开启到期闹铃：截止前 ${next.leadMinutes} 分钟在通知栏响铃提醒`
        : '已关闭到期闹铃提醒',
    );
  }, []);

  const handleSaveAIConfig = useCallback((next: AIConfig) => {
    setAiConfig(next);
    saveAIConfig(next);
    setStatusBanner('已保存智能整理设置');
  }, []);

  const handleSaveCustomWords = useCallback((nextWords: string[]) => {
    setCustomWords(nextWords);
    try {
      localStorage.setItem(WORDS_STORAGE_KEY, JSON.stringify(nextWords));
    } catch {
      // ignore
    }
    setStatusBanner(`已更新隐私保护词（共 ${nextWords.length} 个词条）`);
  }, []);

  const handleImportBackupSheets = useCallback((imported: TearSheet[]) => {
    setSheets(imported);
    setActiveId(imported[0]?.id ?? '');
    setStatusBanner(`已导入恢复 ${imported.length} 张便签`);
  }, []);

  const handleClearAllSheets = useCallback(() => {
    setSheets([]);
    setActiveId('');
    void pushSheetToAndroidWidget(null, getPublicServerOrigin(), false);
    setStatusBanner('已清空本地全部便签');
  }, []);

  const handleStartBackgroundUpdate = useCallback((release: VersionReleaseNote) => {
    setUpdatePromptOpen(false);
    if (!release.apkDownloadUrl) return;
    setUpdateProgress({
      status: 'downloading',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: release.apkSizeBytes ?? 0,
      version: release.version,
      message: '正在启动后台下载…',
    });
    void startAndroidApkUpdate(release.apkDownloadUrl, release.version);
  }, []);

  const handleOpenShareLink = useCallback(
    (rawLink: string): { ok: boolean; error?: string } => {
      const parsed = parseRelayShareLink(rawLink);
      if (!parsed) {
        return { ok: false, error: '未识别到有效的分享链接或短码，请核对后重试' };
      }
      if (parsed.origin) {
        saveConfiguredServerOrigin(parsed.origin);
      }
      if (onOpenCollabShortId) {
        onOpenCollabShortId(parsed.shortId);
      } else {
        window.location.href = `/s/${parsed.shortId}`;
      }
      return { ok: true };
    },
    [onOpenCollabShortId],
  );

  useEffect(() => {
    if (isFirstStoragePassRef.current) {
      isFirstStoragePassRef.current = false;
      return;
    }
    storageDirtyRef.current = true;
    const timer = setTimeout(() => {
      storageDirtyRef.current = false;
      try {
        localStorage.setItem(SHEETS_STORAGE_KEY, JSON.stringify(latestSheetsRef.current));
      } catch {
        // ignore quota error
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [sheets]);

  useEffect(() => {
    const flushPendingSheets = () => {
      if (!storageDirtyRef.current) return;
      storageDirtyRef.current = false;
      try {
        localStorage.setItem(SHEETS_STORAGE_KEY, JSON.stringify(latestSheetsRef.current));
      } catch {
        // ignore quota error
      }
    };
    const onVisibilityHide = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSheets();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityHide);
    window.addEventListener('pagehide', flushPendingSheets);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityHide);
      window.removeEventListener('pagehide', flushPendingSheets);
      flushPendingSheets();
    };
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const pinnedSheet = sheets.find((s) => s.pinnedToWidget);
    if (!pinnedSheet) {
      lastWidgetFingerprintRef.current = '';
      return;
    }
    const nextFp = buildWidgetFingerprint(pinnedSheet);
    if (nextFp === lastWidgetFingerprintRef.current) return;
    const timer = setTimeout(() => {
      lastWidgetFingerprintRef.current = nextFp;
      void pushSheetToAndroidWidget(pinnedSheet, getPublicServerOrigin());
    }, 600);
    return () => clearTimeout(timer);
  }, [sheets]);

  // Realtime sync back to Owner Studio if active sheet is shared
  useEffect(() => {
    const shortId = activeSheet?.shareMeta?.shortId;
    const ownerToken = activeSheet?.shareMeta?.ownerToken;
    if (!shortId || activeSheet.stock === 'confidential_kraft') return;

    const wsBase = getPublicServerOrigin().replace(/^http/i, 'ws');
    const ownerParam = ownerToken
      ? `&ownerToken=${encodeURIComponent(ownerToken)}`
      : '';
    const ws = new WebSocket(
      `${wsBase}/api/v1/relay/${encodeURIComponent(
        shortId,
      )}/ws?nick=${encodeURIComponent(persona.nickname)}&color=${encodeURIComponent(persona.inkColor)}${ownerParam}`,
    );

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as WSOutboundEvent;
        if ((msg.type === 'sheet_patch' || msg.type === 'snapshot') && msg.sheet) {
          setSheets((prev) =>
            prev.map((local) => {
              if (local.id !== activeSheet.id) return local;
              const remoteMap = new Map(msg.sheet!.blocks.map((rb) => [rb.id, rb]));
              const mergedBlocks = local.blocks.map((lb) => {
                const rb = remoteMap.get(lb.id);
                if (!rb) return lb;
                remoteMap.delete(lb.id);
                return {
                  ...lb,
                  checked: rb.checked,
                  checkedBy: rb.checkedBy,
                  stamps: rb.stamps,
                };
              });
              for (const leftover of remoteMap.values()) {
                mergedBlocks.push(leftover);
              }
              return {
                ...local,
                blocks: mergedBlocks,
                shareMeta: local.shareMeta
                  ? { ...local.shareMeta, rev: msg.rev ?? local.shareMeta.rev }
                  : null,
                updatedAt: Date.now(),
              };
            }),
          );
        } else if (msg.type === 'sheet_revoked') {
          setSheets((prev) =>
            prev.map((s) => (s.id === activeSheet.id ? { ...s, shareMeta: null } : s)),
          );
        }
      } catch {
        // ignore
      }
    };

    return () => ws.close();
  }, [
    activeSheet?.id,
    activeSheet?.shareMeta?.ownerToken,
    activeSheet?.shareMeta?.shortId,
    activeSheet?.stock,
  ]);

  // Android Native Share Intent & Home Screen Widget Delta ingestion
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const handleIncomingShare = async () => {
      const incoming = await checkPendingAndroidShare();
      if (!incoming) return;
      if (incoming.text) {
        const maybeLink = parseRelayShareLink(incoming.text);
        if (maybeLink) {
          if (maybeLink.origin) saveConfiguredServerOrigin(maybeLink.origin);
          onOpenCollabShortId?.(maybeLink.shortId);
          return;
        }
        setRawInput(incoming.text);
        setComposerOpen(true);
        setStatusBanner('已接收分享文字，可直接整理成便签');
      }
      if (incoming.imageDataUrl) {
        const clean = await sanitizeImageToWebP(incoming.imageDataUrl);
        setAttachedSanitizedImg(clean);
        setComposerOpen(true);
        const ocrText = await runOfflineChineseOCR(clean.dataUrl);
        if (ocrText) {
          setRawInput((prev) => (prev ? `${prev}\n${ocrText}` : ocrText));
          setStatusBanner('已添加图片并自动提取图内文字');
        } else {
          setStatusBanner('已添加图片，可补充说明或直接生成便签');
        }
      }
    };

    const mergeWidgetDeltas = async () => {
      const deltas = await pullAndroidWidgetDeltas();
      if (deltas.length === 0) return;
      setSheets((prev) =>
        prev.map((s) => {
          const relevant = deltas.filter((d) => d.sheetId === s.id);
          if (relevant.length === 0) return s;
          return {
            ...s,
            blocks: s.blocks.map((b) => {
              const lastOp = relevant.filter((d) => d.blockId === b.id).pop();
              if (!lastOp) return b;
              return { ...b, checked: lastOp.checked };
            }),
          };
        }),
      );
    };

    const applyAlarmAction = (payload: {
      action?: 'stop' | 'open' | 'timeout';
      alarmKey?: string;
      sheetId?: string;
    }) => {
      setIsAlarmRinging(false);
      if (payload.action === 'stop' || payload.action === 'open') {
        stopAlarmRingLoop();
        if (payload.alarmKey) {
          setActiveAlarms((prev) => prev.filter((a) => a.alarmKey !== payload.alarmKey));
        } else {
          setActiveAlarms([]);
        }
      }
      if (payload.action === 'open' && payload.sheetId) {
        setActiveId(payload.sheetId);
        setMobileView('sheet');
        setDesktopStage('sheet');
      }
    };

    const drainAlarmAction = async () => {
      const pending = await checkPendingAndroidAlarmAction();
      if (pending) applyAlarmAction(pending);
    };

    void handleIncomingShare();
    void mergeWidgetDeltas();
    void drainAlarmAction();

    let subHandle: { remove: () => Promise<void> } | null = null;
    let alarmSubHandle: { remove: () => Promise<void> } | null = null;
    let updateSubHandle: { remove: () => Promise<void> } | null = null;
    let widgetPinSubHandle: { remove: () => Promise<void> } | null = null;

    void cleanupAndroidUpdateApks();

    TearSheetNative.addListener('apkUpdateProgress', (payload) => {
      setUpdateProgress(payload);
    })
      .then((h) => {
        updateSubHandle = h;
      })
      .catch(() => {});

    TearSheetNative.addListener('widgetPinned', () => {
      setStatusBanner('已成功将落纸小组件添加到手机桌面');
    })
      .then((h) => {
        widgetPinSubHandle = h;
      })
      .catch(() => {});

    const autoUpdateTimer = setTimeout(() => {
      void checkRepositoryReleaseUpdate()
        .then((res) => {
          if (res.hasUpdate && res.latestRelease) {
            setPromptedRelease(res.latestRelease);
            setUpdatePromptOpen(true);
          }
        })
        .catch(() => {});
    }, 1200);

    TearSheetNative.addListener('alarmNotificationAction', (payload) => {
      applyAlarmAction(payload);
    })
      .then((h) => {
        alarmSubHandle = h;
      })
      .catch(() => {});
    TearSheetNative.addListener('shareIntentReceived', async (payload) => {
      if (payload.text) {
        const maybeLink = parseRelayShareLink(payload.text);
        if (maybeLink) {
          if (maybeLink.origin) saveConfiguredServerOrigin(maybeLink.origin);
          onOpenCollabShortId?.(maybeLink.shortId);
          return;
        }
        setRawInput(payload.text);
      }
      if (payload.imageDataUrl) {
        const clean = await sanitizeImageToWebP(payload.imageDataUrl);
        setAttachedSanitizedImg(clean);
        const ocrText = await runOfflineChineseOCR(clean.dataUrl);
        if (ocrText) setRawInput(ocrText);
      }
      setComposerOpen(true);
      setStatusBanner('已接收来自其他应用的内容');
    })
      .then((h) => {
        subHandle = h;
      })
      .catch(() => {});

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void mergeWidgetDeltas();
        void drainAlarmAction();
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      clearTimeout(autoUpdateTimer);
      document.removeEventListener('visibilitychange', onVis);
      void subHandle?.remove();
      void alarmSubHandle?.remove();
      void updateSubHandle?.remove();
      void widgetPinSubHandle?.remove();
    };
  }, [onOpenCollabShortId]);

  const executeStructureWithCandidates = useCallback(
    async (inputText: string, candidates: PIICandidate[]) => {
      setBusyStructuring(true);
      setStatusBanner(null);
      try {
        const { scrubbedText, vaultMap } = applyScrubCandidates(inputText, candidates);

        let burnedImg: string | undefined;
        if (attachedSanitizedImg && preferredStock !== 'confidential_kraft') {
          burnedImg = await burnMasksIntoWebP(attachedSanitizedImg.dataUrl, [], 'normal');
        }

        const res = await structureScrubbedInput({
          scrubbedText,
          burnedImageDataUrl: burnedImg,
          preferredStock,
          config: aiConfig,
        });

        let finalSheet = rehydrateSheetFromVault(res.sheet, vaultMap);

        if (attachedSanitizedImg) {
          finalSheet = {
            ...finalSheet,
            blocks: [
              ...finalSheet.blocks,
              {
                id: `pol_${Date.now().toString(36)}`,
                type: 'polaroid',
                image: {
                  localDataUrl: attachedSanitizedImg.dataUrl,
                  width: attachedSanitizedImg.width,
                  height: attachedSanitizedImg.height,
                  caption: '',
                  filter: 'normal',
                  washiColor: 'amber',
                  masks: [],
                },
              },
            ],
          };
        }

        setLastAudit({
          timestamp: Date.now(),
          rawExcerpt: inputText.slice(0, 160),
          scrubbedSentToAI: scrubbedText,
          vaultEntries: Array.from(vaultMap.values()).map((v) => ({
            token: v.token,
            piiType: v.piiType,
            maskedPreview: v.maskedPreview,
            length: v.raw.length,
          })),
          usedChannel:
            res.channel === 'offline_local_parser' ? 'offline_local_parser' : 'client_direct_llm',
        });

        setSheets((prev) => [finalSheet, ...prev]);
        setActiveId(finalSheet.id);
        setMobileView('sheet');
        setDesktopStage('sheet');
        setRawInput('');
        setAttachedSanitizedImg(null);
        setPendingCandidates(null);
        setComposerOpen(false);
        if (res.fallbackNotice) {
          setStatusBanner(res.fallbackNotice);
        } else {
          setStatusBanner(
            vaultMap.size > 0
              ? `已自动遮住 ${vaultMap.size} 处敏感信息并生成便签（点击黑胶带可查看）`
              : '已整理生成新便签',
          );
        }
      } finally {
        setBusyStructuring(false);
      }
    },
    [aiConfig, attachedSanitizedImg, preferredStock],
  );

  const handleStartIngest = () => {
    const trimmed = rawInput.trim();
    if (!trimmed && !attachedSanitizedImg) return;

    const hits = detectPIICandidates(trimmed, customWords);
    if (hits.length > 0) {
      setPendingCandidates(hits);
      return;
    }
    void executeStructureWithCandidates(trimmed || '图片便签', []);
  };

  const ingestSanitizedComposerImage = async (clean: {
    dataUrl: string;
    width: number;
    height: number;
  }) => {
    setAttachedSanitizedImg(clean);
    setComposerOpen(true);
    const ocrText = await runOfflineChineseOCR(clean.dataUrl);
    if (ocrText) {
      setRawInput((prev) => (prev ? `${prev}\n${ocrText}` : ocrText));
      setStatusBanner('已添加图片并自动识别出图中文字');
    } else {
      setStatusBanner('已添加图片（拍摄位置信息已自动清除）');
    }
  };

  const openComposerImagePicker = async () => {
    if (Capacitor.isNativePlatform()) {
      const picked = await pickNativeImageForApp({ maxEdge: 1280, preserveAlpha: false });
      if (picked?.cancelled) return;
      if (picked?.picked && picked.dataUrl) {
        try {
          const clean = await sanitizeImageToWebP(picked.dataUrl);
          await ingestSanitizedComposerImage(clean);
        } catch (err) {
          setStatusBanner(err instanceof Error ? err.message : '图片读取失败');
        }
        return;
      }
      if (picked?.error) {
        setStatusBanner(picked.error);
        return;
      }
    }
    composerFileRef.current?.click();
  };

  const handlePickComposerImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const clean = await sanitizeImageToWebP(file);
      await ingestSanitizedComposerImage(clean);
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : '图片读取失败');
    }
  };

  const appendSanitizedPolaroid = (clean: { dataUrl: string; width: number; height: number }) => {
    if (!activeSheet) return;
    setSheets((prev) =>
      prev.map((s) =>
        s.id === activeSheet.id
          ? {
              ...s,
              updatedAt: Date.now(),
              blocks: [
                ...s.blocks,
                {
                  id: `pol_${Date.now().toString(36)}`,
                  type: 'polaroid',
                  image: {
                    localDataUrl: clean.dataUrl,
                    width: clean.width,
                    height: clean.height,
                    caption: '',
                    filter: 'normal',
                    washiColor: 'sage',
                    masks: [],
                  },
                },
              ],
            }
          : s,
      ),
    );
  };

  const openPolaroidImagePicker = async () => {
    if (!activeSheet) return;
    if (Capacitor.isNativePlatform()) {
      const picked = await pickNativeImageForApp({ maxEdge: 1280, preserveAlpha: false });
      if (picked?.cancelled) return;
      if (picked?.picked && picked.dataUrl) {
        try {
          const clean = await sanitizeImageToWebP(picked.dataUrl);
          appendSanitizedPolaroid(clean);
        } catch (err) {
          setStatusBanner(err instanceof Error ? err.message : '添加插图失败');
        }
        return;
      }
      if (picked?.error) {
        setStatusBanner(picked.error);
        return;
      }
    }
    polaroidFileRef.current?.click();
  };

  const handleInsertPolaroidToActive = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeSheet) return;
    try {
      const clean = await sanitizeImageToWebP(file);
      appendSanitizedPolaroid(clean);
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : '添加插图失败');
    }
  };

  const updateActiveSheet = useCallback(
    (updater: (prev: TearSheet) => TearSheet) => {
      if (!activeSheet) return;
      setSheets((prev) => prev.map((s) => (s.id === activeSheet.id ? updater(s) : s)));
    },
    [activeSheet],
  );

  const handleSavePersona = useCallback(
    (next: StationeryPersona) => {
      setPersona(next);
      savePersona(next);
      setStatusBanner(`已保存用户名：${next.nickname}`);
    },
    [setStatusBanner],
  );

  const triggerTearAndShare = () => {
    if (!activeSheet) return;
    if (activeSheet.stock === 'confidential_kraft') {
      setShareOpen(true);
      return;
    }
    if (activeSheet.tornAt || activeSheet.shareMeta) {
      setShareOpen(true);
      return;
    }
    setTearingAnim(true);
    setSheets((prev) =>
      prev.map((s) =>
        s.id === activeSheet.id ? { ...s, tornAt: Date.now(), updatedAt: Date.now() } : s,
      ),
    );
    setTimeout(() => {
      setTearingAnim(false);
      setShareOpen(true);
    }, 480);
  };

  const reattachActiveSheetClip = () => {
    if (!activeSheet || activeSheet.shareMeta) return;
    setSheets((prev) =>
      prev.map((s) =>
        s.id === activeSheet.id ? { ...s, tornAt: null, updatedAt: Date.now() } : s,
      ),
    );
    setStatusBanner('已将便签重新夹回活页板夹');
  };

  const createBlankSheet = () => {
    const now = Date.now();
    const blank: TearSheet = {
      id: `sheet_${now.toString(36)}`,
      seed: Math.floor(Math.random() * 899999) + 100000,
      title: '',
      subtitle: '',
      sheetKind: 'checklist',
      stock: 'lined',
      headerStamp: null,
      stickers: [],
      blocks: [],
      createdAt: now,
      updatedAt: now,
    };
    setSheets((prev) => [blank, ...prev]);
    setActiveId(blank.id);
    setMobileView('sheet');
    setDesktopStage('sheet');
  };

  const createPlainMemoSheet = () => {
    const now = Date.now();
    const memo: TearSheet = {
      id: `memo_${now.toString(36)}`,
      seed: Math.floor(Math.random() * 899999) + 100000,
      title: '',
      subtitle: '',
      sheetKind: 'memo',
      stock: 'lined',
      headerStamp: null,
      stickers: [],
      blocks: [],
      createdAt: now,
      updatedAt: now,
    };
    setSheets((prev) => [memo, ...prev]);
    setActiveId(memo.id);
    setMobileView('sheet');
    setDesktopStage('sheet');
  };

  const deleteActiveSheet = () => {
    if (!activeSheet) return;
    if (activeSheet.pinnedToWidget) {
      void pushSheetToAndroidWidget(null, getPublicServerOrigin(), false);
    }
    const remaining = sheets.filter((s) => s.id !== activeSheet.id);
    setSheets(remaining);
    setActiveId(remaining[0]?.id ?? '');
    setMobileView('binder');
    setDesktopStage('sheet');
  };

  const togglePinToWidget = () => {
    if (!activeSheet) return;
    const nextPinned = !activeSheet.pinnedToWidget;
    const updatedTarget: TearSheet = {
      ...activeSheet,
      pinnedToWidget: nextPinned,
      updatedAt: Date.now(),
    };
    setSheets((prev) =>
      prev.map((s) =>
        s.id === activeSheet.id
          ? updatedTarget
          : nextPinned && s.pinnedToWidget
            ? { ...s, pinnedToWidget: false }
            : s,
      ),
    );
    if (!Capacitor.isNativePlatform()) {
      setStatusBanner(
        nextPinned
          ? '已标记为桌面便签（在安卓客户端打开即可向手机桌面添加小组件）'
          : '已取消桌面便签固定',
      );
      return;
    }
    void pushSheetToAndroidWidget(
      nextPinned ? updatedTarget : null,
      getPublicServerOrigin(),
      nextPinned,
      false,
    ).then((res) => {
      if (!nextPinned) {
        setStatusBanner('已取消桌面小组件固定');
      } else if (res.miuiSilentBlocked) {
        setHyperOsWidgetGuideOpen(true);
      } else if (res.pinRequested) {
        setStatusBanner('请在弹出的系统窗口中点击「添加」，将小组件放到桌面');
      } else if ((res.placedCount ?? 0) > 0) {
        setStatusBanner('已同步到手机桌面小组件，可在桌面直接打勾');
      } else if (res.pinSupported === false) {
        setStatusBanner('已同步内容，请长按手机桌面空白处选择「落纸」小组件添加');
      } else {
        setStatusBanner('已同步小组件内容，可点「+ 添加组件」放到桌面');
      }
    });
  };

  const requestAddWidgetToHome = () => {
    if (!activeSheet || !Capacitor.isNativePlatform()) return;
    const updatedTarget: TearSheet = {
      ...activeSheet,
      pinnedToWidget: true,
      updatedAt: Date.now(),
    };
    setSheets((prev) =>
      prev.map((s) =>
        s.id === activeSheet.id
          ? updatedTarget
          : s.pinnedToWidget
            ? { ...s, pinnedToWidget: false }
            : s,
      ),
    );
    void pushSheetToAndroidWidget(
      updatedTarget,
      getPublicServerOrigin(),
      true,
      true,
    ).then((res) => {
      if (res.miuiSilentBlocked) {
        setHyperOsWidgetGuideOpen(true);
      } else if (res.pinRequested) {
        setHyperOsWidgetGuideOpen(false);
        setStatusBanner('请在弹出的系统窗口中点击「添加」，将小组件放到桌面');
      } else if (res.pinSupported === false) {
        setStatusBanner('当前桌面启动器不支持直接弹窗，请长按手机桌面空白处添加「落纸」小组件');
      } else {
        setStatusBanner('已请求桌面添加小组件');
      }
    });
  };

  const quickAppendTodoToActive = (text: string) => {
    if (!activeSheet) {
      const now = Date.now();
      const created: TearSheet = {
        id: `sheet_${now.toString(36)}`,
        seed: Math.floor(Math.random() * 899999) + 100000,
        title: '',
        subtitle: '',
        sheetKind: 'checklist',
        stock: 'lined',
        headerStamp: null,
        stickers: [],
        blocks: [
          {
            id: `b_${now.toString(36)}`,
            type: 'todo',
            checked: false,
            spans: [{ kind: 'text', text }],
            stamps: [],
          },
        ],
        createdAt: now,
        updatedAt: now,
      };
      setSheets([created]);
      setActiveId(created.id);
      setStatusBanner('已创建新待办页并添加条目');
      return;
    }
    updateActiveSheet((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: [
        ...prev.blocks,
        {
          id: `b_${Date.now().toString(36)}`,
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text }],
          stamps: [],
        },
      ],
    }));
    setStatusBanner(`已添加到「${activeSheet.title.trim().slice(0, 10) || '当前便签'}」`);
  };

  const openDesktopSettings = (sub: SettingsSubPage = 'hub') => {
    setSettingsSubPage(sub);
    setDesktopStage('settings');
  };

  return (
    <Desk
      as="div"
      objects={isDesktopViewport ? ['pencil', 'clips', 'coffee', 'pins'] : false}
      seed="tearsheet-studio"
      className="min-h-dvh px-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-6 sm:px-6 lg:pb-12"
    >
      <input
        ref={composerFileRef}
        type="file"
        accept="image/*"
        onChange={handlePickComposerImage}
        className="hidden"
      />
      <input
        ref={polaroidFileRef}
        type="file"
        accept="image/*"
        onChange={handleInsertPolaroidToActive}
        className="hidden"
      />

      {!isDesktopViewport && (
        <MobileBinderWorkspace
          sheets={sheets}
          activeSheet={activeSheet}
          mobileView={mobileView}
          settingsSubPage={settingsSubPage}
          onChangeSettingsSubPage={setSettingsSubPage}
          tearingAnim={tearingAnim}
          tearResetKey={tearResetKey}
          statusBanner={statusBanner}
          activeAlarms={activeAlarms}
          isAlarmRinging={isAlarmRinging}
          persona={persona}
          onSavePersona={handleSavePersona}
          aiConfig={aiConfig}
          customWords={customWords}
          reminderSettings={reminderSettings}
          lastAudit={lastAudit}
          updateProgress={updateProgress}
          onStartBackgroundUpdate={handleStartBackgroundUpdate}
          onChangeLeadMinutes={updateLeadMinutes}
          onSaveReminder={handleSaveReminder}
          onSaveAIConfig={handleSaveAIConfig}
          onSaveCustomWords={handleSaveCustomWords}
          onImportBackupSheets={handleImportBackupSheets}
          onClearAllSheets={handleClearAllSheets}
          onOpenShareLink={handleOpenShareLink}
          onDismissAlarm={stopAndDismissAlarm}
          onDismissBanner={() => setStatusBanner(null)}
          onChangeView={setMobileView}
          onSelectSheet={(id, openDetail = true) => {
            setActiveId(id);
            if (openDetail) setMobileView('sheet');
          }}
          onCreateBlankSheet={createBlankSheet}
          onCreatePlainMemoSheet={createPlainMemoSheet}
          onDeleteActiveSheet={() => setConfirmDeleteSheetOpen(true)}
          onOpenComposer={() => setComposerOpen(true)}
          onOpenCameraIngest={() => void openComposerImagePicker()}
          onTriggerTearShare={triggerTearAndShare}
          onReattachClip={reattachActiveSheetClip}
          onTogglePinWidget={togglePinToWidget}
          onRequestAddWidget={
            Capacitor.isNativePlatform() ? requestAddWidgetToHome : undefined
          }
          onQuickAppendTodoToActive={quickAppendTodoToActive}
          onUpdateActiveSheet={updateActiveSheet}
          onRequestAddPhoto={() => void openPolaroidImagePicker()}
          onUndoableDelete={(deletedBlock) => {
            if (activeSheet) {
              setUndoDelete({
                id: Date.now() + Math.random(),
                sheetId: activeSheet.id,
                block: deletedBlock,
              });
            }
          }}
        />
      )}

      {/* ==================== DESKTOP STUDIO (`>= lg`) ==================== */}
      {isDesktopViewport && (
      <div>
        <Paper
          as="header"
          stock="paper"
          rules="none"
          edge={{ bottom: 'torn' }}
          shadow="slip"
          tilt={false}
          seed="studio-topbar"
          className="mx-auto mb-7 flex max-w-6xl items-center justify-between gap-4 px-5 pt-3 pb-3.5"
        >
          <TearSheetLogo
            variant="full"
            subtitle="手绘活页便签 · 限时在线协作"
          />

          <nav aria-label="桌面端顶部操作栏" className="flex items-center gap-2">
            <Button
              type="button"
              variant={
                desktopStage === 'settings' && settingsSubPage === 'appearance'
                  ? 'secondary'
                  : 'outline'
              }
              size="sm"
              seed="btn-top-appearance"
              onClick={() => openDesktopSettings('appearance')}
              className="min-h-10 px-3"
            >
              <Icon name="palette" size={16} />
              外观背景
            </Button>

            <Button
              type="button"
              variant={desktopStage === 'settings' ? 'secondary' : 'outline'}
              size="sm"
              seed="btn-top-settings"
              aria-current={desktopStage === 'settings' ? 'page' : undefined}
              onClick={() => {
                if (desktopStage === 'settings' && settingsSubPage === 'hub') {
                  setDesktopStage('sheet');
                } else {
                  openDesktopSettings('hub');
                }
              }}
              className="min-h-10 px-3"
            >
              <Icon name="settings" size={16} />
              设置
            </Button>

            {activeSheet &&
              Boolean(activeSheet.tornAt || activeSheet.shareMeta) &&
              !activeSheet.shareMeta && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  seed="btn-reattach-desktop"
                  onClick={reattachActiveSheetClip}
                  className="min-h-10 px-3 text-ink-soft"
                >
                  夹回板夹
                </Button>
              )}

            {activeSheet && (
              <Button
                type="button"
                variant="default"
                size="default"
                seed="btn-tear-desktop"
                onClick={triggerTearAndShare}
                className="min-h-10"
              >
                <Icon
                  name={activeSheet.tornAt || activeSheet.shareMeta ? 'link' : 'scissors'}
                  size={16}
                />
                {activeSheet.tornAt || activeSheet.shareMeta ? '分享便签' : '撕下分享'}
              </Button>
            )}
          </nav>
        </Paper>

        {activeAlarms.map((al) => (
          <div key={al.alarmKey} className="mx-auto mb-4 max-w-3xl">
            <Paper
              stock="sticky-yellow"
              rules="none"
              tape="top"
              shadow="lift"
              tilt={-0.2}
              seed={`alarm-lg:${al.alarmKey}`}
              role="alert"
              className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2.5 font-hand text-sm text-ink"
            >
              <span className="inline-flex items-center gap-2 font-bold">
                <Icon
                  name="bell"
                  size={17}
                  className={isAlarmRinging ? 'animate-bounce text-red' : 'text-marker'}
                />
                <span>
                  {isAlarmRinging ? '闹铃循环响铃中：' : '到期提醒：'}
                  {al.title} 将在 {al.leadMinutes} 分钟内截止！
                </span>
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setActiveId(al.sheetId);
                    setDesktopStage('sheet');
                    stopAndDismissAlarm(al.alarmKey);
                  }}
                >
                  打开便签
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  onClick={() => stopAndDismissAlarm(al.alarmKey)}
                >
                  停止响铃
                </Button>
              </div>
            </Paper>
          </div>
        ))}

        <div className="mx-auto grid max-w-6xl grid-cols-[21.5rem_minmax(0,1fr)] items-start gap-8">
          {/* Desktop Left Binder Pile */}
          <aside aria-label="本地活页夹纸堆" className="flex flex-col gap-4">
            <Paper
              stock="paper"
              rules="none"
              edge={{ bottom: 'torn' }}
              tape="top"
              shadow="paper"
              tilt={-0.35}
              seed="desktop-binder-header-slip"
              className="space-y-3 px-4 pt-4 pb-4"
            >
              <div className="flex items-center justify-between gap-1.5">
                <h2 className="font-script text-[1.5rem] leading-none font-bold text-ink">
                  活页夹 ({sheets.length})
                </h2>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    seed="new-blank-lg"
                    onClick={createBlankSheet}
                    title="新建待办清单"
                  >
                    <Icon name="plus" size={12} />
                    待办页
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    seed="new-memo-lg"
                    onClick={createPlainMemoSheet}
                    title="新建普通备忘录"
                  >
                    <Icon name="book-open" size={12} className="text-ink-you" />
                    备忘录
                  </Button>
                </div>
              </div>

              <Button
                type="button"
                variant="secondary"
                size="lg"
                seed="open-composer-lg"
                onClick={() => setComposerOpen(true)}
                className="w-full justify-center text-[15px]"
              >
                <Icon name="sparkles" size={16} />
                智能入纸
              </Button>
            </Paper>

            <ul
              aria-label="桌面散落活页列表"
              className="flex flex-col px-2 pt-1 pb-3"
            >
              {sheets.map((s, idx) => {
                const isAct = desktopStage === 'sheet' && s.id === activeSheet?.id;
                const sc = computeBinderSheetScatter(s.seed, idx);
                const deg = isAct ? -0.35 : sc.angleDeg;
                const shiftX = isAct ? 4 : Math.round(sc.offsetX * 0.75);
                return (
                  <li
                    key={s.id}
                    style={{
                      zIndex: isAct ? 25 : 5 + idx,
                      marginTop: idx === 0 ? 0 : '-18px',
                      transform: `translate3d(${shiftX}px, 0, 0) rotate(${deg}deg)`,
                    }}
                    className="relative transition-transform duration-300 ease-settle hover:z-30 hover:-translate-y-1"
                  >
                    <BinderSheetItem
                      sheet={s}
                      index={idx}
                      variant="shelf"
                      isActive={isAct}
                      onActivate={() => {
                        setActiveId(s.id);
                        setDesktopStage('sheet');
                      }}
                    />
                  </li>
                );
              })}
            </ul>

            {activeSheet && (
              <Paper
                stock="slip"
                rules="none"
                edge={{ bottom: 'torn' }}
                shadow="slip"
                tilt={0.28}
                seed="desktop-binder-foot-slip"
                className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-4"
              >
                <Button
                  type="button"
                  variant={activeSheet.pinnedToWidget ? 'secondary' : 'ghost'}
                  size="xs"
                  seed="pin-widget-lg"
                  onClick={togglePinToWidget}
                >
                  <Icon name="pin" size={13} />
                  {activeSheet.pinnedToWidget ? '已钉桌面小组件' : '钉到手机桌面'}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  seed="del-sheet-lg"
                  onClick={() => setConfirmDeleteSheetOpen(true)}
                  aria-label="删除当前便签"
                  className="text-red"
                >
                  <Icon name="trash" size={13} />
                  删除此页
                </Button>
              </Paper>
            )}
          </aside>

          {/* Desktop Right Stage: Active Sheet OR Standalone Settings Page */}
          <main className="min-w-0">
            {desktopStage === 'sheet' && !activeSheet && (
              <Paper
                stock="paper"
                rules="pad"
                edge={{ bottom: 'torn' }}
                shadow="paper"
                tilt={false}
                seed="desktop-empty-sheet-stage"
                className="space-y-4 px-8 py-14 text-center font-hand"
              >
                <p className="font-script text-3xl font-bold text-ink">还没有便签</p>
                <p className="text-sm text-ink-soft">
                  点击左侧「待办页」「备忘录」或「智能入纸」创建你的第一张便签。
                </p>
              </Paper>
            )}

            {activeSheet && desktopStage === 'sheet' && (
              <SheetCanvas
                sheet={activeSheet}
                mode="owner"
                ownerPersona={persona}
                tearingAnim={tearingAnim}
                tearResetKey={tearResetKey}
                leadMinutes={reminderSettings.leadMinutes}
                onChangeLeadMinutes={updateLeadMinutes}
                onUpdateSheet={updateActiveSheet}
                onRequestTearShare={triggerTearAndShare}
                onRequestAddPhoto={() => polaroidFileRef.current?.click()}
                onUndoableDelete={(deletedBlock) =>
                  setUndoDelete({
                    id: Date.now() + Math.random(),
                    sheetId: activeSheet.id,
                    block: deletedBlock,
                  })
                }
              />
            )}

            {desktopStage === 'settings' && (
              <SettingsWorkspace
                subPage={settingsSubPage}
                onChangeSubPage={setSettingsSubPage}
                onBackToWorkspace={() => setDesktopStage('sheet')}
                sheets={sheets}
                currentSheet={activeSheet}
                onJumpToSheet={(sheetId) => {
                  setActiveId(sheetId);
                  setDesktopStage('sheet');
                }}
                persona={persona}
                onSavePersona={handleSavePersona}
                aiConfig={aiConfig}
                customWords={customWords}
                reminderSettings={reminderSettings}
                lastAudit={lastAudit}
                updateProgress={updateProgress}
                onStartBackgroundUpdate={handleStartBackgroundUpdate}
                onSaveReminder={handleSaveReminder}
                onSaveAIConfig={handleSaveAIConfig}
                onSaveCustomWords={handleSaveCustomWords}
                onImportBackupSheets={handleImportBackupSheets}
                onClearAllSheets={handleClearAllSheets}
                onOpenShareLink={handleOpenShareLink}
              />
            )}
          </main>
        </div>
      </div>
      )}

      <ConfirmDangerDialog
        open={confirmDeleteSheetOpen && Boolean(activeSheet)}
        onClose={() => setConfirmDeleteSheetOpen(false)}
        title="确认删除整张便签？"
        description={`删除后该便签（共 ${activeSheet?.blocks.length ?? 0} 条内容）将从本地活页夹永久移除，无法恢复。`}
        previewText={activeSheet?.title.trim() || '无标题便签'}
        confirmLabel="确认删除整页"
        onConfirm={() => {
          setConfirmDeleteSheetOpen(false);
          deleteActiveSheet();
        }}
      />

      {/* Composer Drawer */}
      <Drawer
        open={composerOpen}
        onOpenChange={(next) => {
          setComposerOpen(next);
          if (!next) setConfirmClearComposer(false);
        }}
      >
        <DrawerContent
          stock="pad"
          tapeKind="kraft"
          seed="composer-drawer"
          className="mx-auto max-h-[88dvh] max-w-2xl"
        >
          <DrawerHeader className="pb-1.5">
            <div className="flex items-center justify-between gap-2">
              <DrawerTitle className="inline-flex items-center gap-1.5">
                <Icon name="sparkles" size={18} />
                智能入纸
              </DrawerTitle>
              {!confirmClearComposer ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  seed="composer-clear-all"
                  disabled={
                    busyStructuring ||
                    (!rawInput && !attachedSanitizedImg && !pendingCandidates)
                  }
                  onClick={() => setConfirmClearComposer(true)}
                  aria-label="一键清空智能入纸内容"
                  className="min-h-8 px-2.5 text-xs text-red disabled:text-ink-muted/45"
                >
                  <Icon name="trash" size={13} />
                  清空内容
                </Button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setConfirmClearComposer(false)}
                    className="min-h-8 px-2 text-xs"
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    seed="composer-confirm-clear"
                    onClick={() => {
                      setRawInput('');
                      setAttachedSanitizedImg(null);
                      setPendingCandidates(null);
                      setConfirmClearComposer(false);
                    }}
                    className="min-h-8 px-2.5 text-xs"
                  >
                    <Icon name="trash" size={12} />
                    确认清空
                  </Button>
                </div>
              )}
            </div>
            <DrawerDescription className="font-hand text-xs text-ink-soft sm:text-sm">
              粘贴聊天通知、杂乱草稿或添加图片，自动遮住隐私信息并整理成便签
            </DrawerDescription>
          </DrawerHeader>

          <div className="space-y-2.5 overflow-y-auto px-4 pb-5">
            <Textarea
              ruled={!pendingCandidates}
              autoGrow={!pendingCandidates}
              rows={pendingCandidates ? 2 : 4}
              seed="composer-textarea"
              value={rawInput}
              onChange={(e) => {
                setRawInput(e.target.value);
                if (pendingCandidates) setPendingCandidates(null);
              }}
              placeholder="在此粘贴群聊通知、待办草稿或随手笔记…"
              aria-label="输入待整理内容"
              inputClassName={pendingCandidates ? 'max-h-16 text-sm leading-5' : undefined}
            />

            {attachedSanitizedImg && (
              <Paper
                stock="slip"
                rules="none"
                shadow="slip"
                tilt={false}
                seed="attached-img-preview"
                className="flex items-center justify-between gap-2 px-3 py-2 font-hand text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <img
                    src={attachedSanitizedImg.dataUrl}
                    alt="已添加图片预览"
                    className="h-10 w-12 rounded-xs object-contain"
                  />
                  <span className="text-ink-soft">
                    已添加图片（拍摄位置信息已自动清除）
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setAttachedSanitizedImg(null)}
                  className="text-red"
                >
                  移除
                </Button>
              </Paper>
            )}

            {pendingCandidates ? (
              <ScrubConfirmBar
                candidates={pendingCandidates}
                busy={busyStructuring}
                onToggleCandidate={(id) =>
                  setPendingCandidates((prev) =>
                    prev
                      ? prev.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c))
                      : null,
                  )
                }
                onCancel={() => setPendingCandidates(null)}
                onConfirmSend={() =>
                  void executeStructureWithCandidates(rawInput.trim(), pendingCandidates)
                }
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="default"
                    seed="composer-camera"
                    onClick={() => void openComposerImagePicker()}
                    className="min-h-11"
                  >
                    <Icon name="camera" size={16} />
                    添加图片
                  </Button>

                  <NativeSelect
                    aria-label="选择纸张样式"
                    seed="composer-stock-select"
                    value={preferredStock}
                    onChange={(e) => setPreferredStock(e.target.value as PaperStock)}
                    className="h-11 min-w-[8.75rem] compact:h-11"
                  >
                    <NativeSelectOption value="lined">横线活页</NativeSelectOption>
                    <NativeSelectOption value="receipt">锯齿小票</NativeSelectOption>
                    <NativeSelectOption value="grid">抹茶方格</NativeSelectOption>
                    <NativeSelectOption value="dot">点阵卡片</NativeSelectOption>
                    <NativeSelectOption value="confidential_kraft">
                      机密牛皮纸
                    </NativeSelectOption>
                  </NativeSelect>
                </div>

                <Button
                  type="button"
                  variant="default"
                  size="lg"
                  seed="composer-submit"
                  disabled={busyStructuring || (!rawInput.trim() && !attachedSanitizedImg)}
                  onClick={handleStartIngest}
                  className="min-h-11 w-full sm:w-auto"
                >
                  <Icon name="sparkles" size={16} />
                  {busyStructuring ? '正在整理…' : '生成便签'}
                </Button>
              </div>
            )}
          </div>
        </DrawerContent>
      </Drawer>

      {/* Unified Floating Auto-Retracting Status Toast (Mobile & Desktop, Zero Layout Shift) */}
      {statusToast && (
        <div
          key={statusToast.id}
          role="status"
          aria-live="polite"
          data-status-toast="true"
          className="pointer-events-none fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto max-w-md animate-pop"
        >
          <Paper
            stock="sticky-green"
            rules="none"
            shadow="lift"
            tilt={0.14}
            seed="floating-status-toast"
            className="pointer-events-auto flex items-center justify-between gap-2 px-3.5 py-2 font-hand text-sm font-bold text-ink"
          >
            <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
              <Icon name="check" size={15} className="shrink-0 text-green" />
              <span className="truncate">{statusToast.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              aria-label="关闭提示"
              className="shrink-0 cursor-pointer rounded-xs px-1.5 py-0.5 text-xs text-ink-soft hover:bg-black/5 hover:text-ink"
            >
              关闭
            </button>
          </Paper>
        </div>
      )}

      {/* Delete Undo Paper Slip Toast (Auto-retracts after 4.5s) */}
      {undoDelete && (
        <Paper
          key={undoDelete.id}
          role="status"
          stock="sticky-yellow"
          rules="none"
          shadow="sticky"
          tilt={-0.6}
          seed="undo-slip"
          className="fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 animate-pop items-center gap-2.5 px-4 py-2.5 font-hand text-sm font-bold text-ink lg:bottom-6"
        >
          <span>
            {undoDelete.block.type === 'polaroid' ? '已删除一张图片' : '已删除一条内容'}
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            seed="undo-btn"
            onClick={() => {
              setSheets((prev) =>
                prev.map((s) =>
                  s.id === undoDelete.sheetId
                    ? { ...s, blocks: [...s.blocks, undoDelete.block] }
                    : s,
                ),
              );
              setUndoDelete(null);
            }}
          >
            <Icon name="undo-2" size={13} />
            撤回恢复
          </Button>
          <button
            type="button"
            onClick={() => setUndoDelete(null)}
            aria-label="关闭删除提示"
            className="cursor-pointer px-1 text-xs text-ink-soft hover:text-ink"
          >
            ×
          </button>
        </Paper>
      )}

      {/* Share Sheet Overlay */}
      {activeSheet && (
        <TearShareModal
          open={shareOpen}
          onClose={() => {
            setShareOpen(false);
            setTearResetKey((k) => k + 1);
          }}
          sheet={activeSheet}
          onRequestAddPhoto={() => void openPolaroidImagePicker()}
          onOpenCollabShortId={onOpenCollabShortId}
          onShareUpdated={(meta) =>
            updateActiveSheet((prev) => ({
              ...prev,
              shareMeta: meta,
              tornAt: meta ? prev.tornAt ?? Date.now() : prev.tornAt,
              updatedAt: Date.now(),
            }))
          }
        />
      )}

      {/* Xiaomi MIUI / HyperOS 3 Widget Pin Permission Helper Modal */}
      <NativeModalDialog
        open={hyperOsWidgetGuideOpen}
        onClose={() => setHyperOsWidgetGuideOpen(false)}
        title="需要开启「桌面快捷方式」权限"
        subtitle="小米澎湃 OS（HyperOS / MIUI）默认拦截应用自动添加桌面小组件"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-3.5 font-hand text-sm text-ink">
          <Paper
            stock="sticky-yellow"
            rules="none"
            shadow="slip"
            tilt={false}
            seed="hyperos-widget-steps"
            className="space-y-1.5 px-3.5 py-3 text-xs leading-5"
          >
            <p className="font-bold text-ink">只需 2 步即可开启自动添加：</p>
            <ol className="list-decimal space-y-1 ps-4 text-ink-soft">
              <li>
                点击下方 <strong>「前往开启权限」</strong> 进入「落纸」应用权限页；
              </li>
              <li>
                找到 <strong>「桌面快捷方式」</strong>（以及「后台弹出界面」）并改为{' '}
                <strong>「始终允许」</strong>，返回本页点「重新唤起添加」即可。
              </li>
            </ol>
            <p className="pt-1 text-ink-muted">
              手动添加方式：返回手机桌面双指捏合 → 点底部「小部件」→ 搜索「落纸」拖到桌面。
            </p>
          </Paper>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              seed="hyperos-retry-pin"
              onClick={() => requestAddWidgetToHome()}
            >
              我已开启，重新唤起添加
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              seed="hyperos-open-perm"
              onClick={() => {
                void openAndroidWidgetPermissionSettings();
              }}
            >
              <Icon name="settings" size={14} />
              前往开启权限
            </Button>
          </div>
        </div>
      </NativeModalDialog>

      <AppUpdatePromptModal
        open={updatePromptOpen}
        release={promptedRelease}
        onDismiss={() => setUpdatePromptOpen(false)}
        onStartBackgroundUpdate={handleStartBackgroundUpdate}
      />

      <FloatingUpdateProgressBar
        progress={updateProgress}
        onCancel={() => void cancelAndroidApkUpdate()}
        onInstallNow={() => void installPendingAndroidUpdateApk()}
        onDismiss={() => setUpdateProgress(null)}
      />
    </Desk>
  );
}
