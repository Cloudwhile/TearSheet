package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"strings"
	"time"

	"tearsheet/server/internal/model"
)

var (
	ErrAIUnconfigured = errors.New("server default AI provider is not configured")
)

type Config struct {
	BaseURL string
	APIKey  string
	Model   string
	Timeout time.Duration
}

// StructureRequest strictly forbids any URL/Host/Key fields to eliminate SSRF vectors.
type StructureRequest struct {
	Text               string `json:"text"`
	BurnedImageDataURL string `json:"burnedImageDataUrl,omitempty"`
	PreferredStock     string `json:"preferredStock,omitempty"`
	Seed               int64  `json:"seed,omitempty"`
}

type Orchestrator struct {
	cfg    Config
	client *http.Client
}

func NewOrchestrator(cfg Config) *Orchestrator {
	if cfg.Timeout <= 0 {
		cfg.Timeout = 45 * time.Second
	}
	if cfg.Model == "" {
		cfg.Model = "gpt-4o-mini"
	}
	return &Orchestrator{
		cfg: stringsTrimConfig(cfg),
		client: &http.Client{
			Timeout: cfg.Timeout,
		},
	}
}

func stringsTrimConfig(c Config) Config {
	c.BaseURL = strings.TrimRight(strings.TrimSpace(c.BaseURL), "/")
	c.APIKey = strings.TrimSpace(c.APIKey)
	c.Model = strings.TrimSpace(c.Model)
	return c
}

func (o *Orchestrator) IsConfigured() bool {
	return o.cfg.BaseURL != "" && o.cfg.APIKey != ""
}

const systemPrompt = `你是「落纸 TearSheet」手绘活页排版引擎。
输入内容已在客户端完成隐私占位符脱敏（形如 [PHONE_1]、[IDCARD_1]、[EMAIL_1]、[STUID_1]、[WECHAT_1]、[ADDR_1]、[PICKUP_1]、[CUSTOM_1]）。
严格遵守以下铁律：
1. 原封不动保留所有形如 [XXX_1] 的占位符，严禁删改括号、严禁翻译或猜测其真实内容！
2. 输出严格的 JSON 对象，不要包含 Markdown 代码块标记：
{
  "title": "简短有力的手写标题(4~18字)",
  "subtitle": "时间/地点/背景摘要(可选)",
  "stock": "lined | grid | dot | receipt",
  "headerStamp": { "label": "紧急|采购单|分工|通知|待办|已核对", "tone": "red|marker|green|blue" },
  "stickers": [{ "id": "s1", "name": "pin|star|coffee|cart|clock|book|sparkle|megaphone|box_package|calendar|rice_bowl", "anchor": "top-right|bottom-right" }],
  "blocks": [
    {
      "id": "b1",
      "type": "todo | note | callout | divider",
      "checked": false,
      "calloutTone": "yellow",
      "spans": [
        { "kind": "text | highlight | circled", "text": "片段内容(保留原占位符)", "color": "yellow|green|pink|blue|orange" }
      ]
    }
  ]
}
3. 将截止时间、金额、数量或关键人/物拆分为 highlight 或 circled span，可执行事项拆分为 type="todo" 的独立条目。`

func (o *Orchestrator) Structure(ctx context.Context, req StructureRequest) (model.TearSheet, error) {
	if !o.IsConfigured() {
		return model.TearSheet{}, ErrAIUnconfigured
	}
	if strings.TrimSpace(req.Text) == "" && strings.TrimSpace(req.BurnedImageDataURL) == "" {
		return model.TearSheet{}, errors.New("empty input")
	}

	// Attempt 1: OpenAI Structured Outputs (json_schema)
	rawContent, status, err := o.callChatCompletions(ctx, req, true)
	if err != nil && status == http.StatusBadRequest {
		// Domestic OpenAI-compatible providers (e.g. DeepSeek / some Ollama models) may reject json_schema;
		// seamlessly fall back to json_object mode.
		rawContent, _, err = o.callChatCompletions(ctx, req, false)
	}
	if err != nil {
		return model.TearSheet{}, err
	}

	return normalizeLLMOutput(rawContent, req)
}

