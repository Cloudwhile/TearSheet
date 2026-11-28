/**
 * Unified Multi-Channel Back Navigation Coordinator (`backNavigation.ts`).
 *
 * Converges all back-navigation triggers across platforms into one deterministic priority stack:
 * 1. Android Gesture Back & 3-Button Virtual Back (`◁`) / Hardware `KEYCODE_BACK`
 * 2. External Mouse Back Side-Button (`BUTTON_BACK`) & Navigation Back Key
 * 3. Keyboard `Escape` Key (peeling active overlays, popovers, sub-panels, and inline editors)
 * 4. Web Browser Back Button / Trackpad Swipe Back via Single-Sentinel History Guard (zero entry accumulation)
 * 5. Android Native Soft-Keyboard (IME) Dismiss Sync (`__tsOnNativeImeHidden`)
 */
import { useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';

export type BackTriggerSource = 'hardware' | 'browser_popstate' | 'escape' | 'ui';

export type BackInterceptor = (source: BackTriggerSource) => boolean;

interface RegisteredHandler {
  id: number;
  priority: number;
  handler: BackInterceptor;
}

export const NATIVE_IME_HIDDEN_EVENT = 'ts:native-ime-hidden';
const DIALOG_CLOSE_PRIORITY = 100;

let nextHandlerId = 1;
const handlers: RegisteredHandler[] = [];

function notifyAndroidBackState(canIntercept: boolean): void {
  if (typeof window === 'undefined') return;
  const bridge = (
    window as unknown as {
      __tsSelectionBridge?: { setCanInterceptBack?: (v: boolean) => void };
    }
  ).__tsSelectionBridge;
  try {
    bridge?.setCanInterceptBack?.(canIntercept);
  } catch {
    // ignore
  }
}

export function closeTopmostOpenDialog(): boolean {
  if (typeof document === 'undefined') return false;
  const openDialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  if (openDialogs.length === 0) return false;
  const topDialog = openDialogs[openDialogs.length - 1];
  try {
    topDialog.close();
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns `true` if `clientX` starts within `edgeGuardPx` of the left or right viewport edge,
 * allowing horizontal sheet gestures (row swipe-to-delete, top tear strip) to yield cleanly
 * to Android's system edge-back gesture.
 */
export function isScreenEdgeSwipeOrigin(clientX: number, edgeGuardPx = 28): boolean {
  if (typeof window === 'undefined') return false;
  const vw = window.innerWidth;
  if (vw < 200) return false;
  return clientX <= edgeGuardPx || clientX >= vw - edgeGuardPx;
}

/**
 * Executes the highest-priority active back interceptor.
 * Returns `true` if an in-app layer consumed the back action, or `false` if ready to exit at root.
 */
export function dispatchHardwareBack(
  source: BackTriggerSource = 'hardware',
  options?: { minPriority?: number },
): boolean {
  const minPriority = options?.minPriority ?? -Infinity;

  // Sort descending by priority; for equal priority, most recently registered (LIFO) wins.
  const ordered = [...handlers]
    .filter((h) => h.priority >= minPriority)
    .sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : b.id - a.id));

  let checkedDialogs = minPriority > DIALOG_CLOSE_PRIORITY;

  for (const entry of ordered) {
    if (!checkedDialogs && entry.priority < DIALOG_CLOSE_PRIORITY) {
      checkedDialogs = true;
      if (closeTopmostOpenDialog()) {
        return true;
      }
    }
    try {
      if (entry.handler(source)) {
        return true;
      }
    } catch {
      // continue to outer layer
    }
  }

  if (!checkedDialogs && DIALOG_CLOSE_PRIORITY >= minPriority) {
    if (closeTopmostOpenDialog()) {
      return true;
    }
  }

  return false;
}

export function registerBackHandler(priority: number, handler: BackInterceptor): () => void {
  const id = nextHandlerId++;
  handlers.push({ id, priority, handler });
  notifyAndroidBackState(true);

  return () => {
    const idx = handlers.findIndex((h) => h.id === id);
    if (idx !== -1) {
      handlers.splice(idx, 1);
    }
  };
}

export function dispatchNativeImeHidden(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(NATIVE_IME_HIDDEN_EVENT));

  if (typeof document !== 'undefined') {
    const active = document.activeElement as HTMLElement | null;
    if (!active) return;
    const isTextEditable =
      active.isContentEditable ||
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement &&
        !['button', 'checkbox', 'color', 'file', 'hidden', 'radio', 'range', 'submit'].includes(
          active.type,
        ));
    if (isTextEditable) {
      active.blur();
    }
  }
}

