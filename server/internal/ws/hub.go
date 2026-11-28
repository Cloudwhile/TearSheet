package ws

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"tearsheet/server/internal/model"
	"tearsheet/server/internal/store"
)

type PenPresence struct {
	ClientID string `json:"clientId"`
	Nickname string `json:"nickname"`
	InkColor string `json:"inkColor"`
}

type OutboundEvent struct {
	Type             string           `json:"type"` // snapshot | sheet_patch | presence | sheet_revoked | error
	ShortID          string           `json:"shortId,omitempty"`
	Rev              int64            `json:"rev,omitempty"`
	AllowGuestAppend bool             `json:"allowGuestAppend,omitempty"`
	ExpiresAt        int64            `json:"expiresAt,omitempty"`
	Sheet            *model.TearSheet `json:"sheet,omitempty"`
	Op               *model.ShareOp   `json:"op,omitempty"`
	OnlineCount      int              `json:"onlineCount,omitempty"`
	Pens             []PenPresence    `json:"pens,omitempty"`
	Message          string           `json:"message,omitempty"`
}

type InboundMessage struct {
	Type     string         `json:"type"` // hello | op | ping
	ClientID string         `json:"clientId,omitempty"`
	Nickname string         `json:"nickname,omitempty"`
	InkColor string         `json:"inkColor,omitempty"`
	Op       *model.ShareOp `json:"op,omitempty"`
}

type clientConn struct {
	conn     *websocket.Conn
	sendCh   chan []byte
	mu       sync.Mutex
	presence PenPresence
}

type room struct {
	shortID string
	mu      sync.RWMutex
	clients map[*clientConn]struct{}
}

func (rm *room) broadcastBytes(payload []byte) {
	rm.mu.RLock()
	defer rm.mu.RUnlock()
	for c := range rm.clients {
		select {
		case c.sendCh <- payload:
		default:
			// Slow consumer; drop frame rather than blocking room broadcast
		}
	}
}

func (rm *room) buildPresencePayload() ([]byte, int) {
	rm.mu.RLock()
	defer rm.mu.RUnlock()
	pens := make([]PenPresence, 0, len(rm.clients))
	for c := range rm.clients {
		c.mu.Lock()
		pens = append(pens, c.presence)
		c.mu.Unlock()
	}
	ev := OutboundEvent{
		Type:        "presence",
		ShortID:     rm.shortID,
		OnlineCount: len(pens),
		Pens:        pens,
	}
	b, _ := json.Marshal(ev)
	return b, len(pens)
}

type Hub struct {
	store store.Store
	mu    sync.Mutex
	rooms map[string]*room
}

func NewHub(st store.Store) *Hub {
	return &Hub{
		store: st,
		rooms: make(map[string]*room),
	}
}

func (h *Hub) getOrCreateRoom(shortID string) *room {
	h.mu.Lock()
	defer h.mu.Unlock()
	rm, ok := h.rooms[shortID]
	if !ok {
		rm = &room{
			shortID: shortID,
			clients: make(map[*clientConn]struct{}),
		}
		h.rooms[shortID] = rm
	}
	return rm
}

func (h *Hub) removeClient(shortID string, c *clientConn) {
	var empty bool
	h.mu.Lock()
	rm, ok := h.rooms[shortID]
	if ok {
		rm.mu.Lock()
		delete(rm.clients, c)
		empty = len(rm.clients) == 0
		rm.mu.Unlock()
		if empty {
			delete(h.rooms, shortID)
		}
	}
	h.mu.Unlock()

	if ok && !empty {
		presBytes, _ := rm.buildPresencePayload()
		rm.broadcastBytes(presBytes)
	}
}

func (h *Hub) BroadcastPatch(rec store.ShareRecord, op model.ShareOp) {
	h.mu.Lock()
	rm, ok := h.rooms[rec.ShortID]
	h.mu.Unlock()
	if !ok {
		return
	}
	sheetCopy := rec.Sheet
	ev := OutboundEvent{
		Type:             "sheet_patch",
		ShortID:          rec.ShortID,
		Rev:              rec.Rev,
		AllowGuestAppend: rec.AllowGuestAppend,
		ExpiresAt:        rec.ExpiresAt.UnixMilli(),
		Sheet:            &sheetCopy,
		Op:               &op,
	}
	if b, err := json.Marshal(ev); err == nil {
		rm.broadcastBytes(b)
	}
}

func (h *Hub) NotifyRevoked(shortID string) {
	h.NotifyRevokedWithMessage(shortID, "这张落纸已被机主销毁或已到达截止时间")
}

func (h *Hub) NotifyRevokedWithMessage(shortID string, message string) {
	h.mu.Lock()
	rm, ok := h.rooms[shortID]
	if ok {
		delete(h.rooms, shortID)
	}
	h.mu.Unlock()
	if !ok {
		return
	}

	if strings.TrimSpace(message) == "" {
		message = "这张落纸已被机主销毁或已到达截止时间"
	}

	evBytes, _ := json.Marshal(OutboundEvent{
		Type:    "sheet_revoked",
		ShortID: shortID,
		Message: message,
	})

	rm.mu.Lock()
	clients := make([]*clientConn, 0, len(rm.clients))
	for c := range rm.clients {
		clients = append(clients, c)
	}
	rm.clients = make(map[*clientConn]struct{})
	rm.mu.Unlock()

	for _, c := range clients {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = c.conn.Write(ctx, websocket.MessageText, evBytes)
		cancel()
		_ = c.conn.Close(websocket.StatusNormalClosure, "sheet_revoked")
	}
}

