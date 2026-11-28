package api_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime/multipart"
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

	"tearsheet/server/internal/api"
	"tearsheet/server/internal/model"
	"tearsheet/server/internal/reaper"
	"tearsheet/server/internal/store"
	"tearsheet/server/internal/ws"
)

var (
	sharedTestDSN string
	sharedPgStore *store.PostgresStore
)

func withSingleConnPoolParam(dsn string) string {
	if strings.Contains(strings.ToLower(dsn), "pool_max_conns") {
		return dsn
	}
	if strings.Contains(dsn, "?") {
		return dsn + "&pool_max_conns=1"
	}
	return dsn + "?pool_max_conns=1"
}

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
	if strings.EqualFold(strings.TrimSpace(os.Getenv("TEST_STORAGE_MODE")), "memory") {
		sharedTestDSN = ""
		os.Exit(m.Run())
	}
	dsn := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if dsn == "" {
		dsn = strings.TrimSpace(os.Getenv("DATABASE_URL"))
	}
	if dsn == "" {
		dsn = readEnvFileKey(filepath.Join("..", "..", ".env"), "DATABASE_URL")
	}
	sharedTestDSN = dsn
	if sharedTestDSN != "" {
		pgSt, err := store.NewPostgresStore(context.Background(), withSingleConnPoolParam(sharedTestDSN))
		if err == nil {
			sharedPgStore = pgSt
		} else {
			fmt.Fprintf(os.Stderr, "[api_test] skipping optional postgres harness (unreachable DATABASE_URL): %v\n", err)
		}
	}
	code := m.Run()
	if sharedPgStore != nil {
		sharedPgStore.Close()
	}
	os.Exit(code)
}

type backendHarness struct {
	name       string
	ts         *httptest.Server
	st         store.Store
	hub        *ws.Hub
	rp         *reaper.Reaper
	uploadsDir string
}

func buildHarnesses(t *testing.T) []backendHarness {
	t.Helper()
	var list []backendHarness

	// 1. Default zero-database lightweight MemoryRelayStore (always tested!)
	{
		tmpDir := t.TempDir()
		uploadsDir := filepath.Join(tmpDir, "uploads")
		_ = os.MkdirAll(uploadsDir, 0o755)
		memSt := store.NewMemoryRelayStore()
		hub := ws.NewHub(memSt)
		rp := reaper.NewReaper(memSt, hub, uploadsDir, 30*time.Second)
		router := api.NewRouter(api.ServerDeps{
			Store:       memSt,
			Hub:         hub,
			Reaper:      rp,
			UploadsDir:  uploadsDir,
			StorageMode: "memory",
		})
		ts := httptest.NewServer(router)
		t.Cleanup(func() {
			rp.StopAll()
			ts.Close()
			memSt.Close()
		})
		list = append(list, backendHarness{
			name: "memory", ts: ts, st: memSt, hub: hub, rp: rp, uploadsDir: uploadsDir,
		})
	}

	// 2. Optional PostgresStore (tested whenever DATABASE_URL / TEST_DATABASE_URL is reachable)
	if sharedPgStore != nil {
		tmpDir := t.TempDir()
		uploadsDir := filepath.Join(tmpDir, "uploads")
		_ = os.MkdirAll(uploadsDir, 0o755)
		hub := ws.NewHub(sharedPgStore)
		rp := reaper.NewReaper(sharedPgStore, hub, uploadsDir, 30*time.Second)
		router := api.NewRouter(api.ServerDeps{
			Store:       sharedPgStore,
			Hub:         hub,
			Reaper:      rp,
			UploadsDir:  uploadsDir,
			StorageMode: "postgres",
		})
		ts := httptest.NewServer(router)
		t.Cleanup(func() {
			rp.StopAll()
			ts.Close()
		})
		list = append(list, backendHarness{
			name: "postgres", ts: ts, st: sharedPgStore, hub: hub, rp: rp, uploadsDir: uploadsDir,
		})
	}

	return list
}

func makeMinimalWebPBytes() []byte {
	return []byte("RIFF\x08\x00\x00\x00WEBPVP8 ")
}

func makeMinimalValidWebPDataURL() string {
	return "data:image/webp;base64," + base64.StdEncoding.EncodeToString(makeMinimalWebPBytes())
}

