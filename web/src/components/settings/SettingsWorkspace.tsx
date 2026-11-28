import React, { useEffect, useId, useMemo, useState } from 'react';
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
  ensureAndroidNotificationPermission,
  startAndroidAlarmNotification,
} from '@/lib/native/nativeBridge';
import { stripSheetForShare } from '@/lib/privacy/piiScrubber';
import {
  getConfiguredServerOrigin,
  probeRelayServerHealth,
  saveConfiguredServerOrigin,
} from '@/lib/native/backendOrigin';
import {
  APP_LICENSE,
  APP_VERSION,
  BUILTIN_RELEASE_NOTES,
  compareSemver,
  GHCR_IMAGE_REF,
  GITHUB_RELEASES_API,
  GITHUB_REPO_SLUG,
  GITHUB_REPO_URL,
  OPEN_SOURCE_COMPONENTS,
  type VersionReleaseNote,
} from '@/lib/about/aboutCatalog';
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
  | 'server'
  | 'reminder'
  | 'ai'
  | 'lexicon'
  | 'inspector'
  | 'data'
  | 'about';

const LEAD_MINUTE_PRESETS = [1, 5, 10, 15, 30, 60];

interface SettingsWorkspaceProps {
  subPage: SettingsSubPage;
  onChangeSubPage: (next: SettingsSubPage) => void;
  onBackToWorkspace: () => void;
  sheets: TearSheet[];
  currentSheet: TearSheet;
  onJumpToSheet: (sheetId: string) => void;
  aiConfig: AIConfig;
  customWords: string[];
  reminderSettings: ReminderSettings;
  lastAudit: PrivacyAuditSnapshot | null;
  onSaveReminder: (next: ReminderSettings) => void;
  onSaveAIConfig: (next: AIConfig) => void;
  onSaveCustomWords: (nextWords: string[]) => void;
  onResetDemoSheets: () => void;
  onOpenShareLink?: (rawLink: string) => { ok: boolean; error?: string };
}