func (h *Hub) ServeWS(w http.ResponseWriter, r *http.Request, shortID string) {
	if err := h.store.VerifyShareAccess(
		r.Context(),
		shortID,
		r.URL.Query().Get("pwd"),
		r.URL.Query().Get("ownerToken"),
	); err != nil {
		if errors.Is(err, store.ErrInvalidPassword) {
			http.Error(w, "password required", http.StatusUnauthorized)
			return
		}
		http.Error(w, "share not found or expired", http.StatusNotFound)
		return
	}
	rec, err := h.store.GetShare(r.Context(), shortID)
	if err != nil {
		http.Error(w, "share not found or expired", http.StatusNotFound)
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		return
	}
	conn.SetReadLimit(256 << 10)
	wsOwnerToken := strings.TrimSpace(r.URL.Query().Get("ownerToken"))

	client := &clientConn{
		conn:   conn,
		sendCh: make(chan []byte, 32),
		presence: PenPresence{
			ClientID: "pen_" + model.RandomHex(4),
			Nickname: sanitizePenName(r.URL.Query().Get("nick")),
			InkColor: sanitizeInkColor(r.URL.Query().Get("color")),
		},
	}

	rm := h.getOrCreateRoom(shortID)
	rm.mu.Lock()
	rm.clients[client] = struct{}{}
	rm.mu.Unlock()

	ctx, cancel := context.WithCancel(r.Context())
	defer func() {
		cancel()
		h.removeClient(shortID, client)
		_ = conn.Close(websocket.StatusNormalClosure, "bye")
	}()

	// Writer pump
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case msg := <-client.sendCh:
				wCtx, wCancel := context.WithTimeout(ctx, 5*time.Second)
				err := conn.Write(wCtx, websocket.MessageText, msg)
				wCancel()
				if err != nil {
					cancel()
					return
				}
			}
		}
	}()

	// Send initial snapshot + broadcast updated presence
	snapSheet := rec.Sheet
	snapBytes, _ := json.Marshal(OutboundEvent{
		Type:             "snapshot",
		ShortID:          shortID,
		Rev:              rec.Rev,
		AllowGuestAppend: rec.AllowGuestAppend,
		ExpiresAt:        rec.ExpiresAt.UnixMilli(),
		Sheet:            &snapSheet,
	})
	client.sendCh <- snapBytes
	presBytes, _ := rm.buildPresencePayload()
	rm.broadcastBytes(presBytes)

	// Reader loop
	for {
		_, raw, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var in InboundMessage
		if err := json.Unmarshal(raw, &in); err != nil {
			continue
		}

		switch in.Type {
		case "ping":
			pong, _ := json.Marshal(map[string]string{"type": "pong"})
			select {
			case client.sendCh <- pong:
			default:
			}

		case "hello":
			client.mu.Lock()
			if in.ClientID != "" && len(in.ClientID) <= 32 {
				client.presence.ClientID = in.ClientID
			}
			if in.Nickname != "" {
				client.presence.Nickname = sanitizePenName(in.Nickname)
			}
			if in.InkColor != "" {
				client.presence.InkColor = sanitizeInkColor(in.InkColor)
			}
			client.mu.Unlock()
			pb, _ := rm.buildPresencePayload()
			rm.broadcastBytes(pb)

		case "op":
			if in.Op == nil {
				continue
			}
			client.mu.Lock()
			if in.Op.Actor.ClientID == "" {
				in.Op.Actor.ClientID = client.presence.ClientID
			}
			if in.Op.Actor.Nickname == "" {
				in.Op.Actor.Nickname = client.presence.Nickname
			}
			if in.Op.Actor.InkColor == "" {
				in.Op.Actor.InkColor = client.presence.InkColor
			}
			client.mu.Unlock()
			in.Op.OwnerToken = wsOwnerToken

			opCtx, opCancel := context.WithTimeout(ctx, 5*time.Second)
			res, applyErr := h.store.ApplyShareOp(opCtx, shortID, *in.Op)
			opCancel()
			if applyErr != nil {
				if errors.Is(applyErr, store.ErrShareNotFound) {
					h.NotifyRevoked(shortID)
					return
				}
				errBytes, _ := json.Marshal(OutboundEvent{
					Type:    "error",
					Message: applyErr.Error(),
				})
				select {
				case client.sendCh <- errBytes:
				default:
				}
				continue
			}
			if !res.Duplicate {
				h.BroadcastPatch(res.Record, *in.Op)
			}
		}
	}
}

func sanitizePenName(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "蓝墨水·笔友"
	}
	r := []rune(s)
	if len(r) > 14 {
		r = r[:14]
	}
	return string(r)
}

func sanitizeInkColor(c string) string {
	c = strings.TrimSpace(c)
	if strings.HasPrefix(c, "#") && (len(c) == 4 || len(c) == 7) {
		return c
	}
	return "#23408f"
}