func TestRelaySessionUploadAndExactDeadlineDestruction(t *testing.T) {
	for _, h := range buildHarnesses(t) {
		t.Run(h.name, func(t *testing.T) {
			// Step 1: Client requests a Relay session with an exact deadline 2.5s in the future
			deadlineMs := time.Now().Add(2500 * time.Millisecond).UnixMilli()
			sessBody, _ := json.Marshal(map[string]any{
				"expiresAt":        deadlineMs,
				"allowGuestAppend": true,
			})
			sessResp, err := http.Post(h.ts.URL+"/api/v1/relay/sessions", "application/json", bytes.NewReader(sessBody))
			if err != nil {
				t.Fatal(err)
			}
			if sessResp.StatusCode != http.StatusCreated {
				t.Fatalf("expected 201 Created for relay session, got %d", sessResp.StatusCode)
			}
			var sess struct {
				ShortID        string `json:"shortId"`
				UploadToken    string `json:"uploadToken"`
				OwnerToken     string `json:"ownerToken"`
				ExpiresAt      int64  `json:"expiresAt"`
				UploadAssetURL string `json:"uploadAssetUrl"`
				CommitSheetURL string `json:"commitSheetUrl"`
			}
			if err := json.NewDecoder(sessResp.Body).Decode(&sess); err != nil {
				t.Fatal(err)
			}
			sessResp.Body.Close()

			// Step 2: Client uploads sanitized WebP image via multipart/form-data
			var mpBuf bytes.Buffer
			mw := multipart.NewWriter(&mpBuf)
			fw, err := mw.CreateFormFile("file", "board.webp")
			if err != nil {
				t.Fatal(err)
			}
			_, _ = fw.Write(makeMinimalWebPBytes())
			_ = mw.Close()

			upReq, _ := http.NewRequest(http.MethodPost, h.ts.URL+sess.UploadAssetURL, &mpBuf)
			upReq.Header.Set("Content-Type", mw.FormDataContentType())
			upReq.Header.Set("X-Upload-Token", sess.UploadToken)
			upResp, err := http.DefaultClient.Do(upReq)
			if err != nil {
				t.Fatal(err)
			}
			if upResp.StatusCode != http.StatusCreated {
				t.Fatalf("expected 201 on image upload, got %d", upResp.StatusCode)
			}
			var uploadedAsset struct {
				AssetID   string `json:"assetId"`
				RemoteURL string `json:"remoteUrl"`
			}
			_ = json.NewDecoder(upResp.Body).Decode(&uploadedAsset)
			upResp.Body.Close()

			// Step 3: Client uploads text & block payload referencing the staged image
			f := false
			commitBody, _ := json.Marshal(map[string]any{
				"sheet": map[string]any{
					"id":        "s_relay_1",
					"seed":      20261128,
					"title":     "限时图文中继活页",
					"subtitle":  "到达截止时间后自动销毁全部图片与文字",
					"stock":     "lined",
					"createdAt": 1000,
					"updatedAt": 1000,
					"blocks": []any{
						map[string]any{
							"id":      "todo_1",
							"type":    "todo",
							"checked": f,
							"spans": []any{
								map[string]any{"kind": "text", "text": "核对白板附图并打勾"},
							},
						},
						map[string]any{
							"id":   "pol_1",
							"type": "polaroid",
							"image": map[string]any{
								"remoteUrl":  uploadedAsset.RemoteURL,
								"caption":    "中继实拍图",
								"filter":     "normal",
								"washiColor": "amber",
							},
						},
					},
				},
			})
			commitReq, _ := http.NewRequest(http.MethodPut, h.ts.URL+sess.CommitSheetURL, bytes.NewReader(commitBody))
			commitReq.Header.Set("Content-Type", "application/json")
			commitReq.Header.Set("X-Upload-Token", sess.UploadToken)
			commitResp, err := http.DefaultClient.Do(commitReq)
			if err != nil {
				t.Fatal(err)
			}
			commitResp.Body.Close()
			if commitResp.StatusCode != http.StatusOK {
				t.Fatalf("expected 200 OK committing relay sheet, got %d", commitResp.StatusCode)
			}

			// Verify both text and image are served with no-store before deadline
			getResp, err := http.Get(h.ts.URL + "/api/v1/relay/" + sess.ShortID)
			if err != nil {
				t.Fatal(err)
			}
			getResp.Body.Close()
			if getResp.StatusCode != http.StatusOK {
				t.Fatalf("expected 200 OK before deadline, got %d", getResp.StatusCode)
			}

			imgResp, err := http.Get(h.ts.URL + uploadedAsset.RemoteURL)
			if err != nil {
				t.Fatal(err)
			}
			imgResp.Body.Close()
			if imgResp.StatusCode != http.StatusOK || !strings.Contains(imgResp.Header.Get("Cache-Control"), "no-store") {
				t.Fatalf("expected 200 WebP with Cache-Control: no-store, got %d (%s)", imgResp.StatusCode, imgResp.Header.Get("Cache-Control"))
			}

			// Connect live WebSocket observer to verify automatic revocation event at deadline
			wsURL := "ws" + strings.TrimPrefix(h.ts.URL, "http") + "/api/v1/relay/" + sess.ShortID + "/ws?nick=协作者"
			ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
			defer cancel()
			wsConn, _, err := websocket.Dial(ctx, wsURL, nil)
			if err != nil {
				t.Fatalf("ws dial: %v", err)
			}
			defer wsConn.Close(websocket.StatusNormalClosure, "")

			revokedCh := make(chan string, 1)
			go func() {
				for {
					_, raw, err := wsConn.Read(ctx)
					if err != nil {
						return
					}
					var ev ws.OutboundEvent
					if json.Unmarshal(raw, &ev) == nil && ev.Type == "sheet_revoked" {
						select {
						case revokedCh <- ev.Message:
						default:
						}
						return
					}
				}
			}()

			// Wait for the exact deadline timer to fire automatically (without manual RunOnce!)
			select {
			case msg := <-revokedCh:
				if msg == "" {
					t.Fatal("expected non-empty revocation reason on deadline")
				}
			case <-time.After(4500 * time.Millisecond):
				t.Fatal("timed out waiting for automatic exact-deadline destruction event over WebSocket")
			}

			// Verify ALL text AND images are completely destroyed after deadline
			afterSheetResp, err := http.Get(h.ts.URL + "/api/v1/relay/" + sess.ShortID)
			if err != nil {
				t.Fatal(err)
			}
			afterSheetResp.Body.Close()
			if afterSheetResp.StatusCode != http.StatusNotFound {
				t.Fatalf("expected 404 for destroyed relay text after deadline, got %d", afterSheetResp.StatusCode)
			}

			afterImgResp, err := http.Get(h.ts.URL + uploadedAsset.RemoteURL)
			if err != nil {
				t.Fatal(err)
			}
			afterImgResp.Body.Close()
			if afterImgResp.StatusCode != http.StatusNotFound {
				t.Fatalf("expected 404 for destroyed relay image after deadline, got %d", afterImgResp.StatusCode)
			}

			if _, statErr := os.Stat(filepath.Join(h.uploadsDir, sess.ShortID)); !os.IsNotExist(statErr) {
				t.Fatalf("expected upload directory for %s to be physically shredded & removed", sess.ShortID)
			}
		})
	}
}