export function SettingsWorkspace({
  subPage,
  onChangeSubPage,
  onBackToWorkspace,
  sheets,
  currentSheet,
  onJumpToSheet,
  aiConfig,
  customWords,
  reminderSettings,
  lastAudit,
  onSaveReminder,
  onSaveAIConfig,
  onSaveCustomWords,
  onResetDemoSheets,
  onOpenShareLink,
}: SettingsWorkspaceProps) {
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

  const [remDraft, setRemDraft] = useState<ReminderSettings>(reminderSettings);
  const [aiDraft, setAiDraft] = useState<AIConfig>(aiConfig);
  const [showApiKey, setShowApiKey] = useState(false);
  const [wordsText, setWordsText] = useState(() => customWords.join('，'));
  const [confirmReset, setConfirmReset] = useState(false);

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
    latestNote?: VersionReleaseNote;
  }>({
    status: 'idle',
    message: '点击「检查版本更新」可在线查询最新版本与更新说明',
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

  const strippedSheetObj = useMemo(() => stripSheetForShare(currentSheet), [currentSheet]);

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

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    const checkedTime = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    try {
      const res = await fetch(GITHUB_RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const releases = (await res.json()) as Array<{
        tag_name?: string;
        name?: string;
        body?: string;
        prerelease?: boolean;
        published_at?: string;
        html_url?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      }>;

      if (!Array.isArray(releases) || releases.length === 0) {
        setUpdateState({
          status: 'up_to_date',
          checkedAt: checkedTime,
          message: `当前已是最新版本 v${APP_VERSION}`,
        });
        return;
      }

      const top = releases[0];
      const remoteTag = (top.tag_name || top.name || `v${APP_VERSION}`).trim();
      const apkAsset = (top.assets ?? []).find((a) =>
        (a.name ?? '').toLowerCase().endsWith('.apk'),
      );
      const remoteNote: VersionReleaseNote = {
        version: remoteTag.startsWith('v') ? remoteTag : `v${remoteTag}`,
        publishedAt: top.published_at ? top.published_at.slice(0, 10) : '最新发布',
        channel: top.prerelease ? 'preview' : 'stable',
        htmlUrl: top.html_url || `${GITHUB_REPO_URL}/releases`,
        apkDownloadUrl: apkAsset?.browser_download_url,
        markdown:
          top.body && top.body.trim().length > 0
            ? top.body
            : BUILTIN_RELEASE_NOTES[0].markdown,
      };

      const cmp = compareSemver(remoteTag, APP_VERSION);
      if (cmp > 0) {
        setUpdateState({
          status: 'update_available',
          checkedAt: checkedTime,
          message: `发现新版本 ${remoteNote.version}，可在下方查看更新内容并下载`,
          latestNote: remoteNote,
        });
      } else {
        setUpdateState({
          status: 'up_to_date',
          checkedAt: checkedTime,
          message: `当前已是最新版本 v${APP_VERSION}`,
          latestNote: remoteNote,
        });
      }
    } catch {
      setUpdateState({
        status: 'error',
        checkedAt: checkedTime,
        message: `暂时无法连接更新服务，以下显示当前 v${APP_VERSION} 版本说明`,
      });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const hubEntries: ReadonlyArray<{
    id: Exclude<SettingsSubPage, 'hub'>;
    title: string;
    desc: string;
    badge: string;
    icon: 'link' | 'bell' | 'bot' | 'lock' | 'shield-check' | 'archive' | 'info';
    stock: 'paper' | 'pad' | 'kraft' | 'graph' | 'slip';
    tilt: number;
  }> = [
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
      desc: '将手机或电脑里的全部便签导出为备份文件，或一键恢复初始示例便签',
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
              onClick={() => onChangeSubPage('hub')}
              className="min-h-9 px-2.5 text-sm"
            >
              <Icon name="arrow-left" size={15} />
              返回设置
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
                          sheetId: currentSheet.id,
                          title: '落纸 · 到期闹铃试听中',
                          body: `示例提醒：「${currentSheet.title}」即将截止（可在通知栏直接点停止响铃）`,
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
              {currentSheet.stock === 'confidential_kraft'
                ? '机密牛皮纸 · 仅存本机'
                : '被黑胶带遮住的文字不会对外发送'}
            </Badge>
          </IndexCardHeader>

          <IndexCardContent className="space-y-4">
            <div>
              <h2 className="font-hand text-sm font-bold text-ink">
                当前便签「{currentSheet.title}」对外分享时别人能看到的内容：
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
                <div className="font-script text-lg font-bold">{strippedSheetObj.title}</div>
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
          <header>
            <h1 className="flex items-center gap-2 font-script text-[1.75rem] leading-8 font-bold text-ink">
              <Icon name="archive" size={22} className="text-ink" />
              本地备份与恢复
            </h1>
            <p className="mt-1 font-hand text-sm text-ink-soft">
              日常便签默认保存在你的设备本地，你可以随时导出备份文件留存。
            </p>
          </header>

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
              seed="export-json-backup"
              onClick={handleExportBackupJson}
            >
              <Icon name="download" size={15} />
              导出备份
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
              <div className="font-hand text-base font-bold text-ink">
                恢复初始示例便签
              </div>
              <div className="font-hand text-xs text-ink-soft">
                重置为最初的宿舍采买、项目分工、读书随笔与机密牛皮纸示例
              </div>
            </div>
            {!confirmReset ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                seed="ask-reset-demo"
                onClick={() => setConfirmReset(true)}
              >
                <Icon name="rotate-ccw-clock" size={14} />
                恢复示例便签
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setConfirmReset(false)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  seed="confirm-reset-demo"
                  onClick={() => {
                    onResetDemoSheets();
                    setConfirmReset(false);
                  }}
                >
                  <Icon name="trash" size={14} />
                  确认恢复
                </Button>
              </div>
            )}
          </div>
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
                <dd className="ll-num text-ink-soft">
                  v{APP_VERSION}（{Capacitor.isNativePlatform() ? 'Android 客户端' : '网页工作台'}）
                </dd>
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
              <div className="flex items-baseline justify-between gap-2">
                <dt className="font-bold text-ink">官方镜像</dt>
                <dd className="truncate font-mono text-xs text-ink-soft">{GHCR_IMAGE_REF}</dd>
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
                    {updateState.message}
                    {updateState.checkedAt ? `（检查于 ${updateState.checkedAt}）` : ''}
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {updateState.status === 'update_available' && updateState.latestNote?.htmlUrl && (
                  <Button asChild variant="outline" size="sm" seed="open-release-link">
                    <a
                      href={updateState.latestNote.apkDownloadUrl || updateState.latestNote.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Icon name="download" size={14} />
                      下载 {updateState.latestNote.version}
                    </a>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="default"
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
                  {checkingUpdate ? '正在检查…' : '检查版本更新'}
                </Button>
              </div>
            </div>

            {(() => {
              const activeNote = updateState.latestNote ?? BUILTIN_RELEASE_NOTES[0];
              return (
                <article className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="default" size="sm" seed={`ver:${activeNote.version}`}>
                        {activeNote.version}
                      </Badge>
                      <Badge variant="outline" size="sm" seed={`ch:${activeNote.channel}`}>
                        {activeNote.channel === 'stable' ? '正式版' : '预览版'}
                      </Badge>
                    </div>
                    <span className="ll-num font-hand text-xs text-ink-muted">
                      发布日期：{activeNote.publishedAt}
                    </span>
                  </div>

                  <Paper
                    stock="slip"
                    rules="none"
                    shadow="slip"
                    tilt={false}
                    seed={`md-release-note:${activeNote.version}`}
                    className="px-4 py-3.5 sm:px-5"
                  >
                    <PaperMarkdown markdown={activeNote.markdown} />
                  </Paper>
                </article>
              );
            })()}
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
