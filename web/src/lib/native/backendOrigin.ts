import { Capacitor } from '@capacitor/core';

const SERVER_ORIGIN_KEY = 'tearsheet_server_origin_v1';
const DEFAULT_ANDROID_DEV_ORIGIN = 'http://10.0.2.2:8787';

export function getConfiguredServerOrigin(): string {
  try {
    const saved = localStorage.getItem(SERVER_ORIGIN_KEY)?.trim();
    if (saved) return saved.replace(/\/$/, '');
  } catch {
    // ignore storage errors
  }
  return Capacitor.isNativePlatform() ? DEFAULT_ANDROID_DEV_ORIGIN : window.location.origin;
}

export function saveConfiguredServerOrigin(origin: string): void {
  const cleaned = origin.trim().replace(/\/$/, '');
  try {
    if (!cleaned) {
      localStorage.removeItem(SERVER_ORIGIN_KEY);
    } else {
      localStorage.setItem(SERVER_ORIGIN_KEY, cleaned);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Returns prefix for `fetch(`${getApiBaseUrl()}/api/v1/...`)`:
 * - Empty string `""` on Web (uses same-origin / Vite proxy)
 * - Configured `http(s)://host:port` on Capacitor Android (avoids `https://localhost` asset 404)
 */
export function getApiBaseUrl(): string {
  if (!Capacitor.isNativePlatform()) return '';
  return getConfiguredServerOrigin();
}

/**
 * Returns absolute base URL (`http(s)://host:port`) for share links, WebSocket URLs, and Widget sync.
 */
export function getPublicServerOrigin(): string {
  if (!Capacitor.isNativePlatform()) return window.location.origin;
  return getConfiguredServerOrigin();
}
