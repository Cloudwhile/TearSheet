import React, { useEffect, useMemo, useState } from 'react';
import type {
  AIConfig,
  Block,
  PrivacyAuditSnapshot,
  ReminderSettings,
  TearSheet,
} from '@/types/sheet';
import type { ActiveAlarmAlert } from '@/lib/reminder/deadlineAlarm';
import { TearSheetLogo } from '@/components/common/TearSheetLogo';
import { SheetCanvas } from '@/components/sheet/SheetCanvas';
import {
  BinderSheetItem,
  computeBinderSheetScatter,
  plainBinderBlockText,
} from '@/components/sheet/BinderSheetItem';
import {
  SettingsWorkspace,
  type SettingsSubPage,
} from '@/components/settings/SettingsWorkspace';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

export type MobileTabView = 'binder' | 'sheet' | 'settings';
type BinderFilterTab = 'all' | 'open' | 'memo' | 'private';

const SHEET_CASCADE_HEIGHT_PX = 188;
const PEEK_FAN_OPEN_EXTRA_PX = 124;

interface MobileBinderWorkspaceProps {
  sheets: TearSheet[];
  activeSheet: TearSheet;
  mobileView: MobileTabView;
  settingsSubPage: SettingsSubPage;
  onChangeSettingsSubPage: (sub: SettingsSubPage) => void;
  hasVaultAudit: boolean;
  tearingAnim: boolean;
  tearResetKey: number;
  statusBanner: string | null;
  activeAlarms: ActiveAlarmAlert[];
  aiConfig: AIConfig;
  customWords: string[];
  reminderSettings: ReminderSettings;
  lastAudit: PrivacyAuditSnapshot | null;
  onChangeLeadMinutes: (mins: number) => void;
  onSaveReminder: (next: ReminderSettings) => void;
  onSaveAIConfig: (next: AIConfig) => void;
  onSaveCustomWords: (nextWords: string[]) => void;
  onResetDemoSheets: () => void;
  onDismissAlarm: (alarmKey: string) => void;
  onDismissBanner: () => void;
  onChangeView: (view: MobileTabView) => void;
  onSelectSheet: (id: string, openDetail?: boolean) => void;
  onCreateBlankSheet: () => void;
  onCreatePlainMemoSheet: () => void;
  onDeleteActiveSheet: () => void;
  onOpenComposer: () => void;
  onOpenCameraIngest: () => void;
  onTriggerTearShare: () => void;
  onTogglePinWidget: () => void;
  onQuickAppendTodoToActive: (text: string) => void;
  onUpdateActiveSheet: (updater: (prev: TearSheet) => TearSheet) => void;
  onRequestAddPhoto: () => void;
  onUndoableDelete: (block: Block) => void;
}

