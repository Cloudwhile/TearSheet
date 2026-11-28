import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { AIConfig, PaperStock, TearSheet } from '@/types/sheet';
import { assertSheetAllowsNetwork, isConfidentialSheet } from '@/lib/privacy/networkGuard';
import { parseTextLocallyToSheet } from './localParser';

const STORAGE_KEY_AI = 'tearsheet_ai_config_v1';

export function loadAIConfig(): AIConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_AI);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        mode?: string;
        customBaseUrl?: string;
        customApiKey?: string;
        customModel?: string;
      };
      const normalizedMode: AIConfig['mode'] =
        parsed.mode === 'client_direct'
          ? 'client_direct'
          : parsed.mode === 'local_only'
            ? 'local_only'
            : 'hybrid';
      return {
        mode: normalizedMode,
        customBaseUrl: parsed.customBaseUrl ?? '',
        customApiKey: parsed.customApiKey ?? '',
        customModel: parsed.customModel ?? 'qwen2.5:7b',
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    mode: 'hybrid',
    customBaseUrl: '',
    customApiKey: '',
    customModel: 'qwen2.5:7b',
  };
}

export function saveAIConfig(cfg: AIConfig): void {
  localStorage.setItem(STORAGE_KEY_AI, JSON.stringify(cfg));
}

const CLIENT_SYSTEM_PROMPT = `你是「落纸 TearSheet」便签整理助手。
输入文本中的敏感信息已提前替换为占位标记（如 [PHONE_1]、[IDCARD_1]、[STUID_1]、[WECHAT_1]、[ADDR_1]、[PICKUP_1]）。
请原样保留所有方括号占位标记，将内容整理为清晰易读的待办或备忘，并仅输出如下 JSON 对象（不含代码块）：
{"title":"标题","subtitle":"可选副标题","stock":"lined|grid|dot|receipt","headerStamp":{"label":"紧急|采购单|分工|通知|待办","tone":"red|marker|green|blue"},"stickers":[{"id":"s1","name":"pin|cart|clock|book|megaphone|box_package|rice_bowl","anchor":"top-right"}],"blocks":[{"id":"b1","type":"todo|note|callout","checked":false,"spans":[{"kind":"text|highlight|circled","text":"保留占位标记的内容","color":"yellow"}]}]}`;

export interface StructureResult {
  sheet: TearSheet;
  channel: 'hybrid_ai_local' | 'client_direct_llm' | 'offline_local_parser';
  fallbackNotice?: string;
}

/**
 * Supports three user-selectable structuring modes:
 * 1. `hybrid` (AI + 本地协同): Runs local instant structuring first; if an AI endpoint is configured and online, refines titles, stamps, and items via AI and falls back seamlessly to the local draft if AI is unconfigured or unreachable.
 * 2. `local_only` (仅本地整理): 100% local rule structuring with zero network requests.
 * 3. `client_direct` (仅 AI 整理): Direct request to user's configured AI service, falling back to local draft if unreachable.
 */
export async function structureScrubbedInput(params: {
  scrubbedText: string;
  burnedImageDataUrl?: string;
  preferredStock?: PaperStock;
  seed?: number;
  config?: AIConfig;
}): Promise<StructureResult> {
  const cfg = params.config ?? loadAIConfig();
  const localDraft = parseTextLocallyToSheet(params.scrubbedText, {
    preferredStock: params.preferredStock,
    seed: params.seed,
  });

  if (params.preferredStock && isConfidentialSheet(params.preferredStock)) {
    return {
      sheet: {
        ...localDraft,
        stock: 'confidential_kraft',
      },
      channel: 'offline_local_parser',
      fallbackNotice: '机密牛皮纸已在本机完成整理',
    };
  }

  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  if (cfg.mode === 'local_only' || isOffline) {
    return {
      sheet: localDraft,
      channel: 'offline_local_parser',
    };
  }

  const hasConfiguredEndpoint = Boolean(cfg.customBaseUrl.trim());
  if (cfg.mode === 'hybrid' && !hasConfiguredEndpoint) {
    return {
      sheet: localDraft,
      channel: 'offline_local_parser',
    };
  }

  if (!hasConfiguredEndpoint) {
    return {
      sheet: localDraft,
      channel: 'offline_local_parser',
      fallbackNotice: '尚未填写 AI 接口地址，已自动使用本地整理结果',
    };
  }

  if (params.preferredStock) {
    assertSheetAllowsNetwork(params.preferredStock, 'ai_structure');
  }

  try {
    const aiSheet = await callClientDirectLLM(cfg, params, localDraft);
    return {
      sheet: aiSheet,
      channel: cfg.mode === 'hybrid' ? 'hybrid_ai_local' : 'client_direct_llm',
    };
  } catch {
    return {
      sheet: localDraft,
      channel: 'offline_local_parser',
      fallbackNotice: 'AI 服务暂未响应，已自动使用本地整理结果',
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
  localDraft: TearSheet,
): Promise<TearSheet> {
  const base = cfg.customBaseUrl.trim().replace(/\/$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

  const promptText =
    cfg.mode === 'hybrid'
      ? `请结合以下本地初步拆分的草稿标题「${localDraft.title}」（共 ${localDraft.blocks.length} 条），进一步润色标题并优化条目拆分，保留所有占位标记：\n\n${params.scrubbedText}`
      : params.scrubbedText;

  const userContent =
    params.burnedImageDataUrl && params.burnedImageDataUrl.startsWith('data:image/')
      ? [
          { type: 'text', text: promptText },
          { type: 'image_url', image_url: { url: params.burnedImageDataUrl } },
        ]
      : promptText;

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

    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.post({
        url: endpoint,
        headers,
        data: bodyObj,
        connectTimeout: 15000,
        readTimeout: 30000,
      });
      return {
        status: res.status,
        data: typeof res.data === 'string' ? JSON.parse(res.data) : res.data,
      };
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

  return {
    id: parsed.id || localDraft.id,
    seed: params.seed ?? parsed.seed ?? localDraft.seed,
    title: parsed.title?.trim() || localDraft.title,
    subtitle: parsed.subtitle ?? localDraft.subtitle,
    stock: params.preferredStock ?? (parsed.stock as PaperStock) ?? localDraft.stock,
    headerStamp: parsed.headerStamp ?? localDraft.headerStamp,
    stickers: parsed.stickers?.length ? parsed.stickers : localDraft.stickers,
    blocks:
      Array.isArray(parsed.blocks) && parsed.blocks.length > 0
        ? parsed.blocks
        : localDraft.blocks,
    dueAt: localDraft.dueAt,
    createdAt: now,
    updatedAt: now,
  };
}
