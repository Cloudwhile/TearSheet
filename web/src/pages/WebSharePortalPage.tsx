import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import type { Block, TearSheet } from '@/types/sheet';
import { sanitizeImageToWebP } from '@/lib/privacy/imageSanitizer';
import { parseRelayShareLink } from '@/lib/native/backendOrigin';
import { useWebSingleHistoryGuard } from '@/lib/native/backNavigation';
import {
  destroyRelaySheet,
  formatRemainingRelayDuration,
} from '@/lib/relay/relayClient';
import { TearSheetLogo } from '@/components/common/TearSheetLogo';
import { SheetCanvas } from '@/components/sheet/SheetCanvas';
import { TearShareModal } from '@/components/share/TearShareModal';
import { ConfirmDangerDialog } from '@/components/ui/ConfirmDangerDialog';
import { NativeModalDialog } from '@/components/ui/NativeModalDialog';
import {
  DEFAULT_WORKSPACE_BG_COLOR,
  getDefaultWorkspaceAppearance,
  loadWorkspaceAppearance,
  saveWorkspaceAppearance,
  WORKSPACE_BG_PRESETS,
  type WorkspaceAppearance,
} from '@/lib/theme/workspaceTheme';
import { Desk } from '@/components/ui/desk';
import { Paper } from '@/components/ui/paper';
import { IndexCard, IndexCardContent, IndexCardHeader, IndexCardTitle } from '@/components/ui/index-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/ui/icon';

const WEB_DRAFT_STORAGE_KEY = 'tearsheet_web_compose_draft_v1';
const WEB_PUBLISHED_LINKS_KEY = 'tearsheet_web_published_links_v1';

interface SavedPublishedLink {
  shortId: string;
  title: string;
  shareUrl: string;
  expiresAt: number;
  hasPassword?: boolean;
  ownerToken?: string;
  createdAt: number;
}

