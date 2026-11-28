import type { PIIType, Span, TearSheet } from '@/types/sheet';

export interface PIICandidate {
  id: string;
  raw: string;
  maskedPreview: string;
  piiType: PIIType;
  label: string;
  start: number;
  end: number;
  enabled: boolean;
}

export interface VaultEntry {
  token: string;
  raw: string;
  piiType: PIIType;
  maskedPreview: string;
}

export type VaultMap = Map<string, VaultEntry>;

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_CHECK_CHARS = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];

/**
 * ISO 7064 Mod 11-2 checksum validation for 18-digit Mainland ID cards.
 * Prevents false positives on 18-digit e-commerce order numbers or waybill IDs!
 */
export function isValidChineseIDCard(candidate: string): boolean {
  const normalized = candidate.trim().toUpperCase();
  if (!/^[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX]$/.test(normalized)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += Number(normalized[i]) * ID_WEIGHTS[i];
  }
  const expected = ID_CHECK_CHARS[sum % 11];
  return normalized[17] === expected;
}

export function maskPreviewString(raw: string): string {
  const s = raw.trim();
  if (s.length <= 2) return '*'.repeat(s.length);
  if (s.length <= 5) return s[0] + '*'.repeat(s.length - 2) + s[s.length - 1];
  return s.slice(0, 3) + '****' + s.slice(-2);
}

const PII_TOKEN_PREFIX: Record<PIIType, string> = {
  phone: 'PHONE',
  id_card: 'IDCARD',
  email: 'EMAIL',
  student_id: 'STUID',
  wechat: 'WECHAT',
  address: 'ADDR',
  pickup_code: 'PICKUP',
  custom: 'CUSTOM',
};

const PII_LABELS: Record<PIIType, string> = {
  phone: '手机号',
  id_card: '身份证',
  email: '邮箱',
  student_id: '学号/工号',
  wechat: '微信号',
  address: '宿舍/门牌',
  pickup_code: '取件码/密码',
  custom: '自定义敏感词',
};

/**
 * Step 1: High-confidence PII detection (avoids false positives on bare numbers or dates).
 * Returns positioned candidates so the user can review/uncheck in ScrubConfirmBar before sending.
 */
