import { Capacitor } from '@capacitor/core';
import { setAndroidSystemBarStyle } from '@/lib/native/nativeBridge';

export interface WorkspaceAppearance {
  bgColor: string;
  bgImageDataUrl?: string;
  bgVeilOpacity: number;
  bgBlurPx: number;
}

export const DEFAULT_WORKSPACE_BG_COLOR = '#a8c8bb';

export const WORKSPACE_BG_PRESETS: ReadonlyArray<{
  id: string;
  name: string;
  color: string;
  desc: string;
}> = [
  { id: 'celadon', name: '青瓷亚麻', color: '#a8c8bb', desc: '默认桌面色' },
  { id: 'walnut', name: '暖杏胡桃', color: '#d5c2a5', desc: '温润木案' },
  { id: 'mist-blue', name: '晨雾灰蓝', color: '#b7cad8', desc: '清爽静谧' },
  { id: 'sakura', name: '樱粉信笺', color: '#e2c6c2', desc: '柔和暖粉' },
  { id: 'linen', name: '米白书桌', color: '#eae4d7', desc: '极简素雅' },
  { id: 'pine', name: '松烟暗绿', color: '#6f887e', desc: '沉稳护眼' },
  { id: 'espresso', name: '深木夜读', color: '#483f38', desc: '深色桌面' },
] as const;

export const SHEET_BG_PRESETS: ReadonlyArray<{
  id: string;
  name: string;
  color: string;
}> = [
  { id: 'cream', name: '暖杏笺', color: '#fdf3df' },
  { id: 'mint', name: '薄荷笺', color: '#ebf5ed' },
  { id: 'sky', name: '晴空笺', color: '#eaf2fb' },
  { id: 'blush', name: '樱花笺', color: '#fceef0' },
  { id: 'lavender', name: '紫藤笺', color: '#f1edfa' },
  { id: 'ivory', name: '象牙白', color: '#fffdf9' },
] as const;

const WORKSPACE_APPEARANCE_KEY = 'tearsheet_workspace_appearance_v1';

export function isValidHexColor(raw?: string): boolean {
  if (!raw) return false;
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw.trim());
}

function expandHex(hex: string): string {
  const cleaned = hex.trim();
  if (cleaned.length === 4) {
    return `#${cleaned[1]}${cleaned[1]}${cleaned[2]}${cleaned[2]}${cleaned[3]}${cleaned[3]}`.toLowerCase();
  }
  return cleaned.toLowerCase();
}

export function isLightColor(hex: string): boolean {
  if (!isValidHexColor(hex)) return true;
  const full = expandHex(hex);
  const r = parseInt(full.slice(1, 3), 16);
  const g = parseInt(full.slice(3, 5), 16);
  const b = parseInt(full.slice(5, 7), 16);
  // Relative perceptual luminance
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum >= 0.52;
}

function darkenHex(hex: string, amount = 0.1): string {
  if (!isValidHexColor(hex)) return '#93b4a7';
  const full = expandHex(hex);
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const r = clamp(parseInt(full.slice(1, 3), 16) * (1 - amount));
  const g = clamp(parseInt(full.slice(3, 5), 16) * (1 - amount));
  const b = clamp(parseInt(full.slice(5, 7), 16) * (1 - amount));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function getDefaultWorkspaceAppearance(): WorkspaceAppearance {
  return {
    bgColor: DEFAULT_WORKSPACE_BG_COLOR,
    bgImageDataUrl: undefined,
    bgVeilOpacity: 0.18,
    bgBlurPx: 0,
  };
}

export function loadWorkspaceAppearance(): WorkspaceAppearance {
  try {
    const raw = localStorage.getItem(WORKSPACE_APPEARANCE_KEY);
    if (!raw) return getDefaultWorkspaceAppearance();
    const parsed = JSON.parse(raw) as Partial<WorkspaceAppearance>;
    const bgColor = isValidHexColor(parsed.bgColor)
      ? expandHex(parsed.bgColor!)
      : DEFAULT_WORKSPACE_BG_COLOR;
    const bgImageDataUrl =
      typeof parsed.bgImageDataUrl === 'string' &&
      parsed.bgImageDataUrl.startsWith('data:image/')
        ? parsed.bgImageDataUrl
        : undefined;
    const bgVeilOpacity =
      typeof parsed.bgVeilOpacity === 'number'
        ? Math.max(0, Math.min(0.8, parsed.bgVeilOpacity))
        : 0.18;
    const bgBlurPx =
      typeof parsed.bgBlurPx === 'number'
        ? Math.max(0, Math.min(16, Math.round(parsed.bgBlurPx)))
        : 0;
    return { bgColor, bgImageDataUrl, bgVeilOpacity, bgBlurPx };
  } catch {
    return getDefaultWorkspaceAppearance();
  }
}

export function saveWorkspaceAppearance(next: WorkspaceAppearance): WorkspaceAppearance {
  const normalized: WorkspaceAppearance = {
    bgColor: isValidHexColor(next.bgColor)
      ? expandHex(next.bgColor)
      : DEFAULT_WORKSPACE_BG_COLOR,
    bgImageDataUrl:
      next.bgImageDataUrl && next.bgImageDataUrl.startsWith('data:image/')
        ? next.bgImageDataUrl
        : undefined,
    bgVeilOpacity: Math.max(0, Math.min(0.8, Number(next.bgVeilOpacity ?? 0.18))),
    bgBlurPx: Math.max(0, Math.min(16, Math.round(Number(next.bgBlurPx ?? 0)))),
  };
  try {
    localStorage.setItem(WORKSPACE_APPEARANCE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota errors
  }
  applyWorkspaceAppearanceToDom(normalized);
  return normalized;
}

export function applyWorkspaceAppearanceToDom(app: WorkspaceAppearance): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const safeColor = isValidHexColor(app.bgColor)
    ? expandHex(app.bgColor)
    : DEFAULT_WORKSPACE_BG_COLOR;

  root.style.setProperty('--ll-desk', safeColor);
  root.style.setProperty('--ll-desk-deep', darkenHex(safeColor, 0.1));
  root.style.setProperty('--background', safeColor);

  if (app.bgImageDataUrl) {
    root.dataset.hasCustomDeskBg = 'true';
    root.style.setProperty(
      '--ts-desk-bg-image',
      `url("${app.bgImageDataUrl.replace(/"/g, '\\"')}")`,
    );
    root.style.setProperty('--ts-desk-bg-veil', String(app.bgVeilOpacity));
    root.style.setProperty('--ts-desk-bg-blur', `${app.bgBlurPx}px`);
  } else {
    delete root.dataset.hasCustomDeskBg;
    root.style.removeProperty('--ts-desk-bg-image');
    root.style.removeProperty('--ts-desk-bg-veil');
    root.style.removeProperty('--ts-desk-bg-blur');
  }

  if (Capacitor.isNativePlatform()) {
    void setAndroidSystemBarStyle(safeColor, isLightColor(safeColor));
  }
}
