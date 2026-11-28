package middleware

import (
	"bufio"
	"errors"
	"log"
	"net"
	"net/http"
	"strings"
	"time"
)

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

// Unwrap allows Go 1.20+ http.ResponseController (used by coder/websocket) to access underlying Hijacker/Flusher.
func (r *statusRecorder) Unwrap() http.ResponseWriter {
	return r.ResponseWriter
}

func (r *statusRecorder) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	if hj, ok := r.ResponseWriter.(http.Hijacker); ok {
		return hj.Hijack()
	}
	return nil, nil, errors.New("underlying ResponseWriter does not support Hijack")
}

func (r *statusRecorder) Flush() {
	if fl, ok := r.ResponseWriter.(http.Flusher); ok {
		fl.Flush()
	}
}

// SecurityAndPrivacyHeaders enforces strict anti-leak headers across all routes:
// - Referrer-Policy: no-referrer prevents /s/:shortId URLs from leaking via Referer.
// - X-Content-Type-Options: nosniff prevents MIME-confusion XSS on uploaded WebP files.
// - Zero-Body-Log: /api/v1/ai/* routes never log payloads, query strings, or metadata.
func SecurityAndPrivacyHeaders(allowedOrigin string) func(http.Handler) http.Handler {
	if allowedOrigin == "" {
		allowedOrigin = "*"
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("X-Frame-Options", "SAMEORIGIN")

			origin := r.Header.Get("Origin")
			if allowedOrigin == "*" {
				w.Header().Set("Access-Control-Allow-Origin", "*")
			} else if origin != "" && strings.Contains(allowedOrigin, origin) {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
			}
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Owner-Token, X-Upload-Token, X-Share-Password")

			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}

			// Zero-log zone for AI orchestration: never log path details or payloads.
			if strings.HasPrefix(r.URL.Path, "/api/v1/ai/") {
				w.Header().Set("Cache-Control", "no-store")
				next.ServeHTTP(w, r)
				return
			}

			start := time.Now()
			rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
			next.ServeHTTP(rec, r)
			safePath := redactCapabilityPath(r.URL.Path)
			log.Printf("[http] %s %s -> %d (%s)", r.Method, safePath, rec.status, time.Since(start).Round(time.Microsecond))
		})
	}
}

func redactCapabilityPath(p string) string {
	if strings.HasPrefix(p, "/api/v1/relay/sessions/") {
		parts := strings.Split(strings.TrimPrefix(p, "/api/v1/relay/sessions/"), "/")
		if len(parts) > 0 && parts[0] != "" {
			parts[0] = "[SHORT_ID]"
			return "/api/v1/relay/sessions/" + strings.Join(parts, "/")
		}
	}
	if strings.HasPrefix(p, "/api/v1/relay/") {
		parts := strings.Split(strings.TrimPrefix(p, "/api/v1/relay/"), "/")
		if len(parts) > 0 && parts[0] != "" && parts[0] != "sessions" {
			parts[0] = "[SHORT_ID]"
			return "/api/v1/relay/" + strings.Join(parts, "/")
		}
	}
	if strings.HasPrefix(p, "/api/v1/shares/") {
		parts := strings.Split(strings.TrimPrefix(p, "/api/v1/shares/"), "/")
		if len(parts) > 0 && parts[0] != "" {
			parts[0] = "[SHORT_ID]"
			return "/api/v1/shares/" + strings.Join(parts, "/")
		}
	}
	if strings.HasPrefix(p, "/uploads/") {
		return "/uploads/[SHORT_ID]/[ASSET]"
	}
	return p
}
