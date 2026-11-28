import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { AIConfig, PaperStock, TearSheet } from '@/types/sheet';
import { assertSheetAllowsNetwork, isConfidentialSheet } from '@/lib/privacy/networkGuard';
import { getApiBaseUrl } from '@/lib/native/backendOrigin';
import { parseTextLocallyToSheet } from './localParser';

const STORAGE_KEY_AI = 'tearsheet_ai_config_v1';

export function loadAIConfig(): AIConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_AI);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AIConfig>;
      return {
        mode: parsed.mode ?? 'server_default',
        customBaseUrl: parsed.customBaseUrl ?? 'http://127.0.0.1:11434/v1',
        customApiKey: parsed.customApiKey ?? '',
        customModel: parsed.customModel ?? 'qwen2.5:7b',
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    mode: 'server_default',
    customBaseUrl: 'http://127.0.0.1:11434/v1',
    customApiKey: '',
    customModel: 'qwen2.5:7b',
  };
}

export function saveAIConfig(cfg: AIConfig): void {
  localStorage.setItem(STORAGE_KEY_AI, JSON.stringify(cfg));
}

const CLIENT_SYSTEM_PROMPT = `你是「落纸 TearSheet」手绘活页排版引擎。
输入文本已完成端侧隐私脱敏（如 [PHONE_1]、[IDCARD_1]、[STUID_1]、[WECHAT_1]、[ADDR_1]、[PICKUP_1]）。
必须原封不动保留所有占位符，并仅输出如下 JSON 对象（不含代码块）：
{"title":"标题","subtitle":"可选副标题","stock":"lined|grid|dot|receipt","headerStamp":{"label":"紧急|采购单|分工|通知|待办","tone":"red|marker|green|blue"},"stickers":[{"id":"s1","name":"pin|cart|clock|book|megaphone|box_package|rice_bowl","anchor":"top-right"}],"blocks":[{"id":"b1","type":"todo|note|callout","checked":false,"spans":[{"kind":"text|highlight|circled","text":"保留占位符的内容","color":"yellow"}]}]}`;

export interface StructureResult {
  sheet: TearSheet;
  channel: 'server_trusted_proxy' | 'client_direct_llm' | 'offline_local_parser';
  fallbackNotice?: string;
}

/**
 * 3-Way Privacy-Preserving AI Router:
 * 1. `confidential_kraft` or `local_only` or navigator offline -> 100% local rule parser (hard network block on confidential!).
 * 2. `client_direct` (BYOK / LAN Ollama) -> Direct client request (CapacitorHttp on Android bypasses CORS & reaches LAN Ollama; zero SSRF on Go server!).
 * 3. `server_default` -> Calls Go zero-log proxy `/api/v1/ai/structure`, gracefully falling back to local parser if unconfigured.
 */
