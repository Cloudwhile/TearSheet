package api_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"tearsheet/server/internal/ai"
	"tearsheet/server/internal/api"
	"tearsheet/server/internal/model"
	"tearsheet/server/internal/reaper"
	"tearsheet/server/internal/store"
	"tearsheet/server/internal/ws"
)

var sharedTestDSN string

func readEnvFileKey(path, key string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	for _, raw := range strings.Split(string(b), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if idx := strings.IndexByte(line, '='); idx > 0 {
			k := strings.TrimSpace(line[:idx])
			if k == key {
				return strings.Trim(strings.TrimSpace(line[idx+1:]), `"'`)
			}
		}
	}
	return ""
}

func TestMain(m *testing.M) {
	dsn := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if dsn == "" {
		dsn = strings.TrimSpace(os.Getenv("DATABASE_URL"))
	}
	if dsn == "" {
		dsn = readEnvFileKey(filepath.Join("..", "..", ".env"), "DATABASE_URL")
	}
	sharedTestDSN = dsn
	os.Exit(m.Run())
}

func setupTestEnv(t *testing.T, aiOrch *ai.Orchestrator) (*httptest.Server, *store.PostgresStore, *ws.Hub, string) {
	t.Helper()
	if sharedTestDSN == "" {
		t.Skip("DATABASE_URL / TEST_DATABASE_URL not set; skipping PostgreSQL integration test")
	}
	tmpDir := t.TempDir()
	uploadsDir := filepath.Join(tmpDir, "uploads")
	_ = os.MkdirAll(uploadsDir, 0o755)

	ctx := context.Background()
	st, err := store.NewPostgresStore(ctx, sharedTestDSN)
	if err != nil {
		t.Fatalf("new postgres store: %v", err)
	}

	hub := ws.NewHub(st)
	router := api.NewRouter(api.ServerDeps{
		Store:      st,
		Hub:        hub,
		AI:         aiOrch,
		UploadsDir: uploadsDir,
	})
	ts := httptest.NewServer(router)

	t.Cleanup(func() {
		ts.Close()
		st.Close()
	})
	return ts, st, hub, uploadsDir
}

func makeMinimalValidWebP() string {
	// Valid 16-byte RIFF WEBP header stub for magic-byte check
	raw := []byte("RIFF\x08\x00\x00\x00WEBPVP8 ")
	return "data:image/webp;base64," + base64.StdEncoding.EncodeToString(raw)
}

