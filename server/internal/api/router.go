package api

import (
	"bytes"
	"crypto/subtle"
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

	"tearsheet/server/internal/middleware"
	"tearsheet/server/internal/model"
	"tearsheet/server/internal/reaper"
	"tearsheet/server/internal/store"
	"tearsheet/server/internal/ws"
)

var safeIDRegex = regexp.MustCompile(`^[a-zA-Z0-9_-]{4,40}$`)

const (
	minRelayTTL        = 5 * time.Second
	maxRelayTTL        = 30 * 24 * time.Hour
	maxAssetBytes      = 4 << 20 // 4 MiB per sanitized WebP image
	maxAssetsPerRelay  = 16
)

type ServerDeps struct {
	Store         store.Store
	Hub           *ws.Hub
	Reaper        *reaper.Reaper
	UploadsDir    string
	StaticDir     string
	PublicBaseURL string
	AllowedOrigin string
	StorageMode   string
}

type createRelaySessionRequest struct {
	ExpiresAt        int64  `json:"expiresAt,omitempty"`
	TTLSeconds       int    `json:"ttlSeconds,omitempty"`
	TTLHours         int    `json:"ttlHours,omitempty"`
	Password         string `json:"password,omitempty"`
	AllowGuestAppend bool   `json:"allowGuestAppend"`
}

type commitRelaySheetRequest struct {
	Sheet model.TearSheet `json:"sheet"`
}

type createShareRequest struct {
	Sheet            model.TearSheet `json:"sheet"`
	ExpiresAt        int64           `json:"expiresAt,omitempty"`
	TTLSeconds       int             `json:"ttlSeconds,omitempty"`
	TTLHours         int             `json:"ttlHours,omitempty"`
	Password         string          `json:"password,omitempty"`
	AllowGuestAppend bool            `json:"allowGuestAppend"`
}

func resolveRelayDeadline(expiresAtMs int64, ttlSeconds int, ttlHours int) (time.Time, error) {
	now := time.Now()
	if expiresAtMs > 0 {
		target := time.UnixMilli(expiresAtMs)
		rem := target.Sub(now)
		if rem < 2*time.Second {
			return time.Time{}, errors.New("截止时间必须晚于当前时间")
		}
		if rem > maxRelayTTL {
			target = now.Add(maxRelayTTL)
		}
		return target, nil
	}

	if ttlSeconds > 0 {
		dur := time.Duration(ttlSeconds) * time.Second
		if dur < minRelayTTL {
			dur = minRelayTTL
		}
		if dur > maxRelayTTL {
			dur = maxRelayTTL
		}
		return now.Add(dur), nil
	}

	if ttlHours > 0 {
		dur := time.Duration(ttlHours) * time.Hour
		if dur > maxRelayTTL {
			dur = maxRelayTTL
		}
		return now.Add(dur), nil
	}

	return now.Add(24 * time.Hour), nil
}

func resolvePublicBase(publicBaseURL string, r *http.Request) string {
	base := strings.TrimRight(publicBaseURL, "/")
	if base != "" {
		return base
	}
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	return fmt.Sprintf("%s://%s", scheme, r.Host)
}