func (o *Orchestrator) callChatCompletions(ctx context.Context, req StructureRequest, strictSchema bool) (string, int, error) {
	var userContent any
	if req.BurnedImageDataURL != "" && strings.HasPrefix(req.BurnedImageDataURL, "data:image/webp;base64,") {
		parts := []map[string]any{
			{"type": "text", "text": req.Text},
			{"type": "image_url", "image_url": map[string]any{"url": req.BurnedImageDataURL}},
		}
		userContent = parts
	} else {
		userContent = req.Text
	}

	var responseFormat map[string]any
	if strictSchema {
		responseFormat = map[string]any{
			"type": "json_schema",
			"json_schema": map[string]any{
				"name":   "tearsheet_layout",
				"strict": false,
				"schema": map[string]any{
					"type":     "object",
					"required": []string{"title", "blocks"},
					"properties": map[string]any{
						"title":    map[string]any{"type": "string"},
						"subtitle": map[string]any{"type": "string"},
						"stock":    map[string]any{"type": "string"},
						"headerStamp": map[string]any{
							"type": []string{"object", "null"},
							"properties": map[string]any{
								"label": map[string]any{"type": "string"},
								"tone":  map[string]any{"type": "string"},
							},
						},
						"stickers": map[string]any{"type": "array"},
						"blocks":   map[string]any{"type": "array"},
					},
				},
			},
		}
	} else {
		responseFormat = map[string]any{"type": "json_object"}
	}

	payload := map[string]any{
		"model": o.cfg.Model,
		"messages": []map[string]any{
			{"role": "system", "content": systemPrompt},
			{"role": "user", "content": userContent},
		},
		"temperature":     0.2,
		"response_format": responseFormat,
	}

	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return "", 0, err
	}

	endpoint := o.cfg.BaseURL
	if !strings.HasSuffix(endpoint, "/chat/completions") {
		endpoint += "/chat/completions"
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return "", 0, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+o.cfg.APIKey)

	resp, err := o.client.Do(httpReq)
	if err != nil {
		return "", 0, errors.New("upstream AI request failed")
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", resp.StatusCode, errors.New("read upstream AI response failed")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", resp.StatusCode, fmt.Errorf("upstream AI returned HTTP %d", resp.StatusCode)
	}

	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil || len(parsed.Choices) == 0 {
		return "", resp.StatusCode, errors.New("invalid upstream AI completion structure")
	}
	return parsed.Choices[0].Message.Content, resp.StatusCode, nil
}

func normalizeLLMOutput(raw string, req StructureRequest) (model.TearSheet, error) {
	cleaned := strings.TrimSpace(raw)
	cleaned = strings.TrimPrefix(cleaned, "```json")
	cleaned = strings.TrimPrefix(cleaned, "```")
	cleaned = strings.TrimSuffix(cleaned, "```")
	cleaned = strings.TrimSpace(cleaned)

	var sheet model.TearSheet
	if err := json.Unmarshal([]byte(cleaned), &sheet); err != nil {
		return model.TearSheet{}, errors.New("AI output did not match TearSheet JSON structure")
	}

	now := time.Now().UnixMilli()
	if sheet.ID == "" {
		sheet.ID = "sheet_" + model.RandomHex(6)
	}
	if req.Seed != 0 {
		sheet.Seed = req.Seed
	} else if sheet.Seed == 0 {
		sheet.Seed = int64(rand.IntN(899999) + 100000)
	}
	if strings.TrimSpace(sheet.Title) == "" {
		sheet.Title = "落纸速记"
	}
	if req.PreferredStock != "" && req.PreferredStock != "confidential_kraft" {
		sheet.Stock = req.PreferredStock
	}
	switch sheet.Stock {
	case "lined", "grid", "dot", "receipt":
	default:
		sheet.Stock = "lined"
	}

	for i := range sheet.Blocks {
		b := &sheet.Blocks[i]
		if b.ID == "" {
			b.ID = fmt.Sprintf("b_%d_%s", i+1, model.RandomHex(3))
		}
		if b.Type == "todo" && b.Checked == nil {
			f := false
			b.Checked = &f
		}
		for si := range b.Spans {
			if b.Spans[si].Kind == "" {
				b.Spans[si].Kind = "text"
			}
		}
	}
	sheet.CreatedAt = now
	sheet.UpdatedAt = now
	return sheet, nil
}
