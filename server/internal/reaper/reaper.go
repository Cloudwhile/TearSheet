package reaper

import (
	"context"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"tearsheet/server/internal/store"
	"tearsheet/server/internal/ws"
)

const ExpiredMessage = "已到达客户端设定的截止时间，中继图文内容已全部销毁"

type Reaper struct {
	store      store.Store
	hub        *ws.Hub
	uploadsDir string
	interval   time.Duration

	mu     sync.Mutex
	timers map[string]*time.Timer
	closed bool
}

func NewReaper(st store.Store, hub *ws.Hub, uploadsDir string, interval time.Duration) *Reaper {
	if interval <= 0 {
		interval = 5 * time.Second
	}
	return &Reaper{
		store:      st,
		hub:        hub,
		uploadsDir: uploadsDir,
		interval:   interval,
		timers:     make(map[string]*time.Timer),
	}
}

// ScheduleDestruction arms an exact deadline timer so all text, images, and WebSockets
// for shortID are destroyed at the exact moment expiresAt arrives.
func (r *Reaper) ScheduleDestruction(shortID string, expiresAt time.Time) {
	if r == nil || shortID == "" {
		return
	}
	delay := time.Until(expiresAt)
	if delay < 0 {
		delay = 0
	}

	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		return
	}
	if prev, ok := r.timers[shortID]; ok {
		prev.Stop()
	}
	r.timers[shortID] = time.AfterFunc(delay, func() {
		r.executeExactDestruction(shortID)
	})
	r.mu.Unlock()
}

func (r *Reaper) CancelDestruction(shortID string) {
	if r == nil || shortID == "" {
		return
	}
	r.mu.Lock()
	if tm, ok := r.timers[shortID]; ok {
		tm.Stop()
		delete(r.timers, shortID)
	}
	r.mu.Unlock()
}

func (r *Reaper) executeExactDestruction(shortID string) {
	r.mu.Lock()
	delete(r.timers, shortID)
	r.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	_, _ = r.store.PurgeShare(ctx, shortID)
	PurgeUploadDir(r.uploadsDir, shortID)
	if r.hub != nil {
		r.hub.NotifyRevokedWithMessage(shortID, ExpiredMessage)
	}
}

func (r *Reaper) BootstrapTimers(ctx context.Context) {
	deadlines, err := r.store.ListActiveDeadlines(ctx)
	if err != nil {
		log.Printf("[reaper] bootstrap deadlines error: %v", err)
		return
	}
	for id, exp := range deadlines {
		r.ScheduleDestruction(id, exp)
	}
}

func (r *Reaper) RunOnce(ctx context.Context) int {
	ids, err := r.store.ReapExpired(ctx)
	if err != nil {
		log.Printf("[reaper] scan error: %v", err)
		return 0
	}
	for _, shortID := range ids {
		r.CancelDestruction(shortID)
		PurgeUploadDir(r.uploadsDir, shortID)
		if r.hub != nil {
			r.hub.NotifyRevokedWithMessage(shortID, ExpiredMessage)
		}
	}
	return len(ids)
}

func (r *Reaper) Start(ctx context.Context) {
	r.RunOnce(ctx)
	ticker := time.NewTicker(r.interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				r.StopAll()
				return
			case <-ticker.C:
				r.RunOnce(ctx)
			}
		}
	}()
}

func (r *Reaper) StopAll() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.closed = true
	for id, tm := range r.timers {
		tm.Stop()
		delete(r.timers, id)
	}
}

// PurgeUploadDir overwrites every uploaded image file with zeroes before removing the directory.
func PurgeUploadDir(uploadsDir, shortID string) {
	cleanID := filepath.Base(strings.TrimSpace(shortID))
	if cleanID == "" || cleanID == "." || cleanID == ".." {
		return
	}
	target := filepath.Join(uploadsDir, cleanID)
	entries, err := os.ReadDir(target)
	if err == nil {
		for _, ent := range entries {
			if ent.IsDir() {
				continue
			}
			fp := filepath.Join(target, ent.Name())
			if info, statErr := ent.Info(); statErr == nil && info.Size() > 0 && info.Size() <= (8<<20) {
				zeros := make([]byte, info.Size())
				_ = os.WriteFile(fp, zeros, 0o600)
			}
		}
	}
	_ = os.RemoveAll(target)
}
