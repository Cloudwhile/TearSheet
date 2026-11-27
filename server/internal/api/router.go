package api

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"tearsheet/server/internal/ai"
	"tearsheet/server/internal/middleware"
	"tearsheet/server/internal/model"
	"tearsheet/server/internal/reaper"
	"tearsheet/server/internal/store"
	"tearsheet/server/internal/ws"
)

var safeIDRegex = regexp.MustCompile(`^[a-zA-Z0-9_-]{4,40}$`)

type ServerDeps struct {
	Store         store.Store
	Hub           *ws.Hub
	AI            *ai.Orchestrator
	UploadsDir    string
	StaticDir     string
	PublicBaseURL string
	AllowedOrigin string
}

type createShareRequest struct {
	Sheet            model.TearSheet `json:"sheet"`
	TTLHours         int             `json:"ttlHours"`
	AllowGuestAppend bool            `json:"allowGuestAppend"`
}

func NewRouter(deps ServerDeps) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.SecurityAndPrivacyHeaders(deps.AllowedOrigin))

	r.Get("/api/v1/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":       "ok",
			"service":      "tearsheet-server",
			"aiConfigured": deps.AI != nil && deps.AI.IsConfigured(),
		})
	})

	// Zero-log, zero-SSRF AI structuring endpoint
	r.Post("/api/v1/ai/structure", func(w http.ResponseWriter, r *http.Request) {
		if deps.AI == nil || !deps.AI.IsConfigured() {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{
				"code":     "AI_UNCONFIGURED",
				"fallback": "local_parser",
				"error":    "server default AI key is not set; use local parser or client-direct model",
			})
			return
		}

		dec := json.NewDecoder(io.LimitReader(r.Body, 4<<20))
		dec.DisallowUnknownFields() // Hard-blocks any SSRF field injection such as baseUrl / apiKey
		var req ai.StructureRequest
		if err := dec.Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{
				"code":  "INVALID_AI_REQUEST",
				"error": "invalid request payload (custom URL/key fields are forbidden on server proxy)",
			})
			return
		}

		sheet, err := deps.AI.Structure(r.Context(), req)
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]any{
				"code":     "AI_UPSTREAM_ERROR",
				"fallback": "local_parser",
				"error":    err.Error(),
			})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"sheet": sheet,
		})
	})

	// Tear & Share creation
	r.Post("/api/v1/shares", func(w http.ResponseWriter, r *http.Request) {
		dec := json.NewDecoder(io.LimitReader(r.Body, 8<<20))
		var req createShareRequest
		if err := dec.Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid share JSON"})
			return
		}

		ttlHours := req.TTLHours
		if ttlHours <= 0 {
			ttlHours = 24
		}
		if ttlHours > 24*30 {
			ttlHours = 24 * 30
		}

		shortID := model.RandomHex(5) // 10-char capability shortId
		ownerToken := "own_" + model.RandomHex(16)

		// Extract and persist any pixel-burned WebP images from DataURLs onto controlled local disk
		if err := extractBurnedWebPAssets(deps.UploadsDir, shortID, &req.Sheet); err != nil {
			reaper.PurgeUploadDir(deps.UploadsDir, shortID)
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}

		expiresAt := time.Now().Add(time.Duration(ttlHours) * time.Hour)
		rec, err := deps.Store.CreateShare(r.Context(), store.CreateShareInput{
			ShortID:          shortID,
			OwnerToken:       ownerToken,
			Sheet:            req.Sheet,
			AllowGuestAppend: req.AllowGuestAppend,
			ExpiresAt:        expiresAt,
		})
		if err != nil {
			reaper.PurgeUploadDir(deps.UploadsDir, shortID)
			status := http.StatusBadRequest
			if errors.Is(err, model.ErrConfidentialSheetForbidden) {
				status = http.StatusForbidden
			}
			writeJSON(w, status, map[string]string{"error": err.Error()})
			return
		}

		base := strings.TrimRight(deps.PublicBaseURL, "/")
		if base == "" {
			scheme := "http"
			if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
				scheme = "https"
			}
			base = fmt.Sprintf("%s://%s", scheme, r.Host)
		}

		writeJSON(w, http.StatusCreated, map[string]any{
			"shortId":          rec.ShortID,
			"shareUrl":         fmt.Sprintf("%s/s/%s", base, rec.ShortID),
			"ownerToken":       ownerToken,
			"rev":              rec.Rev,
			"allowGuestAppend": rec.AllowGuestAppend,
			"expiresAt":        rec.ExpiresAt.UnixMilli(),
			"sheet":            rec.Sheet,
		})
	})

	// Fetch shared sheet snapshot
	r.Get("/api/v1/shares/{shortId}", func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "share not found"})
			return
		}
		rec, err := deps.Store.GetShare(r.Context(), shortID)
		if err != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "这张落纸已过期或被机主撕毁"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"shortId":          rec.ShortID,
			"rev":              rec.Rev,
			"allowGuestAppend": rec.AllowGuestAppend,
			"expiresAt":        rec.ExpiresAt.UnixMilli(),
			"sheet":            rec.Sheet,
		})
	})

	// Idempotent HTTP delta op endpoint (used by Android WorkManager & weak-network fallback)
	r.Post("/api/v1/shares/{shortId}/ops", func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "share not found"})
			return
		}
		var op model.ShareOp
		if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&op); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid op json"})
			return
		}
		res, err := deps.Store.ApplyShareOp(r.Context(), shortID, op)
		if err != nil {
			if errors.Is(err, store.ErrShareNotFound) {
				writeJSON(w, http.StatusNotFound, map[string]string{"error": "share expired or revoked"})
				return
			}
			if errors.Is(err, model.ErrGuestAppendDisabled) {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if !res.Duplicate && deps.Hub != nil {
			deps.Hub.BroadcastPatch(res.Record, op)
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"shortId":   shortID,
			"rev":       res.Record.Rev,
			"duplicate": res.Duplicate,
			"sheet":     res.Record.Sheet,
		})
	})

	// Owner immediate revoke & physical destruction
	r.Delete("/api/v1/shares/{shortId}", func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "share not found"})
			return
		}
		token := strings.TrimSpace(r.Header.Get("X-Owner-Token"))
		if token == "" {
			token = strings.TrimSpace(r.URL.Query().Get("ownerToken"))
		}
		err := deps.Store.RevokeShare(r.Context(), shortID, token)
		if err != nil {
			if errors.Is(err, store.ErrForbiddenOwner) {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权作废：缺少有效机主凭证"})
				return
			}
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "share not found"})
			return
		}
		reaper.PurgeUploadDir(deps.UploadsDir, shortID)
		if deps.Hub != nil {
			deps.Hub.NotifyRevoked(shortID)
		}
		writeJSON(w, http.StatusOK, map[string]any{"revoked": true, "shortId": shortID})
	})

	// Realtime collaboration WebSocket endpoint
	r.Get("/api/v1/shares/{shortId}/ws", func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) || deps.Hub == nil {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		deps.Hub.ServeWS(w, r, shortID)
	})

	// Serve controlled WebP illustrations (only while parent share is active!)
	r.Get("/uploads/{shortId}/{fileName}", func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		fileName := chi.URLParam(r, "fileName")
		if !safeIDRegex.MatchString(shortID) || filepath.Base(fileName) != fileName || !strings.HasSuffix(fileName, ".webp") {
			http.NotFound(w, r)
			return
		}
		if _, err := deps.Store.GetShare(r.Context(), shortID); err != nil {
			http.NotFound(w, r)
			return
		}
		fullPath := filepath.Join(deps.UploadsDir, shortID, fileName)
		data, err := os.ReadFile(fullPath)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/webp")
		w.Header().Set("Cache-Control", "private, max-age=3600")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(data)
	})

	// Optional SPA static hosting for single-binary / Docker deployment
	if deps.StaticDir != "" {
		fileServer := http.FileServer(http.Dir(deps.StaticDir))
		r.NotFound(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/uploads/") {
				http.NotFound(w, r)
				return
			}
			reqPath := filepath.Clean(strings.TrimPrefix(r.URL.Path, "/"))
			candidate := filepath.Join(deps.StaticDir, reqPath)
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				if strings.Contains(r.URL.Path, "/fonts/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				fileServer.ServeHTTP(w, r)
				return
			}
			indexHTML := filepath.Join(deps.StaticDir, "index.html")
			if _, err := os.Stat(indexHTML); err == nil {
				http.ServeFile(w, r, indexHTML)
				return
			}
			http.NotFound(w, r)
		})
	}

	return r
}

