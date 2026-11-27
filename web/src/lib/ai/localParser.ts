import type {
  Block,
  HeaderStamp,
  PaperStock,
  Span,
  StickerName,
  StickerPlacement,
  TearSheet,
} from '@/types/sheet';
import { hashSubSeed } from '@/lib/ink/seededInk';

const TIME_OR_MONEY_REGEX =
  /((?:今天|明天|后天|今晚|明早|本周[一二三四五六日天]|周[一二三四五六日天]|下周[一二三四五六日天]|\d{1,2}月\d{1,2}[日号])?(?:\s*(?:上午|下午|晚上|中午|凌晨)?\s*\d{1,2}[:：点时](?:\d{2}|半)?(?:\s*前)?)|(?:¥|￥|\$)\s*\d+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?\s*(?:元|块|份|箱|瓶|包|斤|袋|人)|(?:截止|DDL|ddl|必交|加急|紧急))/g;

export function parseInlineSpans(line: string): Span[] {
  const spans: Span[] = [];
  let cursor = 0;

  for (const m of line.matchAll(TIME_OR_MONEY_REGEX)) {
    const idx = m.index ?? 0;
    const val = m[0];
    if (!val.trim()) continue;
    if (idx > cursor) {
      spans.push({ kind: 'text', text: line.slice(cursor, idx) });
    }
    const isUrgentOrMoney = /^(?:¥|￥|\$|截止|DDL|ddl|必交|加急|紧急)|\d+(?:\.\d+)?\s*(?:元|块)/.test(
      val.trim(),
    );
    spans.push(
      isUrgentOrMoney
        ? { kind: 'circled', text: val }
        : { kind: 'highlight', text: val, color: 'yellow' },
    );
    cursor = idx + val.length;
  }

  if (cursor < line.length) {
    spans.push({ kind: 'text', text: line.slice(cursor) });
  }
  return spans.length > 0 ? spans : [{ kind: 'text', text: line }];
}

function inferHeaderAndStock(
  fullText: string,
  preferredStock?: PaperStock,
): { stock: PaperStock; stamp: HeaderStamp; stickers: StickerName[] } {
  if (preferredStock === 'confidential_kraft') {
    return {
      stock: 'confidential_kraft',
      stamp: { label: '机密', tone: 'red' },
      stickers: ['lock_wax', 'key'],
    };
  }
  if (/(?:买|采购|超市|菜|零食|火锅|奶茶|分摊|AA|小票|¥|元)/.test(fullText)) {
    return {
      stock: preferredStock ?? 'receipt',
      stamp: { label: '采购单', tone: 'marker' },
      stickers: ['cart', 'rice_bowl'],
    };
  }
  if (/(?:分工|负责|答辩|PPT|汇报|前端|后端|测试|小组|课题)/.test(fullText)) {
    return {
      stock: preferredStock ?? 'grid',
      stamp: { label: '分工', tone: 'blue' },
      stickers: ['book', 'bulb'],
    };
  }
  if (/(?:紧急|加急|立刻|马上|必交|DDL|截止)/.test(fullText)) {
    return {
      stock: preferredStock ?? 'lined',
      stamp: { label: '紧急', tone: 'red' },
      stickers: ['lightning', 'clock'],
    };
  }
  if (/(?:通知|群公告|集合|记得|注意|代取|快递)/.test(fullText)) {
    return {
      stock: preferredStock ?? 'lined',
      stamp: { label: '通知', tone: 'green' },
      stickers: ['megaphone', 'box_package'],
    };
  }
  return {
    stock: preferredStock ?? 'lined',
    stamp: { label: '待办', tone: 'marker' },
    stickers: ['pin', 'stubby_wave'],
  };
}

/**
 * Millisecond deterministic local parser:
 * Runs 100% offline on-device for `confidential_kraft` sheets, offline networks,
 * or zero-config server demos while preserving every `[PHONE_1]` placeholder!
 */
export function parseTextLocallyToSheet(
  scrubbedText: string,
  options?: {
    preferredStock?: PaperStock;
    seed?: number;
  },
): TearSheet {
  const now = Date.now();
  const seed =
    options?.seed ??
    (hashSubSeed(now & 0x7fffffff, scrubbedText.slice(0, 64)) % 899999) + 100000;

  const rawLines = scrubbedText
    .split(/\r?\n|(?=[①②③④⑤⑥⑦⑧⑨])|(?<=；|;)\s*/)
    .map((l) => l.trim())
    .filter(Boolean);

  const { stock, stamp, stickers } = inferHeaderAndStock(
    scrubbedText,
    options?.preferredStock,
  );

  let title = '落纸速记';
  let subtitle: string | undefined;
  let bodyLines = rawLines;

  if (rawLines.length > 0) {
    const first = rawLines[0]
      .replace(/^[#*\-—>【\[「]+|[】\]」]+$/g, '')
      .replace(/^群公告[:：]?\s*|^通知[:：]?\s*|^@所有人\s*/i, '')
      .trim();
    if (first.length <= 24 && rawLines.length > 1) {
      title = first || '落纸速记';
      bodyLines = rawLines.slice(1);
    } else {
      const clause = first.split(/[，,。！!：:]/)[0]?.trim() ?? '';
      title = clause.slice(0, 18) || '落纸速记';
    }
  }

  const blocks: Block[] = [];
  bodyLines.forEach((rawLine, idx) => {
    const clean = rawLine
      .replace(/^(?:[-*•·]|(?:\d+|[①②③④⑤⑥⑦⑧⑨])[.、)）]|\[[ xX]?\])\s*/, '')
      .trim();
    if (!clean) return;

    const alreadyChecked = /^\[[xX]\]|^(?:已完成|已买|搞定)[:：\s]/.test(rawLine);
    const isNoteOrCallout =
      /^(?:注|备注|注意|提示|PS|ps|⚠️|地址|地点)[:：]/.test(clean) ||
      (clean.length > 42 && !/(?:买|带|交|取|拿|写|改|发|订|收|联系|确认|准备)/.test(clean));

    if (isNoteOrCallout) {
      if (!subtitle && idx === 0 && clean.length <= 36) {
        subtitle = clean;
        return;
      }
      blocks.push({
        id: `b_${idx + 1}_${(seed + idx).toString(36)}`,
        type: /^(?:注意|提示|⚠️|切记)/.test(clean) ? 'callout' : 'note',
        calloutTone: 'yellow',
        spans: parseInlineSpans(clean),
        stamps: [],
      });
    } else {
      blocks.push({
        id: `b_${idx + 1}_${(seed + idx).toString(36)}`,
        type: 'todo',
        checked: alreadyChecked,
        spans: parseInlineSpans(clean),
        stamps: [],
      });
    }
  });

  if (blocks.length === 0) {
    blocks.push({
      id: `b_1_${seed.toString(36)}`,
      type: 'todo',
      checked: false,
      spans: parseInlineSpans(scrubbedText.trim() || '写下第一条待办事项'),
      stamps: [],
    });
  }

  const stickerPlacements: StickerPlacement[] = stickers.map((name, i) => ({
    id: `stk_${i + 1}`,
    name,
    anchor: i === 0 ? 'top-right' : 'bottom-right',
  }));

  return {
    id: `sheet_${now.toString(36)}_${(seed % 997).toString(36)}`,
    seed,
    title,
    subtitle,
    stock,
    headerStamp: stamp,
    stickers: stickerPlacements,
    blocks,
    createdAt: now,
    updatedAt: now,
  };
}