export function MobileBinderWorkspace({
  sheets,
  activeSheet,
  mobileView,
  settingsSubPage,
  onChangeSettingsSubPage,
  hasVaultAudit,
  tearingAnim,
  tearResetKey,
  statusBanner,
  activeAlarms,
  aiConfig,
  customWords,
  reminderSettings,
  lastAudit,
  onChangeLeadMinutes,
  onSaveReminder,
  onSaveAIConfig,
  onSaveCustomWords,
  onResetDemoSheets,
  onDismissAlarm,
  onDismissBanner,
  onChangeView,
  onSelectSheet,
  onCreateBlankSheet,
  onCreatePlainMemoSheet,
  onDeleteActiveSheet,
  onOpenComposer,
  onOpenCameraIngest,
  onTriggerTearShare,
  onTogglePinWidget,
  onQuickAppendTodoToActive,
  onUpdateActiveSheet,
  onRequestAddPhoto,
  onUndoableDelete,
}: MobileBinderWorkspaceProps) {
  const [quickText, setQuickText] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [binderQuery, setBinderQuery] = useState('');
  const [binderTab, setBinderTab] = useState<BinderFilterTab>('all');
  const [peekingId, setPeekingId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [mobileView]);

  const filteredSheets = useMemo(() => {
    const q = binderQuery.trim().toLowerCase();
    return sheets.filter((s) => {
      if (binderTab === 'open') {
        const hasOpen = s.blocks.some((b) => b.type === 'todo' && !b.checked);
        if (!hasOpen) return false;
      } else if (binderTab === 'memo') {
        if (s.sheetKind !== 'memo') return false;
      } else if (binderTab === 'private') {
        if (s.stock !== 'confidential_kraft') return false;
      }

      if (!q) return true;
      const bodyTxt = s.blocks.map((b) => plainBinderBlockText(b)).join(' ');
      return `${s.title} ${s.subtitle ?? ''} ${bodyTxt}`.toLowerCase().includes(q);
    });
  }, [sheets, binderQuery, binderTab]);

  const peekIdx = useMemo(
    () => (peekingId ? filteredSheets.findIndex((s) => s.id === peekingId) : -1),
    [filteredSheets, peekingId],
  );

  const scatterLayouts = useMemo(() => {
    let accY = 6;
    return filteredSheets.map((s, idx) => {
      const sc = computeBinderSheetScatter(s.seed, idx);
      const baseTop = accY;
      accY += sc.peekStepPx;
      return { baseTop, sc };
    });
  }, [filteredSheets]);

  const cascadeHeightPx = useMemo(() => {
    const n = scatterLayouts.length;
    if (n === 0) return 0;
    const lastBase = scatterLayouts[n - 1].baseTop;
    const extra = peekIdx !== -1 && peekIdx < n - 1 ? PEEK_FAN_OPEN_EXTRA_PX : 0;
    return lastBase + SHEET_CASCADE_HEIGHT_PX + extra + 18;
  }, [scatterLayouts, peekIdx]);

  const handleSheetTap = (sheetId: string) => {
    if (peekingId === sheetId) {
      onSelectSheet(sheetId, true);
      return;
    }
    setPeekingId(sheetId);
    onSelectSheet(sheetId, false);
  };

  const handleQuickJotSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = quickText.trim();
    if (!val) return;
    onQuickAppendTodoToActive(val);
    setQuickText('');
    onChangeView('sheet');
  };

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-1rem)] w-full min-w-0 max-w-lg flex-col pb-24 lg:hidden">
      {activeAlarms.map((al) => (
        <Paper
          key={al.alarmKey}
          stock="sticky-yellow"
          rules="none"
          tape="top"
          shadow="lift"
          tilt={-0.3}
          seed={`alarm:${al.alarmKey}`}
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 px-3.5 pt-3.5 pb-2.5 font-hand text-sm text-ink"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Icon name="bell" size={17} className="shrink-0 animate-bounce text-red" />
            <span className="font-bold">
              提醒：{al.title} 将在 {al.leadMinutes} 分钟内截止！
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                onSelectSheet(al.sheetId, true);
                onDismissAlarm(al.alarmKey);
              }}
            >
              查看
            </Button>
            <Button
              type="button"
              variant="default"
              size="xs"
              onClick={() => onDismissAlarm(al.alarmKey)}
            >
              停止响铃
            </Button>
          </div>
        </Paper>
      ))}

      {statusBanner && (
        <Paper
          stock="sticky-green"
          rules="none"
          shadow="slip"
          tilt={0.18}
          seed="mobile-status-slip"
          role="status"
          className="mb-3 flex items-center justify-between gap-2 px-3.5 py-2 font-hand text-sm text-ink"
        >
          <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
            <Icon name="check" size={14} className="shrink-0 text-green" />
            <span>{statusBanner}</span>
          </span>
          <button
            type="button"
            onClick={onDismissBanner}
            className="shrink-0 cursor-pointer px-1.5 py-0.5 text-xs text-ink-soft hover:text-ink"
          >
            收起
          </button>
        </Paper>
      )}

      {mobileView === 'binder' && (
        <div className="flex flex-1 flex-col gap-3">
          <Paper
            as="header"
            stock="paper"
            rules="none"
            edge={{ bottom: 'torn' }}
            shadow="slip"
            tilt={-0.12}
            seed="mobile-top-paper-bar"
            className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-3"
          >
            <TearSheetLogo variant="compact" subtitle="端侧脱敏 · 手绘活页夹" />
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant={searchOpen ? 'secondary' : 'ghost'}
                size="icon-sm"
                seed="m-btn-search-toggle"
                onClick={() => {
                  setSearchOpen((v) => !v);
                  if (searchOpen) setBinderQuery('');
                }}
                aria-label={searchOpen ? '关闭活页搜索' : '搜索活页夹'}
                className="size-9"
              >
                <Icon name={searchOpen ? 'x' : 'search'} size={17} />
              </Button>

              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                seed="m-btn-privacy-entry"
                onClick={() => {
                  onChangeSettingsSubPage('inspector');
                  onChangeView('settings');
                }}
                aria-label="打开设置页中的端侧脱敏透视台"
                title="端侧脱敏透视台"
                className="relative size-9"
              >
                <Icon name="shield-check" size={17} className="text-green" />
                {hasVaultAudit && (
                  <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-red" />
                )}
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                seed="m-btn-new-sheet"
                onClick={onCreateBlankSheet}
                aria-label="新建空白活页"
                className="size-9"
              >
                <Icon name="plus" size={18} />
              </Button>
            </div>
          </Paper>

          <Paper
            stock="paper"
            rules="none"
            edge={{ bottom: 'torn' }}
            tape="top"
            shadow="paper"
            tilt={0.18}
            seed="mobile-capture-card"
            className="px-3.5 pt-4 pb-3.5"
          >
            {searchOpen ? (
              <search>
                <InputGroup seed="binder-search" className="h-10 bg-slip/85">
                  <InputGroupAddon align="inline-start">
                    <Icon name="search" size={16} className="text-ink-muted" />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="search"
                    autoFocus
                    value={binderQuery}
                    onChange={(e) => {
                      setBinderQuery(e.target.value);
                      setPeekingId(null);
                    }}
                    placeholder="输入关键词筛选下方散落活页…"
                    aria-label="搜索活页夹"
                    className="text-[16px]"
                  />
                </InputGroup>
              </search>
            ) : (
              <form onSubmit={handleQuickJotSubmit}>
                <InputGroup seed="mobile-quick-jot" className="h-10 bg-slip/85">
                  <InputGroupInput
                    type="text"
                    value={quickText}
                    onChange={(e) => setQuickText(e.target.value)}
                    placeholder="随手记一条待办，回车直接落纸…"
                    aria-label="随手速记待办"
                    className="text-[16px]"
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      seed="mobile-camera-btn"
                      onClick={onOpenCameraIngest}
                      aria-label="拍照或选图剥离 EXIF 入纸"
                      title="拍照 / 选图（抹除 EXIF + 离线中文 OCR）"
                    >
                      <Icon name="camera" size={17} className="text-ink-soft" />
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
              </form>
            )}

            <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-dashed border-line-soft pt-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                seed="home-btn-ingest"
                onClick={onOpenComposer}
                className="min-h-9.5 w-full justify-center px-2 text-sm"
              >
                <Icon name="sparkles" size={15} />
                乱序入纸
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                seed="home-btn-memo"
                onClick={onCreatePlainMemoSheet}
                className="min-h-9.5 w-full justify-center px-2 text-sm"
              >
                <Icon name="book-open" size={15} className="text-ink-you" />
                新备忘录
              </Button>

              <Button
                type="button"
                variant="default"
                size="sm"
                seed="home-btn-tear"
                onClick={onTriggerTearShare}
                className="min-h-9.5 w-full justify-center px-2 text-sm"
              >
                <Icon name="scissors" size={15} />
                撕下分享
              </Button>
            </div>

            <Tabs
              value={binderTab}
              onValueChange={(v) => {
                setBinderTab(v as BinderFilterTab);
                setPeekingId(null);
              }}
              className="mt-2"
            >
              <TabsList variant="line" className="h-9 w-full justify-between">
                <TabsTrigger value="all" seed="tab-all" className="px-2 text-sm">
                  全部 ({sheets.length})
                </TabsTrigger>
                <TabsTrigger value="open" seed="tab-open" className="px-2 text-sm">
                  待办清单
                </TabsTrigger>
                <TabsTrigger value="memo" seed="tab-memo" className="px-2 text-sm">
                  普通备忘
                </TabsTrigger>
                <TabsTrigger value="private" seed="tab-priv" className="px-2 text-sm">
                  机密牛皮
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </Paper>

          <div className="flex items-center justify-between px-1.5 text-xs text-ink-soft">
            <span className="font-bold text-ink">
              桌面活页叠放 · {filteredSheets.length} 张纸
            </span>
            <span>
              {peekingId ? '再点抽起的纸页打开手写批注' : '点任意纸页抽起预览 · 再点展开整页'}
            </span>
          </div>

          {filteredSheets.length === 0 ? (
            <Paper
              stock="slip"
              rules="ruled"
              edge={{ bottom: 'torn' }}
              shadow="paper"
              tilt={-0.6}
              seed="empty-binder-filter"
              className="p-8 ps-12 text-center font-hand text-sm text-ink-soft"
            >
              该分类下暂无匹配的落纸活页
            </Paper>
          ) : (
            <div
              role="list"
              aria-label="自然散落叠加的打孔活页纸（轻点抽起预览，再点展开整页）"
              style={{ height: `${cascadeHeightPx}px` }}
              className="ts-binder-cascade"
            >
              {filteredSheets.map((cardSheet, idx) => {
                const isPeeking = peekingId === cardSheet.id;
                const isFrontMost = idx === filteredSheets.length - 1;
                const { baseTop, sc } = scatterLayouts[idx];

                let y = baseTop;
                if (peekIdx !== -1 && idx > peekIdx) {
                  y += PEEK_FAN_OPEN_EXTRA_PX;
                }
                if (isPeeking) {
                  y -= 10;
                }

                const sheetTransform = isPeeking
                  ? `translate3d(0px, ${y}px, 0) scale(1.02) rotate(-0.28deg)`
                  : `translate3d(${sc.offsetX}px, ${y}px, 0) rotate(${sc.angleDeg}deg)`;

                return (
                  <div
                    key={cardSheet.id}
                    role="listitem"
                    data-cascade-idx={idx}
                    data-stacked={idx > 0 ? 'true' : undefined}
                    data-peeking={isPeeking ? 'true' : undefined}
                    style={{
                      height: `${SHEET_CASCADE_HEIGHT_PX}px`,
                      zIndex: isPeeking ? 35 : 10 + idx,
                      transform: sheetTransform,
                    }}
                    className="ts-cascade-card"
                  >
                    <BinderSheetItem
                      sheet={cardSheet}
                      index={idx}
                      variant="cascade"
                      isPeeking={isPeeking}
                      isFrontMost={isFrontMost}
                      onActivate={() => handleSheetTap(cardSheet.id)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {mobileView === 'sheet' && (
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <Paper
            as="header"
            stock="paper"
            rules="none"
            edge={{ bottom: 'torn' }}
            shadow="slip"
            tilt={false}
            seed="mobile-detail-topbar"
            className="flex items-center justify-between gap-2 px-3 pt-2 pb-2.5"
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              seed="detail-back-binder"
              onClick={() => onChangeView('binder')}
              aria-label="返回落纸活页夹"
              className="min-h-9 px-2.5 text-sm"
            >
              <Icon name="arrow-left" size={15} />
              活页夹
            </Button>

            <span className="ll-num truncate font-hand text-xs text-ink-muted">
              #{activeSheet.seed}
              {activeSheet.shareMeta ? ` · 协作 v${activeSheet.shareMeta.rev}` : ''}
            </span>

            <Button
              type="button"
              variant="default"
              size="sm"
              seed="detail-tear-btn"
              onClick={onTriggerTearShare}
              className="min-h-9 px-3 text-sm"
            >
              <Icon name="scissors" size={15} />
              撕下分享
            </Button>
          </Paper>

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="secondary"
              size="default"
              seed="detail-open-composer"
              onClick={onOpenComposer}
              className="min-h-10 justify-center text-sm"
            >
              <Icon name="sparkles" size={16} />
              乱序入纸
            </Button>

            <Button
              type="button"
              variant={activeSheet.pinnedToWidget ? 'secondary' : 'outline'}
              size="default"
              seed="detail-pin-widget"
              onClick={onTogglePinWidget}
              className="min-h-10 justify-center text-sm"
            >
              <Icon name="pin" size={15} />
              {activeSheet.pinnedToWidget ? '已钉桌面小组件' : '钉到安卓桌面'}
            </Button>
          </div>

          <SheetCanvas
            sheet={activeSheet}
            mode="owner"
            tearingAnim={tearingAnim}
            tearResetKey={tearResetKey}
            leadMinutes={reminderSettings.leadMinutes}
            onChangeLeadMinutes={onChangeLeadMinutes}
            onUpdateSheet={onUpdateActiveSheet}
            onRequestTearShare={onTriggerTearShare}
            onRequestAddPhoto={onRequestAddPhoto}
            onUndoableDelete={onUndoableDelete}
          />

          {sheets.length > 1 && (
            <div className="flex justify-end pt-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                seed="detail-del-sheet"
                onClick={onDeleteActiveSheet}
                className="text-red"
              >
                <Icon name="trash" size={13} />
                撕毁此张活页
              </Button>
            </div>
          )}
        </div>
      )}

      {mobileView === 'settings' && (
        <SettingsWorkspace
          subPage={settingsSubPage}
          onChangeSubPage={onChangeSettingsSubPage}
          onBackToWorkspace={() => onChangeView('binder')}
          sheets={sheets}
          currentSheet={activeSheet}
          onJumpToSheet={(sheetId) => onSelectSheet(sheetId, true)}
          aiConfig={aiConfig}
          customWords={customWords}
          reminderSettings={reminderSettings}
          lastAudit={lastAudit}
          onSaveReminder={onSaveReminder}
          onSaveAIConfig={onSaveAIConfig}
          onSaveCustomWords={onSaveCustomWords}
          onResetDemoSheets={onResetDemoSheets}
        />
      )}

      <nav
        aria-label="移动端底部主导航"
        className="fixed inset-x-0 bottom-0 z-40"
      >
        <Paper
          stock="paper"
          rules="none"
          edge={{ top: 'torn' }}
          shadow="lift"
          tilt={false}
          seed="mobile-pill-nav"
          className="grid grid-cols-4 items-center gap-1.5 px-3 pt-2.5 pb-[max(0.55rem,env(safe-area-inset-bottom))]"
        >
        <button
          type="button"
          onClick={() => onChangeView('binder')}
          aria-current={mobileView === 'binder' ? 'page' : undefined}
          className={`inline-flex min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xs px-1 font-hand text-xs transition-colors ${
            mobileView === 'binder'
              ? 'bg-hi/80 font-bold text-ink underline decoration-marker decoration-2 underline-offset-2'
              : 'text-ink-soft hover:text-ink'
          }`}
        >
          <Icon name="folder-open" size={18} />
          <span>活页夹</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeView('sheet')}
          aria-current={mobileView === 'sheet' ? 'page' : undefined}
          className={`inline-flex min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xs px-1 font-hand text-xs transition-colors ${
            mobileView === 'sheet'
              ? 'bg-hi/80 font-bold text-ink underline decoration-marker decoration-2 underline-offset-2'
              : 'text-ink-soft hover:text-ink'
          }`}
        >
          <Icon name="file-text" size={18} />
          <span>写活页</span>
        </button>

        <button
          type="button"
          onClick={onOpenComposer}
          className="inline-flex min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xs px-1 font-hand text-xs text-ink-soft transition-colors hover:text-ink"
        >
          <Icon name="sparkles" size={18} />
          <span>乱序入纸</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onChangeSettingsSubPage('hub');
            onChangeView('settings');
          }}
          aria-current={mobileView === 'settings' ? 'page' : undefined}
          className={`inline-flex min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xs px-1 font-hand text-xs transition-colors ${
            mobileView === 'settings'
              ? 'bg-hi/80 font-bold text-ink underline decoration-marker decoration-2 underline-offset-2'
              : 'text-ink-soft hover:text-ink'
          }`}
        >
          <Icon name="settings" size={18} />
          <span>设置</span>
        </button>
        </Paper>
      </nav>
    </div>
  );
}