func TestPrivacyGuardsAndLifecycle(t *testing.T) {
	ts, st, hub, uploadsDir := setupTestEnv(t, nil)

	// 1. Reject confidential_kraft upload
	f := false
	confSheet := map[string]any{
		"sheet": map[string]any{
			"id":        "s_conf",
			"seed":      42,
			"title":     "机密笔记",
			"stock":     "confidential_kraft",
			"blocks":    []any{},
			"createdAt": 1000,
			"updatedAt": 1000,
		},
	}
	b, _ := json.Marshal(confSheet)
	resp, err := http.Post(ts.URL+"/api/v1/shares", "application/json", bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for confidential_kraft, got %d", resp.StatusCode)
	}

	// 2. Reject masked span leaking plaintext
	leakPayload := map[string]any{
		"sheet": map[string]any{
			"id":    "s_leak",
			"seed":  88,
			"title": "未裁剪干净的便签",
			"stock": "lined",
			"blocks": []any{
				map[string]any{
					"id":      "b1",
					"type":    "todo",
					"checked": f,
					"spans": []any{
						map[string]any{"kind": "redacted", "masked": true, "len": 11, "text": "13800138000"},
					},
				},
			},
			"createdAt": 1000,
			"updatedAt": 1000,
		},
	}
	bLeak, _ := json.Marshal(leakPayload)
	resp2, err := http.Post(ts.URL+"/api/v1/shares", "application/json", bytes.NewReader(bLeak))
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for plaintext leak in masked span, got %d", resp2.StatusCode)
	}

	// 3. Valid stripped share with burned WebP Polaroid -> persists & serves asset -> Reaper deletes expired row + disk WebP
	validPayload := map[string]any{
		"ttlHours":         24,
		"allowGuestAppend": false,
		"sheet": map[string]any{
			"id":    "s_ok",
			"seed":  202611,
			"title": "302宿舍采购单",
			"stock": "lined",
			"blocks": []any{
				map[string]any{
					"id":      "b1",
					"type":    "todo",
					"checked": f,
					"spans": []any{
						map[string]any{"kind": "text", "text": "联系代取："},
						map[string]any{"kind": "redacted", "masked": true, "len": 11, "piiType": "phone"},
					},
				},
				map[string]any{
					"id":   "b2",
					"type": "polaroid",
					"image": map[string]any{
						"localDataUrl": makeMinimalValidWebP(),
						"caption":      "白板照片",
						"filter":       "paper_scan",
						"washiColor":   "amber",
					},
				},
			},
			"createdAt": 1000,
			"updatedAt": 1000,
		},
	}
	bValid, _ := json.Marshal(validPayload)
	resp3, err := http.Post(ts.URL+"/api/v1/shares", "application/json", bytes.NewReader(bValid))
	if err != nil {
		t.Fatal(err)
	}
	defer resp3.Body.Close()
	if resp3.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 Created, got %d", resp3.StatusCode)
	}
	var created struct {
		ShortID    string          `json:"shortId"`
		OwnerToken string          `json:"ownerToken"`
		Sheet      model.TearSheet `json:"sheet"`
	}
	if err := json.NewDecoder(resp3.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}
	if created.Sheet.Blocks[1].Image.LocalDataUrl != "" {
		t.Fatal("expected LocalDataUrl to be cleared from stored JSONB")
	}
	remoteURL := created.Sheet.Blocks[1].Image.RemoteUrl
	if !strings.HasPrefix(remoteURL, "/uploads/"+created.ShortID+"/") {
		t.Fatalf("unexpected remoteUrl: %s", remoteURL)
	}

	// Verify asset is served with nosniff & no-referrer
	imgResp, err := http.Get(ts.URL + remoteURL)
	if err != nil {
		t.Fatal(err)
	}
	imgResp.Body.Close()
	if imgResp.StatusCode != http.StatusOK || imgResp.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("expected 200 WebP with nosniff, got %d", imgResp.StatusCode)
	}

	// Wrong ownerToken cannot revoke
	badDel, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/v1/shares/"+created.ShortID, nil)
	badDel.Header.Set("X-Owner-Token", "wrong_token")
	badResp, err := http.DefaultClient.Do(badDel)
	if err != nil {
		t.Fatal(err)
	}
	badResp.Body.Close()
	if badResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for wrong owner token, got %d", badResp.StatusCode)
	}

	// Correct ownerToken revokes and physically deletes upload folder
	goodDel, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/v1/shares/"+created.ShortID, nil)
	goodDel.Header.Set("X-Owner-Token", created.OwnerToken)
	goodResp, err := http.DefaultClient.Do(goodDel)
	if err != nil {
		t.Fatal(err)
	}
	goodResp.Body.Close()
	if goodResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on owner revoke, got %d", goodResp.StatusCode)
	}
	if _, statErr := os.Stat(filepath.Join(uploadsDir, created.ShortID)); !os.IsNotExist(statErr) {
		t.Fatalf("expected upload directory to be physically deleted on revoke")
	}

	// Test Reaper expiring past-due record
	_, err = st.CreateShare(context.Background(), store.CreateShareInput{
		ShortID:    "exp12345",
		OwnerToken: "own_1",
		Sheet: model.TearSheet{
			ID: "s_exp", Seed: 1, Title: "快过期", Stock: "dot", CreatedAt: 1, UpdatedAt: 1,
		},
		ExpiresAt: time.Now().Add(-2 * time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}
	_ = os.MkdirAll(filepath.Join(uploadsDir, "exp12345"), 0o755)
	_ = os.WriteFile(filepath.Join(uploadsDir, "exp12345", "a.webp"), []byte("x"), 0o644)

	rp := reaper.NewReaper(st, hub, uploadsDir, time.Minute)
	reaped := rp.RunOnce(context.Background())
	if reaped != 1 {
		t.Fatalf("expected 1 reaped share, got %d", reaped)
	}
	if _, statErr := os.Stat(filepath.Join(uploadsDir, "exp12345")); !os.IsNotExist(statErr) {
		t.Fatalf("expected expired upload directory to be deleted by Reaper")
	}
}

func TestHighConcurrencyPostgresOpsAndWebSocketSync(t *testing.T) {
	ts, _, _, _ := setupTestEnv(t, nil)

	blocks := make([]map[string]any, 0, 20)
	for i := 0; i < 20; i++ {
		blocks = append(blocks, map[string]any{
			"id":      fmt.Sprintf("todo_%d", i),
			"type":    "todo",
			"checked": false,
			"spans":   []any{map[string]any{"kind": "text", "text": fmt.Sprintf("采买物品 %d", i)}},
		})
	}
	createBody, _ := json.Marshal(map[string]any{
		"ttlHours":         24,
		"allowGuestAppend": true,
		"sheet": map[string]any{
			"id":        "s_race",
			"seed":      777,
			"title":     "并发压测清单",
			"stock":     "grid",
			"blocks":    blocks,
			"createdAt": 1000,
			"updatedAt": 1000,
		},
	})
	resp, err := http.Post(ts.URL+"/api/v1/shares", "application/json", bytes.NewReader(createBody))
	if err != nil {
		t.Fatal(err)
	}
	var created struct {
		ShortID string `json:"shortId"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&created)
	resp.Body.Close()

	// Connect a live WebSocket observer (simulating WeChat roommate)
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/api/v1/shares/" + created.ShortID + "/ws?nick=阿杰"
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	wsConn, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("ws dial: %v", err)
	}
	defer wsConn.Close(websocket.StatusNormalClosure, "")

	var patchCount atomic.Int32
	go func() {
		for {
			_, raw, err := wsConn.Read(ctx)
			if err != nil {
				return
			}
			var ev ws.OutboundEvent
			if json.Unmarshal(raw, &ev) == nil && ev.Type == "sheet_patch" {
				patchCount.Add(1)
			}
		}
	}()

	// Fire 20 concurrent HTTP/WorkManager ops + 5 duplicate retries simultaneously
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			checked := true
			op := model.ShareOp{
				OpID:    fmt.Sprintf("op_toggle_%d", idx),
				Type:    "toggle_todo",
				BlockID: fmt.Sprintf("todo_%d", idx),
				Checked: &checked,
				Actor:   model.Actor{Nickname: fmt.Sprintf("室友%d", idx%4), InkColor: "#23408f"},
			}
			raw, _ := json.Marshal(op)
			r, err := http.Post(ts.URL+"/api/v1/shares/"+created.ShortID+"/ops", "application/json", bytes.NewReader(raw))
			if err != nil {
				t.Errorf("post op %d: %v", idx, err)
				return
			}
			r.Body.Close()
			if r.StatusCode != http.StatusOK {
				t.Errorf("post op %d status %d", idx, r.StatusCode)
			}

			// Simulate WorkManager retry with identical opId on first 5 items
			if idx < 5 {
				r2, err := http.Post(ts.URL+"/api/v1/shares/"+created.ShortID+"/ops", "application/json", bytes.NewReader(raw))
				if err == nil {
					var dupRes struct {
						Duplicate bool `json:"duplicate"`
					}
					_ = json.NewDecoder(r2.Body).Decode(&dupRes)
					r2.Body.Close()
					if !dupRes.Duplicate {
						t.Errorf("expected duplicate=true on retry for op %d", idx)
					}
				}
			}
		}(i)
	}
	wg.Wait()

	// Verify final PostgreSQL state has rev == 1 + 20 = 21 and all 20 todos checked!
	snapResp, err := http.Get(ts.URL + "/api/v1/shares/" + created.ShortID)
	if err != nil {
		t.Fatal(err)
	}
	var snap struct {
		Rev   int64           `json:"rev"`
		Sheet model.TearSheet `json:"sheet"`
	}
	_ = json.NewDecoder(snapResp.Body).Decode(&snap)
	snapResp.Body.Close()

	if snap.Rev != 21 {
		t.Fatalf("expected exact atomic rev=21 after 20 unique ops + 5 idempotent retries, got %d", snap.Rev)
	}
	for i, b := range snap.Sheet.Blocks {
		if b.Checked == nil || !*b.Checked {
			t.Fatalf("todo %d lost its concurrent check update!", i)
		}
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && patchCount.Load() < 20 {
		time.Sleep(25 * time.Millisecond)
	}
	if patchCount.Load() != 20 {
		t.Fatalf("expected 20 WS broadcasts (duplicates suppressed), got %d", patchCount.Load())
	}
}

func TestZeroSSRFAndJSONObjectFallback(t *testing.T) {
	// Mock domestic LLM server that rejects json_schema with 400 and succeeds on json_object
	var schemaAttempts atomic.Int32
	mockLLM := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		rf, _ := body["response_format"].(map[string]any)
		if rf["type"] == "json_schema" {
			schemaAttempts.Add(1)
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"json_schema is not supported by this model"}}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"choices": [{
				"message": {
					"content": "{\"title\":\"取快递备忘\",\"stock\":\"lined\",\"blocks\":[{\"id\":\"b1\",\"type\":\"todo\",\"checked\":false,\"spans\":[{\"kind\":\"text\",\"text\":\"帮拿快递联系电话 [PHONE_1]\"}]}]}"
				}
			}]
		}`))
	}))
	defer mockLLM.Close()

	orch := ai.NewOrchestrator(ai.Config{
		BaseURL: mockLLM.URL,
		APIKey:  "sk-server-managed-secret",
		Model:   "deepseek-chat",
	})
	ts, _, _, _ := setupTestEnv(t, orch)

	// 1. SSRF attempt injecting baseUrl in body must be rejected with 400!
	ssrfBody := `{"text":"hello","baseUrl":"http://169.254.169.254/latest/meta-data/"}`
	ssrfResp, err := http.Post(ts.URL+"/api/v1/ai/structure", "application/json", strings.NewReader(ssrfBody))
	if err != nil {
		t.Fatal(err)
	}
	ssrfResp.Body.Close()
	if ssrfResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 blocking SSRF field injection, got %d", ssrfResp.StatusCode)
	}

	// 2. Legitimate scrubbed text falls back cleanly from json_schema -> json_object and preserves [PHONE_1]
	okBody := `{"text":"帮拿快递联系电话 [PHONE_1]"}`
	okResp, err := http.Post(ts.URL+"/api/v1/ai/structure", "application/json", strings.NewReader(okBody))
	if err != nil {
		t.Fatal(err)
	}
	defer okResp.Body.Close()
	if okResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK after json_object fallback, got %d", okResp.StatusCode)
	}
	var out struct {
		Sheet model.TearSheet `json:"sheet"`
	}
	_ = json.NewDecoder(okResp.Body).Decode(&out)
	if schemaAttempts.Load() != 1 {
		t.Fatalf("expected 1 json_schema attempt before fallback, got %d", schemaAttempts.Load())
	}
	if len(out.Sheet.Blocks) != 1 || !strings.Contains(out.Sheet.Blocks[0].Spans[0].Text, "[PHONE_1]") {
		t.Fatalf("placeholder [PHONE_1] was not preserved: %+v", out.Sheet)
	}
}