func TestPrivacyGuardsAndLifecycle(t *testing.T) {
	for _, h := range buildHarnesses(t) {
		t.Run(h.name, func(t *testing.T) {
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
			resp, err := http.Post(h.ts.URL+"/api/v1/shares", "application/json", bytes.NewReader(b))
			if err != nil {
				t.Fatal(err)
			}
			resp.Body.Close()
			if resp.StatusCode != http.StatusForbidden {
				t.Fatalf("expected 403 for confidential_kraft, got %d", resp.StatusCode)
			}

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
			resp2, err := http.Post(h.ts.URL+"/api/v1/shares", "application/json", bytes.NewReader(bLeak))
			if err != nil {
				t.Fatal(err)
			}
			resp2.Body.Close()
			if resp2.StatusCode != http.StatusBadRequest {
				t.Fatalf("expected 400 for plaintext leak in masked span, got %d", resp2.StatusCode)
			}

			validPayload := map[string]any{
				"ttlSeconds":       600,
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
								"localDataUrl": makeMinimalValidWebPDataURL(),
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
			resp3, err := http.Post(h.ts.URL+"/api/v1/shares", "application/json", bytes.NewReader(bValid))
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
			remoteURL := created.Sheet.Blocks[1].Image.RemoteUrl
			if !strings.HasPrefix(remoteURL, "/uploads/"+created.ShortID+"/") {
				t.Fatalf("unexpected remoteUrl: %s", remoteURL)
			}

			badDel, _ := http.NewRequest(http.MethodDelete, h.ts.URL+"/api/v1/shares/"+created.ShortID, nil)
			badDel.Header.Set("X-Owner-Token", "wrong_token")
			badResp, err := http.DefaultClient.Do(badDel)
			if err != nil {
				t.Fatal(err)
			}
			badResp.Body.Close()
			if badResp.StatusCode != http.StatusForbidden {
				t.Fatalf("expected 403 for wrong owner token, got %d", badResp.StatusCode)
			}

			goodDel, _ := http.NewRequest(http.MethodDelete, h.ts.URL+"/api/v1/shares/"+created.ShortID, nil)
			goodDel.Header.Set("X-Owner-Token", created.OwnerToken)
			goodResp, err := http.DefaultClient.Do(goodDel)
			if err != nil {
				t.Fatal(err)
			}
			goodResp.Body.Close()
			if goodResp.StatusCode != http.StatusOK {
				t.Fatalf("expected 200 on owner revoke, got %d", goodResp.StatusCode)
			}
			if _, statErr := os.Stat(filepath.Join(h.uploadsDir, created.ShortID)); !os.IsNotExist(statErr) {
				t.Fatalf("expected upload directory to be physically deleted on revoke")
			}
		})
	}
}

func TestHighConcurrencyRelayOpsAndWebSocketSync(t *testing.T) {
	for _, h := range buildHarnesses(t) {
		t.Run(h.name, func(t *testing.T) {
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
			resp, err := http.Post(h.ts.URL+"/api/v1/shares", "application/json", bytes.NewReader(createBody))
			if err != nil {
				t.Fatal(err)
			}
			var created struct {
				ShortID string `json:"shortId"`
			}
			_ = json.NewDecoder(resp.Body).Decode(&created)
			resp.Body.Close()

			wsURL := "ws" + strings.TrimPrefix(h.ts.URL, "http") + "/api/v1/shares/" + created.ShortID + "/ws?nick=阿杰"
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
					r, err := http.Post(h.ts.URL+"/api/v1/shares/"+created.ShortID+"/ops", "application/json", bytes.NewReader(raw))
					if err != nil {
						t.Errorf("post op %d: %v", idx, err)
						return
					}
					r.Body.Close()
					if r.StatusCode != http.StatusOK {
						t.Errorf("post op %d status %d", idx, r.StatusCode)
					}

					if idx < 5 {
						r2, err := http.Post(h.ts.URL+"/api/v1/shares/"+created.ShortID+"/ops", "application/json", bytes.NewReader(raw))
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

			snapResp, err := http.Get(h.ts.URL + "/api/v1/shares/" + created.ShortID)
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
		})
	}
}

func TestRelayPasswordProtectedShare(t *testing.T) {
	for _, h := range buildHarnesses(t) {
		t.Run(h.name, func(t *testing.T) {

			sessBody, _ := json.Marshal(map[string]any{
				"ttlSeconds":       60,
				"password":         "6688",
				"allowGuestAppend": true,
			})
			sessResp, err := http.Post(h.ts.URL+"/api/v1/relay/sessions", "application/json", bytes.NewReader(sessBody))
			if err != nil {
				t.Fatal(err)
			}
			var sess struct {
				ShortID        string `json:"shortId"`
				UploadToken    string `json:"uploadToken"`
				OwnerToken     string `json:"ownerToken"`
				HasPassword    bool   `json:"hasPassword"`
				UploadAssetURL string `json:"uploadAssetUrl"`
				CommitSheetURL string `json:"commitSheetUrl"`
			}
			_ = json.NewDecoder(sessResp.Body).Decode(&sess)
			sessResp.Body.Close()
			if !sess.HasPassword {
				t.Fatal("expected hasPassword=true on password-protected relay session")
			}

			upReq, _ := http.NewRequest(http.MethodPost, h.ts.URL+sess.UploadAssetURL, bytes.NewReader(makeMinimalWebPBytes()))
			upReq.Header.Set("Content-Type", "image/webp")
			upReq.Header.Set("X-Upload-Token", sess.UploadToken)
			upResp, err := http.DefaultClient.Do(upReq)
			if err != nil {
				t.Fatal(err)
			}
			var asset struct {
				RemoteURL string `json:"remoteUrl"`
			}
			_ = json.NewDecoder(upResp.Body).Decode(&asset)
			upResp.Body.Close()

			fBool := false
			commitBody, _ := json.Marshal(map[string]any{
				"sheet": map[string]any{
					"id":        "s_pwd_1",
					"seed":      101,
					"title":     "加密分享便签",
					"stock":     "lined",
					"createdAt": 1000,
					"updatedAt": 1000,
					"blocks": []any{
						map[string]any{
							"id":      "t1",
							"type":    "todo",
							"checked": fBool,
							"spans":   []any{map[string]any{"kind": "text", "text": "带门禁卡"}},
						},
						map[string]any{
							"id":    "p1",
							"type":  "polaroid",
							"image": map[string]any{"remoteUrl": asset.RemoteURL},
						},
					},
				},
			})
			cReq, _ := http.NewRequest(http.MethodPut, h.ts.URL+sess.CommitSheetURL, bytes.NewReader(commitBody))
			cReq.Header.Set("Content-Type", "application/json")
			cReq.Header.Set("X-Upload-Token", sess.UploadToken)
			cResp, err := http.DefaultClient.Do(cReq)
			if err != nil {
				t.Fatal(err)
			}
			cResp.Body.Close()

			// 1. Unauthenticated GET must return 401 with passwordRequired=true
			unauthResp, _ := http.Get(h.ts.URL + "/api/v1/relay/" + sess.ShortID)
			var unauthBody map[string]any
			_ = json.NewDecoder(unauthResp.Body).Decode(&unauthBody)
			unauthResp.Body.Close()
			if unauthResp.StatusCode != http.StatusUnauthorized || unauthBody["passwordRequired"] != true {
				t.Fatalf("expected 401 passwordRequired=true, got %d %v", unauthResp.StatusCode, unauthBody)
			}
			if _, leaked := unauthBody["sheet"]; leaked {
				t.Fatal("password-protected sheet leaked before unlock!")
			}

			// 2. Raw image URL without key must return 401
			rawImgResp, _ := http.Get(h.ts.URL + asset.RemoteURL)
			rawImgResp.Body.Close()
			if rawImgResp.StatusCode != http.StatusUnauthorized {
				t.Fatalf("expected 401 on locked image URL, got %d", rawImgResp.StatusCode)
			}

			// 3. Wrong password must return 401
			wrongReq, _ := http.NewRequest(http.MethodGet, h.ts.URL+"/api/v1/relay/"+sess.ShortID, nil)
			wrongReq.Header.Set("X-Share-Password", "0000")
			wrongResp, _ := http.DefaultClient.Do(wrongReq)
			wrongResp.Body.Close()
			if wrongResp.StatusCode != http.StatusUnauthorized {
				t.Fatalf("expected 401 on wrong password, got %d", wrongResp.StatusCode)
			}

			// 4. Correct password unlocks sheet AND returns keyed image URL that serves 200
			okReq, _ := http.NewRequest(http.MethodGet, h.ts.URL+"/api/v1/relay/"+sess.ShortID, nil)
			okReq.Header.Set("X-Share-Password", "6688")
			okResp, err := http.DefaultClient.Do(okReq)
			if err != nil {
				t.Fatal(err)
			}
			var unlocked struct {
				Sheet model.TearSheet `json:"sheet"`
			}
			_ = json.NewDecoder(okResp.Body).Decode(&unlocked)
			okResp.Body.Close()
			if okResp.StatusCode != http.StatusOK || unlocked.Sheet.Title != "加密分享便签" {
				t.Fatalf("expected 200 unlocked sheet, got %d", okResp.StatusCode)
			}

			keyedImgURL := unlocked.Sheet.Blocks[1].Image.RemoteUrl
			if !strings.Contains(keyedImgURL, "?k=") {
				t.Fatalf("expected keyed image URL after unlock, got %s", keyedImgURL)
			}
			keyedImgResp, _ := http.Get(h.ts.URL + keyedImgURL)
			keyedImgResp.Body.Close()
			if keyedImgResp.StatusCode != http.StatusOK {
				t.Fatalf("expected 200 on keyed image URL, got %d", keyedImgResp.StatusCode)
			}

			// 5. WebSocket without pwd rejected; with pwd=6688 accepted
			wsBase := "ws" + strings.TrimPrefix(h.ts.URL, "http") + "/api/v1/relay/" + sess.ShortID + "/ws"
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			if badConn, _, wsErr := websocket.Dial(ctx, wsBase+"?nick=test", nil); wsErr == nil {
				badConn.CloseNow()
				t.Fatal("expected WS without password to fail")
			}
			goodConn, _, wsErr := websocket.Dial(ctx, wsBase+"?nick=test&pwd=6688", nil)
			if wsErr != nil {
				t.Fatalf("expected WS with valid password to connect, got %v", wsErr)
			}
			goodConn.Close(websocket.StatusNormalClosure, "")
		})
	}
}

func TestStampColorPreservationImageStampAndRemoveAuthorization(t *testing.T) {
	for _, h := range buildHarnesses(t) {
		t.Run(h.name, func(t *testing.T) {
			sessBody, _ := json.Marshal(map[string]any{
				"ttlSeconds":       600,
				"allowGuestAppend": true,
			})
			sessResp, err := http.Post(h.ts.URL+"/api/v1/relay/sessions", "application/json", bytes.NewReader(sessBody))
			if err != nil {
				t.Fatal(err)
			}
			var sess struct {
				ShortID        string `json:"shortId"`
				UploadToken    string `json:"uploadToken"`
				OwnerToken     string `json:"ownerToken"`
				CommitSheetURL string `json:"commitSheetUrl"`
			}
			_ = json.NewDecoder(sessResp.Body).Decode(&sess)
			sessResp.Body.Close()

			f := false
			commitBody, _ := json.Marshal(map[string]any{
				"sheet": map[string]any{
					"id":        "s_stamp_test",
					"seed":      888,
					"title":     "盖章颜色与删除测试",
					"stock":     "lined",
					"createdAt": 1000,
					"updatedAt": 1000,
					"blocks": []any{
						map[string]any{
							"id":      "todo_1",
							"type":    "todo",
							"checked": f,
							"spans":   []any{map[string]any{"kind": "text", "text": "采购抹茶蛋糕"}},
						},
					},
				},
			})
			commitReq, _ := http.NewRequest(http.MethodPut, h.ts.URL+sess.CommitSheetURL, bytes.NewReader(commitBody))
			commitReq.Header.Set("Content-Type", "application/json")
			commitReq.Header.Set("X-Upload-Token", sess.UploadToken)
			commitResp, err := http.DefaultClient.Do(commitReq)
			if err != nil {
				t.Fatal(err)
			}
			commitResp.Body.Close()

			// 1. Collaborator with purple pen (#6b4ba6) stamps green preset "已买好" (#3b7a4b) + image stamp
			imgDataURL := makeMinimalValidWebPDataURL()
			addOp, _ := json.Marshal(map[string]any{
				"opId":    "op_add_green_1",
				"type":    "add_stamp",
				"blockId": "todo_1",
				"stamp": map[string]any{
					"id":           "stm_green_1",
					"label":        "已买好",
					"inkColor":     "#3b7a4b",
					"imageDataUrl": imgDataURL,
					"seedOffset":   12,
				},
				"actor": map[string]any{
					"clientId": "pen_alice_1",
					"nickname": "紫罗兰·山雀",
					"inkColor": "#6b4ba6",
				},
			})
			opResp, err := http.Post(h.ts.URL+"/api/v1/relay/"+sess.ShortID+"/ops", "application/json", bytes.NewReader(addOp))
			if err != nil {
				t.Fatal(err)
			}
			var addRes struct {
				Sheet model.TearSheet `json:"sheet"`
			}
			_ = json.NewDecoder(opResp.Body).Decode(&addRes)
			opResp.Body.Close()

			stamps := addRes.Sheet.Blocks[0].Stamps
			if len(stamps) != 1 {
				t.Fatalf("expected 1 stamp, got %d", len(stamps))
			}
			if stamps[0].InkColor != "#3b7a4b" {
				t.Fatalf("expected preset stamp color #3b7a4b to be preserved, got %s", stamps[0].InkColor)
			}
			if stamps[0].ImageDataUrl != imgDataURL {
				t.Fatalf("expected imageDataUrl to round-trip")
			}

			// 2. Another guest (even spoofing nickname!) cannot delete Alice's stamp
			spoofRmOp, _ := json.Marshal(map[string]any{
				"opId":    "op_spoof_rm",
				"type":    "remove_stamp",
				"blockId": "todo_1",
				"stampId": "stm_green_1",
				"actor": map[string]any{
					"clientId": "pen_mallory_9",
					"nickname": "紫罗兰·山雀",
					"inkColor": "#23408f",
				},
			})
			spoofResp, _ := http.Post(h.ts.URL+"/api/v1/relay/"+sess.ShortID+"/ops", "application/json", bytes.NewReader(spoofRmOp))
			var spoofRes struct {
				Sheet model.TearSheet `json:"sheet"`
			}
			_ = json.NewDecoder(spoofResp.Body).Decode(&spoofRes)
			spoofResp.Body.Close()
			if len(spoofRes.Sheet.Blocks[0].Stamps) != 1 {
				t.Fatalf("expected spoofed guest remove_stamp to be rejected")
			}

			// 3. Alice (even after renaming her nickname!) CAN delete her own stamp via clientId
			aliceRmOp, _ := json.Marshal(map[string]any{
				"opId":    "op_alice_rm",
				"type":    "remove_stamp",
				"blockId": "todo_1",
				"stampId": "stm_green_1",
				"actor": map[string]any{
					"clientId": "pen_alice_1",
					"nickname": "改名后的小鹿",
					"inkColor": "#6b4ba6",
				},
			})
			aliceResp, _ := http.Post(h.ts.URL+"/api/v1/relay/"+sess.ShortID+"/ops", "application/json", bytes.NewReader(aliceRmOp))
			var aliceRes struct {
				Sheet model.TearSheet `json:"sheet"`
			}
			_ = json.NewDecoder(aliceResp.Body).Decode(&aliceRes)
			aliceResp.Body.Close()
			if len(aliceRes.Sheet.Blocks[0].Stamps) != 0 {
				t.Fatalf("expected stamp author to delete own stamp, got %d remaining", len(aliceRes.Sheet.Blocks[0].Stamps))
			}

			// 4. Add a guest stamp and verify sheet owner (with X-Owner-Token) can also delete it
			guestOp, _ := json.Marshal(map[string]any{
				"opId":    "op_guest_add",
				"type":    "add_stamp",
				"blockId": "todo_1",
				"stamp": map[string]any{
					"id":       "stm_guest_2",
					"label":    "",
					"inkColor": "#c2412d",
					"imageDataUrl": imgDataURL,
				},
				"actor": map[string]any{
					"clientId": "pen_bob_2",
					"nickname": "鲍勃",
					"inkColor": "#23408f",
				},
			})
			guestAddResp, _ := http.Post(h.ts.URL+"/api/v1/relay/"+sess.ShortID+"/ops", "application/json", bytes.NewReader(guestOp))
			guestAddResp.Body.Close()

			ownerRmOp, _ := json.Marshal(map[string]any{
				"opId":    "op_owner_rm",
				"type":    "remove_stamp",
				"blockId": "todo_1",
				"stampId": "stm_guest_2",
				"actor": map[string]any{
					"clientId": "pen_owner_0",
					"nickname": "便签主人",
					"inkColor": "#3b7a4b",
				},
			})
			ownerReq, _ := http.NewRequest(http.MethodPost, h.ts.URL+"/api/v1/relay/"+sess.ShortID+"/ops", bytes.NewReader(ownerRmOp))
			ownerReq.Header.Set("Content-Type", "application/json")
			ownerReq.Header.Set("X-Owner-Token", sess.OwnerToken)
			ownerResp, err := http.DefaultClient.Do(ownerReq)
			if err != nil {
				t.Fatal(err)
			}
			var ownerRes struct {
				Sheet model.TearSheet `json:"sheet"`
			}
			_ = json.NewDecoder(ownerResp.Body).Decode(&ownerRes)
			ownerResp.Body.Close()
			if len(ownerRes.Sheet.Blocks[0].Stamps) != 0 {
				t.Fatalf("expected sheet owner with X-Owner-Token to delete stamp, got %d remaining", len(ownerRes.Sheet.Blocks[0].Stamps))
			}

			// 5. Owner in-place sheet update (PUT /api/v1/relay/{shortId}) updates content + custom sheet background + large image stamp; unauthorized PUT returns 403
			largeStampImg := "data:image/webp;base64," + strings.Repeat("A", 200000)
			updBody, _ := json.Marshal(map[string]any{
				"sheet": map[string]any{
					"id":            "s_stamp_test",
					"seed":          888,
					"title":         "重写后的新便签标题",
					"stock":         "grid",
					"customBgColor": "#fdf3df",
					"customBgImage": imgDataURL,
					"customBgVeil":  0.75,
					"createdAt":     1000,
					"updatedAt":     2000,
					"blocks": []any{
						map[string]any{
							"id":      "todo_new_1",
							"type":    "todo",
							"checked": f,
							"spans":   []any{map[string]any{"kind": "text", "text": "全新的第二版待办内容"}},
							"stamps": []any{
								map[string]any{
									"id":           "stm_hd_1",
									"label":        "高清章",
									"by":           "便签主人",
									"inkColor":     "#c2412d",
									"imageDataUrl": largeStampImg,
									"seedOffset":   5,
									"at":           2000,
								},
							},
						},
					},
				},
			})
			badPutReq, _ := http.NewRequest(http.MethodPut, h.ts.URL+"/api/v1/relay/"+sess.ShortID, bytes.NewReader(updBody))
			badPutReq.Header.Set("Content-Type", "application/json")
			badPutReq.Header.Set("X-Owner-Token", "own_wrong_token")
			badPutResp, _ := http.DefaultClient.Do(badPutReq)
			badPutResp.Body.Close()
			if badPutResp.StatusCode != http.StatusForbidden {
				t.Fatalf("expected 403 Forbidden for wrong ownerToken PUT, got %d", badPutResp.StatusCode)
			}

			okPutReq, _ := http.NewRequest(http.MethodPut, h.ts.URL+"/api/v1/relay/"+sess.ShortID, bytes.NewReader(updBody))
			okPutReq.Header.Set("Content-Type", "application/json")
			okPutReq.Header.Set("X-Owner-Token", sess.OwnerToken)
			okPutResp, err := http.DefaultClient.Do(okPutReq)
			if err != nil {
				t.Fatal(err)
			}
			okPutResp.Body.Close()
			if okPutResp.StatusCode != http.StatusOK {
				t.Fatalf("expected 200 OK for valid owner PUT, got %d", okPutResp.StatusCode)
			}

			verifyGet, _ := http.Get(h.ts.URL + "/api/v1/relay/" + sess.ShortID)
			var verifyData struct {
				Sheet model.TearSheet `json:"sheet"`
			}
			_ = json.NewDecoder(verifyGet.Body).Decode(&verifyData)
			verifyGet.Body.Close()
			if verifyData.Sheet.Title != "重写后的新便签标题" || verifyData.Sheet.Blocks[0].Spans[0].Text != "全新的第二版待办内容" {
				t.Fatalf("expected updated sheet content after owner PUT, got %+v", verifyData.Sheet)
			}
			if verifyData.Sheet.CustomBgColor != "#fdf3df" || verifyData.Sheet.CustomBgImage != imgDataURL {
				t.Fatalf("expected customBgColor & customBgImage to persist, got %q %q", verifyData.Sheet.CustomBgColor, verifyData.Sheet.CustomBgImage)
			}
			if len(verifyData.Sheet.Blocks[0].Stamps) != 1 || verifyData.Sheet.Blocks[0].Stamps[0].ImageDataUrl != largeStampImg {
				t.Fatalf("expected >128KB HD stamp imageDataUrl to persist")
			}
		})
	}
}