function createCleanEmptyDraft(): TearSheet {
  const now = Date.now();
  return {
    id: `web_draft_${now.toString(36)}`,
    seed: Math.floor(Math.random() * 899999) + 100000,
    title: '',
    subtitle: '',
    sheetKind: 'checklist',
    stock: 'lined',
    headerStamp: null,
    stickers: [],
    blocks: [],
    shareMeta: null,
    tornAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function loadSavedWebDraft(): TearSheet {
  try {
    const raw = localStorage.getItem(WEB_DRAFT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TearSheet;
      if (parsed && typeof parsed.id === 'string' && Array.isArray(parsed.blocks)) {
        // Never allow confidential_kraft on web link-publishing portal
        return {
          ...parsed,
          stock: parsed.stock === 'confidential_kraft' ? 'lined' : parsed.stock,
        };
      }
    }
  } catch {
    // ignore
  }
  return createCleanEmptyDraft();
}

function loadActivePublishedLinks(now = Date.now()): SavedPublishedLink[] {
  try {
    const raw = localStorage.getItem(WEB_PUBLISHED_LINKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedPublishedLink[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && item.shortId && item.expiresAt > now);
  } catch {
    return [];
  }
}

function savePublishedLinks(items: SavedPublishedLink[]): void {
  try {
    localStorage.setItem(WEB_PUBLISHED_LINKS_KEY, JSON.stringify(items.slice(0, 20)));
  } catch {
    // ignore
  }
}

interface WebSharePortalPageProps {
  resetDraftKey?: number;
  onOpenCollabShortId: (shortId: string) => void;
}

export function WebSharePortalPage({
  resetDraftKey = 0,
  onOpenCollabShortId,
}: WebSharePortalPageProps) {
  const joinLinkInputId = useId();
  const [draft, setDraft] = useState<TearSheet>(() =>
    resetDraftKey > 0 ? createCleanEmptyDraft() : loadSavedWebDraft(),
  );
  const [publishedLinks, setPublishedLinks] = useState<SavedPublishedLink[]>(() =>
    loadActivePublishedLinks(),
  );
  const [joinLinkText, setJoinLinkText] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [tearingAnim, setTearingAnim] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [qrPreviewLink, setQrPreviewLink] = useState<SavedPublishedLink | null>(null);
  const [undoDelete, setUndoDelete] = useState<Block | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [pendingRevokeItem, setPendingRevokeItem] = useState<SavedPublishedLink | null>(null);
  const [bgModalOpen, setBgModalOpen] = useState(false);
  const [deskAppearance, setDeskAppearance] = useState<WorkspaceAppearance>(() =>
    loadWorkspaceAppearance(),
  );
  const deskBgInputRef = useRef<HTMLInputElement | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const handledResetKeyRef = useRef(0);

  useWebSingleHistoryGuard(
    Boolean(
      shareModalOpen ||
        qrPreviewLink ||
        confirmResetOpen ||
        pendingRevokeItem ||
        bgModalOpen,
    ),
  );

  const executeResetBlankDraft = useCallback(() => {
    const fresh = createCleanEmptyDraft();
    setDraft(fresh);
    setUndoDelete(null);
    setConfirmResetOpen(false);
    try {
      localStorage.setItem(WEB_DRAFT_STORAGE_KEY, JSON.stringify(fresh));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (resetDraftKey > 0 && resetDraftKey !== handledResetKeyRef.current) {
      handledResetKeyRef.current = resetDraftKey;
      executeResetBlankDraft();
    }
  }, [executeResetBlankDraft, resetDraftKey]);

  useEffect(() => {
    if (!undoDelete) return;
    const timer = setTimeout(() => setUndoDelete(null), 4500);
    return () => clearTimeout(timer);
  }, [undoDelete]);

  useEffect(() => {
    if (!joinError) return;
    const timer = setTimeout(() => setJoinError(null), 4500);
    return () => clearTimeout(timer);
  }, [joinError]);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const latestDraftRef = useRef<TearSheet>(draft);
  latestDraftRef.current = draft;
  const draftDirtyRef = useRef(false);

  // Debounced local persistence of the web compose draft + immediate flush on tab hide
  useEffect(() => {
    draftDirtyRef.current = true;
    const timer = setTimeout(() => {
      draftDirtyRef.current = false;
      try {
        localStorage.setItem(WEB_DRAFT_STORAGE_KEY, JSON.stringify(latestDraftRef.current));
      } catch {
        // ignore
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [draft]);

  useEffect(() => {
    const flush = () => {
      if (!draftDirtyRef.current) return;
      draftDirtyRef.current = false;
      try {
        localStorage.setItem(WEB_DRAFT_STORAGE_KEY, JSON.stringify(latestDraftRef.current));
      } catch {
        // ignore
      }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  // Prune expired published share links automatically
  useEffect(() => {
    if (publishedLinks.length === 0) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      setPublishedLinks((prev) => {
        const alive = prev.filter((l) => l.expiresAt > now);
        if (alive.length !== prev.length) {
          savePublishedLinks(alive);
        }
        return alive;
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [publishedLinks.length]);

  const handleUpdateDraft = useCallback((updater: (prev: TearSheet) => TearSheet) => {
    setDraft((prev) => updater(prev));
  }, []);

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const clean = await sanitizeImageToWebP(file);
    setDraft((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      blocks: [
        ...prev.blocks,
        {
          id: `pol_${Date.now().toString(36)}`,
          type: 'polaroid',
          image: {
            localDataUrl: clean.dataUrl,
            width: clean.width,
            height: clean.height,
            caption: '',
            filter: 'normal',
            washiColor: 'amber',
            masks: [],
          },
        },
      ],
    }));
  };

  const triggerPublishModal = () => {
    if (draft.tornAt || draft.shareMeta) {
      setShareModalOpen(true);
      return;
    }
    setTearingAnim(true);
    setDraft((prev) => ({ ...prev, tornAt: Date.now(), updatedAt: Date.now() }));
    setTimeout(() => {
      setTearingAnim(false);
      setShareModalOpen(true);
    }, 480);
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinLinkText.trim();
    if (!cleaned) return;
    const parsed = parseRelayShareLink(cleaned);
    if (parsed) {
      setJoinError(null);
      setJoinLinkText('');
      onOpenCollabShortId(parsed.shortId);
      return;
    }
    if (/^[a-zA-Z0-9_-]{4,40}$/.test(cleaned)) {
      setJoinError(null);
      setJoinLinkText('');
      onOpenCollabShortId(cleaned);
      return;
    }
    setJoinError('未识别到有效的分享链接或短码，请核对后重试');
  };

  const handleRevokePublished = async (item: SavedPublishedLink) => {
    if (item.ownerToken) {
      await destroyRelaySheet(item.shortId, item.ownerToken).catch(() => {});
    }
    setPublishedLinks((prev) => {
      const next = prev.filter((l) => l.shortId !== item.shortId);
      savePublishedLinks(next);
      return next;
    });
    if (draft.shareMeta?.shortId === item.shortId) {
      setDraft((prev) => ({ ...prev, shareMeta: null }));
    }
    setPendingRevokeItem(null);
  };

  const updateDeskAppearance = (patch: Partial<WorkspaceAppearance>) => {
    setDeskAppearance((prev) => saveWorkspaceAppearance({ ...prev, ...patch }));
  };

  const handlePickDeskBgImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const clean = await sanitizeImageToWebP(file, 1440, 0.82);
      updateDeskAppearance({ bgImageDataUrl: clean.dataUrl });
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : '背景图片读取失败，请换一张图片重试');
    }
  };

  const hasCustomDeskBg = Boolean(
    deskAppearance.bgImageDataUrl ||
      deskAppearance.bgColor.toLowerCase() !== DEFAULT_WORKSPACE_BG_COLOR,
  );
  const hasAnyDraftContent = Boolean(draft.title.trim() || draft.subtitle?.trim() || draft.blocks.length > 0);

  return (
    <Desk
      as="div"
      objects={false}
      seed="tearsheet-web-relay-portal"
      className="min-h-dvh px-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-14 sm:px-6"
    >
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        onChange={handlePickPhoto}
        className="hidden"
      />
      <input
        ref={deskBgInputRef}
        type="file"
        accept="image/*,.heic,.heif,.avif,.webp,.bmp"
        onChange={handlePickDeskBgImage}
        className="hidden"
      />

      {/* Top Web Portal Header: Brand + Background + Publish Trigger */}
      <Paper
        as="header"
        stock="paper"
        rules="none"
        edge={{ bottom: 'torn' }}
        shadow="slip"
        tilt={false}
        seed="web-portal-topbar"
        className="mx-auto mb-5 flex max-w-2xl flex-wrap items-center justify-between gap-3 px-4 pt-3 pb-3.5 sm:px-5"
      >
        <TearSheetLogo
          variant="compact"
          subtitle="在线分享发布 · 限时实时协作"
        />

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={hasCustomDeskBg ? 'secondary' : 'outline'}
            size="sm"
            seed="web-desk-bg-btn"
            onClick={() => setBgModalOpen(true)}
            className="min-h-9 text-xs"
          >
            <Icon name="palette" size={14} />
            桌面背景
          </Button>
          {hasAnyDraftContent && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              seed="web-clear-draft"
              onClick={() => setConfirmResetOpen(true)}
              className="min-h-9 text-xs text-ink-soft"
            >
              <Icon name="plus" size={14} />
              清空重写
            </Button>
          )}
          <Button
            type="button"
            variant="default"
            size="default"
            seed="web-publish-btn"
            onClick={triggerPublishModal}
            className="min-h-10"
          >
            <Icon name="scissors" size={15} />
            生成分享链接
          </Button>
        </div>
      </Paper>

      <NativeModalDialog
        open={bgModalOpen}
        onClose={() => setBgModalOpen(false)}
        title="自定义桌面背景"
        subtitle="切换桌面底色或上传自定义壁纸；单张纸面的背景可在下方「纸面背景」中单独设置"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 font-hand text-xs text-ink">
          <div className="space-y-2">
            <span className="block font-bold text-ink">预设桌面底色</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {WORKSPACE_BG_PRESETS.map((preset) => {
                const active =
                  !deskAppearance.bgImageDataUrl &&
                  deskAppearance.bgColor.toLowerCase() === preset.color.toLowerCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateDeskAppearance({ bgColor: preset.color })}
                    className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-xs border px-2.5 py-1.5 text-left transition-transform active:scale-95 ${
                      active
                        ? 'border-ink bg-hi/55 font-bold shadow-xs'
                        : 'border-pencil-mark/60 bg-paper-bright/80 hover:border-ink-soft'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: preset.color }}
                      className="inline-block size-4 shrink-0 rounded-full border border-ink/25"
                    />
                    <span className="min-w-0 flex-1 truncate">{preset.name}</span>
                    {active && <Icon name="check" size={13} className="shrink-0 text-ink" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-pencil-mark/50 pt-3">
            <label className="inline-flex cursor-pointer items-center gap-2 font-bold">
              <span>自选任意底色</span>
              <input
                type="color"
                value={deskAppearance.bgColor}
                onChange={(e) => updateDeskAppearance({ bgColor: e.target.value })}
                className="h-8 w-11 cursor-pointer rounded-xs border border-pencil-mark bg-transparent p-0.5"
              />
              <code className="rounded-xs bg-paper-shade/70 px-1.5 py-0.5 font-mono text-[11px] text-ink-soft">
                {deskAppearance.bgColor}
              </code>
            </label>

            <Button
              type="button"
              variant="secondary"
              size="xs"
              seed="web-desk-upload-img"
              onClick={() => deskBgInputRef.current?.click()}
            >
              <Icon name="image" size={13} />
              {deskAppearance.bgImageDataUrl ? '更换背景图' : '上传背景图'}
            </Button>
          </div>

          {deskAppearance.bgImageDataUrl && (
            <Paper
              stock="slip"
              rules="none"
              shadow="none"
              tilt={false}
              className="space-y-2.5 border border-dashed border-pencil-mark/60 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <img
                    src={deskAppearance.bgImageDataUrl}
                    alt="当前桌面背景预览"
                    className="size-10 rounded-xs border border-pencil-mark/50 object-cover"
                  />
                  <span className="font-bold text-ink">已启用自定义背景图</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  seed="web-desk-rm-img"
                  onClick={() => updateDeskAppearance({ bgImageDataUrl: undefined })}
                  className="text-red"
                >
                  <Icon name="trash" size={12} />
                  移除图片
                </Button>
              </div>

              <label className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-ink-soft">底色柔和遮罩</span>
                <input
                  type="range"
                  min={0.1}
                  max={0.9}
                  step={0.05}
                  value={deskAppearance.bgVeilOpacity}
                  onChange={(e) =>
                    updateDeskAppearance({ bgVeilOpacity: Number(e.target.value) })
                  }
                  className="flex-1 accent-ink"
                />
                <span className="ll-num w-9 text-right text-ink-muted">
                  {Math.round(deskAppearance.bgVeilOpacity * 100)}%
                </span>
              </label>

              <label className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-ink-soft">背景虚化程度</span>
                <input
                  type="range"
                  min={0}
                  max={16}
                  step={1}
                  value={deskAppearance.bgBlurPx}
                  onChange={(e) =>
                    updateDeskAppearance({ bgBlurPx: Number(e.target.value) })
                  }
                  className="flex-1 accent-ink"
                />
                <span className="ll-num w-9 text-right text-ink-muted">
                  {deskAppearance.bgBlurPx}px
                </span>
              </label>
            </Paper>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-dashed border-pencil-mark/50 pt-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              seed="web-desk-reset-bg"
              disabled={!hasCustomDeskBg}
              onClick={() =>
                setDeskAppearance(saveWorkspaceAppearance(getDefaultWorkspaceAppearance()))
              }
            >
              恢复默认背景
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              seed="web-desk-done-bg"
              onClick={() => setBgModalOpen(false)}
            >
              完成
            </Button>
          </div>
        </div>
      </NativeModalDialog>

      <main className="mx-auto max-w-2xl space-y-5">
        {/* Quick Open / Forward Existing Share Link */}
        <Paper
          stock="slip"
          rules="none"
          shadow="slip"
          tilt={false}
          seed="web-join-link-bar"
          className="px-4 py-3"
        >
          <form onSubmit={handleJoinSubmit} className="flex flex-wrap items-center gap-2">
            <label htmlFor={joinLinkInputId} className="sr-only">
              输入分享链接或短码打开协作单
            </label>
            <Input
              id={joinLinkInputId}
              type="text"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              seed="web-join-link-in"
              value={joinLinkText}
              onChange={(e) => {
                setJoinLinkText(e.target.value);
                if (joinError) setJoinError(null);
              }}
              placeholder="粘贴好友发来的分享链接或短码，直接进入协作…"
              className="min-w-[13rem] flex-1 text-sm"
            />
            <Button
              type="submit"
              variant="secondary"
              size="default"
              disabled={!joinLinkText.trim()}
              seed="web-join-link-go"
              className="min-h-10"
            >
              <Icon name="arrow-up-right" size={15} />
              打开协作单
            </Button>
          </form>
          {joinError && (
            <p role="alert" className="mt-1.5 font-hand text-xs font-bold text-red">
              {joinError}
            </p>
          )}
        </Paper>

        {undoDelete && (
          <Paper
            stock="sticky-yellow"
            rules="none"
            shadow="slip"
            tilt={false}
            role="status"
            className="flex items-center justify-between gap-2 px-3.5 py-2 font-hand text-xs font-bold text-ink"
          >
            <span>已删除一条内容</span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => {
                  const restored = undoDelete;
                  setUndoDelete(null);
                  setDraft((prev) => ({
                    ...prev,
                    updatedAt: Date.now(),
                    blocks: [...prev.blocks, restored],
                  }));
                }}
              >
                <Icon name="undo-2" size={12} />
                撤回恢复
              </Button>
              <button
                type="button"
                onClick={() => setUndoDelete(null)}
                className="cursor-pointer px-1 text-ink-soft hover:text-ink"
              >
                关闭
              </button>
            </div>
          </Paper>
        )}

        {/* Compose Sheet for Link Publishing (auto-saved locally in browser) */}
        <SheetCanvas
          sheet={draft}
          mode="owner"
          allowConfidentialStock={false}
          tearingAnim={tearingAnim}
          onUpdateSheet={handleUpdateDraft}
          onRequestTearShare={triggerPublishModal}
          onRequestAddPhoto={() => photoInputRef.current?.click()}
          onUndoableDelete={(b) => setUndoDelete(b)}
        />

        {/* Locally Saved Active Published Links (Forward / Copy / Open / Revoke) */}
        {publishedLinks.length > 0 && (
          <IndexCard
            as="section"
            hole={false}
            flag="sky"
            stack={1}
            tilt={0.1}
            seed="web-published-links"
            className="min-h-0 max-w-none space-y-3 px-4 pt-3.5 pb-5 text-sm leading-6 sm:px-5"
          >
            <IndexCardHeader className="h-auto pb-0.5">
              <IndexCardTitle className="flex items-center gap-2 text-[1.35rem]">
                <Icon name="link" size={17} className="text-ink-you" />
                本机已发布的有效链接
              </IndexCardTitle>
              <Badge variant="outline" size="sm" seed="pub-cnt">
                到期自动清除
              </Badge>
            </IndexCardHeader>

            <IndexCardContent className="space-y-2.5">
              {publishedLinks.map((item) => (
                <Paper
                  key={item.shortId}
                  stock="slip"
                  rules="none"
                  shadow="slip"
                  tilt={false}
                  seed={`pub-row:${item.shortId}`}
                  className="space-y-2 px-3.5 py-2.5 font-hand text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-ink">
                        {item.title || '无标题分享单'}
                      </span>
                      {item.hasPassword && (
                        <Badge variant="default" size="sm" seed={`pwd:${item.shortId}`}>
                          <Icon name="lock" size={10} />
                          密码保护
                        </Badge>
                      )}
                    </div>
                    <span className="ll-num rounded-xs bg-hi/70 px-2 py-0.5 font-bold text-ink">
                      剩余 {formatRemainingRelayDuration(item.expiresAt, nowTick)} 销毁
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code className="min-w-0 flex-1 truncate rounded-xs bg-paper-shade/70 px-2 py-1 font-mono text-[11px] text-ink-soft">
                      {item.shareUrl}
                    </code>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="default"
                        size="xs"
                        seed={`cp:${item.shortId}`}
                        onClick={() => {
                          void navigator.clipboard?.writeText(item.shareUrl).catch(() => {});
                          setCopiedId(item.shortId);
                          setTimeout(() => setCopiedId(null), 1800);
                        }}
                      >
                        <Icon name={copiedId === item.shortId ? 'check' : 'copy'} size={12} />
                        {copiedId === item.shortId ? '已复制' : '复制转发'}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        seed={`qr:${item.shortId}`}
                        onClick={() =>
                          setQrPreviewLink((prev) =>
                            prev?.shortId === item.shortId ? null : item,
                          )
                        }
                      >
                        二维码
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        seed={`go:${item.shortId}`}
                        onClick={() => onOpenCollabShortId(item.shortId)}
                      >
                        进入协作
                      </Button>
                      {item.ownerToken && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          seed={`rev:${item.shortId}`}
                          onClick={() => setPendingRevokeItem(item)}
                          className="text-red"
                        >
                          销毁
                        </Button>
                      )}
                    </div>
                  </div>

                  {qrPreviewLink?.shortId === item.shortId && (
                    <div className="flex justify-center pt-1.5">
                      <Paper
                        stock="photo"
                        rules="none"
                        shadow="slip"
                        tilt={false}
                        className="inline-flex flex-col items-center gap-1 p-2.5"
                      >
                        <QRCodeCanvas value={item.shareUrl} size={116} level="M" />
                        <span className="text-[11px] text-ink-muted">扫码即可打开协作并转发</span>
                      </Paper>
                    </div>
                  )}
                </Paper>
              ))}
            </IndexCardContent>
          </IndexCard>
        )}
      </main>

      <TearShareModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        sheet={draft}
        onRequestAddPhoto={() => photoInputRef.current?.click()}
        onOpenCollabShortId={onOpenCollabShortId}
        onStartNewDraft={() => {
          setShareModalOpen(false);
          executeResetBlankDraft();
        }}
        onShareUpdated={(meta) => {
          const currentTitle = latestDraftRef.current.title.trim() || '无标题分享单';
          setDraft((prev) => ({ ...prev, shareMeta: meta }));
          if (meta) {
            setPublishedLinks((prev) => {
              const existing = prev.find((p) => p.shortId === meta.shortId);
              const entry: SavedPublishedLink = {
                shortId: meta.shortId,
                title: currentTitle,
                shareUrl: meta.shareUrl,
                expiresAt: meta.expiresAt,
                hasPassword: meta.hasPassword,
                ownerToken: meta.ownerToken ?? existing?.ownerToken,
                createdAt: existing?.createdAt ?? Date.now(),
              };
              const deduped = [entry, ...prev.filter((p) => p.shortId !== meta.shortId)];
              savePublishedLinks(deduped);
              return deduped;
            });
          }
        }}
      />

      <ConfirmDangerDialog
        open={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        title="确认清空当前内容并重写？"
        description="当前便签草稿将被清空以便编写新内容（下方「本机已发布的有效链接」不会受影响）。"
        previewText={draft.title.trim() || `${draft.blocks.length} 条内容`}
        confirmLabel="确认清空重写"
        onConfirm={executeResetBlankDraft}
      />

      <ConfirmDangerDialog
        open={Boolean(pendingRevokeItem)}
        onClose={() => setPendingRevokeItem(null)}
        title="确认立即销毁该分享链接？"
        description="销毁后对应的分享链接与二维码将立即失效，其他人将无法再打开或协作。"
        previewText={pendingRevokeItem?.title}
        confirmLabel="确认销毁"
        onConfirm={() => {
          if (pendingRevokeItem) {
            void handleRevokePublished(pendingRevokeItem);
          }
        }}
      />
    </Desk>
  );
}