func NewRouter(deps ServerDeps) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.SecurityAndPrivacyHeaders(deps.AllowedOrigin))

	mode := deps.StorageMode
	if mode == "" {
		mode = "memory"
	}

	r.Get("/api/v1/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":      "ok",
			"service":     "tearsheet-relay",
			"storageMode": mode,
		})
	})

	// Step 1 of Relay flow: Client requests an ephemeral Relay session with its time-limit / deadline requirement.
	r.Post("/api/v1/relay/sessions", func(w http.ResponseWriter, r *http.Request) {
		var req createRelaySessionRequest
		if r.Body != nil {
			dec := json.NewDecoder(io.LimitReader(r.Body, 64<<10))
			if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid relay session request"})
				return
			}
		}

		expiresAt, err := resolveRelayDeadline(req.ExpiresAt, req.TTLSeconds, req.TTLHours)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}

		shortID := model.RandomHex(5)
		uploadToken := "upl_" + model.RandomHex(16)
		ownerToken := "own_" + model.RandomHex(16)

		pwd := strings.TrimSpace(req.Password)
		if len([]rune(pwd)) > 64 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "密码长度不能超过 64 个字符"})
			return
		}

		sess, err := deps.Store.CreateRelaySession(r.Context(), store.CreateRelaySessionInput{
			ShortID:          shortID,
			UploadToken:      uploadToken,
			OwnerToken:       ownerToken,
			Password:         pwd,
			AllowGuestAppend: req.AllowGuestAppend,
			ExpiresAt:        expiresAt,
		})
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}

		if deps.Reaper != nil {
			deps.Reaper.ScheduleDestruction(shortID, sess.ExpiresAt)
		}

		writeJSON(w, http.StatusCreated, map[string]any{
			"shortId":          sess.ShortID,
			"uploadToken":      uploadToken,
			"ownerToken":       ownerToken,
			"allowGuestAppend": sess.AllowGuestAppend,
			"hasPassword":      sess.HasPassword,
			"expiresAt":        sess.ExpiresAt.UnixMilli(),
			"uploadAssetUrl":   fmt.Sprintf("/api/v1/relay/sessions/%s/assets", sess.ShortID),
			"commitSheetUrl":   fmt.Sprintf("/api/v1/relay/sessions/%s/sheet", sess.ShortID),
		})
	})

	// Step 2 of Relay flow: Client uploads sanitized WebP image(s) to the staged Relay session.
	r.Post("/api/v1/relay/sessions/{shortId}/assets", func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay session not found"})
			return
		}
		uploadToken := strings.TrimSpace(r.Header.Get("X-Upload-Token"))
		if _, err := deps.Store.VerifyRelayUpload(r.Context(), shortID, uploadToken); err != nil {
			status := http.StatusNotFound
			if errors.Is(err, store.ErrForbiddenUpload) {
				status = http.StatusForbidden
			}
			writeJSON(w, status, map[string]string{"error": err.Error()})
			return
		}

		rawBytes, err := readWebPUploadPayload(r)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}

		dir := filepath.Join(deps.UploadsDir, shortID)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create relay asset dir"})
			return
		}
		existing, _ := os.ReadDir(dir)
		if len(existing) >= maxAssetsPerRelay {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "relay image limit exceeded (max 16 images)"})
			return
		}

		assetName := fmt.Sprintf("img_%d_%s.webp", len(existing)+1, model.RandomHex(5))
		if err := os.WriteFile(filepath.Join(dir, assetName), rawBytes, 0o600); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to stage relay image"})
			return
		}

		writeJSON(w, http.StatusCreated, map[string]any{
			"assetId":   assetName,
			"remoteUrl": fmt.Sprintf("/uploads/%s/%s", shortID, assetName),
			"bytes":     len(rawBytes),
		})
	})

	// Step 3 of Relay flow: Client uploads scrubbed text & block structure to activate the Relay session.
	r.Put("/api/v1/relay/sessions/{shortId}/sheet", func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay session not found"})
			return
		}
		uploadToken := strings.TrimSpace(r.Header.Get("X-Upload-Token"))
		if _, err := deps.Store.VerifyRelayUpload(r.Context(), shortID, uploadToken); err != nil {
			status := http.StatusNotFound
			if errors.Is(err, store.ErrForbiddenUpload) {
				status = http.StatusForbidden
			}
			writeJSON(w, status, map[string]string{"error": err.Error()})
			return
		}

		var req commitRelaySheetRequest
		if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid sheet JSON"})
			return
		}

		if err := extractBurnedWebPAssets(deps.UploadsDir, shortID, &req.Sheet); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if err := validateRelayImageURLs(deps.UploadsDir, shortID, &req.Sheet); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}

		rec, err := deps.Store.CommitRelaySession(r.Context(), shortID, uploadToken, req.Sheet)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, model.ErrConfidentialSheetForbidden) || errors.Is(err, store.ErrForbiddenUpload) {
				status = http.StatusForbidden
			} else if errors.Is(err, store.ErrSessionNotFound) {
				status = http.StatusNotFound
			}
			writeJSON(w, status, map[string]string{"error": err.Error()})
			return
		}

		if deps.Reaper != nil {
			deps.Reaper.ScheduleDestruction(shortID, rec.ExpiresAt)
		}

		base := resolvePublicBase(deps.PublicBaseURL, r)
		writeJSON(w, http.StatusOK, map[string]any{
			"shortId":          rec.ShortID,
			"shareUrl":         fmt.Sprintf("%s/s/%s", base, rec.ShortID),
			"rev":              rec.Rev,
			"allowGuestAppend": rec.AllowGuestAppend,
			"hasPassword":      rec.HasPassword,
			"expiresAt":        rec.ExpiresAt.UnixMilli(),
			"sheet":            rec.Sheet,
		})
	})

	// One-shot Relay creation endpoint (backward-compatible & supports exact expiresAt / ttlSeconds / ttlHours)
	createOneShotHandler := func(w http.ResponseWriter, r *http.Request) {
		dec := json.NewDecoder(io.LimitReader(r.Body, 8<<20))
		var req createShareRequest
		if err := dec.Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid share JSON"})
			return
		}

		expiresAt, err := resolveRelayDeadline(req.ExpiresAt, req.TTLSeconds, req.TTLHours)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}

		pwd := strings.TrimSpace(req.Password)
		if len([]rune(pwd)) > 64 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "密码长度不能超过 64 个字符"})
			return
		}

		shortID := model.RandomHex(5)
		ownerToken := "own_" + model.RandomHex(16)

		if err := extractBurnedWebPAssets(deps.UploadsDir, shortID, &req.Sheet); err != nil {
			reaper.PurgeUploadDir(deps.UploadsDir, shortID)
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if err := validateRelayImageURLs(deps.UploadsDir, shortID, &req.Sheet); err != nil {
			reaper.PurgeUploadDir(deps.UploadsDir, shortID)
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}

		rec, err := deps.Store.CreateShare(r.Context(), store.CreateShareInput{
			ShortID:          shortID,
			OwnerToken:       ownerToken,
			Password:         pwd,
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

		if deps.Reaper != nil {
			deps.Reaper.ScheduleDestruction(shortID, rec.ExpiresAt)
		}

		base := resolvePublicBase(deps.PublicBaseURL, r)
		writeJSON(w, http.StatusCreated, map[string]any{
			"shortId":          rec.ShortID,
			"shareUrl":         fmt.Sprintf("%s/s/%s", base, rec.ShortID),
			"ownerToken":       ownerToken,
			"rev":              rec.Rev,
			"allowGuestAppend": rec.AllowGuestAppend,
			"hasPassword":      rec.HasPassword,
			"expiresAt":        rec.ExpiresAt.UnixMilli(),
			"sheet":            rec.Sheet,
		})
	}
	r.Post("/api/v1/shares", createOneShotHandler)
	r.Post("/api/v1/relay", createOneShotHandler)

	// Fetch active relayed sheet snapshot
	getShareHandler := func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay sheet not found"})
			return
		}
		if err := deps.Store.VerifyShareAccess(
			r.Context(),
			shortID,
			r.Header.Get("X-Share-Password"),
			r.Header.Get("X-Owner-Token"),
		); err != nil {
			if errors.Is(err, store.ErrInvalidPassword) {
				writeJSON(w, http.StatusUnauthorized, map[string]any{
					"error":            "需要输入正确的访问密码",
					"passwordRequired": true,
					"shortId":          shortID,
				})
				return
			}
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "这张便签已到期销毁，或已被分享者收回"})
			return
		}
		rec, err := deps.Store.GetShare(r.Context(), shortID)
		if err != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "这张便签已到期销毁，或已被分享者收回"})
			return
		}
		w.Header().Set("Cache-Control", "no-store, max-age=0")
		writeJSON(w, http.StatusOK, map[string]any{
			"shortId":          rec.ShortID,
			"rev":              rec.Rev,
			"allowGuestAppend": rec.AllowGuestAppend,
			"hasPassword":      rec.HasPassword,
			"expiresAt":        rec.ExpiresAt.UnixMilli(),
			"sheet":            rec.Sheet,
		})
	}
	r.Get("/api/v1/shares/{shortId}", getShareHandler)
	r.Get("/api/v1/relay/{shortId}", getShareHandler)

	// Owner asset upload & full-sheet sync for updating an active shared sheet in-place
	ownerUploadAssetHandler := func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay sheet not found"})
			return
		}
		ownerToken := strings.TrimSpace(r.Header.Get("X-Owner-Token"))
		if err := deps.Store.VerifyShareOwner(r.Context(), shortID, ownerToken); err != nil {
			status := http.StatusNotFound
			if errors.Is(err, store.ErrForbiddenOwner) {
				status = http.StatusForbidden
			}
			writeJSON(w, status, map[string]string{"error": err.Error()})
			return
		}

		rawBytes, err := readWebPUploadPayload(r)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		dir := filepath.Join(deps.UploadsDir, shortID)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create relay asset dir"})
			return
		}
		existing, _ := os.ReadDir(dir)
		if len(existing) >= maxAssetsPerRelay {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "relay image limit exceeded (max 16 images)"})
			return
		}
		assetName := fmt.Sprintf("img_%d_%s.webp", len(existing)+1, model.RandomHex(5))
		if err := os.WriteFile(filepath.Join(dir, assetName), rawBytes, 0o600); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save relay image"})
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{
			"assetId":   assetName,
			"remoteUrl": fmt.Sprintf("/uploads/%s/%s", shortID, assetName),
			"bytes":     len(rawBytes),
		})
	}
	r.Post("/api/v1/shares/{shortId}/assets", ownerUploadAssetHandler)
	r.Post("/api/v1/relay/{shortId}/assets", ownerUploadAssetHandler)

	updateShareSheetHandler := func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay sheet not found"})
			return
		}
		ownerToken := strings.TrimSpace(r.Header.Get("X-Owner-Token"))
		if err := deps.Store.VerifyShareOwner(r.Context(), shortID, ownerToken); err != nil {
			status := http.StatusNotFound
			if errors.Is(err, store.ErrForbiddenOwner) {
				status = http.StatusForbidden
			}
			writeJSON(w, status, map[string]string{"error": err.Error()})
			return
		}

		var req commitRelaySheetRequest
		if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid sheet JSON"})
			return
		}
		if err := extractBurnedWebPAssets(deps.UploadsDir, shortID, &req.Sheet); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if err := validateRelayImageURLs(deps.UploadsDir, shortID, &req.Sheet); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}

		rec, err := deps.Store.UpdateShareSheet(r.Context(), shortID, ownerToken, req.Sheet)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, store.ErrForbiddenOwner) || errors.Is(err, model.ErrConfidentialSheetForbidden) {
				status = http.StatusForbidden
			} else if errors.Is(err, store.ErrShareNotFound) {
				status = http.StatusNotFound
			}
			writeJSON(w, status, map[string]string{"error": err.Error()})
			return
		}

		if deps.Hub != nil {
			deps.Hub.BroadcastPatch(rec, model.ShareOp{
				OpID: "own_sync_" + model.RandomHex(4),
				Type: "owner_update",
			})
		}

		base := resolvePublicBase(deps.PublicBaseURL, r)
		writeJSON(w, http.StatusOK, map[string]any{
			"shortId":          rec.ShortID,
			"shareUrl":         fmt.Sprintf("%s/s/%s", base, rec.ShortID),
			"rev":              rec.Rev,
			"allowGuestAppend": rec.AllowGuestAppend,
			"hasPassword":      rec.HasPassword,
			"expiresAt":        rec.ExpiresAt.UnixMilli(),
			"sheet":            rec.Sheet,
		})
	}
	r.Put("/api/v1/shares/{shortId}", updateShareSheetHandler)
	r.Put("/api/v1/relay/{shortId}", updateShareSheetHandler)

	// Idempotent HTTP delta op endpoint (used by Android WorkManager & weak-network fallback)
	postOpHandler := func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay sheet not found"})
			return
		}
		if err := deps.Store.VerifyShareAccess(
			r.Context(),
			shortID,
			r.Header.Get("X-Share-Password"),
			r.Header.Get("X-Owner-Token"),
		); err != nil {
			if errors.Is(err, store.ErrInvalidPassword) {
				writeJSON(w, http.StatusUnauthorized, map[string]any{
					"error":            "需要输入正确的访问密码",
					"passwordRequired": true,
				})
				return
			}
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay sheet expired or destroyed"})
			return
		}
		var op model.ShareOp
		if err := json.NewDecoder(io.LimitReader(r.Body, 256<<10)).Decode(&op); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid op json"})
			return
		}
		op.OwnerToken = strings.TrimSpace(r.Header.Get("X-Owner-Token"))
		res, err := deps.Store.ApplyShareOp(r.Context(), shortID, op)
		if err != nil {
			if errors.Is(err, store.ErrShareNotFound) {
				writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay sheet expired or destroyed"})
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
	}
	r.Post("/api/v1/shares/{shortId}/ops", postOpHandler)
	r.Post("/api/v1/relay/{shortId}/ops", postOpHandler)

	// Owner immediate revoke & physical destruction
	deleteShareHandler := func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay sheet not found"})
			return
		}
		token := strings.TrimSpace(r.Header.Get("X-Owner-Token"))
		if token == "" {
			token = strings.TrimSpace(r.URL.Query().Get("ownerToken"))
		}
		err := deps.Store.RevokeShare(r.Context(), shortID, token)
		if err != nil {
			if errors.Is(err, store.ErrForbiddenOwner) {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权销毁：缺少有效机主凭证"})
				return
			}
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "relay sheet not found"})
			return
		}
		if deps.Reaper != nil {
			deps.Reaper.CancelDestruction(shortID)
		}
		reaper.PurgeUploadDir(deps.UploadsDir, shortID)
		if deps.Hub != nil {
			deps.Hub.NotifyRevokedWithMessage(shortID, "机主已提前销毁该中继活页及全部关联图片")
		}
		writeJSON(w, http.StatusOK, map[string]any{"revoked": true, "shortId": shortID})
	}
	r.Delete("/api/v1/shares/{shortId}", deleteShareHandler)
	r.Delete("/api/v1/relay/{shortId}", deleteShareHandler)
	r.Delete("/api/v1/relay/sessions/{shortId}", deleteShareHandler)

	// Realtime collaboration WebSocket endpoint
	wsHandler := func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		if !safeIDRegex.MatchString(shortID) || deps.Hub == nil {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		deps.Hub.ServeWS(w, r, shortID)
	}
	r.Get("/api/v1/shares/{shortId}/ws", wsHandler)
	r.Get("/api/v1/relay/{shortId}/ws", wsHandler)

	// Serve relayed WebP images strictly while parent Relay sheet has not reached its deadline (`no-store`)
	r.Get("/uploads/{shortId}/{fileName}", func(w http.ResponseWriter, r *http.Request) {
		shortID := chi.URLParam(r, "shortId")
		fileName := chi.URLParam(r, "fileName")
		if !safeIDRegex.MatchString(shortID) || filepath.Base(fileName) != fileName || !strings.HasSuffix(fileName, ".webp") {
			http.NotFound(w, r)
			return
		}
		accessKey, hasPwd, err := deps.Store.ShareAssetAccessKey(r.Context(), shortID)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		if hasPwd {
			qKey := strings.TrimSpace(r.URL.Query().Get("k"))
			keyMatch := len(qKey) == len(accessKey) && subtle.ConstantTimeCompare([]byte(qKey), []byte(accessKey)) == 1
			if !keyMatch {
				if vErr := deps.Store.VerifyShareAccess(
					r.Context(),
					shortID,
					r.Header.Get("X-Share-Password"),
					r.Header.Get("X-Owner-Token"),
				); vErr != nil {
					http.Error(w, "unauthorized", http.StatusUnauthorized)
					return
				}
			}
		}
		fullPath := filepath.Join(deps.UploadsDir, shortID, fileName)
		data, err := os.ReadFile(fullPath)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/webp")
		w.Header().Set("Cache-Control", "no-store, max-age=0")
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

func verifyWebPMagic(decoded []byte) error {
	if len(decoded) < 12 || len(decoded) > maxAssetBytes {
		return errors.New("WebP image size out of bounds (max 4MB)")
	}
	if !bytes.Equal(decoded[0:4], []byte("RIFF")) || !bytes.Equal(decoded[8:12], []byte("WEBP")) {
		return errors.New("file header is not valid WebP")
	}
	return nil
}

func readWebPUploadPayload(r *http.Request) ([]byte, error) {
	ct := strings.ToLower(r.Header.Get("Content-Type"))
	if strings.HasPrefix(ct, "multipart/form-data") {
		if err := r.ParseMultipartForm(maxAssetBytes + (512 << 10)); err != nil {
			return nil, errors.New("invalid multipart upload")
		}
		f, _, err := r.FormFile("file")
		if err != nil {
			return nil, errors.New("missing 'file' part in multipart upload")
		}
		defer f.Close()
		raw, err := io.ReadAll(io.LimitReader(f, maxAssetBytes+1))
		if err != nil {
			return nil, errors.New("failed to read uploaded image")
		}
		if err := verifyWebPMagic(raw); err != nil {
			return nil, err
		}
		return raw, nil
	}

	raw, err := io.ReadAll(io.LimitReader(r.Body, maxAssetBytes+1))
	if err != nil {
		return nil, errors.New("failed to read image body")
	}
	if err := verifyWebPMagic(raw); err != nil {
		return nil, err
	}
	return raw, nil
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
			return errors.New("relayed polaroid image must be EXIF-stripped WebP")
		}
		rawB64 := strings.TrimPrefix(b.Image.LocalDataUrl, prefix)
		decoded, err := base64.StdEncoding.DecodeString(rawB64)
		if err != nil {
			return errors.New("invalid base64 WebP payload")
		}
		if err := verifyWebPMagic(decoded); err != nil {
			return err
		}

		dir := filepath.Join(uploadsDir, shortID)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
		assetName := fmt.Sprintf("img_%d_%s.webp", i+1, model.RandomHex(5))
		if err := os.WriteFile(filepath.Join(dir, assetName), decoded, 0o600); err != nil {
			return err
		}
		b.Image.RemoteUrl = fmt.Sprintf("/uploads/%s/%s", shortID, assetName)
		b.Image.LocalDataUrl = ""
		b.Image.Masks = nil
	}
	return nil
}

func validateRelayImageURLs(uploadsDir, shortID string, sheet *model.TearSheet) error {
	expectedPrefix := fmt.Sprintf("/uploads/%s/", shortID)
	for i := range sheet.Blocks {
		b := &sheet.Blocks[i]
		if b.Image == nil {
			continue
		}
		b.Image.LocalDataUrl = ""
		b.Image.Masks = nil
		if b.Image.RemoteUrl == "" {
			continue
		}
		if !strings.HasPrefix(b.Image.RemoteUrl, expectedPrefix) {
			return errors.New("image remoteUrl must belong to current relay session")
		}
		fileName := strings.TrimPrefix(b.Image.RemoteUrl, expectedPrefix)
		if filepath.Base(fileName) != fileName || !strings.HasSuffix(fileName, ".webp") {
			return errors.New("invalid relay image filename")
		}
		if _, err := os.Stat(filepath.Join(uploadsDir, shortID, fileName)); err != nil {
			return errors.New("referenced relay image was not uploaded")
		}
	}
	return nil
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
