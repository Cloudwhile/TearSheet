export interface StationeryPersona {
  clientId: string;
  nickname: string;
  inkColor: string;
}

const PERSONA_KEY = 'tearsheet_stationery_persona_v1';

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

export const STAMP_PRESETS = [
  { label: '我来买', color: '#c85530' },
  { label: '已收到', color: '#23408f' },
  { label: '搞定', color: '#2b6942' },
  { label: '存疑', color: '#b83726' },
] as const;
