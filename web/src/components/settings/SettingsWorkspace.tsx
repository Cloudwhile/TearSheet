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
import { stripSheetForShare } from '@/lib/privacy/piiScrubber';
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
}: SettingsWorkspaceProps) {
  const reminderHeadingId = useId();
  const aiHeadingId = useId();
  const lexiconHeadingId = useId();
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

  const ossSectionId = useId();
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateState, setUpdateState] = useState<{
    status: 'idle' | 'up_to_date' | 'update_available' | 'error';
    message: string;
    checkedAt?: string;
    latestNote?: VersionReleaseNote;
  }>({
    status: 'idle',
    message: '点击「检查版本更新」可实时查询 GitHub Releases 最新版本与更新说明',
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

  const strippedPreview = useMemo(
    () => JSON.stringify(stripSheetForShare(currentSheet), null, 2),
    [currentSheet],
  );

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
    aiConfig.mode === 'server_default'
      ? '服务端托管默认'
      : aiConfig.mode === 'client_direct'
        ? '端侧直连 API/Ollama'
        : '纯本地离线规则';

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
          message: `当前已是最新版本 v${APP_VERSION}（远程仓库暂无更高发行版）`,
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
        publishedAt: top.published_at ? top.published_at.slice(0, 10) : '最新签发',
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
          message: `发现新版本 ${remoteNote.version}，可在下方阅读更新日志并前往下载`,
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
        message: `暂无法连接 GitHub Releases，以下展示本机内置 v${APP_VERSION} 版本说明`,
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
    icon: 'bell' | 'bot' | 'lock' | 'shield-check' | 'archive' | 'info';
    stock: 'paper' | 'pad' | 'kraft' | 'graph' | 'slip';
    tilt: number;
  }> = [
    {
      id: 'reminder',
      title: '截止时间与桌铃提醒',
      desc: '设置活页与单条任务到期前提前 X 分钟响铃提醒、试听桌铃及查看近期日程',
      badge: reminderSettings.enabled
        ? `提前 ${reminderSettings.leadMinutes} 分钟`
        : '已静音',
      icon: 'bell',
      stock: 'paper',
      tilt: -0.45,
    },
    {
      id: 'ai',
      title: 'AI 结构化落纸引擎',
      desc: '切换默认托管模型、端侧直连局域网 Ollama / 自定义 API（零 SSRF）或纯离线解析',
      badge: aiModeLabel,
      icon: 'bot',
      stock: 'pad',
      tilt: 0.38,
    },
    {
      id: 'lexicon',
      title: '本机自定义敏感词库',
      desc: '登记专属姓名、房号或内部口令，乱序入纸时自动贴上黑色手撕隐私胶带',
      badge: `${customWords.length} 个保护词`,
      icon: 'lock',
      stock: 'kraft',
      tilt: -0.35,
    },
    {
      id: 'inspector',
      title: '端侧四层脱敏透视台',
      desc: '实时核验发往大模型的占位符报文，以及撕下分享上传 PostgreSQL 前裁剪后的 JSON',
      badge: '零明文自证',
      icon: 'shield-check',
      stock: 'graph',
      tilt: 0.42,
    },
    {
      id: 'data',
      title: '本地活页备份与样张管理',
      desc: '导出本机全部手绘活页 JSON 离线备份，或一键恢复初始演示活页夹',
      badge: `共 ${sheets.length} 张活页`,
      icon: 'archive',
      stock: 'slip',
      tilt: -0.3,
    },
    {
      id: 'about',
      title: '关于',
      desc: '查看落纸品牌标志、当前版本与版本更新说明（Markdown 渲染）、开源协议及组件致谢',
      badge: `v${APP_VERSION}`,
      icon: 'info',
      stock: 'paper',
      tilt: 0.34,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <Paper
        as="nav"
        aria-label="设置页层级导航"
        stock="paper"
        rules="none"
        edge={{ bottom: 'torn' }}
        shadow="slip"
        tilt={false}
        seed={`settings-breadcrumb:${subPage}`}
        className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-3"
      >
        {subPage === 'hub' ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            seed="settings-exit-btn"
            onClick={onBackToWorkspace}
            className="min-h-9 px-2.5 text-sm"
          >
            <Icon name="arrow-left" size={15} />
            返回活页
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            seed="settings-back-hub-btn"
            onClick={() => onChangeSubPage('hub')}
            className="min-h-9 px-2.5 text-sm"
          >
            <Icon name="arrow-left" size={15} />
            返回设置页
          </Button>
        )}

        <span className="font-script text-lg font-bold text-ink">
          {subPage === 'hub'
            ? '设置与偏好'
            : hubEntries.find((e) => e.id === subPage)?.title ?? '设置详情'}
        </span>

        {subPage !== 'hub' ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            seed="settings-quick-desk"
            onClick={onBackToWorkspace}
          >
            回到活页
          </Button>
        ) : (
          <Badge variant="outline" size="sm" seed="settings-count-chip">
            6 项功能入口
          </Badge>
        )}
      </Paper>

      {subPage === 'hub' && (
        <div className="space-y-3.5">
          <Paper
            stock="paper"
            rules="ruled"
            edge={{ bottom: 'torn' }}
            tape="top"
            shadow="paper"
            tilt={0.14}
            seed="settings-hub-intro"
            className="px-5 pt-5 pb-5 ps-11"
          >
            <h1 className="flex items-center gap-2 font-script text-[1.7rem] leading-8 font-bold text-ink">
              <Icon name="settings" size={21} className="text-ink" />
              落纸 · 工作台设置目录
            </h1>
            <p className="mt-1 font-hand text-sm text-ink-soft">
              所有设置均按功能独立分装为单页活纸，保存在本机端侧，不以弹窗遮挡手写视线。
            </p>
          </Paper>

          <ul
            aria-label="设置功能分入口列表"
            className="grid grid-cols-1 gap-3.5 px-1 pt-0.5"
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
                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 pt-4 pb-5 text-left"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xs bg-paper-shade/85 text-ink">
                        <Icon name={item.icon} size={19} seed={`hub-ic:${item.id}`} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-script text-[1.28rem] leading-snug font-bold text-ink">
                            {item.title}
                          </span>
                          <Badge variant="secondary" size="sm" seed={`hub-bg:${item.id}`}>
                            {item.badge}
                          </Badge>
                        </div>
                        <p className="mt-1 font-hand text-xs leading-5 text-ink-soft sm:text-sm">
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
        </div>
      )}

      {subPage === 'reminder' && (
        <Paper
          as="section"
          stock="paper"
          rules="ruled"
          edge={{ bottom: 'torn' }}
          tape="top"
          curl
          shadow="paper"
          tilt={0.16}
          seed="sheet-settings-reminder"
          className="relative px-6 pt-7 pb-9 ps-12 sm:pe-9 sm:ps-14"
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
                  截止时间与桌铃提醒
                </h1>
                <p className="mt-1 font-hand text-sm text-ink-soft">
                  为整张活页或任意单条待办设定截止时间，结束前提前 X 分钟自动敲响清脆桌铃。
                </p>
              </div>
              <Badge variant="secondary" seed="rem-status-badge">
                {remDraft.enabled ? `提前 ${remDraft.leadMinutes} 分钟响铃` : '提醒已静音'}
              </Badge>
            </header>

            <fieldset className="space-y-4">
              <legend className="font-hand text-sm font-bold text-ink">
                一、响铃开关与提前分钟数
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
                    启用截止时间桌铃与系统通知提醒
                  </Label>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  seed="preview-bell-chime"
                  onClick={() => {
                    playDeskBellChime();
                    if (
                      typeof Notification !== 'undefined' &&
                      Notification.permission === 'default'
                    ) {
                      void Notification.requestPermission();
                    }
                  }}
                >
                  <Icon name="volume-2" size={15} />
                  试听清脆桌铃
                </Button>
              </div>

              <div className="space-y-2">
                <Label htmlFor={leadInputId} className="block text-sm font-bold text-ink">
                  截止时间结束前提前多少分钟响铃（0 – 1440 分钟）：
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
                  <span className="font-hand text-sm text-ink-soft">分钟前自动响铃</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="font-hand text-xs text-ink-muted">常用预设：</span>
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
                保存响铃设置
              </Button>
            </div>
          </form>

          <div className="mt-6 border-t border-dashed border-pencil-mark pt-4">
            <h2 className="flex items-center gap-1.5 font-hand text-sm font-bold text-ink">
              <Icon name="calendar-check" size={16} className="text-green" />
              二、活页夹近期截止日程一览（共 {upcomingDeadlines.length} 项）
            </h2>

            {upcomingDeadlines.length === 0 ? (
              <p className="mt-2 font-hand text-sm text-ink-muted">
                当前暂无设置截止时间的活页或任务。打开任意活页点击「设整页截止时间」或单行待办菜单即可添加。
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
                          翻到此页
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
                AI 结构化落纸引擎
              </h1>
              <p className="mt-1 font-hand text-sm text-ink-soft">
                选择杂乱文本「先洗后传」后的排版引擎：无论选择哪种模式，敏感原文都在本机端侧拦截为占位符。
              </p>
            </header>

            <fieldset className="space-y-3">
              <legend className="font-hand text-sm font-bold text-ink">
                选择落纸推理路由（3 选 1）：
              </legend>

              {[
                {
                  id: 'server_default' as const,
                  title: '服务端托管默认模型（推荐 · 免配置）',
                  desc: '仅发送脱敏后的占位符结构至 Go 零日志受控接口；未配置云端密钥时自动回退本机解析引擎。',
                },
                {
                  id: 'client_direct' as const,
                  title: '端侧直连自定义 API / 局域网 Ollama（零 SSRF）',
                  desc: '由手机或浏览器直接请求你填写的接口地址（Android 原生走 CapacitorHttp），绝不经公网服务器中转。',
                },
                {
                  id: 'local_only' as const,
                  title: '纯本地离线确定性规则引擎',
                  desc: '彻底关闭一切大模型网络调用，100% 在本机毫秒级完成清单拆分与重点标记。',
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

            {aiDraft.mode === 'client_direct' && (
              <IndexCard
                hole={false}
                flag="tangerine"
                stack={0}
                tilt={0.15}
                seed="ai-direct-credentials"
                className="min-h-0 max-w-none space-y-3.5 px-5 pt-4 pb-5 text-sm leading-6"
              >
                <div className="flex items-center gap-1.5 font-hand text-xs font-bold text-ink-you">
                  <Icon name="shield-alert" size={16} />
                  <span>下方内网地址与密钥仅保存在本机 localStorage，永不上传落纸后端</span>
                </div>

                <div className="space-y-1">
                  <Label htmlFor={baseUrlInputId} className="block text-sm font-bold text-ink">
                    OpenAI 兼容接口地址 BaseURL（必填，如 http://192.168.1.8:11434/v1）
                  </Label>
                  <Input
                    id={baseUrlInputId}
                    name="customBaseUrl"
                    type="url"
                    required
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    seed="ai-baseurl-in"
                    value={aiDraft.customBaseUrl}
                    onChange={(e) =>
                      setAiDraft((prev) => ({ ...prev, customBaseUrl: e.target.value }))
                    }
                  />
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor={modelInputId} className="block text-sm font-bold text-ink">
                      模型名称（如 qwen2.5:7b）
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
                      placeholder="qwen2.5:7b / deepseek-chat"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label htmlFor={apiKeyInputId} className="text-sm font-bold text-ink">
                        API Key（Ollama 可留空）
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
                保存 AI 引擎设置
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
                本机自定义敏感词库
              </h1>
              <p className="mt-1 font-hand text-sm text-ink-soft">
                除内置手机号、身份证、银行卡、学号与取件码规则外，你可添加专属敏感词，入纸时自动替换为 [CUSTOM_n] 黑胶带。
              </p>
            </header>

            <div className="space-y-2">
              <Label htmlFor={wordsInputId} className="block text-sm font-bold text-ink">
                自定义敏感词列表（以逗号、分号或换行分隔，每项至少 2 个字）：
              </Label>
              <Textarea
                id={wordsInputId}
                name="customWords"
                ruled
                rows={4}
                seed="privacy-words-textarea"
                value={wordsText}
                onChange={(e) => setWordsText(e.target.value)}
                placeholder="例如：张老师、西区3栋405、内网门禁口令"
              />
            </div>

            {customWords.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-hand text-xs text-ink-soft">已生效词条（点击可移除）：</span>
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
                保存本机敏感词库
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
              端侧四层零明文防线透视台
            </IndexCardTitle>
            <Badge variant="outline" size="sm" seed="audit-ch-badge">
              {currentSheet.stock === 'confidential_kraft'
                ? '机密牛皮纸 · 0 字节出端'
                : lastAudit?.usedChannel === 'server_trusted_proxy'
                  ? '受控代理（仅占位符）'
                  : lastAudit?.usedChannel === 'client_direct_llm'
                    ? '端侧直连模型'
                    : '纯本地离线引擎'}
            </Badge>
          </IndexCardHeader>

          <IndexCardContent className="space-y-4">
            <div>
              <h2 className="font-hand text-xs font-bold text-ink">
                第一层：最近一次发往 AI 编排层的脱敏报文（原文仅驻留手机内存 VaultMap）
              </h2>
              {lastAudit ? (
                <div className="mt-1.5 space-y-2">
                  {lastAudit.vaultEntries.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {lastAudit.vaultEntries.map((v) => (
                        <Badge key={v.token} variant="default" size="sm" seed={`vt:${v.token}`}>
                          {v.token} ⇐ {v.maskedPreview}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <Paper
                    stock="slip"
                    rules="none"
                    shadow="slip"
                    tilt={false}
                    seed="audit-ai-pre"
                    className="overflow-x-auto p-3 font-mono text-xs leading-5 whitespace-pre-wrap text-ink"
                  >
                    {lastAudit.scrubbedSentToAI}
                  </Paper>
                </div>
              ) : (
                <p className="mt-1 font-hand text-xs text-ink-muted">
                  点击「乱序入纸」粘贴任意含手机号/身份证/取件码文本落纸后，此处将实时展示发往大模型的真实占位符报文。
                </p>
              )}
            </div>

            <div>
              <h2 className="font-hand text-xs font-bold text-ink">
                第二层：当前活页「{currentSheet.title}」撕下分享上传 PostgreSQL 前物理剥离后的 JSON
              </h2>
              <Paper
                stock="slip"
                rules="none"
                edge={{ bottom: 'torn' }}
                shadow="slip"
                tilt={false}
                seed="audit-pg-json"
                className="mt-1.5 max-h-64 overflow-auto p-3 pb-5 font-mono text-xs leading-5 text-ink"
              >
                <pre className="m-0 whitespace-pre-wrap">{strippedPreview}</pre>
              </Paper>
            </div>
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
              本地活页备份与样张管理
            </h1>
            <p className="mt-1 font-hand text-sm text-ink-soft">
              所有未撕下分享的活页均 100% 存储在你的设备本地，随时可导出 JSON 归档。
            </p>
          </header>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-dashed border-pencil-mark pb-4">
            <div>
              <div className="font-hand text-base font-bold text-ink">
                导出本机全部活页备份（共 {sheets.length} 张）
              </div>
              <div className="font-hand text-xs text-ink-soft">
                生成包含完整手绘样式、截止时间与本机批注的 JSON 文件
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
              导出 JSON 备份
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
              <div className="font-hand text-base font-bold text-ink">
                恢复初始演示活页样张
              </div>
              <div className="font-hand text-xs text-ink-soft">
                重置为预置的宿舍采买、项目分工、随笔备忘与机密牛皮纸样张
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
                恢复预置样张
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
                  确认重置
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
            rules="ruled"
            edge={{ bottom: 'torn' }}
            tape="top"
            curl
            shadow="paper"
            tilt={-0.15}
            seed="sheet-settings-about-brand"
            className="px-6 pt-6 pb-7 ps-11 sm:px-9 sm:ps-13"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <TearSheetLogo
                variant="full"
                badgeText={`v${APP_VERSION}`}
                subtitle="端侧先洗后传 · 手绘活页备忘 · 免登录撕页实时协作"
              />
              <Badge variant="secondary" seed="about-lic-badge">
                {APP_LICENSE}
              </Badge>
            </div>

            <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-2.5 border-t border-dashed border-pencil-mark pt-4 font-hand text-sm sm:grid-cols-2">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="font-bold text-ink">当前版本</dt>
                <dd className="ll-num text-ink-soft">
                  v{APP_VERSION}（{Capacitor.isNativePlatform() ? 'Android 客户端' : 'Web 工作台'}）
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="font-bold text-ink">开源许可</dt>
                <dd className="text-ink-soft">GNU AGPL v3.0</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="font-bold text-ink">源码仓库</dt>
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
                <dt className="font-bold text-ink">容器镜像</dt>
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
                  版本更新与发行说明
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
                    {updateState.checkedAt ? `（核验于 ${updateState.checkedAt}）` : ''}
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
                      获取 {updateState.latestNote.version}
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
            className="min-h-0 max-w-none space-y-3 px-5 pt-3.5 pb-6 text-sm leading-6"
          >
            <IndexCardHeader className="h-auto pb-1">
              <IndexCardTitle id={ossSectionId} className="flex items-center gap-2 text-[1.5rem]">
                <Icon name="book-open" size={19} className="text-ink-you" />
                开源组件与许可致谢
              </IndexCardTitle>
              <Badge variant="outline" size="sm" seed="oss-count-chip">
                共 {OPEN_SOURCE_COMPONENTS.length} 项核心依赖
              </Badge>
            </IndexCardHeader>

            <IndexCardContent className="space-y-2">
              <p className="font-hand text-xs text-ink-soft sm:text-sm">
                落纸基于自由与开源软件构建，轻点任意组件条目可展开查看其职责、上游仓库与版权许可声明。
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
                          所属层级：<strong className="text-ink">{comp.layer}</strong> · {comp.copyright}
                        </span>
                        <a
                          href={comp.homepage}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-bold text-ink-you underline underline-offset-2"
                        >
                          访问项目主页 ↗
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
