import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import type {
  AIConfig,
  PrivacyAuditSnapshot,
  ReminderSettings,
  TearSheet,
} from '@/types/sheet';
import {
  formatDeadlineBadge,
  playDeskBellChime,
} from '@/lib/reminder/deadlineAlarm';
import {
  type ApkUpdateProgressPayload,
  ensureAndroidNotificationPermission,
  pickNativeImageForApp,
  startAndroidAlarmNotification,
} from '@/lib/native/nativeBridge';
import { sanitizeImageToWebP } from '@/lib/privacy/imageSanitizer';
import { stripSheetForShare } from '@/lib/privacy/piiScrubber';
import {
  DEFAULT_WORKSPACE_BG_COLOR,
  getDefaultWorkspaceAppearance,
  loadWorkspaceAppearance,
  saveWorkspaceAppearance,
  WORKSPACE_BG_PRESETS,
  type WorkspaceAppearance,
} from '@/lib/theme/workspaceTheme';
import {
  getConfiguredServerOrigin,
  probeRelayServerHealth,
  saveConfiguredServerOrigin,
} from '@/lib/native/backendOrigin';
import { registerBackHandler } from '@/lib/native/backNavigation';
import {
  getOrCreatePersona,
  STAMP_COLOR_SWATCHES,
  type StationeryPersona,
} from '@/lib/collab/persona';
import {
  APP_LICENSE,
  APP_VERSION,
  GITHUB_REPO_SLUG,
  GITHUB_REPO_URL,
  OPEN_SOURCE_COMPONENTS,
  type VersionReleaseNote,
} from '@/lib/about/aboutCatalog';
import {
  checkRepositoryReleaseUpdate,
  formatByteSize,
  loadCachedRepoRelease,
} from '@/lib/about/appUpdater';
import { TearSheetLogo } from '@/components/common/TearSheetLogo';
import { PaperMarkdown } from '@/components/common/PaperMarkdown';
import { Paper } from '@/components/ui/paper';
import {
  IndexCard,
  IndexCardContent,
  IndexCardHeader,
  IndexCardTitle,
} from '@/components/ui/index-card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Icon } from '@/components/ui/icon';

export type SettingsSubPage =
  | 'hub'
  | 'appearance'
  | 'profile'
  | 'server'
  | 'reminder'
  | 'ai'
  | 'lexicon'
  | 'inspector'
  | 'data'
  | 'about';

const LEAD_MINUTE_PRESETS = [1, 5, 10, 15, 30, 60];
const RANDOM_PEN_SUFFIXES = ['松鼠', '山雀', '刺猬', '狸猫', '白鹭', '小鹿', '海獭', '柴犬'];

interface SettingsWorkspaceProps {
  subPage: SettingsSubPage;
  onChangeSubPage: (next: SettingsSubPage) => void;
  onBackToWorkspace: () => void;
  onBackFromSubPage?: () => void;
  subPageBackLabel?: string;
  sheets: TearSheet[];
  currentSheet?: TearSheet;
  onJumpToSheet: (sheetId: string) => void;
  persona?: StationeryPersona;
  onSavePersona?: (next: StationeryPersona) => void;
  aiConfig: AIConfig;
  customWords: string[];
  reminderSettings: ReminderSettings;
  lastAudit: PrivacyAuditSnapshot | null;
  updateProgress?: ApkUpdateProgressPayload | null;
  onStartBackgroundUpdate?: (release: VersionReleaseNote) => void;
  onSaveReminder: (next: ReminderSettings) => void;
  onSaveAIConfig: (next: AIConfig) => void;
  onSaveCustomWords: (nextWords: string[]) => void;
  onImportBackupSheets: (imported: TearSheet[]) => void;
  onClearAllSheets: () => void;
  onOpenShareLink?: (rawLink: string) => { ok: boolean; error?: string };
}