let installedGlobalBridge = false;

export function installGlobalHardwareBackBridge(): void {
  if (installedGlobalBridge || typeof window === 'undefined') return;
  installedGlobalBridge = true;

  const win = window as unknown as {
    __tsHandleHardwareBack?: () => boolean;
    __tsOnNativeImeHidden?: () => void;
  };
  win.__tsHandleHardwareBack = () => dispatchHardwareBack('hardware');
  win.__tsOnNativeImeHidden = () => dispatchNativeImeHidden();

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented) return;
      const hasOpenDialog = Boolean(document.querySelector('dialog[open]'));
      if (hasOpenDialog) {
        // Only intercept Escape above an open <dialog> if a sub-confirmation (priority > 100) is active;
        // otherwise let native <dialog> handle Escape cancel cleanly without double-firing.
        if (dispatchHardwareBack('escape', { minPriority: DIALOG_CLOSE_PRIORITY + 1 })) {
          ev.preventDefault();
        }
        return;
      }
      if (dispatchHardwareBack('escape', { minPriority: 15 })) {
        ev.preventDefault();
      }
    });
  }
}

/**
 * Single-Sentinel Browser History Guard for non-native Web browsers:
 * Pushes at most ONE `{ tsBackGuard: true }` history state whenever `hasInternalLayer` is true,
 * allowing browser Back / mouse Back / trackpad swipe-back to peel in-app layers without ever
 * accumulating duplicate history entries. Completely disabled inside native Capacitor WebView.
 */
export function useWebSingleHistoryGuard(hasInternalLayer: boolean): void {
  const hasLayerRef = useRef(hasInternalLayer);
  hasLayerRef.current = hasInternalLayer;
  const guardActiveRef = useRef(false);
  const ignoringProgrammaticBackRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;

    if (!hasLayerRef.current && window.history.state?.tsBackGuard === true) {
      try {
        window.history.replaceState({ ...window.history.state, tsBackGuard: false }, '');
      } catch {
        // ignore
      }
    }

    const onPopState = () => {
      if (ignoringProgrammaticBackRef.current) {
        ignoringProgrammaticBackRef.current = false;
        if (hasLayerRef.current && !guardActiveRef.current) {
          try {
            window.history.pushState({ ...window.history.state, tsBackGuard: true }, '');
            guardActiveRef.current = true;
          } catch {
            // ignore
          }
        }
        return;
      }
      if (!guardActiveRef.current) return;
      guardActiveRef.current = false;

      const consumed = dispatchHardwareBack('browser_popstate');
      if (consumed) {
        // Re-check after React commits state updates: if still inside an internal layer,
        // restore the single sentinel so the next browser Back peels the next layer.
        setTimeout(() => {
          if (hasLayerRef.current && !guardActiveRef.current) {
            try {
              window.history.pushState({ ...window.history.state, tsBackGuard: true }, '');
              guardActiveRef.current = true;
            } catch {
              // ignore in restricted environments
            }
          }
        }, 0);
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;

    if (hasInternalLayer && !guardActiveRef.current) {
      if (ignoringProgrammaticBackRef.current) {
        // Wait for the in-flight programmatic history.back() popstate to finish,
        // which will immediately re-push the sentinel when it sees hasLayerRef.current === true.
        return;
      }
      try {
        window.history.pushState({ ...window.history.state, tsBackGuard: true }, '');
        guardActiveRef.current = true;
      } catch {
        // ignore
      }
    } else if (!hasInternalLayer && guardActiveRef.current) {
      guardActiveRef.current = false;
      if (window.history.state?.tsBackGuard === true) {
        ignoringProgrammaticBackRef.current = true;
        try {
          window.history.back();
        } catch {
          ignoringProgrammaticBackRef.current = false;
        }
      }
    }
  }, [hasInternalLayer]);
}
