import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { QRCodeCanvas } from 'qrcode.react';
import type { PenPresence, ShareOp, TearSheet, WSOutboundEvent } from '@/types/sheet';
import {
  getOrCreatePersona,
  loadSavedCustomStamps,
  savePersona,
  STAMP_PRESETS,
  type CustomStampPreset,
  type StationeryPersona,
} from '@/lib/collab/persona';
import { TearSheetLogoMark } from '@/components/common/TearSheetLogo';
import { NativeModalDialog } from '@/components/ui/NativeModalDialog';
import { Desk } from '@/components/ui/desk';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tally } from '@/components/ui/tally';
import { Mascot } from '@/components/ui/mascot';
import { StampButton, StampSurface } from '@/components/ui/stamp-button';
import { Icon } from '@/components/ui/icon';
import { SheetCanvas } from '@/components/sheet/SheetCanvas';
import { CustomStampBar } from '@/components/sheet/CustomStampBar';
import { renderSheetToHighResPng } from '@/lib/export/sheetCanvasExporter';
import { getApiBaseUrl, getPublicServerOrigin } from '@/lib/native/backendOrigin';
import { registerBackHandler } from '@/lib/native/backNavigation';
import {
  saveImageToAndroidGallery,
  triggerBrowserBlobDownload,
} from '@/lib/native/nativeBridge';
import { formatRemainingRelayDuration } from '@/lib/relay/relayClient';

const UNLOCKED_PWDS_STORAGE_KEY = 'tearsheet_unlocked_share_pwds_v1';

function loadSavedUnlockedPwd(shortId: string): string {
  try {
    const raw = localStorage.getItem(UNLOCKED_PWDS_STORAGE_KEY);
    if (!raw) return '';
    const map = JSON.parse(raw) as Record<string, { pwd: string; savedAt: number }>;
    return map?.[shortId]?.pwd ?? '';
  } catch {
    return '';
  }
}

