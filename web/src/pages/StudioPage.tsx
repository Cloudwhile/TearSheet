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
  loadReminderSettings,
  markAlarmFired,
  playDeskBellChime,
  saveReminderSettings,
  scanDueAlarms,
  unlockAlarmAudio,
  type ActiveAlarmAlert,
} from '@/lib/reminder/deadlineAlarm';
import { createInitialDemoSheets, MESSY_INPUT_SAMPLES } from '@/lib/presets/demoPresets';
import {
  applyScrubCandidates,
  detectPIICandidates,
  rehydrateSheetFromVault,
  type PIICandidate,
} from '@/lib/privacy/piiScrubber';
import { burnMasksIntoWebP, sanitizeImageToWebP } from '@/lib/privacy/imageSanitizer';
import { loadAIConfig, saveAIConfig, structureScrubbedInput } from '@/lib/ai/aiClient';
import {
  checkPendingAndroidShare,
  pullAndroidWidgetDeltas,
  pushSheetToAndroidWidget,
  runOfflineChineseOCR,
  TearSheetNative,
} from '@/lib/native/nativeBridge';
import { getPublicServerOrigin } from '@/lib/native/backendOrigin';
import { TearSheetLogo } from '@/components/common/TearSheetLogo';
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

const SHEETS_STORAGE_KEY = 'tearsheet_local_binder_v5';
const WORDS_STORAGE_KEY = 'tearsheet_custom_pii_words_v1';

type DesktopStageView = 'sheet' | 'settings';

