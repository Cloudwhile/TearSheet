import { Capacitor, CapacitorHttp } from '@capacitor/core';

const SERVER_ORIGIN_KEY = 'tearsheet_server_origin_v1';
const DEFAULT_ANDROID_DEV_ORIGIN = 'http://10.0.2.2:8787';

function isLocalOrPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h === 'localhost' ||
    h.startsWith('127.') ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
  );
}

export function normalizeServerOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let withScheme = trimmed;
  if (!/^https?:\/\//i.test(withScheme)) {
    const hostPart = withScheme.split('/')[0]?.split(':')[0] ?? '';
    withScheme = `${isLocalOrPrivateHost(hostPart) ? 'http' : 'https'}://${withScheme}`;
  }
  try {
    const u = new URL(withScheme);
    return `${u.protocol}//${u.host}`;
  } catch {
    return withScheme.replace(/\/+$/, '');
  }
}

export function getConfiguredServerOrigin(): string {
  try {
    const saved = localStorage.getItem(SERVER_ORIGIN_KEY)?.trim();
    if (saved) return normalizeServerOrigin(saved);
  } catch {
    // ignore storage errors
  }
  const envOrigin = (
    import.meta as unknown as { env?: Record<string, string | undefined> }
  ).env?.VITE_DEFAULT_SERVER_ORIGIN?.trim();
  if (envOrigin) {
    return normalizeServerOrigin(envOrigin);
  }
  return Capacitor.isNativePlatform() ? DEFAULT_ANDROID_DEV_ORIGIN : window.location.origin;
}

export function saveConfiguredServerOrigin(origin: string): string {
  const cleaned = normalizeServerOrigin(origin);
  try {
    if (!cleaned) {
      localStorage.removeItem(SERVER_ORIGIN_KEY);
    } else {
      localStorage.setItem(SERVER_ORIGIN_KEY, cleaned);
    }
  } catch {
    // ignore storage errors
  }
  return cleaned;
}

export function getApiBaseUrl(): string {
  if (!Capacitor.isNativePlatform()) return '';
  return getConfiguredServerOrigin();
}

export function getPublicServerOrigin(): string {
  if (!Capacitor.isNativePlatform()) return window.location.origin;
  return getConfiguredServerOrigin();
}

/**
 * Parses a pasted share URL (`https://note.example.com/s/fe0c1e6261`) or short code (`fe0c1e6261`).
 */
export function parseRelayShareLink(
  rawInput: string,
): { origin: string | null; shortId: string } | null {
  const s = rawInput.trim();
  if (!s) return null;

  const bareMatch = s.match(/^([a-zA-Z0-9_-]{4,40})$/);
  if (bareMatch) {
    return { origin: null, shortId: bareMatch[1] };
  }

  const pathMatch = s.match(/^\/s\/([a-zA-Z0-9_-]{4,40})\/?(?:[?#].*)?$/);
  if (pathMatch) {
    return { origin: null, shortId: pathMatch[1] };
  }

  const normalized = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(normalized);
    const m = u.pathname.match(/\/s\/([a-zA-Z0-9_-]{4,40})\/?$/);
    if (!m) return null;
    const hostOnly = u.hostname;
    const scheme = /^https?:\/\//i.test(s)
      ? u.protocol
      : isLocalOrPrivateHost(hostOnly)
        ? 'http:'
        : 'https:';
    return {
      origin: `${scheme}//${u.host}`,
      shortId: m[1],
    };
  } catch {
    return null;
  }
}

export async function probeRelayServerHealth(
  rawOrigin: string,
): Promise<{ ok: boolean; normalizedOrigin: string; message: string }> {
  const normalizedOrigin = normalizeServerOrigin(rawOrigin);
  if (!normalizedOrigin) {
    return { ok: false, normalizedOrigin: '', message: '请输入服务器地址' };
  }
  const url = `${normalizedOrigin}/api/v1/health`;
  try {
    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({
        url,
        connectTimeout: 6000,
        readTimeout: 6000,
      });
      const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      if (res.status >= 200 && res.status < 300 && data?.status === 'ok') {
        return {
          ok: true,
          normalizedOrigin,
          message: '连接成功，该服务器可正常用于在线分享与协作',
        };
      }
      return {
        ok: false,
        normalizedOrigin,
        message: `服务器返回异常状态 (${res.status})，请确认地址是否正确`,
      };
    }

    const res = await fetch(url);
    const data = (await res.json().catch(() => ({}))) as { status?: string };
    if (res.ok && data.status === 'ok') {
      return {
        ok: true,
        normalizedOrigin,
        message: '连接成功，该服务器可正常用于在线分享与协作',
      };
    }
    return {
      ok: false,
      normalizedOrigin,
      message: `无法识别为有效的落纸服务 (${res.status})`,
    };
  } catch {
    return {
      ok: false,
      normalizedOrigin,
      message: '无法连接到该地址，请检查网络、域名或端口是否已放行',
    };
  }
}