function saveUnlockedPwd(shortId: string, pwd: string): void {
  if (!pwd) return;
  try {
    const raw = localStorage.getItem(UNLOCKED_PWDS_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, { pwd: string; savedAt: number }>) : {};
    map[shortId] = { pwd, savedAt: Date.now() };
    localStorage.setItem(UNLOCKED_PWDS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

interface CollabSheetPageProps {
  shortId: string;
  onBackToLocalBinder?: () => void;
  onNavigatePublish?: () => void;
}

export function CollabSheetPage({
  shortId,
  onBackToLocalBinder,
  onNavigatePublish,
}: CollabSheetPageProps) {
  const pwdInputId = useId();
  const [persona, setPersona] = useState<StationeryPersona>(() => getOrCreatePersona());
  const [editingNick, setEditingNick] = useState(false);
  const [nickDraft, setNickDraft] = useState(persona.nickname);

  useEffect(() => {
    if (!editingNick) return;
    return registerBackHandler(45, () => {
      setEditingNick(false);
      return true;
    });
  }, [editingNick]);
  const [savedCustomStamps, setSavedCustomStamps] = useState<CustomStampPreset[]>(() =>
    loadSavedCustomStamps(),
  );

  const [sheet, setSheet] = useState<TearSheet | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [allowGuestAppend, setAllowGuestAppend] = useState(false);
  const [rev, setRev] = useState(1);
  const [onlinePens, setOnlinePens] = useState<PenPresence[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [revokedOrMissing, setRevokedOrMissing] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [needsPassword, setNeedsPassword] = useState(false);
  const [unlockedPassword, setUnlockedPassword] = useState('');
  const [passwordDraft, setPasswordDraft] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [copiedForward, setCopiedForward] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);

  const fetchRelaySnapshot = useCallback(
    async (pwdToTry: string, isExplicitAttempt = false) => {
      try {
        const headers: Record<string, string> = {};
        if (pwdToTry) {
          headers['X-Share-Password'] = pwdToTry;
        }
        const res = await fetch(
          `${getApiBaseUrl()}/api/v1/relay/${encodeURIComponent(shortId)}`,
          { headers },
        );
        if (res.status === 401) {
          setNeedsPassword(true);
          setLoading(false);
          if (isExplicitAttempt) {
            setPwdError('访问密码不正确，请核对后重试');
          }
          return false;
        }
        if (!res.ok) {
          setNeedsPassword(false);
          setRevokedOrMissing('这张便签已到截止时间自动销毁，或已被分享者停止分享。');
          setLoading(false);
          return false;
        }
        const data = await res.json();
        setSheet(data.sheet);
        if (typeof data.expiresAt === 'number') setExpiresAt(data.expiresAt);
        setAllowGuestAppend(Boolean(data.allowGuestAppend));
        setRev(data.rev ?? 1);
        setNeedsPassword(false);
        setPwdError(null);
        setUnlockedPassword(pwdToTry);
        if (pwdToTry) {
          saveUnlockedPwd(shortId, pwdToTry);
        }
        setLoading(false);
        return true;
      } catch {
        setRevokedOrMissing('暂时无法连接分享服务器，请检查网络或服务器地址。');
        setLoading(false);
        return false;
      }
    },
    [shortId],
  );

  useEffect(() => {
    setLoading(true);
    setRevokedOrMissing(null);
    setNeedsPassword(false);
    const cachedPwd = loadSavedUnlockedPwd(shortId);
    setUnlockedPassword(cachedPwd);
    setPasswordDraft('');
    setPwdError(null);
    void fetchRelaySnapshot(cachedPwd, false);
  }, [fetchRelaySnapshot, shortId]);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = passwordDraft.trim();
    if (!cleaned) {
      setPwdError('请输入访问密码');
      return;
    }
    setUnlocking(true);
    setPwdError(null);
    try {
      await fetchRelaySnapshot(cleaned, true);
    } finally {
      setUnlocking(false);
    }
  };

  useEffect(() => {
    if (!expiresAt || revokedOrMissing || needsPassword) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNowTick(current);
      if (current >= expiresAt) {
        setSheet(null);
        setRevokedOrMissing('已到设定的截止时间，分享内容已全部自动销毁。');
        wsRef.current?.close();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAt, needsPassword, revokedOrMissing]);

  useEffect(() => {
    if (loading || needsPassword || revokedOrMissing) return;
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (disposed) return;
      const wsBase = getPublicServerOrigin().replace(/^http/i, 'ws');
      const pwdQuery = unlockedPassword
        ? `&pwd=${encodeURIComponent(unlockedPassword)}`
        : '';
      const url = `${wsBase}/api/v1/relay/${encodeURIComponent(
        shortId,
      )}/ws?nick=${encodeURIComponent(persona.nickname)}&color=${encodeURIComponent(
        persona.inkColor,
      )}${pwdQuery}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        setWsConnected(true);
        ws.send(
          JSON.stringify({
            type: 'hello',
            clientId: persona.clientId,
            nickname: persona.nickname,
            inkColor: persona.inkColor,
          }),
        );
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as WSOutboundEvent;
          if (msg.type === 'snapshot' || msg.type === 'sheet_patch') {
            if (msg.sheet) setSheet(msg.sheet);
            if (typeof msg.expiresAt === 'number') setExpiresAt(msg.expiresAt);
            if (typeof msg.rev === 'number') setRev(msg.rev);
            if (typeof msg.allowGuestAppend === 'boolean') {
              setAllowGuestAppend(msg.allowGuestAppend);
            }
            setLoading(false);
          } else if (msg.type === 'presence') {
            setOnlinePens(msg.pens ?? []);
          } else if (msg.type === 'sheet_revoked') {
            setRevokedOrMissing(msg.message || '这张便签已到期或已被分享者停止分享');
            setSheet(null);
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!disposed) {
          retryTimer = setTimeout(connect, 2200);
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      wsRef.current?.close();
    };
  }, [
    loading,
    needsPassword,
    persona.clientId,
    persona.inkColor,
    persona.nickname,
    revokedOrMissing,
    shortId,
    unlockedPassword,
  ]);

  const dispatchOp = useCallback(
    async (partial: Omit<ShareOp, 'opId' | 'actor'>) => {
      const op: ShareOp = {
        ...partial,
        opId: `op_${persona.clientId}_${Date.now().toString(36)}_${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        actor: {
          clientId: persona.clientId,
          nickname: persona.nickname,
          inkColor: persona.inkColor,
        },
      };

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'op', op }));
        return;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (unlockedPassword) {
        headers['X-Share-Password'] = unlockedPassword;
      }
      const res = await fetch(
        `${getApiBaseUrl()}/api/v1/relay/${encodeURIComponent(shortId)}/ops`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(op),
        },
      );
      if (res.ok) {
        const data = await res.json();
        if (data.sheet) setSheet(data.sheet);
        if (data.rev) setRev(data.rev);
      } else if (res.status === 401) {
        setNeedsPassword(true);
      } else if (res.status === 404) {
        setRevokedOrMissing('这张便签已到期或已失效。');
      }
    },
    [persona.clientId, persona.inkColor, persona.nickname, shortId, unlockedPassword],
  );

  const commitNickname = () => {
    setEditingNick(false);
    const cleaned = nickDraft.trim().slice(0, 12) || persona.nickname;
    const updated = { ...persona, nickname: cleaned };
    setPersona(updated);
    savePersona(updated);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'hello',
          clientId: updated.clientId,
          nickname: updated.nickname,
          inkColor: updated.inkColor,
        }),
      );
    }
  };

  const [collabNotice, setCollabNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!collabNotice) return;
    const t = setTimeout(() => setCollabNotice(null), 3200);
    return () => clearTimeout(t);
  }, [collabNotice]);

  const handleDownloadSnapshot = async () => {
    if (!sheet) return;
    const { dataUrl, blob } = await renderSheetToHighResPng(sheet, { dpr: 3 });
    const fileName = `落纸协作单_${(sheet.title.trim() || '便签').slice(0, 14)}.png`;
    if (Capacitor.isNativePlatform()) {
      const res = await saveImageToAndroidGallery(dataUrl, fileName);
      if (res.saved) {
        setCollabNotice('已保存长图到手机相册（Pictures/TearSheet）');
      } else if (res.permissionDenied) {
        setCollabNotice('未授予存储权限，请允许本地存储权限后再试');
      } else {
        setCollabNotice(res.error || '保存长图失败');
      }
      return;
    }
    triggerBrowserBlobDownload(dataUrl, blob, fileName);
    setCollabNotice('已开始下载协作单长图');
  };

  const stampFirstOpenTodo = (label: string, inkColor: string, imageDataUrl?: string) => {
    if (!sheet) return;
    const target =
      sheet.blocks.find((b) => b.type === 'todo' && !b.checked) ??
      sheet.blocks.find((b) => b.type === 'todo') ??
      sheet.blocks[0];
    if (!target) return;
    const newStamp = {
      id: `stm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      label,
      by: persona.nickname,
      byClientId: persona.clientId,
      inkColor,
      imageDataUrl,
      seedOffset: (Date.now() % 83) + 1,
      at: Date.now(),
    };
    setSheet((prev) =>
      prev
        ? {
            ...prev,
            blocks: prev.blocks.map((b) =>
              b.id === target.id ? { ...b, stamps: [...(b.stamps ?? []), newStamp] } : b,
            ),
          }
        : prev,
    );
    void dispatchOp({
      type: 'add_stamp',
      blockId: target.id,
      stamp: newStamp,
    });
  };

  const penCount = Math.max(1, onlinePens.length);
  const shareFullUrl = `${getPublicServerOrigin()}/s/${encodeURIComponent(shortId)}`;

  return (
    <Desk
      as="div"
      objects={false}
      seed={`collab:${shortId}`}
      className="min-h-dvh px-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-16 sm:px-6"
    >
      {/* Top Collaborator Persona Strip */}
      <Paper
        as="header"
        stock="slip"
        rules="none"
        tape="top"
        tapeKind="washi-dots"
        shadow="slip"
        tilt={-0.16}
        seed={`collab-bar:${shortId}`}
        className="mx-auto mb-5 flex max-w-2xl flex-wrap items-center justify-between gap-2 px-3.5 pt-3.5 pb-2.5 sm:px-5"
      >
        <div className="flex items-center gap-2.5">
          {onBackToLocalBinder ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              seed="collab-back-inapp"
              onClick={onBackToLocalBinder}
              className="gap-1 px-2"
            >
              <Icon name="arrow-left" size={14} />
              返回活页夹
            </Button>
          ) : (
            <span className="shrink-0">
              <TearSheetLogoMark size={34} />
            </span>
          )}
          <span
            style={{ backgroundColor: persona.inkColor }}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-white shadow-xs"
          >
            <Icon name="pencil" size={12} />
          </span>
          {editingNick ? (
            <input
              type="text"
              autoFocus
              value={nickDraft}
              onChange={(e) => setNickDraft(e.target.value)}
              onBlur={commitNickname}
              onKeyDown={(e) => e.key === 'Enter' && commitNickname()}
              aria-label="修改协作署名昵称"
              className="w-32 border-b-2 border-ink-you bg-transparent font-hand text-base font-bold text-ink focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setNickDraft(persona.nickname);
                setEditingNick(true);
              }}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1 text-left font-hand text-base font-bold text-ink hover:text-ink-you"
            >
              <span>我的署名：{persona.nickname}</span>
              <Icon name="pencil" size={14} className="text-ink-muted" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 font-hand text-xs">
          {expiresAt && sheet && !needsPassword && (
            <span className="ll-num inline-flex items-center gap-1 rounded-full bg-hi/75 px-2.5 py-1 font-bold text-ink">
              <Icon name="clock" size={13} className="text-marker" />
              <span>剩余 {formatRemainingRelayDuration(expiresAt, nowTick)} 销毁</span>
            </span>
          )}
          {!needsPassword && sheet && (
            <span className="ll-num inline-flex items-center gap-1.5 rounded-full bg-paper-shade/80 px-2.5 py-1 font-bold text-ink-soft">
              {wsConnected ? (
                <Icon name="wifi" size={14} className="text-green" />
              ) : (
                <Icon name="wifi-off" size={14} className="text-ink-muted" />
              )}
              <span>{penCount} 人同看</span>
              <Tally count={penCount} size="sm" tone="blue" seed={`pens:${shortId}`} />
            </span>
          )}

          {sheet && !needsPassword && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                seed={`fwd:${shortId}`}
                onClick={() => setForwardOpen(true)}
                className="min-h-9"
              >
                <Icon name="link" size={14} />
                转发分享
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                seed={`dl:${shortId}`}
                onClick={handleDownloadSnapshot}
                className="min-h-9"
              >
                <Icon name="download" size={14} />
                存长图
              </Button>
            </>
          )}
        </div>
      </Paper>

      {/* Main Content */}
      <main>
        {loading ? (
          <Paper
            stock="card"
            rules="none"
            shadow="card"
            seed="loading-collab"
            className="mx-auto flex max-w-md flex-col items-center gap-2 p-8 text-center"
          >
            <Mascot pose="carry" size={82} seed="loading-stubby" />
            <p className="font-script text-2xl font-bold text-ink">正在展开好友递来的便签…</p>
          </Paper>
        ) : needsPassword ? (
          <Paper
            stock="paper"
            rules="pad"
            edge={{ bottom: 'torn' }}
            tape="top"
            shadow="lift"
            tilt={-0.2}
            seed={`unlock-collab:${shortId}`}
            className="mx-auto max-w-md px-6 pt-7 pb-8"
          >
            <form onSubmit={handleUnlockSubmit} className="space-y-4">
              <div className="flex flex-col items-center gap-2 text-center">
                <Mascot pose="halt" size={76} seed="pwd-stubby" />
                <h1 className="font-script text-2xl font-bold text-ink">
                  这张便签需要访问密码
                </h1>
                <p className="font-hand text-sm text-ink-soft">
                  分享者设置了密码保护，输入正确密码后即可查看与互动。
                </p>
              </div>

              {pwdError && (
                <Paper
                  stock="sticky-pink"
                  rules="none"
                  shadow="slip"
                  tilt={false}
                  role="alert"
                  className="px-3 py-2 text-center font-hand text-xs font-bold text-red"
                >
                  {pwdError}
                </Paper>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor={pwdInputId} className="font-hand text-sm font-bold text-ink">
                    访问密码
                  </Label>
                  <button
                    type="button"
                    aria-pressed={showPwd}
                    onClick={() => setShowPwd((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 font-hand text-xs text-ink-you hover:underline"
                  >
                    <Icon name={showPwd ? 'eye-off' : 'eye'} size={13} />
                    <span>{showPwd ? '隐藏密码' : '显示密码'}</span>
                  </button>
                </div>
                <Input
                  id={pwdInputId}
                  name="collabPassword"
                  type={showPwd ? 'text' : 'password'}
                  autoFocus
                  autoComplete="current-password"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  seed="collab-pwd-in"
                  value={passwordDraft}
                  onChange={(e) => {
                    setPasswordDraft(e.target.value);
                    if (pwdError) setPwdError(null);
                  }}
                  placeholder="请输入分享密码…"
                />
              </div>

              <Button
                type="submit"
                variant="default"
                size="lg"
                disabled={unlocking}
                seed="collab-unlock-btn"
                className="min-h-11 w-full"
              >
                <Icon name="lock" size={15} />
                {unlocking ? '正在验证…' : '输入密码查看'}
              </Button>
            </form>
          </Paper>
        ) : revokedOrMissing || !sheet ? (
          <Paper
            stock="kraft"
            rules="none"
            edge="deckle"
            shadow="lift"
            seed="revoked-collab"
            className="mx-auto flex max-w-md flex-col items-center gap-3 p-8 text-center"
          >
            <Mascot pose="shrug" size={88} seed="revoked-stubby" />
            <h1 className="font-script text-3xl font-bold text-ink">便签已销毁失效</h1>
            <p className="font-hand text-base text-ink-soft">{revokedOrMissing}</p>
            {onBackToLocalBinder ? (
              <Button
                type="button"
                variant="default"
                size="lg"
                seed="go-home-inapp"
                onClick={onBackToLocalBinder}
              >
                <Icon name="arrow-left" size={16} />
                返回我的活页夹
              </Button>
            ) : onNavigatePublish ? (
              <Button
                type="button"
                variant="default"
                size="lg"
                seed="go-publish-new"
                onClick={onNavigatePublish}
              >
                <Icon name="scissors" size={16} />
                发布新的分享链接
              </Button>
            ) : null}
          </Paper>
        ) : (
          <StampSurface max={8} className="mx-auto max-w-2xl overflow-x-clip">
            {collabNotice && (
              <div
                role="status"
                aria-live="polite"
                className="pointer-events-none fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto max-w-md animate-pop"
              >
                <Paper
                  stock="sticky-green"
                  rules="none"
                  shadow="lift"
                  tilt={0.12}
                  seed="collab-toast"
                  className="pointer-events-auto flex items-center justify-between gap-2 px-3.5 py-2 font-hand text-sm font-bold text-ink"
                >
                  <span>{collabNotice}</span>
                  <button
                    type="button"
                    onClick={() => setCollabNotice(null)}
                    className="cursor-pointer px-1 text-xs text-ink-soft"
                  >
                    ×
                  </button>
                </Paper>
              </div>
            )}

            <SheetCanvas
              sheet={sheet}
              mode="collaborator"
              collaboratorPersona={persona}
              allowGuestAppend={allowGuestAppend}
              onCollaboratorToggleTodo={(blockId, checked) =>
                dispatchOp({ type: 'toggle_todo', blockId, checked })
              }
              onCollaboratorStamp={(blockId, label, color, imageDataUrl) => {
                const newStamp = {
                  id: `stm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                  label,
                  by: persona.nickname,
                  byClientId: persona.clientId,
                  inkColor: color ?? persona.inkColor,
                  imageDataUrl,
                  seedOffset: (Date.now() % 83) + 1,
                  at: Date.now(),
                };
                setSheet((prev) =>
                  prev
                    ? {
                        ...prev,
                        blocks: prev.blocks.map((b) =>
                          b.id === blockId ? { ...b, stamps: [...(b.stamps ?? []), newStamp] } : b,
                        ),
                      }
                    : prev,
                );
                void dispatchOp({
                  type: 'add_stamp',
                  blockId,
                  stamp: newStamp,
                });
              }}
              onCollaboratorRemoveStamp={(blockId, stampId) => {
                setSheet((prev) =>
                  prev
                    ? {
                        ...prev,
                        blocks: prev.blocks.map((b) =>
                          b.id === blockId
                            ? { ...b, stamps: (b.stamps ?? []).filter((s) => s.id !== stampId) }
                            : b,
                        ),
                      }
                    : prev,
                );
                void dispatchOp({
                  type: 'remove_stamp',
                  blockId,
                  stampId,
                });
              }}
              onCollaboratorAppendTodo={(todoText) =>
                dispatchOp({
                  type: 'append_todo',
                  todoText,
                })
              }
            />

            {/* Wooden Rubber Stamp Rack + Custom Stamp Text / Image / Color Creator */}
            <Paper
              stock="pad"
              rules="none"
              shadow="card"
              tilt={0.12}
              seed={`stamp-rack:${shortId}`}
              className="ts-deferred-section mt-6 space-y-3 px-3.5 py-3.5 sm:px-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-1 font-hand text-xs text-ink-soft">
                <span className="font-bold text-ink">互动印章台</span>
                <span>轻点木章，或自定义文字与图片盖章（已盖印章点右上角 × 可撤回）</span>
              </div>

              <div className="grid grid-cols-2 place-items-center gap-x-2 gap-y-1 pt-1 sm:flex sm:flex-wrap sm:items-end sm:justify-around">
                {STAMP_PRESETS.map((preset, idx) => (
                  <StampButton
                    key={`wood-preset:${preset.label}`}
                    text={preset.label}
                    sub={persona.nickname}
                    shape={idx === 1 ? 'round' : idx === 3 ? 'burst' : 'rect'}
                    customColor={preset.color}
                    disableSurfaceStrike
                    w={idx === 1 || idx === 3 ? undefined : 104}
                    h={idx === 1 || idx === 3 ? undefined : 40}
                    size={idx === 1 ? 70 : idx === 3 ? 68 : undefined}
                    seed={`wood-${idx + 1}:${shortId}`}
                    onStamp={() => stampFirstOpenTodo(preset.label, preset.color)}
                  >
                    {preset.label}
                  </StampButton>
                ))}

                {savedCustomStamps.slice(0, 4).map((custom, cIdx) => (
                  <StampButton
                    key={custom.id ?? `${custom.label}:${custom.color}:${cIdx}`}
                    text={custom.label || '图片章'}
                    sub={persona.nickname}
                    shape="rect"
                    customColor={custom.color}
                    disableSurfaceStrike
                    w={Math.max(108, Array.from(custom.label || '图片章').length * 18 + 34)}
                    h={40}
                    seed={`wood-custom:${shortId}:${custom.id ?? custom.label}`}
                    onStamp={() =>
                      stampFirstOpenTodo(custom.label, custom.color, custom.imageDataUrl)
                    }
                  >
                    {custom.imageDataUrl && (
                      <img
                        src={custom.imageDataUrl}
                        alt=""
                        className="mr-1.5 size-5 rounded-2xs object-contain"
                      />
                    )}
                    <span>{custom.label || '图片章'}</span>
                  </StampButton>
                ))}
              </div>

              <div className="flex justify-center border-t border-dashed border-pencil-mark/60 pt-2.5">
                <CustomStampBar
                  seed={`collab-custom:${shortId}`}
                  hideQuickButtons
                  onApplyStamp={(label, color, imageDataUrl) => {
                    setSavedCustomStamps(loadSavedCustomStamps());
                    stampFirstOpenTodo(label, color, imageDataUrl);
                  }}
                />
              </div>
            </Paper>

            <div className="mt-4 flex justify-end px-2 font-hand text-xs">
              {onBackToLocalBinder ? (
                <button
                  type="button"
                  onClick={onBackToLocalBinder}
                  className="cursor-pointer font-bold text-ink underline"
                >
                  ← 返回活页夹
                </button>
              ) : onNavigatePublish ? (
                <button
                  type="button"
                  onClick={onNavigatePublish}
                  className="cursor-pointer font-bold text-ink underline"
                >
                  + 发布新的分享链接
                </button>
              ) : null}
            </div>
          </StampSurface>
        )}
      </main>

      <NativeModalDialog
        open={forwardOpen}
        onClose={() => setForwardOpen(false)}
        title="转发这张协作单"
        subtitle="复制链接或让好友扫码即可一起实时勾选、盖章"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 font-hand text-sm">
          <div className="flex justify-center">
            <Paper
              stock="photo"
              rules="none"
              shadow="slip"
              tilt={false}
              className="inline-flex flex-col items-center gap-1.5 p-3"
            >
              <QRCodeCanvas value={shareFullUrl} size={136} level="M" />
              <span className="text-xs text-ink-muted">扫码直接打开本页</span>
            </Paper>
          </div>

          <div className="flex items-center gap-2">
            <Input
              type="text"
              readOnly
              seed="collab-forward-url"
              value={shareFullUrl}
              aria-label="当前协作分享链接"
              className="flex-1 font-mono text-xs"
            />
            <Button
              type="button"
              variant="default"
              size="sm"
              seed="collab-forward-copy"
              onClick={() => {
                void navigator.clipboard?.writeText(shareFullUrl).catch(() => {});
                setCopiedForward(true);
                setTimeout(() => setCopiedForward(false), 1800);
              }}
            >
              <Icon name={copiedForward ? 'check' : 'copy'} size={14} />
              {copiedForward ? '已复制' : '复制链接'}
            </Button>
          </div>
        </div>
      </NativeModalDialog>
    </Desk>
  );
}