function loadSavedSheets(): TearSheet[] {
  try {
    const raw = localStorage.getItem(SHEETS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TearSheet[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return createInitialDemoSheets();
}

export function StudioPage() {
  const [sheets, setSheets] = useState<TearSheet[]>(() => loadSavedSheets());
  const [activeId, setActiveId] = useState<string>(() => loadSavedSheets()[0]?.id ?? '');
  const [mobileView, setMobileView] = useState<MobileTabView>('binder');
  const [desktopStage, setDesktopStage] = useState<DesktopStageView>('sheet');
  const [settingsSubPage, setSettingsSubPage] = useState<SettingsSubPage>('hub');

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
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Share Modal (only share action uses modal; settings is a standalone non-modal page!)
  const [shareOpen, setShareOpen] = useState(false);
  const [tearingAnim, setTearingAnim] = useState(false);
  const [tearResetKey, setTearResetKey] = useState(0);
  const [lastAudit, setLastAudit] = useState<PrivacyAuditSnapshot | null>(null);
  const [undoDelete, setUndoDelete] = useState<{ sheetId: string; block: Block } | null>(null);
  const [reminderSettings, setReminderSettings] = useState<ReminderSettings>(() =>
    loadReminderSettings(),
  );
  const [activeAlarms, setActiveAlarms] = useState<ActiveAlarmAlert[]>([]);

  const composerFileRef = useRef<HTMLInputElement | null>(null);
  const polaroidFileRef = useRef<HTMLInputElement | null>(null);

  const activeSheet = sheets.find((s) => s.id === activeId) ?? sheets[0];

  // Clean up any legacy dark class or storage key
  useEffect(() => {
    document.documentElement.classList.remove('dark');
    try {
      localStorage.removeItem('tearsheet_dark_lamp_v1');
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const unlockOnce = () => unlockAlarmAudio();
    window.addEventListener('pointerdown', unlockOnce, { once: true });
    return () => window.removeEventListener('pointerdown', unlockOnce);
  }, []);

  useEffect(() => {
    const checkAlarms = () => {
      const due = scanDueAlarms(sheets, reminderSettings);
      if (due.length === 0) return;
      due.forEach((a) => markAlarmFired(a.alarmKey));
      playDeskBellChime();
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification('落纸 · 截止时间提醒', {
            body: `${due[0].title} 将在 ${due[0].leadMinutes} 分钟内截止！`,
          });
        } catch {
          // ignore notification error
        }
      }
      setActiveAlarms((prev) => {
        const existing = new Set(prev.map((p) => p.alarmKey));
        const fresh = due.filter((d) => !existing.has(d.alarmKey));
        return fresh.length > 0 ? [...fresh, ...prev] : prev;
      });
    };

    checkAlarms();
    const timer = setInterval(checkAlarms, 5000);
    return () => clearInterval(timer);
  }, [sheets, reminderSettings]);

  const updateLeadMinutes = useCallback((mins: number) => {
    setReminderSettings((prev) => {
      const next = { ...prev, enabled: true, leadMinutes: mins };
      saveReminderSettings(next);
      return next;
    });
  }, []);

  const handleSaveReminder = useCallback((next: ReminderSettings) => {
    setReminderSettings(next);
    saveReminderSettings(next);
    setStatusBanner(
      next.enabled
        ? `已保存响铃提醒：截止前提前 ${next.leadMinutes} 分钟响铃`
        : '已暂停截止时间响铃提醒',
    );
  }, []);

  const handleSaveAIConfig = useCallback((next: AIConfig) => {
    setAiConfig(next);
    saveAIConfig(next);
    setStatusBanner('已保存 AI 落纸引擎路由设置');
  }, []);

  const handleSaveCustomWords = useCallback((nextWords: string[]) => {
    setCustomWords(nextWords);
    try {
      localStorage.setItem(WORDS_STORAGE_KEY, JSON.stringify(nextWords));
    } catch {
      // ignore
    }
    setStatusBanner(`已更新本机敏感词库（共 ${nextWords.length} 个自定义保护词）`);
  }, []);

  const handleResetDemoSheets = useCallback(() => {
    const fresh = createInitialDemoSheets();
    setSheets(fresh);
    setActiveId(fresh[0]?.id ?? '');
    setStatusBanner('已恢复初始预置活页样张');
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SHEETS_STORAGE_KEY, JSON.stringify(sheets));
    } catch {
      // ignore quota error
    }
  }, [sheets]);

  useEffect(() => {
    const pinnedSheet = sheets.find((s) => s.pinnedToWidget);
    if (pinnedSheet) {
      void pushSheetToAndroidWidget(pinnedSheet, getPublicServerOrigin());
    }
  }, [sheets]);

  // Realtime sync back to Owner Studio if active sheet is shared
  useEffect(() => {
    const shortId = activeSheet?.shareMeta?.shortId;
    if (!shortId || activeSheet.stock === 'confidential_kraft') return;

    const wsBase = getPublicServerOrigin().replace(/^http/i, 'ws');
    const ws = new WebSocket(
      `${wsBase}/api/v1/relay/${encodeURIComponent(
        shortId,
      )}/ws?nick=${encodeURIComponent('机主本机')}&color=${encodeURIComponent('#3b7a4b')}`,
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
  }, [activeSheet?.id, activeSheet?.shareMeta?.shortId, activeSheet?.stock]);

  // Android Native Share Intent & Home Screen Widget Delta ingestion
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const handleIncomingShare = async () => {
      const incoming = await checkPendingAndroidShare();
      if (!incoming) return;
      if (incoming.text) {
        setRawInput(incoming.text);
        setComposerOpen(true);
        setStatusBanner('已接收系统分享文本，端侧隐私扫描准备就绪');
      }
      if (incoming.imageDataUrl) {
        const clean = await sanitizeImageToWebP(incoming.imageDataUrl);
        setAttachedSanitizedImg(clean);
        setComposerOpen(true);
        const ocrText = await runOfflineChineseOCR(clean.dataUrl);
        if (ocrText) {
          setRawInput((prev) => (prev ? `${prev}\n${ocrText}` : ocrText));
          setStatusBanner('已剥离图片 EXIF 并通过本机离线中文 OCR 提取文字');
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

    void handleIncomingShare();
    void mergeWidgetDeltas();

    let subHandle: { remove: () => Promise<void> } | null = null;
    TearSheetNative.addListener('shareIntentReceived', async (payload) => {
      if (payload.text) setRawInput(payload.text);
      if (payload.imageDataUrl) {
        const clean = await sanitizeImageToWebP(payload.imageDataUrl);
        setAttachedSanitizedImg(clean);
        const ocrText = await runOfflineChineseOCR(clean.dataUrl);
        if (ocrText) setRawInput(ocrText);
      }
      setComposerOpen(true);
      setStatusBanner('已从外部应用静默接收入纸内容');
    })
      .then((h) => {
        subHandle = h;
      })
      .catch(() => {});

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void mergeWidgetDeltas();
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void subHandle?.remove();
    };
  }, []);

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
                  caption: '实拍手账插图（已抹除 EXIF）',
                  filter: 'paper_scan',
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
          usedChannel: res.channel,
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
              ? `已完成 ${vaultMap.size} 处端侧占位符脱敏与手绘落纸（轻点黑胶带可在本机揭看）`
              : '已完成手绘结构化落纸',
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
    void executeStructureWithCandidates(trimmed || '图片手账速记', []);
  };

  const handlePickComposerImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const clean = await sanitizeImageToWebP(file);
      setAttachedSanitizedImg(clean);
      setComposerOpen(true);
      const ocrText = await runOfflineChineseOCR(clean.dataUrl);
      if (ocrText) {
        setRawInput((prev) => (prev ? `${prev}\n${ocrText}` : ocrText));
        setStatusBanner('已剥离照片 EXIF 并通过离线中文 ML Kit 提取图内文字');
      } else {
        setStatusBanner('已通过端侧 Canvas 剥离照片 EXIF 元数据并压缩为 WebP');
      }
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : '图片处理失败');
    }
  };

  const handleInsertPolaroidToActive = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeSheet) return;
    const clean = await sanitizeImageToWebP(file);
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
                    caption: '手账实拍贴图',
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

  const updateActiveSheet = useCallback(
    (updater: (prev: TearSheet) => TearSheet) => {
      if (!activeSheet) return;
      setSheets((prev) => prev.map((s) => (s.id === activeSheet.id ? updater(s) : s)));
    },
    [activeSheet],
  );

  const triggerTearAndShare = () => {
    setTearingAnim(true);
    setTimeout(() => {
      setTearingAnim(false);
      setShareOpen(true);
    }, 220);
  };

  const createBlankSheet = () => {
    const now = Date.now();
    const blank: TearSheet = {
      id: `sheet_${now.toString(36)}`,
      seed: Math.floor(Math.random() * 899999) + 100000,
      title: '新落纸便签',
      subtitle: '随手记下待办，或点「乱序入纸」自动脱敏排版',
      sheetKind: 'checklist',
      stock: 'lined',
      headerStamp: { label: '待办', tone: 'marker' },
      stickers: [{ id: 's1', name: 'stubby_wave', anchor: 'top-right' }],
      blocks: [
        {
          id: `b_${now.toString(36)}`,
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '写下第一件要办的事' }],
          stamps: [],
        },
      ],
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
      title: '新随笔备忘录',
      subtitle: '无待办复选框的纯手写活页 · 划选任意文字即可调色改字号',
      sheetKind: 'memo',
      stock: 'lined',
      headerStamp: { label: '通知', tone: 'blue' },
      stickers: [{ id: 's1', name: 'coffee', anchor: 'top-right' }],
      blocks: [
        {
          id: `n_${now.toString(36)}`,
          type: 'note',
          spans: [
            {
              kind: 'text',
              text: '在这里自由记录课堂灵感、读书摘抄或会议纪要。双击段落可编辑文字，直接用鼠标或手指选中任意文字即可弹出悬浮样式工具栏。',
            },
          ],
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    setSheets((prev) => [memo, ...prev]);
    setActiveId(memo.id);
    setMobileView('sheet');
    setDesktopStage('sheet');
  };

  const deleteActiveSheet = () => {
    if (!activeSheet || sheets.length <= 1) return;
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
    void pushSheetToAndroidWidget(
      nextPinned ? updatedTarget : null,
      getPublicServerOrigin(),
      nextPinned,
    ).then((res) => {
      if (!nextPinned) {
        setStatusBanner('已取消桌面小组件钉选');
      } else if (res.pinRequested) {
        setStatusBanner('请在弹出的系统窗口点击「添加」，将落纸小组件放到桌面');
      } else {
        setStatusBanner('已钉选至 Android 桌面活页小组件（支持桌面直接勾选同步）');
      }
    });
  };

  const quickAppendTodoToActive = (text: string) => {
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
    setStatusBanner(`已向「${activeSheet?.title.slice(0, 10) ?? '当前活页'}」速记追加一条待办`);
  };

  const openDesktopSettings = (sub: SettingsSubPage = 'hub') => {
    setSettingsSubPage(sub);
    setDesktopStage('settings');
  };

  return (
    <Desk
      as="div"
      objects={['pencil', 'clips', 'coffee', 'pins']}
      seed="tearsheet-studio"
      className="min-h-dvh px-3.5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-6 sm:px-6 lg:pb-12"
    >
      {/* Hidden file inputs */}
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

      {/* ==================== MOBILE WORKSPACE (`< lg`) ==================== */}
      {activeSheet && (
        <MobileBinderWorkspace
          sheets={sheets}
          activeSheet={activeSheet}
          mobileView={mobileView}
          settingsSubPage={settingsSubPage}
          onChangeSettingsSubPage={setSettingsSubPage}
          hasVaultAudit={Boolean(lastAudit && lastAudit.vaultEntries.length > 0)}
          tearingAnim={tearingAnim}
          tearResetKey={tearResetKey}
          statusBanner={statusBanner}
          activeAlarms={activeAlarms}
          aiConfig={aiConfig}
          customWords={customWords}
          reminderSettings={reminderSettings}
          lastAudit={lastAudit}
          onChangeLeadMinutes={updateLeadMinutes}
          onSaveReminder={handleSaveReminder}
          onSaveAIConfig={handleSaveAIConfig}
          onSaveCustomWords={handleSaveCustomWords}
          onResetDemoSheets={handleResetDemoSheets}
          onDismissAlarm={(key) =>
            setActiveAlarms((prev) => prev.filter((a) => a.alarmKey !== key))
          }
          onDismissBanner={() => setStatusBanner(null)}
          onChangeView={setMobileView}
          onSelectSheet={(id, openDetail = true) => {
            setActiveId(id);
            if (openDetail) setMobileView('sheet');
          }}
          onCreateBlankSheet={createBlankSheet}
          onCreatePlainMemoSheet={createPlainMemoSheet}
          onDeleteActiveSheet={deleteActiveSheet}
          onOpenComposer={() => setComposerOpen(true)}
          onOpenCameraIngest={() => composerFileRef.current?.click()}
          onTriggerTearShare={triggerTearAndShare}
          onTogglePinWidget={togglePinToWidget}
          onQuickAppendTodoToActive={quickAppendTodoToActive}
          onUpdateActiveSheet={updateActiveSheet}
          onRequestAddPhoto={() => polaroidFileRef.current?.click()}
          onUndoableDelete={(deletedBlock) =>
            setUndoDelete({ sheetId: activeSheet.id, block: deletedBlock })
          }
        />
      )}

      {/* ==================== DESKTOP STUDIO (`>= lg`) ==================== */}
      <div className="hidden lg:block">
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
            badgeText="Android + Web Sync"
            subtitle="端侧先洗后传 · 手绘活页落纸 · 免登录撕页实时协作"
          />

          <nav aria-label="桌面端顶部操作栏" className="flex items-center gap-2">
            <Button
              type="button"
              variant={desktopStage === 'settings' && settingsSubPage === 'inspector' ? 'secondary' : 'outline'}
              size="sm"
              seed="btn-top-inspector"
              onClick={() => openDesktopSettings('inspector')}
              className="min-h-10 px-3"
            >
              <Icon name="shield-check" size={16} className="text-green" />
              脱敏透视
            </Button>

            <Button
              type="button"
              variant={desktopStage === 'settings' && settingsSubPage !== 'inspector' ? 'secondary' : 'outline'}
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

            {activeSheet && (
              <Button
                type="button"
                variant="default"
                size="default"
                seed="btn-tear-desktop"
                onClick={triggerTearAndShare}
                className="min-h-10"
              >
                <Icon name="scissors" size={16} />
                撕下分享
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
                <Icon name="bell" size={17} className="animate-bounce text-red" />
                桌铃提醒：{al.title} 将在 {al.leadMinutes} 分钟内到达截止时间！
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setActiveId(al.sheetId);
                    setDesktopStage('sheet');
                    setActiveAlarms((prev) => prev.filter((x) => x.alarmKey !== al.alarmKey));
                  }}
                >
                  打开活页
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  onClick={() =>
                    setActiveAlarms((prev) => prev.filter((x) => x.alarmKey !== al.alarmKey))
                  }
                >
                  停止响铃
                </Button>
              </div>
            </Paper>
          </div>
        ))}

        {statusBanner && (
          <div className="mx-auto mb-4 max-w-2xl">
            <Paper
              stock="sticky-green"
              rules="none"
              shadow="slip"
              tilt={0.18}
              seed="status-slip-lg"
              role="status"
              className="flex items-center justify-between gap-2 px-4 py-2 font-hand text-sm font-bold text-ink"
            >
              <span className="inline-flex items-center gap-1.5">
                <Icon name="check" size={15} className="text-green" />
                <span>{statusBanner}</span>
              </span>
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                className="cursor-pointer px-1.5 text-xs text-ink-soft hover:text-ink"
              >
                收起
              </button>
            </Paper>
          </div>
        )}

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
                    title="新建待办清单活页"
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
                    title="新建无待办框的纯手写普通备忘录"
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
                乱序入纸（端侧脱敏落纸）
              </Button>
            </Paper>

            {/* Organically Scattered Punched Paper Sheets */}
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
                  {activeSheet.pinnedToWidget ? '已钉桌面小组件' : '钉到安卓桌面'}
                </Button>

                {sheets.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    seed="del-sheet-lg"
                    onClick={deleteActiveSheet}
                    aria-label="撕毁当前整张活页"
                    className="text-red"
                  >
                    <Icon name="trash" size={13} />
                    撕除此页
                  </Button>
                )}
              </Paper>
            )}
          </aside>

          {/* Desktop Right Stage: Active Sheet OR Standalone Settings Page */}
          <main className="min-w-0">
            {activeSheet && desktopStage === 'sheet' && (
              <SheetCanvas
                sheet={activeSheet}
                mode="owner"
                tearingAnim={tearingAnim}
                tearResetKey={tearResetKey}
                leadMinutes={reminderSettings.leadMinutes}
                onChangeLeadMinutes={updateLeadMinutes}
                onUpdateSheet={updateActiveSheet}
                onRequestTearShare={triggerTearAndShare}
                onRequestAddPhoto={() => polaroidFileRef.current?.click()}
                onUndoableDelete={(deletedBlock) =>
                  setUndoDelete({ sheetId: activeSheet.id, block: deletedBlock })
                }
              />
            )}

            {activeSheet && desktopStage === 'settings' && (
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
                aiConfig={aiConfig}
                customWords={customWords}
                reminderSettings={reminderSettings}
                lastAudit={lastAudit}
                onSaveReminder={handleSaveReminder}
                onSaveAIConfig={handleSaveAIConfig}
                onSaveCustomWords={handleSaveCustomWords}
                onResetDemoSheets={handleResetDemoSheets}
              />
            )}
          </main>
        </div>
      </div>

      {/* Torn-Top Paper Drawer: Messy Input Composer */}
      <Drawer open={composerOpen} onOpenChange={setComposerOpen}>
        <DrawerContent
          stock="pad"
          tapeKind="kraft"
          seed="composer-drawer"
          className="mx-auto max-h-[88dvh] max-w-2xl"
        >
          <DrawerHeader className="pb-1.5">
            <DrawerTitle className="inline-flex items-center gap-1.5">
              <Icon name="sparkles" size={18} />
              乱序入纸 · 端侧先洗后传
            </DrawerTitle>
            <DrawerDescription className="font-hand text-xs text-ink-soft sm:text-sm">
              随手粘贴杂乱微信群通知、采买清单或拍照，手机号/身份证/学号将在本机替换为占位符后再排版
            </DrawerDescription>
          </DrawerHeader>

          <div className="space-y-2.5 overflow-y-auto px-4 pb-5">
            {!pendingCandidates && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <span className="shrink-0 font-hand text-xs text-ink-muted">一键填入样张：</span>
                {MESSY_INPUT_SAMPLES.map((sample) => (
                  <Button
                    key={sample.id}
                    type="button"
                    variant="outline"
                    size="xs"
                    seed={`sample:${sample.id}`}
                    onClick={() => {
                      setRawInput(sample.rawText);
                      setPreferredStock(sample.preferredStock);
                      setPendingCandidates(null);
                    }}
                    className="shrink-0 rounded-full"
                  >
                    {sample.title.slice(0, 9)}
                  </Button>
                ))}
              </div>
            )}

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
              placeholder="在此粘贴杂乱群聊、白板文字或碎碎念…"
              aria-label="乱序入纸输入内容"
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
                    alt="待入纸实拍预览"
                    className="h-10 w-12 object-cover"
                  />
                  <span className="text-ink-soft">
                    已抹除照片 GPS/EXIF（{attachedSanitizedImg.width}px WebP）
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
                    onClick={() => composerFileRef.current?.click()}
                    className="min-h-11"
                  >
                    <Icon name="camera" size={16} />
                    拍照/选图（抹 EXIF）
                  </Button>

                  <NativeSelect
                    aria-label="落纸目标底纹"
                    seed="composer-stock-select"
                    value={preferredStock}
                    onChange={(e) => setPreferredStock(e.target.value as PaperStock)}
                    className="h-11"
                  >
                    <NativeSelectOption value="lined">落纸：螺旋活页</NativeSelectOption>
                    <NativeSelectOption value="receipt">落纸：锯齿小票</NativeSelectOption>
                    <NativeSelectOption value="grid">落纸：抹茶方格</NativeSelectOption>
                    <NativeSelectOption value="dot">落纸：点阵卡片</NativeSelectOption>
                    <NativeSelectOption value="confidential_kraft">
                      落纸：机密牛皮纸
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
                  {busyStructuring ? '端侧脱敏排版中…' : '端侧脱敏并落纸'}
                </Button>
              </div>
            )}
          </div>
        </DrawerContent>
      </Drawer>

      {/* Swipe-to-Remove Undo Paper Slip Toast */}
      {undoDelete && (
        <Paper
          role="status"
          stock="sticky-yellow"
          rules="none"
          shadow="sticky"
          tilt={-0.6}
          seed="undo-slip"
          className="fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 px-4 py-2.5 font-hand text-sm font-bold text-ink lg:bottom-6"
        >
          <span>已撕除一条待办</span>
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
            粘贴恢复
          </Button>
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
          onRequestAddPhoto={() => polaroidFileRef.current?.click()}
          onShareUpdated={(meta) =>
            updateActiveSheet((prev) => ({
              ...prev,
              shareMeta: meta,
              updatedAt: Date.now(),
            }))
          }
        />
      )}
    </Desk>
  );
}
