export interface StationeryPersona {
  clientId: string;
  nickname: string;
  inkColor: string;
}

export interface CustomStampPreset {
  id?: string;
  label: string;
  color: string;
  imageDataUrl?: string;
}

const PERSONA_KEY = 'tearsheet_stationery_persona_v1';
const CUSTOM_STAMPS_KEY = 'tearsheet_custom_stamps_v1';

const INK_PRESETS = [
  { prefix: '蓝墨水', color: '#23408f' },
  { prefix: '朱砂笔', color: '#b83726' },
  { prefix: '松针绿', color: '#2b6942' },
  { prefix: '琥珀橙', color: '#b34b22' },
  { prefix: '紫罗兰', color: '#6b4ba6' },
  { prefix: '青瓷墨', color: '#1e6f68' },
];

const ANIMALS = ['松鼠', '刺猬', '山雀', '狸猫', '白鹭', '小鹿', '海獭', '柴犬'];

export function getOrCreatePersona(): StationeryPersona {
  try {
    const cached = localStorage.getItem(PERSONA_KEY);
    if (cached) {
      const parsed = JSON.parse(cached) as StationeryPersona;
      if (parsed.clientId && parsed.nickname && parsed.inkColor) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }

  const rand = Math.floor(Math.random() * 100000);
  const ink = INK_PRESETS[rand % INK_PRESETS.length];
  const animal = ANIMALS[Math.floor(rand / 7) % ANIMALS.length];
  const persona: StationeryPersona = {
    clientId: `pen_${rand.toString(36)}_${Date.now().toString(36).slice(-4)}`,
    nickname: `${ink.prefix}·${animal}`,
    inkColor: ink.color,
  };
  savePersona(persona);
  return persona;
}

export function savePersona(p: StationeryPersona): void {
  try {
    localStorage.setItem(PERSONA_KEY, JSON.stringify(p));
  } catch {
    // ignore
  }
}

export const STAMP_PRESETS: readonly CustomStampPreset[] = [
  { label: '我来买', color: '#c2412d' },
  { label: '已买好', color: '#3b7a4b' },
  { label: '已收到', color: '#2c4f9e' },
  { label: '存疑', color: '#2a2420' },
] as const;

export const STAMP_COLOR_SWATCHES = [
  { name: '朱砂红', color: '#c2412d' },
  { name: '松针绿', color: '#3b7a4b' },
  { name: '钢笔蓝', color: '#2c4f9e' },
  { name: '琥珀橙', color: '#c86a1e' },
  { name: '紫罗兰', color: '#6d3fa0' },
  { name: '浓墨黑', color: '#2a2420' },
] as const;

export function loadSavedCustomStamps(): CustomStampPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_STAMPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CustomStampPreset[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item.color === 'string' &&
        /^#[0-9a-fA-F]{3,6}$/.test(item.color) &&
        ((typeof item.label === 'string' && item.label.trim().length > 0) ||
          (typeof item.imageDataUrl === 'string' &&
            item.imageDataUrl.startsWith('data:image/'))),
    );
  } catch {
    return [];
  }
}

export function rememberCustomStamp(
  label: string,
  color: string,
  imageDataUrl?: string,
): CustomStampPreset[] {
  const cleaned = label.trim().slice(0, 8);
  const safeImg =
    imageDataUrl && imageDataUrl.startsWith('data:image/') && imageDataUrl.length <= 131072
      ? imageDataUrl
      : undefined;
  if (!cleaned && !safeImg) return loadSavedCustomStamps();
  const safeColor = /^#[0-9a-fA-F]{3,6}$/.test(color) ? color : '#c2412d';
  const isBuiltin =
    !safeImg &&
    STAMP_PRESETS.some(
      (p) => p.label === cleaned && p.color.toLowerCase() === safeColor.toLowerCase(),
    );
  const id = `cst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  const existing = loadSavedCustomStamps().filter((p) =>
    safeImg ? p.imageDataUrl !== safeImg || p.label !== cleaned : p.label !== cleaned || Boolean(p.imageDataUrl),
  );
  const next = isBuiltin
    ? existing
    : [{ id, label: cleaned, color: safeColor, imageDataUrl: safeImg }, ...existing].slice(0, 8);
  try {
    localStorage.setItem(CUSTOM_STAMPS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function removeSavedCustomStamp(target: CustomStampPreset): CustomStampPreset[] {
  const next = loadSavedCustomStamps().filter(
    (p) =>
      !(
        (target.id && p.id === target.id) ||
        (p.label === target.label &&
          p.color === target.color &&
          (p.imageDataUrl ?? '') === (target.imageDataUrl ?? ''))
      ),
  );
  try {
    localStorage.setItem(CUSTOM_STAMPS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
