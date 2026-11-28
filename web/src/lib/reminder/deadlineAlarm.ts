/**
 * Deadline Alarm & Synthesized Brass Desk-Bell Engine (`deadlineAlarm.ts`)
 * - Monitors both sheet-level `sheet.dueAt` and per-task `block.dueAt` across all local sheets.
 * - Rings `leadMinutes` (user-configurable X minutes) before each deadline!
 * - Uses Web Audio API harmonic bell synthesis (100% offline, zero external audio assets) +
 *   Android/Web vibration + System Notification (when granted).
 */
import { Capacitor } from '@capacitor/core';
import type { ReminderSettings, TearSheet } from '@/types/sheet';
import {
  startAndroidAlarmNotification,
  stopAndroidAlarmNotification,
} from '@/lib/native/nativeBridge';

const REMINDER_SETTINGS_KEY = 'tearsheet_reminder_settings_v1';
const FIRED_ALARMS_KEY = 'tearsheet_fired_alarms_v1';

export interface ActiveAlarmAlert {
  alarmKey: string;
  sheetId: string;
  blockId?: string;
  title: string;
  dueAt: number;
  leadMinutes: number;
  isSheetLevel: boolean;
}

export function loadReminderSettings(): ReminderSettings {
  try {
    const raw = localStorage.getItem(REMINDER_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ReminderSettings>;
      const mins = Number(parsed.leadMinutes);
      return {
        enabled: parsed.enabled !== false,
        leadMinutes: Number.isFinite(mins) && mins >= 0 ? Math.min(1440, Math.round(mins)) : 15,
      };
    }
  } catch {
    // ignore
  }
  return { enabled: true, leadMinutes: 15 };
}

export function saveReminderSettings(settings: ReminderSettings): void {
  localStorage.setItem(REMINDER_SETTINGS_KEY, JSON.stringify(settings));
}

export function loadFiredAlarmSet(): Set<string> {
  try {
    const raw = localStorage.getItem(FIRED_ALARMS_KEY);
    if (raw) {
      const arr = JSON.parse(raw) as string[];
      if (Array.isArray(arr)) return new Set(arr.slice(-300));
    }
  } catch {
    // ignore
  }
  return new Set();
}

export function markAlarmFired(key: string): void {
  const s = loadFiredAlarmSet();
  s.add(key);
  localStorage.setItem(FIRED_ALARMS_KEY, JSON.stringify(Array.from(s).slice(-300)));
}

export const ALARM_RING_INTERVAL_MS = 2300;
export const ALARM_RING_TIMEOUT_MS = 60_000;

let sharedAudioCtx: AudioContext | null = null;
let activeLoopInterval: ReturnType<typeof setInterval> | null = null;
let activeLoopTimeout: ReturnType<typeof setTimeout> | null = null;
let activeNativeAlarm = false;
let activeWebNotification: Notification | null = null;

export function unlockAlarmAudio(): void {
  if (typeof window === 'undefined') return;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
}

/**
 * Synthesizes a clear, warm 3-chime brass desk bell (`C6 -> E6 -> G6` harmonic partials).
 */
export function playDeskBellChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    const ctx = sharedAudioCtx;
    const now = ctx.currentTime;
    const notes = [1046.5, 1318.5, 1567.98, 1318.5, 1567.98];

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.22;
      // Fundamental + bell overtone (2.76x)
      [1, 2.756].forEach((mult, pIdx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = pIdx === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq * mult, start);

        const peak = pIdx === 0 ? 0.22 : 0.07;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + (pIdx === 0 ? 0.85 : 0.35));

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.9);
      });
    });

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([220, 100, 220, 100, 320]);
    }
  } catch {
    // ignore audio block
  }
}

/**
 * Starts a continuous alarm chime loop that repeats every `intervalMs` until either
 * `stopAlarmRingLoop()` is called (user presses stop) or `timeoutMs` elapses (auto-timeout).
 */
export function startAlarmRingLoop(options?: {
  intervalMs?: number;
  timeoutMs?: number;
  alarmKey?: string;
  sheetId?: string;
  notificationTitle?: string;
  notificationBody?: string;
  onTimeout?: () => void;
}): void {
  stopAlarmRingLoop();
  const intervalMs = options?.intervalMs ?? ALARM_RING_INTERVAL_MS;
  const timeoutMs = options?.timeoutMs ?? ALARM_RING_TIMEOUT_MS;
  const notifTitle = options?.notificationTitle ?? '落纸 · 到期闹铃响铃中';
  const notifBody = options?.notificationBody ?? '您有一条便签待办即将截止';

  // On Android native, delegate both the Ongoing System Notification and synchronized chime loop
  // to AlarmRingManager so the user always sees the source of the sound in the notification shade.
  if (Capacitor.isNativePlatform()) {
    activeNativeAlarm = true;
    void startAndroidAlarmNotification({
      alarmKey: options?.alarmKey ?? '',
      sheetId: options?.sheetId ?? '',
      title: notifTitle,
      body: notifBody,
      timeoutMs,
    });
    activeLoopTimeout = setTimeout(() => {
      activeLoopTimeout = null;
      activeNativeAlarm = false;
      options?.onTimeout?.();
    }, timeoutMs + 250);
    return;
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      activeWebNotification = new Notification(notifTitle, {
        body: notifBody,
        tag: 'tearsheet-deadline-alarm',
      });
      activeWebNotification.onclick = () => {
        window.focus();
        stopAlarmRingLoop();
      };
    } catch {
      // ignore web notification error
    }
  }

  playDeskBellChime();
  activeLoopInterval = setInterval(() => {
    playDeskBellChime();
  }, intervalMs);

  activeLoopTimeout = setTimeout(() => {
    stopAlarmRingLoop();
    options?.onTimeout?.();
  }, timeoutMs);
}