export async function structureScrubbedInput(params: {
  scrubbedText: string;
  burnedImageDataUrl?: string;
  preferredStock?: PaperStock;
  seed?: number;
  config?: AIConfig;
  serverBaseUrl?: string;
}): Promise<StructureResult> {
  const cfg = params.config ?? loadAIConfig();

  // Confidential sheet enforces hard network isolation
  if (params.preferredStock && isConfidentialSheet(params.preferredStock)) {
    const sheet = parseTextLocallyToSheet(params.scrubbedText, {
      preferredStock: 'confidential_kraft',
      seed: params.seed,
    });
    return {
      sheet,
      channel: 'offline_local_parser',
      fallbackNotice: '机密牛皮纸模式：已启用网络硬阻断，全程在本机完成结构化落纸',
    };
  }

  if (cfg.mode === 'local_only' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return {
      sheet: parseTextLocallyToSheet(params.scrubbedText, {
        preferredStock: params.preferredStock,
        seed: params.seed,
      }),
      channel: 'offline_local_parser',
    };
  }

  // Guard double-check before any network socket opens
  if (params.preferredStock) {
    assertSheetAllowsNetwork(params.preferredStock, 'ai_structure');
  }

  if (cfg.mode === 'client_direct') {
    try {
      const sheet = await callClientDirectLLM(cfg, params);
      return { sheet, channel: 'client_direct_llm' };
    } catch (err) {
      return {
        sheet: parseTextLocallyToSheet(params.scrubbedText, {
          preferredStock: params.preferredStock,
          seed: params.seed,
        }),
        channel: 'offline_local_parser',
        fallbackNotice: `直连自定义模型未响应 (${err instanceof Error ? err.message : '网络异常'})，已无缝切换端侧解析器`,
      };
    }
  }

  // Mode: server_default (trusted server .env model, zero URL parameters)
  try {
    const apiBase = (params.serverBaseUrl ?? getApiBaseUrl()).replace(/\/$/, '');
    const resp = await fetch(`${apiBase}/api/v1/ai/structure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: params.scrubbedText,
        burnedImageDataUrl: params.burnedImageDataUrl,
        preferredStock: params.preferredStock,
        seed: params.seed,
      }),
    });

    if (resp.ok) {
      const data = (await resp.json()) as { sheet: TearSheet };
      return {
        sheet: data.sheet,
        channel: 'server_trusted_proxy',
      };
    }
    return {
      sheet: parseTextLocallyToSheet(params.scrubbedText, {
        preferredStock: params.preferredStock,
        seed: params.seed,
      }),
      channel: 'offline_local_parser',
      fallbackNotice:
        resp.status === 503
          ? '服务端默认模型未配置密钥，已自动采用端侧零延迟结构化引擎'
          : '云端模型繁忙，已自动切换端侧结构化引擎',
    };
  } catch {
    return {
      sheet: parseTextLocallyToSheet(params.scrubbedText, {
        preferredStock: params.preferredStock,
        seed: params.seed,
      }),
      channel: 'offline_local_parser',
      fallbackNotice: '当前处于离线或本地预览环境，已由端侧引擎完成结构化排版',
    };
  }
}

async function callClientDirectLLM(
  cfg: AIConfig,
  params: {
    scrubbedText: string;
    burnedImageDataUrl?: string;
    preferredStock?: PaperStock;
    seed?: number;
  },
): Promise<TearSheet> {
  const base = cfg.customBaseUrl.trim().replace(/\/$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

  const userContent =
    params.burnedImageDataUrl && params.burnedImageDataUrl.startsWith('data:image/')
      ? [
          { type: 'text', text: params.scrubbedText },
          { type: 'image_url', image_url: { url: params.burnedImageDataUrl } },
        ]
      : params.scrubbedText;

  const tryPost = async (useStrictSchema: boolean) => {
    const bodyObj = {
      model: cfg.customModel.trim() || 'qwen2.5:7b',
      temperature: 0.2,
      messages: [
        { role: 'system', content: CLIENT_SYSTEM_PROMPT },
        { role: 'user', content: userContent },
      ],
      response_format: useStrictSchema
        ? {
            type: 'json_schema',
            json_schema: {
              name: 'tearsheet_doc',
              strict: false,
              schema: {
                type: 'object',
                required: ['title', 'blocks'],
                properties: {
                  title: { type: 'string' },
                  blocks: { type: 'array' },
                },
              },
            },
          }
        : { type: 'json_object' },
    };

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (cfg.customApiKey.trim()) {
      headers['Authorization'] = `Bearer ${cfg.customApiKey.trim()}`;
    }

    // Android native container uses CapacitorHttp to bypass WebView CORS & reach LAN Ollama directly!
    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.post({
        url: endpoint,
        headers,
        data: bodyObj,
        connectTimeout: 20000,
        readTimeout: 40000,
      });
      return { status: res.status, data: typeof res.data === 'string' ? JSON.parse(res.data) : res.data };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  let attempt = await tryPost(true);
  if (attempt.status === 400 || attempt.status === 422) {
    attempt = await tryPost(false);
  }
  if (attempt.status < 200 || attempt.status >= 300) {
    throw new Error(`HTTP ${attempt.status}`);
  }

  const rawText: string = attempt.data?.choices?.[0]?.message?.content ?? '';
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/, '')
    .replace(/\s*```$/, '')
    .trim();

  const parsed = JSON.parse(cleaned) as Partial<TearSheet>;
  const now = Date.now();
  const fallback = parseTextLocallyToSheet(params.scrubbedText, {
    preferredStock: params.preferredStock,
    seed: params.seed,
  });

  return {
    id: parsed.id || fallback.id,
    seed: params.seed ?? parsed.seed ?? fallback.seed,
    title: parsed.title?.trim() || fallback.title,
    subtitle: parsed.subtitle,
    stock: params.preferredStock ?? (parsed.stock as PaperStock) ?? fallback.stock,
    headerStamp: parsed.headerStamp ?? fallback.headerStamp,
    stickers: parsed.stickers?.length ? parsed.stickers : fallback.stickers,
    blocks: Array.isArray(parsed.blocks) && parsed.blocks.length > 0 ? parsed.blocks : fallback.blocks,
    createdAt: now,
    updatedAt: now,
  };
}