export function detectPIICandidates(
  text: string,
  customDictionary: string[] = [],
): PIICandidate[] {
  const rawHits: Array<{ start: number; end: number; piiType: PIIType }> = [];

  const tryPush = (start: number, end: number, piiType: PIIType) => {
    if (end <= start) return;
    const overlaps = rawHits.some((h) => !(end <= h.start || start >= h.end));
    if (!overlaps) {
      rawHits.push({ start, end, piiType });
    }
  };

  // 1. 18-digit Resident ID Card with checksum verification (run before phone so 18-digit isn't sliced)
  const idRegex = /(?<![0-9A-Za-z])[1-9]\d{16}[\dXx](?![0-9A-Za-z])/g;
  for (const m of text.matchAll(idRegex)) {
    if (m.index !== undefined && isValidChineseIDCard(m[0])) {
      tryPush(m.index, m.index + m[0].length, 'id_card');
    }
  }

  // 2. Mainland 11-digit mobile phone (supports optional +86 and space/hyphen separators)
  const phoneRegex = /(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}(?!\d)/g;
  for (const m of text.matchAll(phoneRegex)) {
    if (m.index !== undefined) {
      tryPush(m.index, m.index + m[0].length, 'phone');
    }
  }

  // 3. Standard Email
  const emailRegex = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,12}/g;
  for (const m of text.matchAll(emailRegex)) {
    if (m.index !== undefined) {
      tryPush(m.index, m.index + m[0].length, 'email');
    }
  }

  // 4. Context-prefix anchored entities (only triggers when explicit label precedes value!)
  const prefixRules: Array<{ regex: RegExp; piiType: PIIType }> = [
    {
      regex: /(?:学号|工号|考号)\s*[:：是为]?\s*([A-Za-z0-9_-]{5,18})/g,
      piiType: 'student_id',
    },
    {
      regex: /(?:微信号?|VX|vx|WeChat)\s*[:：是为]?\s*([a-zA-Z][-_a-zA-Z0-9]{5,19})/g,
      piiType: 'wechat',
    },
    {
      regex: /(?:宿舍|寝室|门牌号?|房间号?)\s*[:：是为]?\s*([A-Za-z0-9\u4e00-\u9fa5#\-_]{2,18}(?:栋|号楼|舍|单元|室|\d{3,4})[A-Za-z0-9\u4e00-\u9fa5#\-_]*)/g,
      piiType: 'address',
    },
    {
      regex: /(?:取件码|提货码|门禁密码|开锁密码|验证码)\s*[:：是为]?\s*([A-Za-z0-9-]{3,16})/g,
      piiType: 'pickup_code',
    },
  ];

  for (const rule of prefixRules) {
    for (const m of text.matchAll(rule.regex)) {
      if (m.index !== undefined && m[1]) {
        const fullMatch = m[0];
        const valOffset = fullMatch.lastIndexOf(m[1]);
        if (valOffset >= 0) {
          const vStart = m.index + valOffset;
          const vEnd = vStart + m[1].length;
          tryPush(vStart, vEnd, rule.piiType);
        }
      }
    }
  }

  // 5. User custom dictionary exact matches
  for (const word of customDictionary) {
    const clean = word.trim();
    if (clean.length < 2) continue;
    let idx = text.indexOf(clean);
    while (idx !== -1) {
      tryPush(idx, idx + clean.length, 'custom');
      idx = text.indexOf(clean, idx + clean.length);
    }
  }

  rawHits.sort((a, b) => a.start - b.start);

  return rawHits.map((hit, i) => {
    const raw = text.slice(hit.start, hit.end);
    return {
      id: `pii_${i}_${hit.start}`,
      raw,
      maskedPreview: maskPreviewString(raw),
      piiType: hit.piiType,
      label: PII_LABELS[hit.piiType],
      start: hit.start,
      end: hit.end,
      enabled: true,
    };
  });
}

/**
 * Step 2: Replace enabled candidates with deterministic placeholders ([PHONE_1], etc.)
 * and store plaintext exclusively in the in-memory VaultMap.
 */
export function applyScrubCandidates(
  text: string,
  candidates: PIICandidate[],
): { scrubbedText: string; vaultMap: VaultMap } {
  const enabled = candidates
    .filter((c) => c.enabled)
    .sort((a, b) => a.start - b.start);

  const vaultMap: VaultMap = new Map();
  const rawToToken = new Map<string, string>();
  const counters: Record<string, number> = {};

  let cursor = 0;
  let out = '';

  for (const item of enabled) {
    if (item.start < cursor) continue;
    out += text.slice(cursor, item.start);

    let token = rawToToken.get(`${item.piiType}:${item.raw}`);
    if (!token) {
      const prefix = PII_TOKEN_PREFIX[item.piiType];
      counters[prefix] = (counters[prefix] ?? 0) + 1;
      const coreKey = `${prefix}_${counters[prefix]}`;
      token = `[${coreKey}]`;
      rawToToken.set(`${item.piiType}:${item.raw}`, token);
      vaultMap.set(coreKey.toUpperCase(), {
        token,
        raw: item.raw,
        piiType: item.piiType,
        maskedPreview: item.maskedPreview,
      });
    }

    out += token;
    cursor = item.end;
  }

  out += text.slice(cursor);
  return { scrubbedText: out, vaultMap };
}

/**
 * Convenience helper for direct one-shot scrubbing in tests / silent share intents.
 */
export function scrubTextToPlaceholders(
  text: string,
  customDictionary: string[] = [],
) {
  const candidates = detectPIICandidates(text, customDictionary);
  return {
    candidates,
    ...applyScrubCandidates(text, candidates),
  };
}

/**
 * Step 3: Fuzzy Placeholder Rehydrator!
 * Tolerates small-model placeholder drift such as:
 *   [PHONE_1], 【PHONE_1】, (PHONE_1), （PHONE_1）, {PHONE_1}, [phone_1], or bare PHONE_1
 */
const FUZZY_PLACEHOLDER_REGEX =
  /(?:\[|【|\(|（|\{)?\s*\b((?:PHONE|IDCARD|EMAIL|STUID|WECHAT|ADDR|PICKUP|CUSTOM)_\d+)\b\s*(?:\]|】|\)|）|\})?/gi;

export function rehydrateSpansFromVault(spans: Span[], vaultMap: VaultMap): Span[] {
  if (vaultMap.size === 0) return spans;
  const result: Span[] = [];

  for (const sp of spans) {
    if (sp.kind === 'redacted' || !sp.text) {
      result.push(sp);
      continue;
    }

    const src = sp.text;
    let lastIdx = 0;
    let matchedAny = false;

    for (const m of src.matchAll(FUZZY_PLACEHOLDER_REGEX)) {
      const matchIndex = m.index ?? 0;
      const coreKey = (m[1] ?? '').toUpperCase();
      const entry = vaultMap.get(coreKey);
      if (!entry) continue;

      matchedAny = true;
      if (matchIndex > lastIdx) {
        result.push({
          ...sp,
          text: src.slice(lastIdx, matchIndex),
        });
      }

      result.push({
        kind: 'redacted',
        text: entry.raw,
        masked: true,
        len: entry.raw.length,
        piiType: entry.piiType,
        tokenRef: entry.token,
      });

      lastIdx = matchIndex + m[0].length;
    }

    if (!matchedAny) {
      result.push(sp);
    } else if (lastIdx < src.length) {
      result.push({
        ...sp,
        text: src.slice(lastIdx),
      });
    }
  }

  return result;
}

export function rehydrateSheetFromVault(sheet: TearSheet, vaultMap: VaultMap): TearSheet {
  if (vaultMap.size === 0) return sheet;

  const replaceInline = (s?: string) => {
    if (!s) return s;
    return s.replace(FUZZY_PLACEHOLDER_REGEX, (full, core: string) => {
      const entry = vaultMap.get(core.toUpperCase());
      return entry ? entry.maskedPreview : full;
    });
  };

  return {
    ...sheet,
    title: replaceInline(sheet.title) ?? sheet.title,
    subtitle: replaceInline(sheet.subtitle),
    blocks: sheet.blocks.map((b) => ({
      ...b,
      spans: b.spans ? rehydrateSpansFromVault(b.spans, vaultMap) : undefined,
    })),
  };
}

/**
 * Step 4: Physical Plaintext Stripping before Tear & Share upload!
 * Physically removes `text` and `tokenRef` from all masked/redacted spans so DevTools
 * or API inspection can NEVER recover sensitive plaintext.
 */
export function stripSheetForShare(sheet: TearSheet): TearSheet {
  const cloned: TearSheet = JSON.parse(JSON.stringify(sheet));
  delete cloned.shareMeta;
  delete cloned.pinnedToWidget;

  cloned.blocks = cloned.blocks.map((block) => {
    const nextBlock = { ...block };
    if (nextBlock.spans) {
      nextBlock.spans = nextBlock.spans.map((sp): Span => {
        if (sp.kind === 'redacted' || sp.masked) {
          const cleanLen = Math.max(1, Math.min(128, sp.len ?? sp.text?.length ?? 8));
          const stripped: Span = {
            kind: 'redacted',
            masked: true,
            len: cleanLen,
          };
          if (sp.piiType) {
            stripped.piiType = sp.piiType;
          }
          return stripped;
        }
        const cleanSpan: Span = {
          kind: sp.kind,
          text: sp.text ?? '',
        };
        if (sp.color) cleanSpan.color = sp.color;
        if (sp.bold) cleanSpan.bold = true;
        if (sp.italic) cleanSpan.italic = true;
        if (sp.underline) cleanSpan.underline = true;
        if (sp.strikethrough) cleanSpan.strikethrough = true;
        if (sp.textColor) cleanSpan.textColor = sp.textColor;
        if (sp.bgColor) cleanSpan.bgColor = sp.bgColor;
        if (sp.fontSize) cleanSpan.fontSize = sp.fontSize;
        return cleanSpan;
      });
    }
    return nextBlock;
  });

  return cloned;
}