export function SettingsWorkspace({
  subPage,
  onChangeSubPage,
  onBackToWorkspace,
  onBackFromSubPage,
  subPageBackLabel,
  sheets,
  currentSheet,
  onJumpToSheet,
  persona: personaProp,
  onSavePersona,
  aiConfig,
  customWords,
  reminderSettings,
  lastAudit,
  updateProgress,
  onStartBackgroundUpdate,
  onSaveReminder,
  onSaveAIConfig,
  onSaveCustomWords,
  onImportBackupSheets,
  onClearAllSheets,
  onOpenShareLink,
}: SettingsWorkspaceProps) {
  const appearanceHeadingId = useId();
  const deskCustomColorId = useId();
  const profileHeadingId = useId();
  const nicknameInputId = useId();
  const serverHeadingId = useId();
  const reminderHeadingId = useId();
  const aiHeadingId = useId();
  const lexiconHeadingId = useId();
  const serverUrlInputId = useId();
  const pasteLinkInputId = useId();
  const leadInputId = useId();
  const baseUrlInputId = useId();
  const modelInputId = useId();
  const apiKeyInputId = useId();
  const wordsInputId = useId();

  const [appearanceDraft, setAppearanceDraft] = useState<WorkspaceAppearance>(() =>
    loadWorkspaceAppearance(),
  );
  const [busyDeskBg, setBusyDeskBg] = useState(false);
  const [deskBgFeedback, setDeskBgFeedback] = useState<string | null>(null);
  const deskBgFileInputRef = useRef<HTMLInputElement | null>(null);

  const applyAndSaveAppearance = useCallback((next: WorkspaceAppearance, toast?: string) => {
    const saved = saveWorkspaceAppearance(next);
    setAppearanceDraft(saved);
    if (toast) {
      setDeskBgFeedback(toast);
    }
  }, []);

  const triggerPickDeskBgImage = async () => {
    setDeskBgFeedback(null);
    if (Capacitor.isNativePlatform()) {
      setBusyDeskBg(true);
      try {
        const picked = await pickNativeImageForApp({ maxEdge: 1440, preserveAlpha: false });
        if (picked?.cancelled) return;
        if (picked?.picked && picked.dataUrl) {
          const clean = await sanitizeImageToWebP(picked.dataUrl, 1440, 0.8);
          applyAndSaveAppearance(
            { ...appearanceDraft, bgImageDataUrl: clean.dataUrl },
            '已更新自定义背景图片',
          );
          return;
        }
        if (picked?.error) {
          setDeskBgFeedback(picked.error);
          return;
        }
      } catch (err) {
        setDeskBgFeedback(err instanceof Error ? err.message : '读取背景图片失败');
      } finally {
        setBusyDeskBg(false);
      }
    }
    deskBgFileInputRef.current?.click();
  };

  const handleDeskBgFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDeskBgFeedback(null);
    setBusyDeskBg(true);
    try {
      const clean = await sanitizeImageToWebP(file, 1440, 0.8);
      applyAndSaveAppearance(
        { ...appearanceDraft, bgImageDataUrl: clean.dataUrl },
        '已更新自定义背景图片',
      );
    } catch (err) {
      setDeskBgFeedback(err instanceof Error ? err.message : '无法解析该图片，请换一张试试');
    } finally {
      setBusyDeskBg(false);
    }
  };

  const resolvedPersona = useMemo(() => personaProp ?? getOrCreatePersona(), [personaProp]);
  const [nickDraft, setNickDraft] = useState<string>(resolvedPersona.nickname);
  const [inkDraft, setInkDraft] = useState<string>(resolvedPersona.inkColor);
  const [remDraft, setRemDraft] = useState<ReminderSettings>(reminderSettings);
  const [aiDraft, setAiDraft] = useState<AIConfig>(aiConfig);
  const [showApiKey, setShowApiKey] = useState(false);
  const [wordsText, setWordsText] = useState(() => customWords.join('，'));
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<string | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  const [serverDraft, setServerDraft] = useState<string>(() => getConfiguredServerOrigin());
  const [probingServer, setProbingServer] = useState(false);
  const [serverProbeFeedback, setServerProbeFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [pasteShareText, setPasteShareText] = useState('');
  const [pasteLinkError, setPasteLinkError] = useState<string | null>(null);

  const ossSectionId = useId();
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateState, setUpdateState] = useState<{
    status: 'idle' | 'up_to_date' | 'update_available' | 'error';
    message: string;
    checkedAt?: string;
    latestNote: VersionReleaseNote | null;
  }>(() => {
    const cached = loadCachedRepoRelease();
    return {
      status: 'idle',
      message: '点击「检查版本更新」获取最新发行版本与更新说明',
      latestNote: cached,
    };
  });

  useEffect(() => {
    setRemDraft(reminderSettings);
  }, [reminderSettings]);

  useEffect(() => {
    setAiDraft(aiConfig);
  }, [aiConfig]);

  useEffect(() => {
    setWordsText(customWords.join('，'));
  }, [customWords]);

  useEffect(() => {
    setServerDraft(getConfiguredServerOrigin());
  }, [subPage]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [subPage]);

  useEffect(() => {
    if (!confirmClearAll) return;
    return registerBackHandler(35, () => {
      setConfirmClearAll(false);
      return true;
    });
  }, [confirmClearAll]);

  useEffect(() => {
    if (!backupFeedback) return;
    const timer = setTimeout(() => setBackupFeedback(null), 3500);
    return () => clearTimeout(timer);
  }, [backupFeedback]);

  useEffect(() => {
    if (!serverProbeFeedback) return;
    const timer = setTimeout(() => setServerProbeFeedback(null), 4000);
    return () => clearTimeout(timer);
  }, [serverProbeFeedback]);

  useEffect(() => {
    if (!pasteLinkError) return;
    const timer = setTimeout(() => setPasteLinkError(null), 4500);
    return () => clearTimeout(timer);
  }, [pasteLinkError]);

  const upcomingDeadlines = useMemo(() => {
    const items: Array<{
      key: string;
      sheetId: string;
      label: string;
      dueAt: number;
      scope: '整页' | '待办';
    }> = [];
    for (const s of sheets) {
      if (s.dueAt) {
        items.push({
          key: `s:${s.id}`,
          sheetId: s.id,
          label: s.title,
          dueAt: s.dueAt,
          scope: '整页',
        });
      }
      for (const b of s.blocks) {
        if (b.dueAt && !b.checked) {
          const txt =
            (b.spans ?? [])
              .map((sp) => (sp.kind === 'redacted' || sp.masked ? '▪▪▪' : sp.text ?? ''))
              .join('')
              .trim() || s.title;
          items.push({
            key: `b:${s.id}:${b.id}`,
            sheetId: s.id,
            label: `${s.title} · ${txt}`,
            dueAt: b.dueAt,
            scope: '待办',
          });
        }
      }
    }
    return items.sort((a, b) => a.dueAt - b.dueAt);
  }, [sheets]);

  const strippedSheetObj = useMemo(
    () => (currentSheet ? stripSheetForShare(currentSheet) : null),
    [currentSheet],
  );

  const handleServerSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setProbingServer(true);
    setServerProbeFeedback(null);
    try {
      const result = await probeRelayServerHealth(serverDraft);
      if (result.normalizedOrigin) {
        saveConfiguredServerOrigin(result.normalizedOrigin);
        setServerDraft(result.normalizedOrigin);
      }
      setServerProbeFeedback({
        ok: result.ok,
        text: result.ok
          ? `已保存并连接成功：${result.normalizedOrigin}`
          : `${result.message}（地址已暂存，请确认服务器已启动）`,
      });
    } finally {
      setProbingServer(false);
    }
  };

  const handleOpenPastedLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onOpenShareLink) return;
    const res = onOpenShareLink(pasteShareText);
    if (!res.ok) {
      setPasteLinkError(res.error || '无法识别该分享链接');
    } else {
      setPasteLinkError(null);
      setPasteShareText('');
    }
  };

  const handleReminderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveReminder({
      enabled: remDraft.enabled,
      leadMinutes: Math.max(0, Math.min(1440, Math.round(remDraft.leadMinutes || 0))),
    });
  };

  const handleAISubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveAIConfig(aiDraft);
  };

  const handleWordsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Array.from(
      new Set(
        wordsText
          .split(/[,，\r\n;；]+/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 2),
      ),
    );
    onSaveCustomWords(parsed);
  };

  const handleExportBackupJson = () => {
    const blob = new Blob([JSON.stringify(sheets, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `落纸活页本备份_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const aiModeLabel =
    aiConfig.mode === 'hybrid'
      ? 'AI + 本地协同'
      : aiConfig.mode === 'client_direct'
        ? '仅 AI 整理'
        : '仅本地整理';

  const currentServerHost = (() => {
    try {
      return new URL(serverDraft).host;
    } catch {
      return serverDraft || '默认地址';
    }
  })();

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        setBackupFeedback('备份文件格式不正确，请选择有效的 JSON 备份文件');
        return;
      }
      const valid = parsed.filter(
        (item): item is TearSheet =>
          Boolean(item && typeof item === 'object' && 'id' in item && 'blocks' in item),
      );
      if (valid.length === 0) {
        setBackupFeedback('该备份文件中未包含有效的便签数据');
        return;
      }
      onImportBackupSheets(valid);
      setBackupFeedback(`已成功导入 ${valid.length} 张便签`);
    } catch {
      setBackupFeedback('读取备份文件失败，请确认文件未损坏');
    }
  };

  const handleCheckUpdate = useCallback(async () => {
    setCheckingUpdate(true);
    try {
      const res = await checkRepositoryReleaseUpdate();
      if (!res.latestRelease) {
        setUpdateState((prev) => ({
          status: 'up_to_date',
          checkedAt: res.checkedAt,
          message: `当前已是最新版本 v${APP_VERSION}`,
          latestNote: prev.latestNote,
        }));
        return;
      }
      if (res.hasUpdate) {
        setUpdateState({
          status: 'update_available',
          checkedAt: res.checkedAt,
          message: `发现新版本 ${res.latestRelease.version}，支持后台下载并安装`,
          latestNote: res.latestRelease,
        });
      } else {
        setUpdateState({
          status: 'up_to_date',
          checkedAt: res.checkedAt,
          message: `当前已是最新版本 v${APP_VERSION}`,
          latestNote: res.latestRelease,
        });
      }
    } catch {
      setUpdateState((prev) => ({
        status: 'error',
        checkedAt: new Date().toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        message: '暂时无法连接仓库获取更新说明，请检查网络后重试',
        latestNote: prev.latestNote,
      }));
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  useEffect(() => {
    if (subPage === 'about') {
      void handleCheckUpdate();
    }
  }, [subPage, handleCheckUpdate]);

  const hubEntries: ReadonlyArray<{
    id: Exclude<SettingsSubPage, 'hub'>;
    title: string;
    desc: string;
    badge: string;
    icon:
      | 'palette'
      | 'pencil'
      | 'link'
      | 'bell'
      | 'bot'
      | 'lock'
      | 'shield-check'
      | 'archive'
      | 'info';
    stock: 'paper' | 'pad' | 'kraft' | 'graph' | 'slip';
    tilt: number;
  }> = [
    {
      id: 'appearance',
      title: '外观与背景',
      desc: '自由切换桌面背景颜色或添加自定义背景图片，打造顺眼的个人书写空间',
      badge: appearanceDraft.bgImageDataUrl
        ? '自定义背景图'
        : WORKSPACE_BG_PRESETS.find(
            (p) => p.color.toLowerCase() === appearanceDraft.bgColor.toLowerCase(),
          )?.name ?? appearanceDraft.bgColor,
      icon: 'palette',
      stock: 'pad',
      tilt: -0.22,
    },
    {
      id: 'profile',
      title: '个人署名与墨水',
      desc: '设置你的用户名与专属墨水颜色，在勾选待办、盖章与在线协作时展示你的笔迹署名',
      badge: resolvedPersona.nickname,
      icon: 'pencil',
      stock: 'slip',
      tilt: 0.26,
    },
    {
      id: 'server',
      title: '在线分享服务',
      desc: '填写自建分享服务器地址并测试连接，或直接粘贴好友发来的分享链接打开',
      badge: currentServerHost,
      icon: 'link',
      stock: 'paper',
      tilt: -0.35,
    },
    {
      id: 'reminder',
      title: '到期闹铃提醒',
      desc: '设置提前多少分钟响铃提醒（响铃将持续循环，直到手动按停或满 1 分钟自动停下）',
      badge: reminderSettings.enabled
        ? `提前 ${reminderSettings.leadMinutes} 分钟`
        : '已关闭',
      icon: 'bell',
      stock: 'slip',
      tilt: 0.36,
    },
    {
      id: 'ai',
      title: '智能整理方式',
      desc: '支持「AI + 本地协同」「仅本地整理」与「仅 AI 整理」三种模式自由切换',
      badge: aiModeLabel,
      icon: 'bot',
      stock: 'pad',
      tilt: -0.32,
    },
    {
      id: 'lexicon',
      title: '隐私保护词',
      desc: '添加不想对外泄露的姓名、房号或暗号，整理便签时自动贴上黑胶带遮住',
      badge: `${customWords.length} 个词条`,
      icon: 'lock',
      stock: 'kraft',
      tilt: 0.34,
    },
    {
      id: 'inspector',
      title: '分享隐私预览',
      desc: '直观查看当前便签对外分享时的真实内容，确认遮住的隐私不会被发出去',
      badge: '随时可查',
      icon: 'shield-check',
      stock: 'graph',
      tilt: -0.28,
    },
    {
      id: 'data',
      title: '本地备份与恢复',
      desc: '将本机便签导出为备份文件，或从备份文件导入恢复',
      badge: `共 ${sheets.length} 张便签`,
      icon: 'archive',
      stock: 'slip',
      tilt: 0.28,
    },
    {
      id: 'about',
      title: '关于',
      desc: '查看落纸图标、当前版本与更新说明、开源许可及致谢信息',
      badge: `v${APP_VERSION}`,
      icon: 'info',
      stock: 'paper',
      tilt: -0.24,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <input
        ref={deskBgFileInputRef}
        type="file"
        accept="image/*"
        onChange={handleDeskBgFileChange}
        className="hidden"
      />

      <Paper
        as="nav"
        aria-label="设置页导航"
        stock="paper"
        rules="none"
        edge={{ bottom: 'torn' }}
        shadow="slip"
        tilt={false}
        seed={`settings-breadcrumb:${subPage}`}
        className="flex items-center justify-between gap-2 px-4 pt-2.5 pb-3"
      >
        {subPage === 'hub' ? (
          <>
            <h1 className="flex items-center gap-2 font-script text-[1.45rem] leading-none font-bold text-ink">
              <Icon name="settings" size={19} className="text-ink" />
              设置
            </h1>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              seed="settings-exit-btn"
              onClick={onBackToWorkspace}
              className="hidden min-h-9 px-2.5 text-sm lg:inline-flex"
            >
              <Icon name="arrow-left" size={15} />
              返回便签
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              seed="settings-back-hub-btn"
              onClick={() => (onBackFromSubPage ? onBackFromSubPage() : onChangeSubPage('hub'))}
              className="min-h-9 px-2.5 text-sm"
            >
              <Icon name="arrow-left" size={15} />
              {subPageBackLabel ?? '返回设置'}
            </Button>

            <span className="font-script text-lg font-bold text-ink">
              {hubEntries.find((e) => e.id === subPage)?.title ?? '设置详情'}
            </span>

            <Button
              type="button"
              variant="outline"
              size="xs"
              seed="settings-quick-desk"
              onClick={onBackToWorkspace}
              className="hidden lg:inline-flex"
            >
              返回便签
            </Button>
          </>
        )}
      </Paper>

      {subPage === 'hub' && (
        <ul
          aria-label="设置功能入口列表"
          className="grid grid-cols-1 gap-3 px-0.5 pt-0.5"
        >
          {hubEntries.map((item) => (
            <li key={item.id}>
              <Paper
                stock={item.stock}
                rules="none"
                edge={{ bottom: 'torn' }}
                shadow="paper"
                tilt={item.tilt}
                seed={`settings-entry-card:${item.id}`}
                className="relative transition-transform duration-200 ease-settle hover:-translate-y-0.5"
              >
                <button
                  type="button"
                  onClick={() => onChangeSubPage(item.id)}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 pt-3.5 pb-4 text-left sm:px-5"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xs bg-paper-shade/85 text-ink">
                      <Icon name={item.icon} size={19} seed={`hub-ic:${item.id}`} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-script text-[1.25rem] leading-snug font-bold text-ink">
                          {item.title}
                        </span>
                        <Badge variant="secondary" size="sm" seed={`hub-bg:${item.id}`}>
                          {item.badge}
                        </Badge>
                      </div>
                      <p className="mt-0.5 font-hand text-xs leading-5 text-ink-soft sm:text-sm">
                        {item.desc}
                      </p>
                    </div>
                  </div>

                  <span className="shrink-0 text-ink-soft">
                    <Icon name="chevron-right" size={18} seed={`hub-arr:${item.id}`} />
                  </span>
                </button>
              </Paper>
            </li>
          ))}
        </ul>
      )}

      {subPage === 'appearance' && (
        <Paper
          as="section"
          stock="paper"
          rules="pad"
          edge={{ bottom: 'torn' }}
          tape="top"
          curl
          shadow="paper"
          tilt={-0.12}
          seed="sheet-settings-appearance"
          className="space-y-5 px-5 pt-7 pb-8 sm:px-8"
        >
          <header>
            <h1
              id={appearanceHeadingId}
              tabIndex={-1}
              className="flex items-center gap-2 font-script text-[1.75rem] leading-8 font-bold text-ink"
            >
              <Icon name="palette" size={21} className="text-marker" />
              外观与背景
            </h1>
            <p className="mt-1 font-hand text-sm text-ink-soft">
              自由更换全局书桌背景颜色或上传你喜欢的背景图片（如需为单张便签设置专属纸面背景，可在写便签页顶栏点击「纸面背景」）。
            </p>
          </header>

          {deskBgFeedback && (
            <Paper
              stock="sticky-green"
              rules="none"
              shadow="slip"
              tilt={false}
              role="status"
              className="px-3.5 py-2 font-hand text-xs font-bold text-ink"
            >
              {deskBgFeedback}
            </Paper>
          )}

          <fieldset className="space-y-2.5">
            <legend className="font-hand text-sm font-bold text-ink">
              桌面背景颜色：
            </legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {WORKSPACE_BG_PRESETS.map((preset) => {
                const active =
                  !appearanceDraft.bgImageDataUrl &&
                  appearanceDraft.bgColor.toLowerCase() === preset.color.toLowerCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      applyAndSaveAppearance(
                        { ...appearanceDraft, bgColor: preset.color },
                        `已切换为「${preset.name}」背景色`,
                      )
                    }
                    className={`flex cursor-pointer items-center gap-2.5 rounded-xs border px-3 py-2 text-left font-hand transition-transform active:scale-95 ${
                      active
                        ? 'border-ink bg-hi/65 font-bold text-ink'
                        : 'border-line-soft bg-slip text-ink-soft hover:text-ink'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: preset.color }}
                      className="size-6 shrink-0 rounded-full border border-ink/25 shadow-2xs"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold text-ink">
                        {preset.name}
                      </span>
                      <span className="block truncate text-[11px] text-ink-muted">
                        {preset.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <label
                htmlFor={deskCustomColorId}
                className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-xs border border-pencil-mark bg-slip px-3 py-1.5 font-hand text-sm text-ink"
              >
                <input
                  id={deskCustomColorId}
                  type="color"
                  value={appearanceDraft.bgColor}
                  onChange={(e) =>
                    applyAndSaveAppearance({ ...appearanceDraft, bgColor: e.target.value })
                  }
                  className="size-5 cursor-pointer border-0 bg-transparent p-0"
                />
                <span>自选任意背景色（{appearanceDraft.bgColor.toUpperCase()}）</span>
              </label>

              {(appearanceDraft.bgColor.toLowerCase() !== DEFAULT_WORKSPACE_BG_COLOR ||
                Boolean(appearanceDraft.bgImageDataUrl)) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  seed="reset-desk-appearance"
                  onClick={() =>
                    applyAndSaveAppearance(
                      getDefaultWorkspaceAppearance(),
                      '已恢复默认青瓷亚麻背景',
                    )
                  }
                  className="text-red"
                >
                  恢复默认背景
                </Button>
              )}
            </div>
          </fieldset>

          <div className="space-y-3 border-t border-dashed border-line-soft pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-hand text-sm font-bold text-ink">自定义背景图片</h2>
                <p className="font-hand text-xs text-ink-muted">
                  支持从相册选取任意照片或壁纸作为应用背景（仅保存在本机，自动剥离定位信息）
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busyDeskBg}
                  seed="pick-desk-bg-img"
                  onClick={() => void triggerPickDeskBgImage()}
                >
                  <Icon name="image" size={15} />
                  {busyDeskBg
                    ? '处理中…'
                    : appearanceDraft.bgImageDataUrl
                      ? '更换背景图片'
                      : '添加背景图片'}
                </Button>

                {appearanceDraft.bgImageDataUrl && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    seed="remove-desk-bg-img"
                    onClick={() =>
                      applyAndSaveAppearance(
                        { ...appearanceDraft, bgImageDataUrl: undefined },
                        '已移除背景图片',
                      )
                    }
                    className="text-red"
                  >
                    移除图片
                  </Button>
                )}
              </div>
            </div>

            {appearanceDraft.bgImageDataUrl && (
              <Paper
                stock="slip"
                rules="none"
                shadow="slip"
                tilt={false}
                seed="desk-bg-img-controls"
                className="space-y-3 p-3.5 font-hand text-xs"
              >
                <div className="relative h-28 w-full overflow-hidden rounded-xs border border-line-soft">
                  <img
                    src={appearanceDraft.bgImageDataUrl}
                    alt="当前自定义背景预览"
                    style={{ filter: `blur(${appearanceDraft.bgBlurPx}px)` }}
                    className="h-full w-full scale-105 object-cover"
                  />
                  <div
                    style={{
                      backgroundColor: appearanceDraft.bgColor,
                      opacity: appearanceDraft.bgVeilOpacity,
                    }}
                    className="pointer-events-none absolute inset-0"
                  />
                  <span className="absolute bottom-2 left-2 rounded-xs bg-paper/90 px-2 py-0.5 font-bold text-ink shadow-2xs">
                    桌面效果预览
                  </span>
                </div>

                <label className="flex items-center gap-3 text-ink-soft">
                  <span className="w-24 shrink-0 font-bold text-ink">遮罩柔和度：</span>
                  <input
                    type="range"
                    min={0}
                    max={0.75}
                    step={0.05}
                    value={appearanceDraft.bgVeilOpacity}
                    onChange={(e) =>
                      applyAndSaveAppearance({
                        ...appearanceDraft,
                        bgVeilOpacity: Number(e.target.value),
                      })
                    }
                    className="flex-1 cursor-pointer accent-marker"
                  />
                  <span className="w-10 text-right">
                    {Math.round(appearanceDraft.bgVeilOpacity * 100)}%
                  </span>
                </label>

                <label className="flex items-center gap-3 text-ink-soft">
                  <span className="w-24 shrink-0 font-bold text-ink">背景模糊度：</span>
                  <input
                    type="range"
                    min={0}
                    max={12}
                    step={1}
                    value={appearanceDraft.bgBlurPx}
                    onChange={(e) =>
                      applyAndSaveAppearance({
                        ...appearanceDraft,
                        bgBlurPx: Number(e.target.value),
                      })
                    }
                    className="flex-1 cursor-pointer accent-marker"
                  />
                  <span className="w-10 text-right">{appearanceDraft.bgBlurPx}px</span>
                </label>
              </Paper>
            )}
          </div>
        </Paper>
      )}

      {subPage === 'profile' && (
        <Paper
          as="section"
          stock="paper"
          rules="pad"
          edge={{ bottom: 'torn' }}
          tape="top"
          curl
          shadow="paper"
          tilt={0.14}
          seed="sheet-settings-profile"
          className="space-y-5 px-5 pt-7 pb-8 sm:px-8"
        >
          <form
            aria-labelledby={profileHeadingId}
            onSubmit={(e) => {
              e.preventDefault();
              const cleaned = nickDraft.trim().slice(0, 16) || resolvedPersona.nickname;
              setNickDraft(cleaned);
              onSavePersona?.({
                ...resolvedPersona,
                nickname: cleaned,
                inkColor: inkDraft || '#23408f',
              });
            }}
            className="space-y-5"
          >
            <header>
              <h1
                id={profileHeadingId}
                tabIndex={-1}
                className="flex items-center gap-2 font-script text-[1.75rem] leading-8 font-bold text-ink"
              >
                <Icon name="pencil" size={21} className="text-ink-you" />
                个人署名与墨水
              </h1>
              <p className="mt-1 font-hand text-sm text-ink-soft">
                设置你的用户名与专属墨水颜色。在勾选待办、盖互动印章或参与好友分享的协作单时，都会展示你的署名。
              </p>
            </header>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={nicknameInputId} className="font-hand text-sm font-bold text-ink">
                  用户名（1 – 16 个字）：
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  seed="random-pen-nick"
                  onClick={() => {
                    const sw =
                      STAMP_COLOR_SWATCHES[
                        Math.floor(Math.random() * STAMP_COLOR_SWATCHES.length)
                      ];
                    const anim =
                      RANDOM_PEN_SUFFIXES[
                        Math.floor(Math.random() * RANDOM_PEN_SUFFIXES.length)
                      ];
                    setNickDraft(`${sw.name}·${anim}`);
                    setInkDraft(sw.color);
                  }}
                >
                  随机换个笔名
                </Button>
              </div>
              <Input
                id={nicknameInputId}
                name="personaNickname"
                type="text"
                maxLength={16}
                seed="persona-nick-input"
                value={nickDraft}
                onChange={(e) => setNickDraft(e.target.value)}
                placeholder="输入你的名字或昵称…"
                className="font-hand text-base font-bold"
              />
            </div>

            <fieldset className="space-y-2.5">
              <legend className="font-hand text-sm font-bold text-ink">
                专属笔迹墨水色：
              </legend>
              <div className="flex flex-wrap items-center gap-2.5">
                {STAMP_COLOR_SWATCHES.map((sw) => {
                  const active = inkDraft.toLowerCase() === sw.color.toLowerCase();
                  return (
                    <button
                      key={sw.color}
                      type="button"
                      onClick={() => setInkDraft(sw.color)}
                      aria-pressed={active}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xs border px-2.5 py-1 font-hand text-xs transition-transform active:scale-95 ${
                        active
                          ? 'border-ink bg-hi/70 font-bold text-ink'
                          : 'border-line-soft bg-slip text-ink-soft hover:text-ink'
                      }`}
                    >
                      <span
                        style={{ backgroundColor: sw.color }}
                        className="size-3.5 rounded-full border border-ink/20"
                      />
                      <span>{sw.name}</span>
                    </button>
                  );
                })}
                <label className="relative inline-flex cursor-pointer items-center gap-1 rounded-xs border border-line-soft bg-slip px-2.5 py-1 font-hand text-xs text-ink-soft hover:text-ink">
                  <Icon name="palette" size={13} />
                  <span>自选颜色</span>
                  <input
                    type="color"
                    aria-label="自定义墨水颜色"
                    value={inkDraft}
                    onChange={(e) => setInkDraft(e.target.value)}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                </label>
              </div>
            </fieldset>

            <Paper
              stock="slip"
              rules="none"
              shadow="slip"
              tilt={false}
              seed="persona-live-preview"
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 font-hand text-sm"
            >
              <span className="text-xs text-ink-muted">署名预览：</span>
              <span style={{ color: inkDraft }} className="font-bold">
                ✓ {nickDraft.trim() || resolvedPersona.nickname} 已勾
              </span>
            </Paper>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="submit" variant="default" size="default" seed="save-persona-btn">
                <Icon name="save" size={15} />
                保存用户名
              </Button>
            </div>
          </form>
        </Paper>
      )}

      {subPage === 'server' && (
        <div className="space-y-4">
          <Paper
            as="section"
            stock="paper"
            rules="pad"
            edge={{ bottom: 'torn' }}
            tape="top"
            shadow="paper"
            tilt={-0.14}
            seed="sheet-settings-server"
            className="space-y-5 px-5 pt-7 pb-8 sm:px-8"
          >
            <header>
              <h1
                id={serverHeadingId}
                tabIndex={-1}
                className="flex items-center gap-2 font-script text-[1.75rem] leading-8 font-bold text-ink"
              >
                <Icon name="link" size={22} className="text-ink-you" />
                在线分享服务
              </h1>
              <p className="mt-1 font-hand text-sm text-ink-soft">
                如果你部署了自己的落纸分享服务端，填写域名或地址即可在手机端直接生成在线分享链接、同步桌面小组件。
              </p>
            </header>

            <form
              onSubmit={handleServerSaveAndTest}
              aria-labelledby={serverHeadingId}
              className="space-y-3"
            >
              <div className="space-y-1.5">
                <Label htmlFor={serverUrlInputId} className="block font-hand text-sm font-bold text-ink">
                  分享服务器地址（URL）：
                </Label>
                <Input
                  id={serverUrlInputId}
                  name="relayServerUrl"
                  type="url"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  seed="settings-server-url"
                  value={serverDraft}
                  onChange={(e) => {
                    setServerDraft(e.target.value);
                    if (serverProbeFeedback) setServerProbeFeedback(null);
                  }}
                  placeholder="例如：https://note.example.com 或 http://192.168.1.10:8787"
                  className="font-mono text-sm"
                />
                <p className="font-hand text-xs text-ink-muted">
                  直接输入域名会自动补全 https://；局域网调试填写内网地址与端口即可。
                </p>
              </div>

              {serverProbeFeedback && (
                <Paper
                  stock={serverProbeFeedback.ok ? 'sticky-green' : 'sticky-pink'}
                  rules="none"
                  shadow="slip"
                  tilt={false}
                  role="status"
                  className={`px-3.5 py-2 font-hand text-xs font-bold ${
                    serverProbeFeedback.ok ? 'text-ink' : 'text-red'
                  }`}
                >
                  {serverProbeFeedback.text}
                </Paper>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  seed="reset-server-origin"
                  onClick={() => {
                    saveConfiguredServerOrigin('');
                    const def = getConfiguredServerOrigin();
                    setServerDraft(def);
                    setServerProbeFeedback({
                      ok: true,
                      text: `已恢复默认服务器地址：${def}`,
                    });
                  }}
                >
                  恢复默认
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  size="default"
                  disabled={probingServer}
                  seed="test-save-server-btn"
                >
                  <Icon name="wifi" size={15} />
                  {probingServer ? '正在检测连接…' : '测试连接并保存'}
                </Button>
              </div>
            </form>
          </Paper>

          {onOpenShareLink && (
            <IndexCard
              hole={false}
              flag="sky"
              stack={1}
              tilt={0.16}
              seed="open-share-link-card"
              className="min-h-0 max-w-none space-y-3 px-5 pt-4 pb-5 text-sm leading-6"
            >
              <IndexCardHeader className="h-auto pb-0.5">
                <IndexCardTitle className="flex items-center gap-2 text-[1.45rem]">
                  <Icon name="arrow-up-right" size={18} className="text-ink-you" />
                  打开好友发来的分享链接
                </IndexCardTitle>
              </IndexCardHeader>
              <IndexCardContent>
                <form onSubmit={handleOpenPastedLink} className="space-y-2.5">
                  <Label htmlFor={pasteLinkInputId} className="block font-hand text-xs text-ink-soft">
                    粘贴完整分享链接（客户端会自动识别并记住该链接所属的服务器地址）：
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id={pasteLinkInputId}
                      name="pastedShareUrl"
                      type="text"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      seed="paste-share-url-in"
                      value={pasteShareText}
                      onChange={(e) => {
                        setPasteShareText(e.target.value);
                        if (pasteLinkError) setPasteLinkError(null);
                      }}
                      placeholder="https://note.example.com/s/xxxxxx"
                      className="min-w-[13rem] flex-1 font-mono text-xs"
                    />
                    <Button
                      type="submit"
                      variant="secondary"
                      size="default"
                      disabled={!pasteShareText.trim()}
                      seed="open-pasted-share-btn"
                    >
                      立即打开
                    </Button>
                  </div>
                  {pasteLinkError && (
                    <p role="alert" className="font-hand text-xs font-bold text-red">
                      {pasteLinkError}
                    </p>
                  )}
                </form>
              </IndexCardContent>
            </IndexCard>
          )}
        </div>
      )}

      {subPage === 'reminder' && (
        <Paper
          as="section"
          stock="paper"
          rules="pad"
          edge={{ bottom: 'torn' }}
          tape="top"
          curl
          shadow="paper"
          tilt={0.16}
          seed="sheet-settings-reminder"
          className="relative px-5 pt-7 pb-8 sm:px-8"
        >
          <form onSubmit={handleReminderSubmit} aria-labelledby={reminderHeadingId} className="space-y-5">
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h1
                  id={reminderHeadingId}
                  tabIndex={-1}
                  className="flex items-center gap-2 font-script text-[1.75rem] leading-8 font-bold text-ink"
                >
                  <Icon name="bell" size={22} className="text-marker" />
                  到期闹铃提醒
                </h1>
                <p className="mt-1 font-hand text-sm text-ink-soft">
                  到达提醒时间后闹铃会一直循环播放，直到你点击「停止响铃」或响满 1 分钟自动超时停下。
                </p>
              </div>
              <Badge variant="secondary" seed="rem-status-badge">
                {remDraft.enabled ? `提前 ${remDraft.leadMinutes} 分钟` : '已关闭'}
              </Badge>
            </header>

            <fieldset className="space-y-4">
              <legend className="font-hand text-sm font-bold text-ink">
                一、闹铃开关与提前时间
              </legend>

              <div className="flex flex-wrap items-center justify-between gap-3 py-1">
                <div className="flex items-center gap-3">
                  <Switch
                    id="reminder-enable-switch"
                    seed="rem-switch"
                    checked={remDraft.enabled}
                    onCheckedChange={(checked) =>
                      setRemDraft((prev) => ({ ...prev, enabled: checked }))
                    }
                  />
                  <Label htmlFor="reminder-enable-switch" className="cursor-pointer text-base font-bold text-ink">
                    开启截止时间循环闹铃与通知提醒
                  </Label>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  seed="preview-bell-chime"
                  onClick={() => {
                    void (async () => {
                      await ensureAndroidNotificationPermission();
                      if (Capacitor.isNativePlatform()) {
                        await startAndroidAlarmNotification({
                          alarmKey: 'preview-test',
                          sheetId: currentSheet?.id ?? '',
                          title: '落纸 · 到期闹铃试听中',
                          body: `示例提醒：「${currentSheet?.title?.trim() || '待办便签'}」即将截止（可在通知栏直接点停止响铃）`,
                          timeoutMs: 8000,
                        });
                      } else {
                        playDeskBellChime();
                      }
                    })();
                  }}
                >
                  <Icon name="volume-2" size={15} />
                  试听铃声
                </Button>
              </div>

              <div className="space-y-2">
                <Label htmlFor={leadInputId} className="block text-sm font-bold text-ink">
                  在截止前多少分钟开始响铃（0 – 1440 分钟）：
                </Label>
                <div className="flex flex-wrap items-center gap-2.5">
                  <Input
                    id={leadInputId}
                    name="leadMinutes"
                    type="text"
                    inputMode="numeric"
                    enterKeyHint="done"
                    disabled={!remDraft.enabled}
                    seed="rem-lead-input"
                    value={String(remDraft.leadMinutes)}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^\d]/g, '');
                      setRemDraft((prev) => ({
                        ...prev,
                        leadMinutes: Math.max(0, Math.min(1440, Number(digits) || 0)),
                      }));
                    }}
                    className="ll-num w-24 text-center font-bold"
                  />
                  <span className="font-hand text-sm text-ink-soft">分钟前开始响铃</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="font-hand text-xs text-ink-muted">快捷选择：</span>
                  {LEAD_MINUTE_PRESETS.map((m) => (
                    <Button
                      key={m}
                      type="button"
                      size="xs"
                      disabled={!remDraft.enabled}
                      variant={remDraft.leadMinutes === m ? 'secondary' : 'outline'}
                      seed={`lead-p-${m}`}
                      onClick={() => setRemDraft((prev) => ({ ...prev, leadMinutes: m }))}
                      className="ll-num"
                    >
                      {m} 分钟
                    </Button>
                  ))}
                </div>
              </div>
            </fieldset>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="submit" variant="default" size="default" seed="save-reminder-sheet">
                <Icon name="save" size={15} />
                保存闹铃设置
              </Button>
            </div>
          </form>

          <div className="mt-6 border-t border-dashed border-pencil-mark pt-4">
            <h2 className="flex items-center gap-1.5 font-hand text-sm font-bold text-ink">
              <Icon name="calendar-check" size={16} className="text-green" />
              二、近期截止日程（共 {upcomingDeadlines.length} 项）
            </h2>

            {upcomingDeadlines.length === 0 ? (
              <p className="mt-2 font-hand text-sm text-ink-muted">
                当前还没有设置截止时间的便签或待办。打开任意便签点击顶部时间按钮即可添加。
              </p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {upcomingDeadlines.map((item) => {
                  const badge = formatDeadlineBadge(item.dueAt);
                  return (
                    <li
                      key={item.key}
                      className="flex flex-wrap items-center justify-between gap-2 py-1 font-hand text-sm"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Badge variant="outline" size="sm" seed={`sc:${item.key}`}>
                          {item.scope}
                        </Badge>
                        <span className="truncate font-bold text-ink">{item.label}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`ll-num text-xs font-bold ${
                            badge.overdue
                              ? 'text-red'
                              : badge.urgent
                                ? 'text-orange-text'
                                : 'text-ink-soft'
                          }`}
                        >
                          {badge.text}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          seed={`jmp:${item.key}`}
                          onClick={() => onJumpToSheet(item.sheetId)}
                        >
                          查看此页
                          <Icon name="arrow-right" size={12} />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Paper>
      )}

      {subPage === 'ai' && (
        <Paper
          as="section"
          stock="pad"
          rules="pad"
          edge={{ top: 'torn', bottom: 'torn' }}
          fastener="clip"
          fastenerTone="sky"
          shadow="pad"
          tilt={-0.14}
          seed="sheet-settings-ai"
          className="relative px-6 pt-9 pb-9 sm:px-9"
        >
          <form onSubmit={handleAISubmit} aria-labelledby={aiHeadingId} className="space-y-5">
            <header>
              <h1
                id={aiHeadingId}
                tabIndex={-1}
                className="flex items-center gap-2 font-script text-[1.75rem] leading-8 font-bold text-ink"
              >
                <Icon name="bot" size={22} className="text-ink-you" />
                智能整理方式
              </h1>
              <p className="mt-1 font-hand text-sm text-ink-soft">
                选择粘贴杂乱文字时的整理方式；无论哪种方式，手机号、地址等敏感信息都会先在设备本地遮住。
              </p>
            </header>

            <fieldset className="space-y-3">
              <legend className="font-hand text-sm font-bold text-ink">
                整理模式：
              </legend>

              {[
                {
                  id: 'hybrid' as const,
                  title: 'AI + 本地协同（推荐）',
                  desc: '先在设备本地快速拆分清单与重点；若配置了 AI 接口则自动润色标题与排版，断网或未填接口时自动使用本地结果。',
                },
                {
                  id: 'local_only' as const,
                  title: '仅本地整理',
                  desc: '完全在手机或电脑本地完成分行、清单提取与重点标记，无需联网，也无需填写任何接口。',
                },
                {
                  id: 'client_direct' as const,
                  title: '仅 AI 整理',
                  desc: '使用你填写的 AI 服务直接进行智能归纳排版；若网络暂时不通会自动用本地整理兜底。',
                },
              ].map((opt) => {
                const selected = aiDraft.mode === opt.id;
                return (
                  <label key={opt.id} className="block cursor-pointer">
                    <Paper
                      stock={selected ? 'sticky-yellow' : 'slip'}
                      rules="none"
                      shadow="slip"
                      tilt={selected ? -0.2 : 0.1}
                      seed={`ai-opt:${opt.id}`}
                      className="flex items-start gap-3 px-4 py-3"
                    >
                      <input
                        type="radio"
                        name="ai_routing_mode"
                        value={opt.id}
                        checked={selected}
                        onChange={() => setAiDraft((prev) => ({ ...prev, mode: opt.id }))}
                        className="sr-only"
                      />
                      <span className="mt-0.5 shrink-0 text-ink">
                        <Icon name={selected ? 'circle-dot' : 'circle'} size={18} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-hand text-base font-bold text-ink">{opt.title}</div>
                        <div className="mt-0.5 font-hand text-xs leading-5 text-ink-soft">
                          {opt.desc}
                        </div>
                      </div>
                    </Paper>
                  </label>
                );
              })}
            </fieldset>

            {(aiDraft.mode === 'hybrid' || aiDraft.mode === 'client_direct') && (
              <IndexCard
                hole={false}
                flag="tangerine"
                stack={0}
                tilt={0.15}
                seed="ai-direct-credentials"
                className="min-h-0 max-w-none space-y-3.5 px-5 pt-4 pb-5 text-sm leading-6"
              >
                <div className="flex items-center gap-1.5 font-hand text-xs font-bold text-ink-you">
                  <Icon name="shield-check" size={16} />
                  <span>接口地址与密钥仅保存在你自己的设备中，不会上传到分享服务器</span>
                </div>

                <div className="space-y-1">
                  <Label htmlFor={baseUrlInputId} className="block text-sm font-bold text-ink">
                    AI 服务接口 URL（{aiDraft.mode === 'client_direct' ? '必填' : '选填，留空则自动使用本地整理'}）
                  </Label>
                  <Input
                    id={baseUrlInputId}
                    name="customBaseUrl"
                    type="url"
                    required={aiDraft.mode === 'client_direct'}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    seed="ai-baseurl-in"
                    value={aiDraft.customBaseUrl}
                    onChange={(e) =>
                      setAiDraft((prev) => ({ ...prev, customBaseUrl: e.target.value }))
                    }
                    placeholder="例如：https://api.deepseek.com/v1 或 http://192.168.1.8:11434/v1"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor={modelInputId} className="block text-sm font-bold text-ink">
                      模型名称
                    </Label>
                    <Input
                      id={modelInputId}
                      name="customModel"
                      type="text"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      seed="ai-model-in"
                      value={aiDraft.customModel}
                      onChange={(e) =>
                        setAiDraft((prev) => ({ ...prev, customModel: e.target.value }))
                      }
                      placeholder="deepseek-chat / qwen2.5:7b"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label htmlFor={apiKeyInputId} className="text-sm font-bold text-ink">
                        API Key（本地模型可留空）
                      </Label>
                      <button
                        type="button"
                        aria-pressed={showApiKey}
                        onClick={() => setShowApiKey((v) => !v)}
                        className="inline-flex cursor-pointer items-center gap-1 font-hand text-xs text-ink-you hover:underline"
                      >
                        <Icon name={showApiKey ? 'eye-off' : 'eye'} size={13} />
                        <span>{showApiKey ? '隐藏密钥' : '显示密钥'}</span>
                      </button>
                    </div>
                    <Input
                      id={apiKeyInputId}
                      name="customApiKey"
                      type={showApiKey ? 'text' : 'password'}
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      seed="ai-key-in"
                      value={aiDraft.customApiKey}
                      onChange={(e) =>
                        setAiDraft((prev) => ({ ...prev, customApiKey: e.target.value }))
                      }
                      placeholder="sk-..."
                    />
                  </div>
                </div>
              </IndexCard>
            )}

            <div className="flex justify-end pt-1">
              <Button type="submit" variant="default" size="default" seed="save-ai-sheet">
                <Icon name="save" size={15} />
                保存整理设置
              </Button>
            </div>
          </form>
        </Paper>
      )}

      {subPage === 'lexicon' && (
        <Paper
          as="section"
          stock="kraft"
          rules="ruled-hand"
          edge="deckle"
          tape="both"
          tapeKind="kraft"
          shadow="lift"
          tilt={0.14}
          seed="sheet-settings-lexicon"
          className="relative px-6 pt-8 pb-8 sm:px-9"
        >
          <form onSubmit={handleWordsSubmit} aria-labelledby={lexiconHeadingId} className="space-y-4">
            <header>
              <h1
                id={lexiconHeadingId}
                tabIndex={-1}
                className="flex items-center gap-2 font-script text-[1.75rem] leading-8 font-bold text-ink"
              >
                <Icon name="lock" size={22} className="text-red" />
                隐私保护词
              </h1>
              <p className="mt-1 font-hand text-sm text-ink-soft">
                除了自动识别手机号、身份证、邮箱、学号和取件码外，你还可以把不想对外公开的名字、寝室号或暗号加到这里，生成便签时会自动贴上黑胶带遮住。
              </p>
            </header>

            <div className="space-y-2">
              <Label htmlFor={wordsInputId} className="block text-sm font-bold text-ink">
                需要自动遮住的词语（用逗号、分号或换行隔开，每项至少 2 个字）：
              </Label>
              <Textarea
                id={wordsInputId}
                name="customWords"
                ruled
                rows={4}
                seed="privacy-words-textarea"
                value={wordsText}
                onChange={(e) => setWordsText(e.target.value)}
                placeholder="例如：张老师、西区3栋405、门禁密码"
              />
            </div>

            {customWords.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-hand text-xs text-ink-soft">已添加词条（点击可删除）：</span>
                {customWords.map((w) => (
                  <Badge asChild key={w} variant="secondary" size="sm" seed={`cw:${w}`}>
                    <button
                      type="button"
                      onClick={() => {
                        const next = customWords.filter((item) => item !== w);
                        onSaveCustomWords(next);
                      }}
                      className="cursor-pointer"
                    >
                      <Icon name="lock" size={11} />
                      <span>{w}</span>
                      <Icon name="x" size={11} />
                    </button>
                  </Badge>
                ))}
              </div>
            )}

            <div className="flex justify-end">
              <Button type="submit" variant="default" size="default" seed="save-words-sheet">
                <Icon name="save" size={15} />
                保存隐私保护词
              </Button>
            </div>
          </form>
        </Paper>
      )}

      {subPage === 'inspector' && (
        <IndexCard
          hole={false}
          flag="grass"
          stack={1}
          tilt={-0.16}
          seed="privacy-audit-card"
          className="min-h-0 max-w-none space-y-4 px-5 pt-3 pb-6 text-sm leading-6"
        >
          <IndexCardHeader className="h-auto pb-1">
            <IndexCardTitle className="flex items-center gap-2 text-[1.55rem]">
              <Icon name="shield-check" size={20} className="text-green" />
              分享隐私预览
            </IndexCardTitle>
            <Badge variant="outline" size="sm" seed="audit-ch-badge">
              {currentSheet?.stock === 'confidential_kraft'
                ? '机密牛皮纸 · 仅存本机'
                : '被黑胶带遮住的文字不会对外发送'}
            </Badge>
          </IndexCardHeader>

          <IndexCardContent className="space-y-4">
            {!currentSheet || !strippedSheetObj ? (
              <p className="font-hand text-sm text-ink-soft">
                当前还没有便签。创建便签后，可在此直观预览对外分享时别人能看到的内容。
              </p>
            ) : (
              <div>
                <h2 className="font-hand text-sm font-bold text-ink">
                  当前便签「{currentSheet.title.trim() || '无标题便签'}」对外分享时别人能看到的内容：
                </h2>
                <Paper
                  stock="slip"
                  rules="none"
                  edge={{ bottom: 'torn' }}
                  shadow="slip"
                  tilt={false}
                  seed="audit-readable-preview"
                  className="mt-2 space-y-2 p-4 pb-5 font-hand text-sm text-ink"
                >
                  <div className="font-script text-lg font-bold">
                    {strippedSheetObj.title.trim() || '无标题便签'}
                  </div>
                  {strippedSheetObj.blocks.length === 0 && (
                    <div className="text-xs text-ink-muted">（暂无内容条目）</div>
                  )}
                  {strippedSheetObj.blocks.map((b) => {
                    if (b.type === 'polaroid') {
                      return (
                        <div key={b.id} className="text-xs text-ink-soft">
                          [插图{b.image?.caption ? `：${b.image.caption}` : ''} · 涂抹遮挡处将永久覆盖]
                        </div>
                      );
                    }
                    const line = (b.spans ?? [])
                      .map((sp) => (sp.kind === 'redacted' || sp.masked ? '████（已隐去）' : sp.text ?? ''))
                      .join('');
                    if (!line) return null;
                    return (
                      <div key={b.id} className="leading-6">
                        {b.type === 'todo' ? `□ ${line}` : line}
                      </div>
                    );
                  })}
                </Paper>
              </div>
            )}

            {lastAudit && (
              <div>
                <h2 className="font-hand text-xs font-bold text-ink-soft">
                  最近一次智能入纸时的隐私遮挡记录：
                </h2>
                <Paper
                  stock="slip"
                  rules="none"
                  shadow="slip"
                  tilt={false}
                  seed="audit-ai-pre"
                  className="mt-1.5 overflow-x-auto p-3 font-hand text-xs leading-5 whitespace-pre-wrap text-ink-soft"
                >
                  {lastAudit.scrubbedSentToAI}
                </Paper>
              </div>
            )}
          </IndexCardContent>
        </IndexCard>
      )}

      {subPage === 'data' && (
        <Paper
          as="section"
          stock="graph"
          rules="graph"
          edge={{ bottom: 'torn' }}
          tape="corner"
          shadow="paper"
          tilt={-0.15}
          seed="sheet-settings-data"
          className="space-y-5 px-6 pt-8 pb-9 sm:px-9"
        >
          <input
            ref={backupFileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportBackupFile}
            className="hidden"
          />

          <header>
            <h1 className="flex items-center gap-2 font-script text-[1.75rem] leading-8 font-bold text-ink">
              <Icon name="archive" size={22} className="text-ink" />
              本地备份与恢复
            </h1>
            <p className="mt-1 font-hand text-sm text-ink-soft">
              日常便签默认保存在你的设备本地，可随时导出备份文件留存或从备份文件恢复。
            </p>
          </header>

          {backupFeedback && (
            <Paper
              stock="sticky-green"
              rules="none"
              shadow="slip"
              tilt={false}
              role="status"
              className="px-3.5 py-2 font-hand text-xs font-bold text-ink"
            >
              {backupFeedback}
            </Paper>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-dashed border-pencil-mark pb-4">
            <div>
              <div className="font-hand text-base font-bold text-ink">
                导出全部便签备份（共 {sheets.length} 张）
              </div>
              <div className="font-hand text-xs text-ink-soft">
                保存为 JSON 备份文件，包含便签内容、样式与截止时间
              </div>
            </div>
            <Button
              type="button"
              variant="default"
              size="default"
              disabled={sheets.length === 0}
              seed="export-json-backup"
              onClick={handleExportBackupJson}
            >
              <Icon name="download" size={15} />
              导出备份
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-dashed border-pencil-mark pb-4">
            <div>
              <div className="font-hand text-base font-bold text-ink">
                从备份文件导入恢复
              </div>
              <div className="font-hand text-xs text-ink-soft">
                选择之前导出的 JSON 备份文件恢复便签
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="default"
              seed="import-json-backup"
              onClick={() => backupFileInputRef.current?.click()}
            >
              <Icon name="folder-open" size={15} />
              选择备份文件
            </Button>
          </div>

          {sheets.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div>
                <div className="font-hand text-base font-bold text-ink">
                  清空本机全部便签
                </div>
                <div className="font-hand text-xs text-ink-soft">
                  清除当前保存在设备本地的所有便签（建议先导出备份）
                </div>
              </div>
              {!confirmClearAll ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  seed="ask-clear-all"
                  onClick={() => setConfirmClearAll(true)}
                  className="text-red"
                >
                  <Icon name="trash" size={14} />
                  清空本地便签
                </Button>
              ) : (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setConfirmClearAll(false)}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    seed="confirm-clear-all"
                    onClick={() => {
                      onClearAllSheets();
                      setConfirmClearAll(false);
                      setBackupFeedback('已清空本机全部便签');
                    }}
                  >
                    <Icon name="trash" size={14} />
                    确认清空
                  </Button>
                </div>
              )}
            </div>
          )}
        </Paper>
      )}

      {subPage === 'about' && (
        <div className="space-y-4">
          <Paper
            as="section"
            stock="paper"
            rules="pad"
            edge={{ bottom: 'torn' }}
            tape="top"
            curl
            shadow="paper"
            tilt={-0.15}
            seed="sheet-settings-about-brand"
            className="px-5 pt-6 pb-7 sm:px-8"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <TearSheetLogo
                variant="full"
                badgeText={`v${APP_VERSION}`}
                subtitle="手绘活页便签 · 限时在线协作"
              />
              <Badge variant="secondary" seed="about-lic-badge">
                {APP_LICENSE}
              </Badge>
            </div>

            <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-2.5 border-t border-dashed border-pencil-mark pt-4 font-hand text-sm sm:grid-cols-2">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="font-bold text-ink">当前版本</dt>
                <dd className="ll-num text-ink-soft">v{APP_VERSION}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="font-bold text-ink">数据存储</dt>
                <dd className="text-ink-soft">默认保存在本机</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="font-bold text-ink">开源许可</dt>
                <dd className="text-ink-soft">GNU AGPL v3.0</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="font-bold text-ink">项目主页</dt>
                <dd className="truncate">
                  <a
                    href={GITHUB_REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-bold text-ink-you underline underline-offset-3"
                  >
                    {GITHUB_REPO_SLUG}
                  </a>
                </dd>
              </div>
            </dl>
          </Paper>

          <Paper
            as="section"
            stock="pad"
            rules="none"
            edge={{ top: 'torn', bottom: 'torn' }}
            fastener="clip"
            fastenerTone="tomato"
            shadow="pad"
            tilt={0.14}
            seed="sheet-settings-about-updates"
            className="space-y-4 px-6 pt-8 pb-8 sm:px-8"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-dashed border-pencil-mark pb-3.5">
              <div>
                <h2 className="flex items-center gap-2 font-script text-[1.55rem] leading-7 font-bold text-ink">
                  <Icon name="sparkles" size={19} className="text-marker" />
                  版本更新与说明
                </h2>
                <p className="mt-1 flex items-center gap-1.5 font-hand text-xs text-ink-soft sm:text-sm">
                  <Icon
                    name={
                      updateState.status === 'update_available'
                        ? 'bell'
                        : updateState.status === 'up_to_date'
                          ? 'check'
                          : 'info'
                    }
                    size={14}
                    className={
                      updateState.status === 'update_available'
                        ? 'shrink-0 text-marker'
                        : updateState.status === 'up_to_date'
                          ? 'shrink-0 text-green'
                          : 'shrink-0 text-ink-muted'
                    }
                  />
                  <span>
                    {checkingUpdate && !updateState.latestNote
                      ? '正在从仓库获取最新版本说明…'
                      : updateState.message}
                    {updateState.checkedAt ? `（检查于 ${updateState.checkedAt}）` : ''}
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {updateState.status === 'update_available' && updateState.latestNote && (
                  Capacitor.isNativePlatform() &&
                  updateState.latestNote.apkDownloadUrl &&
                  onStartBackgroundUpdate ? (
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      disabled={updateProgress?.status === 'downloading'}
                      seed="start-bg-apk-update"
                      onClick={() => onStartBackgroundUpdate(updateState.latestNote!)}
                    >
                      <Icon name="download" size={14} />
                      {updateProgress?.status === 'downloading'
                        ? `下载中 ${updateProgress.percent}%`
                        : `下载并安装 ${updateState.latestNote.version}`}
                    </Button>
                  ) : (
                    <Button asChild variant="default" size="sm" seed="open-release-link">
                      <a
                        href={updateState.latestNote.apkDownloadUrl || updateState.latestNote.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Icon name="download" size={14} />
                        下载 {updateState.latestNote.version}
                      </a>
                    </Button>
                  )
                )}
                <Button
                  type="button"
                  variant={updateState.status === 'update_available' ? 'outline' : 'default'}
                  size="sm"
                  disabled={checkingUpdate}
                  seed="btn-check-release-update"
                  onClick={() => void handleCheckUpdate()}
                >
                  <Icon
                    name="rotate-ccw-clock"
                    size={14}
                    className={checkingUpdate ? 'animate-spin' : ''}
                  />
                  {checkingUpdate ? '正在获取…' : '检查版本更新'}
                </Button>
              </div>
            </div>

            {updateState.latestNote ? (
              <article className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="default" size="sm" seed={`ver:${updateState.latestNote.version}`}>
                      {updateState.latestNote.version}
                    </Badge>
                    <Badge variant="outline" size="sm" seed={`ch:${updateState.latestNote.channel}`}>
                      {updateState.latestNote.channel === 'stable' ? '正式版' : '预览版'}
                    </Badge>
                    {updateState.latestNote.apkSizeBytes ? (
                      <span className="ll-num text-xs text-ink-muted">
                        {formatByteSize(updateState.latestNote.apkSizeBytes)}
                      </span>
                    ) : null}
                  </div>
                  <span className="ll-num font-hand text-xs text-ink-muted">
                    发布日期：{updateState.latestNote.publishedAt}
                  </span>
                </div>

                <Paper
                  stock="slip"
                  rules="none"
                  shadow="slip"
                  tilt={false}
                  seed={`md-release-note:${updateState.latestNote.version}`}
                  className="px-4 py-3.5 sm:px-5"
                >
                  <PaperMarkdown markdown={updateState.latestNote.markdown} />
                </Paper>
              </article>
            ) : (
              <Paper
                stock="slip"
                rules="none"
                shadow="slip"
                tilt={false}
                seed="md-release-loading"
                className="px-4 py-6 text-center font-hand text-sm text-ink-soft"
              >
                {checkingUpdate
                  ? '正在从 GitHub 仓库拉取最新版本的更新说明…'
                  : '暂未获取到仓库发行说明，点击右上角「检查版本更新」即可重新拉取。'}
              </Paper>
            )}
          </Paper>

          <IndexCard
            as="section"
            aria-labelledby={ossSectionId}
            hole={false}
            flag="sky"
            stack={1}
            tilt={-0.12}
            seed="sheet-settings-about-oss"
            className="ts-deferred-section min-h-0 max-w-none space-y-3 px-5 pt-3.5 pb-6 text-sm leading-6"
          >
            <IndexCardHeader className="h-auto pb-1">
              <IndexCardTitle id={ossSectionId} className="flex items-center gap-2 text-[1.5rem]">
                <Icon name="book-open" size={19} className="text-ink-you" />
                开源组件致谢
              </IndexCardTitle>
              <Badge variant="outline" size="sm" seed="oss-count-chip">
                共 {OPEN_SOURCE_COMPONENTS.length} 项开源组件
              </Badge>
            </IndexCardHeader>

            <IndexCardContent className="space-y-2">
              <p className="font-hand text-xs text-ink-soft sm:text-sm">
                落纸基于开源软件构建，点击任意条目可展开查看其用途与开源许可协议。
              </p>

              <div className="ts-oss-accordion pt-1">
                {OPEN_SOURCE_COMPONENTS.map((comp, idx) => (
                  <details key={comp.id} open={idx === 0}>
                    <summary className="font-hand text-sm text-ink">
                      <span className="min-w-0 flex-1 truncate font-bold text-ink">
                        {comp.name}
                      </span>
                      <span className="ll-num shrink-0 text-xs text-ink-muted">
                        v{comp.version}
                      </span>
                      <Badge variant="secondary" size="sm" seed={`lic:${comp.id}`}>
                        {comp.license}
                      </Badge>
                    </summary>
                    <div className="space-y-1.5 ps-5 pb-3 font-hand text-xs leading-5.5 text-ink-soft sm:text-sm">
                      <p>{comp.usage}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                        <span>
                          分类：<strong className="text-ink">{comp.layer}</strong> · {comp.copyright}
                        </span>
                        <a
                          href={comp.homepage}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-bold text-ink-you underline underline-offset-2"
                        >
                          查看主页 ↗
                        </a>
                      </div>
                    </div>
                  </details>
                ))}
              </div>
            </IndexCardContent>
          </IndexCard>
        </div>
      )}
    </div>
  );
}
