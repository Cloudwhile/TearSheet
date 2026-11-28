import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AIConfig,
  Block,
  PrivacyAuditSnapshot,
  ReminderSettings,
  TearSheet,
} from '@/types/sheet';
import type { StationeryPersona } from '@/lib/collab/persona';
import type { VersionReleaseNote } from '@/lib/about/aboutCatalog';
import type { ApkUpdateProgressPayload } from '@/lib/native/nativeBridge';
import type { ActiveAlarmAlert } from '@/lib/reminder/deadlineAlarm';
import { TearSheetLogo } from '@/components/common/TearSheetLogo';
import { registerBackHandler } from '@/lib/native/backNavigation';
import { useVisualViewportKeyboard } from '@/hooks/useVisualViewportKeyboard';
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

const SHEET_CASCADE_HEIGHT_PX = 184;
const PEEK_FAN_OPEN_EXTRA_PX = 120;

interface MobileBinderWorkspaceProps {
  sheets: TearSheet[];
  activeSheet: TearSheet | undefined;
  mobileView: MobileTabView;
  settingsSubPage: SettingsSubPage;
  onChangeSettingsSubPage: (sub: SettingsSubPage) => void;
  tearingAnim: boolean;
  tearResetKey: number;
  statusBanner: string | null;
  activeAlarms: ActiveAlarmAlert[];
  isAlarmRinging?: boolean;
  persona?: StationeryPersona;
  onSavePersona?: (next: StationeryPersona) => void;
  aiConfig: AIConfig;
  customWords: string[];
  reminderSettings: ReminderSettings;
  lastAudit: PrivacyAuditSnapshot | null;
  updateProgress?: ApkUpdateProgressPayload | null;
  onStartBackgroundUpdate?: (release: VersionReleaseNote) => void;
  onChangeLeadMinutes: (mins: number) => void;
  onSaveReminder: (next: ReminderSettings) => void;
  onSaveAIConfig: (next: AIConfig) => void;
  onSaveCustomWords: (nextWords: string[]) => void;
  onImportBackupSheets: (imported: TearSheet[]) => void;
  onClearAllSheets: () => void;
  onOpenShareLink: (rawLink: string) => { ok: boolean; error?: string };
  onDismissAlarm: (alarmKey: string) => void;
  onDismissBanner: () => void;
  onChangeView: (view: MobileTabView) => void;
  onOpenAppearanceSettings?: () => void;
  onBackFromSheet?: () => void;
  onBackFromSettingsSubPage?: () => void;
  settingsSubPageBackLabel?: string;
  onSelectSheet: (id: string, openDetail?: boolean) => void;
  onCreateBlankSheet: () => void;
  onCreatePlainMemoSheet: () => void;
  onDeleteActiveSheet: () => void;
  onOpenComposer: () => void;
  onOpenCameraIngest: () => void;
  onTriggerTearShare: () => void;
  onReattachClip?: () => void;
  onTogglePinWidget: () => void;
  onRequestAddWidget?: () => void;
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
  tearingAnim,
  tearResetKey,
  statusBanner,
  activeAlarms,
  isAlarmRinging = false,
  persona,
  onSavePersona,
  aiConfig,
  customWords,
  reminderSettings,
  lastAudit,
  updateProgress,
  onStartBackgroundUpdate,
  onChangeLeadMinutes,
  onSaveReminder,
  onSaveAIConfig,
  onSaveCustomWords,
  onImportBackupSheets,
  onClearAllSheets,
  onOpenShareLink,
  onDismissAlarm,
  onDismissBanner,
  onChangeView,
  onOpenAppearanceSettings,
  onBackFromSheet,
  onBackFromSettingsSubPage,
  settingsSubPageBackLabel,
  onSelectSheet,
  onCreateBlankSheet,
  onCreatePlainMemoSheet,
  onDeleteActiveSheet,
  onOpenComposer,
  onOpenCameraIngest,
  onTriggerTearShare,
  onReattachClip,
  onTogglePinWidget,
  onRequestAddWidget,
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
  const { isKeyboardOpen, hasEditableFocus } = useVisualViewportKeyboard();
  const hideBottomNav =
    mobileView === 'sheet' ||
    (mobileView === 'settings' && settingsSubPage !== 'hub') ||
    isKeyboardOpen ||
    hasEditableFocus;
  const visitedViewsRef = useRef<Set<MobileTabView>>(new Set([mobileView]));
  visitedViewsRef.current.add(mobileView);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      typeof window.scrollTo === 'function' &&
      !/jsdom/i.test(window.navigator?.userAgent ?? '')
    ) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [mobileView]);

  useEffect(() => {
    if (mobileView !== 'binder' || (!searchOpen && !peekingId)) return;
    return registerBackHandler(20, () => {
      if (searchOpen) {
        setSearchOpen(false);
        setBinderQuery('');
        return true;
      }
      if (peekingId) {
        setPeekingId(null);
        return true;
      }
      return false;
    });
  }, [mobileView, peekingId, searchOpen]);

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
    let accY = 12;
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

  const handleSheetTap = (sheetId: string, isFrontMost = false) => {
    if (peekingId === sheetId || isFrontMost) {
      setPeekingId(null);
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
    <div
      className={`mx-auto flex min-h-[calc(100dvh-1rem)] w-full min-w-0 max-w-lg flex-col ${
        hideBottomNav ? 'pb-6' : 'pb-24'
      } lg:hidden`}
    >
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
            <Icon
              name="bell"
              size={17}
              className={`shrink-0 ${isAlarmRinging ? 'animate-bounce text-red' : 'text-marker'}`}
            />
            <span className="font-bold">
              {isAlarmRinging ? '响铃中：' : '到期提醒：'}
              {al.title} 将在 {al.leadMinutes} 分钟内截止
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

      {/* statusBanner is rendered as a non-layout-shifting floating toast by StudioPage */}

      {visitedViewsRef.current.has('binder') && (
        <div
          data-inactive={mobileView !== 'binder' ? 'true' : undefined}
          inert={mobileView !== 'binder' ? true : undefined}
          className="ts-tab-panel flex flex-1 flex-col gap-3"
        >
          <Paper
            as="header"
            stock="paper"
            rules="none"
            edge={{ bottom: 'torn' }}
            shadow="slip"
            tilt={-0.1}
            seed="mobile-top-paper-bar"
            className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-3"
          >
            <TearSheetLogo variant="compact" />
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                seed="m-btn-appearance"
                onClick={() => {
                  if (onOpenAppearanceSettings) {
                    onOpenAppearanceSettings();
                  } else {
                    onChangeSettingsSubPage('appearance');
                    onChangeView('settings');
                  }
                }}
                title="自定义背景颜色与背景图片"
                aria-label="自定义背景颜色与背景图片"
                className="size-9"
              >
                <Icon name="palette" size={17} />
              </Button>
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
            </div>
          </Paper>

          <Paper
            stock="paper"
            rules="none"
            edge={{ bottom: 'torn' }}
            tape="top"
            shadow="paper"
            tilt={0.15}
            seed="mobile-capture-card"
            className="px-3.5 pt-4 pb-3"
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
                    placeholder="输入关键词筛选活页…"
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
                    placeholder="随手记一条待办，回车添入当前页…"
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
                      aria-label="拍照或选择图片入纸"
                    >
                      <Icon name="camera" size={17} className="text-ink-soft" />
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
              </form>
            )}

            <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-dashed border-line-soft pt-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                seed="home-btn-checklist"
                onClick={onCreateBlankSheet}
                className="min-h-9 w-full justify-center px-2 text-sm"
              >
                <Icon name="plus" size={15} />
                新待办页
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                seed="home-btn-memo"
                onClick={onCreatePlainMemoSheet}
                className="min-h-9 w-full justify-center px-2 text-sm"
              >
                <Icon name="book-open" size={15} className="text-ink-you" />
                新备忘录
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

          {filteredSheets.length === 0 ? (
            <Paper
              stock="slip"
              rules="pad"
              edge={{ bottom: 'torn' }}
              shadow="paper"
              tilt={-0.2}
              seed="empty-binder-filter"
              className="p-8 text-center font-hand text-sm text-ink-soft"
            >
              {sheets.length === 0
                ? '还没有便签，点击上方「新待办页」「新备忘录」或底部「智能入纸」开始记录'
                : '该分类下暂无便签'}
            </Paper>
          ) : (
            <div
              role="list"
              aria-label="活页夹纸堆"
              style={{ height: `${cascadeHeightPx}px` }}
              className="ts-binder-cascade mt-1"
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
                  ? `translate3d(0px, ${y}px, 0) scale(1.015) rotate(-0.24deg)`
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
                      onActivate={() => handleSheetTap(cardSheet.id, isFrontMost)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {visitedViewsRef.current.has('sheet') && (
        <div
          data-inactive={mobileView !== 'sheet' ? 'true' : undefined}
          inert={mobileView !== 'sheet' ? true : undefined}
          className="ts-tab-panel flex min-w-0 flex-1 flex-col gap-2.5"
        >
          {!activeSheet ? (
            <Paper
              stock="paper"
              rules="pad"
              edge={{ bottom: 'torn' }}
              shadow="paper"
              tilt={false}
              seed="mobile-empty-sheet-stage"
              className="mt-2 space-y-4 px-5 py-10 text-center font-hand"
            >
              <p className="font-script text-2xl font-bold text-ink">当前还没有便签</p>
              <p className="text-sm text-ink-soft">新建一张待办清单或随笔备忘录，所有内容自动保存在本机。</p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="default"
                  seed="empty-back-binder"
                  onClick={() => (onBackFromSheet ? onBackFromSheet() : onChangeView('binder'))}
                >
                  <Icon name="arrow-left" size={15} />
                  返回活页夹
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="default"
                  seed="empty-new-todo"
                  onClick={onCreateBlankSheet}
                >
                  <Icon name="plus" size={15} />
                  新建待办页
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="default"
                  seed="empty-new-memo"
                  onClick={onCreatePlainMemoSheet}
                >
                  <Icon name="book-open" size={15} />
                  新建备忘录
                </Button>
              </div>
            </Paper>
          ) : (
            <>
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
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    seed="detail-back-binder"
                    onClick={() => (onBackFromSheet ? onBackFromSheet() : onChangeView('binder'))}
                    aria-label="返回活页夹"
                    title="返回活页夹"
                    className="size-9 shrink-0"
                  >
                    <Icon name="arrow-left" size={16} />
                  </Button>
                  <Button
                    type="button"
                    variant={activeSheet.pinnedToWidget ? 'secondary' : 'outline'}
                    size="sm"
                    seed="detail-pin-widget"
                    onClick={onTogglePinWidget}
                    className="min-h-9 px-2.5 text-xs sm:text-sm"
                  >
                    <Icon name="pin" size={14} />
                    {activeSheet.pinnedToWidget ? '已钉小组件' : '钉到桌面'}
                  </Button>
                  {activeSheet.pinnedToWidget && onRequestAddWidget && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      seed="detail-add-widget-launcher"
                      onClick={onRequestAddWidget}
                      title="向手机桌面请求添加落纸小组件"
                      className="min-h-9 px-2 text-xs text-ink-you"
                    >
                      <Icon name="plus" size={13} />
                      添加组件
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {Boolean(activeSheet.tornAt || activeSheet.shareMeta) &&
                    !activeSheet.shareMeta &&
                    onReattachClip && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        seed="detail-reattach-clip"
                        onClick={onReattachClip}
                        className="min-h-9 px-2 text-xs text-ink-soft"
                      >
                        夹回板夹
                      </Button>
                    )}

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    seed="detail-del-sheet"
                    onClick={onDeleteActiveSheet}
                    aria-label="删除当前活页"
                    className="size-9 text-red"
                  >
                    <Icon name="trash" size={15} />
                  </Button>

                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    seed="detail-tear-btn"
                    onClick={onTriggerTearShare}
                    className="min-h-9 px-3 text-sm"
                  >
                    <Icon
                      name={activeSheet.tornAt || activeSheet.shareMeta ? 'link' : 'scissors'}
                      size={15}
                    />
                    {activeSheet.tornAt || activeSheet.shareMeta ? '分享便签' : '撕下分享'}
                  </Button>
                </div>
              </Paper>

              <SheetCanvas
                sheet={activeSheet}
                mode="owner"
                ownerPersona={persona}
                tearingAnim={tearingAnim}
                tearResetKey={tearResetKey}
                leadMinutes={reminderSettings.leadMinutes}
                onChangeLeadMinutes={onChangeLeadMinutes}
                onUpdateSheet={onUpdateActiveSheet}
                onRequestTearShare={onTriggerTearShare}
                onRequestAddPhoto={onRequestAddPhoto}
                onUndoableDelete={onUndoableDelete}
              />
            </>
          )}
        </div>
      )}

      {visitedViewsRef.current.has('settings') && (
        <div
          data-inactive={mobileView !== 'settings' ? 'true' : undefined}
          inert={mobileView !== 'settings' ? true : undefined}
          className="ts-tab-panel"
        >
          <SettingsWorkspace
            subPage={settingsSubPage}
            onChangeSubPage={onChangeSettingsSubPage}
            onBackToWorkspace={() => onChangeView('binder')}
            onBackFromSubPage={onBackFromSettingsSubPage}
            subPageBackLabel={settingsSubPageBackLabel}
            sheets={sheets}
            currentSheet={activeSheet}
            onJumpToSheet={(sheetId) => onSelectSheet(sheetId, true)}
            persona={persona}
            onSavePersona={onSavePersona}
            aiConfig={aiConfig}
            customWords={customWords}
            reminderSettings={reminderSettings}
            lastAudit={lastAudit}
            onSaveReminder={onSaveReminder}
            onSaveAIConfig={onSaveAIConfig}
            onSaveCustomWords={onSaveCustomWords}
            onImportBackupSheets={onImportBackupSheets}
            onClearAllSheets={onClearAllSheets}
            updateProgress={updateProgress}
            onStartBackgroundUpdate={onStartBackgroundUpdate}
            onOpenShareLink={onOpenShareLink}
          />
        </div>
      )}

      <nav
        aria-label="移动端底部主导航"
        inert={hideBottomNav ? true : undefined}
        className={`fixed inset-x-0 bottom-0 z-40 transition-transform duration-150 ease-out ${
          hideBottomNav
            ? 'pointer-events-none translate-y-full opacity-0'
            : 'translate-y-0 opacity-100'
        }`}
      >
        <Paper
          stock="paper"
          rules="none"
          edge={{ top: 'torn' }}
          shadow="lift"
          tilt={false}
          seed="mobile-pill-nav"
          className="grid grid-cols-3 items-center gap-1.5 px-3 pt-2.5 pb-[max(0.55rem,env(safe-area-inset-bottom))]"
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
            onClick={onOpenComposer}
            className="inline-flex min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xs px-1 font-hand text-xs text-ink-soft transition-colors hover:text-ink"
          >
            <Icon name="sparkles" size={18} />
            <span>智能入纸</span>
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