func extractBurnedWebPAssets(uploadsDir, shortID string, sheet *model.TearSheet) error {
	for i := range sheet.Blocks {
		b := &sheet.Blocks[i]
		if b.Type != "polaroid" || b.Image == nil {
			continue
		}
		if b.Image.LocalDataUrl == "" {
			continue
		}
		const prefix = "data:image/webp;base64,"
		if !strings.HasPrefix(b.Image.LocalDataUrl, prefix) {
			return errors.New("shared polaroid image must be EXIF-stripped burned WebP")
		}
		rawB64 := strings.TrimPrefix(b.Image.LocalDataUrl, prefix)
		decoded, err := base64.StdEncoding.DecodeString(rawB64)
		if err != nil {
			return errors.New("invalid base64 WebP payload")
		}
		if len(decoded) < 12 || len(decoded) > (2<<20) {
			return errors.New("WebP image size out of bounds (max 2MB)")
		}
		// Verify RIFF....WEBP magic header to block polyglot XSS uploads
		if !bytes.Equal(decoded[0:4], []byte("RIFF")) || !bytes.Equal(decoded[8:12], []byte("WEBP")) {
			return errors.New("file header is not valid WebP")
		}

		dir := filepath.Join(uploadsDir, shortID)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
		assetName := fmt.Sprintf("img_%d_%s.webp", i+1, model.RandomHex(4))
		if err := os.WriteFile(filepath.Join(dir, assetName), decoded, 0o644); err != nil {
			return err
		}
		b.Image.RemoteUrl = fmt.Sprintf("/uploads/%s/%s", shortID, assetName)
		b.Image.LocalDataUrl = ""
		b.Image.Masks = nil
	}
	return nil
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