/**
 * Stops any active looping alarm chime, cancels vibration, and clears the ringing notification.
 */
export function stopAlarmRingLoop(): void {
  if (activeLoopInterval !== null) {
    clearInterval(activeLoopInterval);
    activeLoopInterval = null;
  }
  if (activeLoopTimeout !== null) {
    clearTimeout(activeLoopTimeout);
    activeLoopTimeout = null;
  }
  if (activeNativeAlarm || Capacitor.isNativePlatform()) {
    activeNativeAlarm = false;
    void stopAndroidAlarmNotification();
  }
  if (activeWebNotification) {
    try {
      activeWebNotification.close();
    } catch {
      // ignore
    }
    activeWebNotification = null;
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(0);
    }
  } catch {
    // ignore vibration error
  }
}

export function isAlarmRingLoopActive(): boolean {
  return activeLoopInterval !== null || activeNativeAlarm;
}

export function scanDueAlarms(
  sheets: TearSheet[],
  settings: ReminderSettings,
  nowMs: number = Date.now(),
): ActiveAlarmAlert[] {
  if (!settings.enabled) return [];
  const fired = loadFiredAlarmSet();
  const leadMs = Math.max(0, settings.leadMinutes) * 60_000;
  const triggered: ActiveAlarmAlert[] = [];

  for (const sheet of sheets) {
    const todos = sheet.blocks.filter((b) => b.type === 'todo');
    const sheetAllDone = todos.length > 0 && todos.every((b) => b.checked);

    // 1. Sheet-level deadline
    if (sheet.dueAt && !sheetAllDone) {
      const triggerAt = sheet.dueAt - leadMs;
      // Only fire within [triggerAt, dueAt + 30 min] window if not yet fired
      const key = `sheet:${sheet.id}:${sheet.dueAt}:${settings.leadMinutes}`;
      if (nowMs >= triggerAt && nowMs <= sheet.dueAt + 30 * 60_000 && !fired.has(key)) {
        triggered.push({
          alarmKey: key,
          sheetId: sheet.id,
          title: `活页「${sheet.title}」`,
          dueAt: sheet.dueAt,
          leadMinutes: settings.leadMinutes,
          isSheetLevel: true,
        });
      }
    }

    // 2. Per-task independent deadlines
    for (const b of sheet.blocks) {
      if (!b.dueAt || b.checked) continue;
      const triggerAt = b.dueAt - leadMs;
      const key = `block:${sheet.id}:${b.id}:${b.dueAt}:${settings.leadMinutes}`;
      if (nowMs >= triggerAt && nowMs <= b.dueAt + 30 * 60_000 && !fired.has(key)) {
        const plain = (b.spans ?? [])
          .map((s) => (s.kind === 'redacted' || s.masked ? '▪▪▪' : s.text ?? ''))
          .join('')
          .trim()
          .slice(0, 22);
        triggered.push({
          alarmKey: key,
          sheetId: sheet.id,
          blockId: b.id,
          title: plain ? `任务「${plain}」` : `「${sheet.title}」中的待办`,
          dueAt: b.dueAt,
          leadMinutes: settings.leadMinutes,
          isSheetLevel: false,
        });
      }
    }
  }

  return triggered;
}

export function formatDeadlineBadge(dueAt: number, nowMs: number = Date.now()): {
  text: string;
  urgent: boolean;
  overdue: boolean;
} {
  const diffMin = Math.round((dueAt - nowMs) / 60_000);
  const d = new Date(dueAt);
  const now = new Date(nowMs);
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const datePart = sameDay
    ? `今天 ${hh}:${mm}`
    : `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;

  if (diffMin < 0) {
    const pastMin = Math.abs(diffMin);
    const pastTxt = pastMin < 60 ? `已超 ${pastMin}分` : `已超时`;
    return { text: `${datePart} (${pastTxt})`, urgent: true, overdue: true };
  }
  if (diffMin <= 60) {
    return { text: `${datePart} (剩 ${diffMin}分)`, urgent: true, overdue: false };
  }
  return { text: datePart, urgent: false, overdue: false };
}

export function toDatetimeLocalValue(ts?: number | null): string {
  const d = ts ? new Date(ts) : new Date(Date.now() + 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}
