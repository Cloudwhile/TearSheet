package main

import (
	"bufio"
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"tearsheet/server/internal/ai"
	"tearsheet/server/internal/api"
	"tearsheet/server/internal/reaper"
	"tearsheet/server/internal/store"
	"tearsheet/server/internal/ws"
)

func main() {
	loadDotEnv(".env")

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	addr := getenv("PORT_ADDR", ":8787")
	dataDir := getenv("DATA_DIR", "./data")
	uploadsDir := filepath.Join(dataDir, "uploads")
	_ = os.MkdirAll(uploadsDir, 0o755)

	dbURL := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if dbURL == "" {
		log.Fatalf("[boot] DATABASE_URL is required (configure it in environment or server/.env)")
	}

	pgStore, err := store.NewPostgresStore(ctx, dbURL)
	if err != nil {
		log.Fatalf("[boot] connect PostgreSQL failed: %v", err)
	}
	defer pgStore.Close()

	hub := ws.NewHub(pgStore)
	rp := reaper.NewReaper(pgStore, hub, uploadsDir, 30*time.Second)
	rp.Start(ctx)

	aiOrch := ai.NewOrchestrator(ai.Config{
		BaseURL: os.Getenv("LLM_BASE_URL"),
		APIKey:  os.Getenv("LLM_API_KEY"),
		Model:   getenv("LLM_MODEL", "gpt-4o-mini"),
	})

	handler := api.NewRouter(api.ServerDeps{
		Store:         pgStore,
		Hub:           hub,
		AI:            aiOrch,
		UploadsDir:    uploadsDir,
		StaticDir:     os.Getenv("STATIC_DIR"),
		PublicBaseURL: os.Getenv("PUBLIC_BASE_URL"),
		AllowedOrigin: getenv("CORS_ORIGIN", "*"),
	})

	srv := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("[boot] TearSheet (落纸) server listening on %s (AI configured: %v)", addr, aiOrch.IsConfigured())
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("[boot] HTTP server error: %v", err)
		}
	}()

	<-ctx.Done()
	log.Printf("[shutdown] stopping TearSheet server...")
	shutCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutCtx)
}

func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()

	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		idx := strings.IndexByte(line, '=')
		if idx <= 0 {
			continue
		}
		k := strings.TrimSpace(line[:idx])
		v := strings.Trim(strings.TrimSpace(line[idx+1:]), `"'`)
		if k != "" && os.Getenv(k) == "" {
			_ = os.Setenv(k, v)
		}
	}
}

func getenv(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}
