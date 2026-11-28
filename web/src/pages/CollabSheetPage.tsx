import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PenPresence, ShareOp, TearSheet, WSOutboundEvent } from '@/types/sheet';
import {
  getOrCreatePersona,
  savePersona,
  type StationeryPersona,
} from '@/lib/collab/persona';
import { TearSheetLogoMark } from '@/components/common/TearSheetLogo';
import { Desk } from '@/components/ui/desk';
import { Paper } from '@/components/ui/paper';
import { Button } from '@/components/ui/button';
import { Tally } from '@/components/ui/tally';
import { Mascot } from '@/components/ui/mascot';
import { StampButton, StampSurface } from '@/components/ui/stamp-button';
import { Icon } from '@/components/ui/icon';
import { SheetCanvas } from '@/components/sheet/SheetCanvas';
import { renderSheetToHighResPng } from '@/lib/export/sheetCanvasExporter';
import { getApiBaseUrl, getPublicServerOrigin } from '@/lib/native/backendOrigin';
import { formatRemainingRelayDuration } from '@/lib/relay/relayClient';

interface CollabSheetPageProps {
  shortId: string;
}

export function CollabSheetPage({ shortId }: CollabSheetPageProps) {
  const [persona, setPersona] = useState<StationeryPersona>(() => getOrCreatePersona());
  const [editingNick, setEditingNick] = useState(false);
  const [nickDraft, setNickDraft] = useState(persona.nickname);

  const [sheet, setSheet] = useState<TearSheet | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [allowGuestAppend, setAllowGuestAppend] = useState(false);
  const [rev, setRev] = useState(1);
  const [onlinePens, setOnlinePens] = useState<PenPresence[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [revokedOrMissing, setRevokedOrMissing] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/v1/relay/${encodeURIComponent(shortId)}`);
        if (!res.ok) {
          if (!cancelled) {
            setRevokedOrMissing('这张落纸已到达截止时间自动销毁，或已被机主撕毁作废。');
            setLoading(false);
          }
          return;
        }
        const data = await res.json();
        if (!cancelled) {
          setSheet(data.sheet);
          if (typeof data.expiresAt === 'number') setExpiresAt(data.expiresAt);
          setAllowGuestAppend(Boolean(data.allowGuestAppend));
          setRev(data.rev ?? 1);
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setRevokedOrMissing('网络连接失败，请稍后重试。');
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shortId]);

  useEffect(() => {
    if (!expiresAt || revokedOrMissing) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNowTick(current);
      if (current >= expiresAt) {
        setSheet(null);
        setRevokedOrMissing('已到达客户端设定的截止时间，中继图文内容已全部销毁。');
        wsRef.current?.close();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAt, revokedOrMissing]);

  useEffect(() => {
    if (revokedOrMissing) return;
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (disposed) return;
      const wsBase = getPublicServerOrigin().replace(/^http/i, 'ws');
      const url = `${wsBase}/api/v1/relay/${encodeURIComponent(
        shortId,
      )}/ws?nick=${encodeURIComponent(persona.nickname)}&color=${encodeURIComponent(
        persona.inkColor,
      )}`;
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
            setRevokedOrMissing(msg.message || '已到达截止时间或已被机主销毁');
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
  }, [shortId, persona.clientId, persona.inkColor, persona.nickname, revokedOrMissing]);

  const dispatchOp = useCallback(
    async (partial: Omit<ShareOp, 'opId' | 'actor'>) => {
      const op: ShareOp = {
        ...partial,
        opId: `op_${persona.clientId}_${Date.now().toString(36)}_${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        actor: {
          nickname: persona.nickname,
          inkColor: persona.inkColor,
        },
      };

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'op', op }));
        return;
      }

      const res = await fetch(`${getApiBaseUrl()}/api/v1/relay/${encodeURIComponent(shortId)}/ops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(op),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.sheet) setSheet(data.sheet);
        if (data.rev) setRev(data.rev);
      } else if (res.status === 404) {
        setRevokedOrMissing('这张落纸已到期或被撕毁失效。');
      }
    },
    [persona.clientId, persona.inkColor, persona.nickname, shortId],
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

  const handleDownloadSnapshot = async () => {
    if (!sheet) return;
    const { dataUrl } = await renderSheetToHighResPng(sheet, { dpr: 3 });
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `落纸协作单_${sheet.title.slice(0, 14)}.png`;
    a.click();
  };

  const stampFirstOpenTodo = (label: string, inkColor: string) => {
    if (!sheet) return;
    const target =
      sheet.blocks.find((b) => b.type === 'todo' && !b.checked) ??
      sheet.blocks.find((b) => b.type === 'todo') ??
      sheet.blocks[0];
    if (!target) return;
    void dispatchOp({
      type: 'add_stamp',
      blockId: target.id,
      stamp: {
        id: `stm_${Date.now().toString(36)}`,
        label,
        by: persona.nickname,
        inkColor,
        seedOffset: (Date.now() % 83) + 1,
        at: Date.now(),
      },
    });
  };

  const penCount = Math.max(1, onlinePens.length);

  return (
    <Desk
      as="div"
      objects={['pencil', 'clips', 'coffee']}
      seed={`collab:${shortId}`}
      className="min-h-dvh px-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-16 sm:px-6"
    >
      {/* Top Washi Collaborator Persona Strip */}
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
          <a href="/" aria-label="返回落纸首页" className="shrink-0">
            <TearSheetLogoMark size={34} />
          </a>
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
              <span>我的笔名：{persona.nickname}</span>
              <Icon name="pencil" size={14} className="text-ink-muted" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 font-hand text-xs">
          {expiresAt && sheet && (
            <span className="ll-num inline-flex items-center gap-1 rounded-full bg-hi/75 px-2.5 py-1 font-bold text-ink">
              <Icon name="clock" size={13} className="text-marker" />
              <span>剩余 {formatRemainingRelayDuration(expiresAt, nowTick)} 销毁</span>
            </span>
          )}
          <span className="ll-num inline-flex items-center gap-1.5 rounded-full bg-paper-shade/80 px-2.5 py-1 font-bold text-ink-soft">
            {wsConnected ? (
              <Icon name="wifi" size={14} className="text-green" />
            ) : (
              <Icon name="wifi-off" size={14} className="text-ink-muted" />
            )}
            <span>{penCount} 支笔同看</span>
            <Tally count={penCount} size="sm" tone="blue" seed={`pens:${shortId}`} />
            <span>· v{rev}</span>
          </span>

          {sheet && (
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
            <Mascot pose="carry" size={82} tier="hi" seed="loading-stubby" />
            <p className="font-script text-2xl font-bold text-ink">正在展开好友递来的落纸…</p>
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
            <Mascot pose="shrug" size={88} tier="hi" seed="revoked-stubby" />
            <h1 className="font-script text-3xl font-bold text-ink">落纸已化作纸屑</h1>
            <p className="font-hand text-base text-ink-soft">{revokedOrMissing}</p>
            <Button asChild variant="default" size="lg" seed="go-home">
              <a href="/">
                <Icon name="sparkles" size={16} />
                打开我的落纸活页本
              </a>
            </Button>
          </Paper>
        ) : (
          <StampSurface max={6} className="mx-auto max-w-2xl overflow-x-clip">
            <SheetCanvas
              sheet={sheet}
              mode="collaborator"
              allowGuestAppend={allowGuestAppend}
              onCollaboratorToggleTodo={(blockId, checked) =>
                dispatchOp({ type: 'toggle_todo', blockId, checked })
              }
              onCollaboratorStamp={(blockId, label, color) =>
                dispatchOp({
                  type: 'add_stamp',
                  blockId,
                  stamp: {
                    id: `stm_${Date.now().toString(36)}`,
                    label,
                    by: persona.nickname,
                    inkColor: color ?? persona.inkColor,
                    seedOffset: (Date.now() % 83) + 1,
                    at: Date.now(),
                  },
                })
              }
              onCollaboratorAppendTodo={(todoText) =>
                dispatchOp({
                  type: 'append_todo',
                  todoText,
                })
              }
            />

            {/* Wooden Rubber Stamp Rack (`StampButton` with physical recoil — 2x2 grid on mobile, row on desktop!) */}
            <Paper
              stock="pad"
              rules="none"
              shadow="card"
              tilt={0.12}
              seed={`stamp-rack:${shortId}`}
              className="mt-6 px-3.5 py-3.5 sm:px-5"
            >
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 font-hand text-xs text-ink-soft">
                <span className="font-bold text-ink">
                  木柄橡胶印章台（轻按即盖章并实时同步）：
                </span>
                <span>或点单行「盖章」精准落印</span>
              </div>
              <div className="grid grid-cols-2 place-items-center gap-x-2 gap-y-1 pt-1 sm:flex sm:flex-wrap sm:items-end sm:justify-around">
                <StampButton
                  text="我来买"
                  sub={persona.nickname}
                  shape="rect"
                  ink="red"
                  w={104}
                  h={40}
                  place={{ x: 0.72, y: 0.28 }}
                  seed={`wood-1:${shortId}`}
                  onStamp={() => stampFirstOpenTodo('我来买', '#c2412d')}
                >
                  我来买
                </StampButton>

                <StampButton
                  text="已买好"
                  sub={persona.nickname}
                  shape="round"
                  ink="green"
                  size={70}
                  place={{ x: 0.72, y: 0.46 }}
                  seed={`wood-2:${shortId}`}
                  onStamp={() => stampFirstOpenTodo('已买好', '#3b7a4b')}
                >
                  已买好
                </StampButton>

                <StampButton
                  text="已收到"
                  sub={persona.nickname}
                  shape="rect"
                  ink="ink-you"
                  w={104}
                  h={40}
                  place={{ x: 0.7, y: 0.62 }}
                  seed={`wood-3:${shortId}`}
                  onStamp={() => stampFirstOpenTodo('已收到', '#2c4f9e')}
                >
                  已收到
                </StampButton>

                <StampButton
                  text="存疑"
                  sub={persona.nickname}
                  shape="burst"
                  ink="ink"
                  size={68}
                  place={{ x: 0.68, y: 0.76 }}
                  seed={`wood-4:${shortId}`}
                  onStamp={() => stampFirstOpenTodo('存疑', '#2a2420')}
                >
                  存疑
                </StampButton>
              </div>
            </Paper>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 px-2 font-hand text-xs text-ink-soft">
              <span>所有敏感信息已在机主端物理剥离，服务器永不保存明文</span>
              <a href="/" className="font-bold text-ink underline">
                我也要写一张落纸 →
              </a>
            </div>
          </StampSurface>
        )}
      </main>
    </Desk>
  );
}
