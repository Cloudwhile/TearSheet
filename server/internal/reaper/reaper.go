package reaper

import (
	"context"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"tearsheet/server/internal/store"
	"tearsheet/server/internal/ws"
)

type Reaper struct {
	store      store.Store
	hub        *ws.Hub
	uploadsDir string
	interval   time.Duration
}

func NewReaper(st store.Store, hub *ws.Hub, uploadsDir string, interval time.Duration) *Reaper {
	if interval <= 0 {
		interval = 60 * time.Second
	}
	return &Reaper{
		store:      st,
		hub:        hub,
		uploadsDir: uploadsDir,
		interval:   interval,
	}
}

func (r *Reaper) RunOnce(ctx context.Context) int {
	ids, err := r.store.ReapExpired(ctx)
	if err != nil {
		log.Printf("[reaper] scan error: %v", err)
		return 0
	}
	for _, shortID := range ids {
		PurgeUploadDir(r.uploadsDir, shortID)
		if r.hub != nil {
			r.hub.NotifyRevoked(shortID)
		}
	}
	return len(ids)
}

func (r *Reaper) Start(ctx context.Context) {
	ticker := time.NewTicker(r.interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				r.RunOnce(ctx)
			}
		}
	}()
}

func PurgeUploadDir(uploadsDir, shortID string) {
	cleanID := filepath.Base(strings.TrimSpace(shortID))
	if cleanID == "" || cleanID == "." || cleanID == ".." {
		return
	}
	target := filepath.Join(uploadsDir, cleanID)
	_ = os.RemoveAll(target)
}
