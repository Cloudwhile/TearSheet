/**
 * Hierarchical Back Navigation Coordinator for Android Hardware/Gesture Back & Browser History.
 *
 * Ensures system back gestures/buttons peel off open modals, drawers, inline editors,
 * sub-pages, and detail views one layer at a time before allowing the app to exit at root.
 */

type BackInterceptor = () => boolean;

interface RegisteredHandler {
  id: number;
  priority: number;
  handler: BackInterceptor;
}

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
 * Executes the highest-priority active back interceptor.
 * Returns `true` if an in-app layer consumed the back action, or `false` if already at root.
 */
export function dispatchHardwareBack(): boolean {
  if (closeTopmostOpenDialog()) {
    return true;
  }

  // Sort descending by priority; for equal priority, most recently registered (LIFO) wins.
  const ordered = [...handlers].sort((a, b) =>
    b.priority !== a.priority ? b.priority - a.priority : b.id - a.id,
  );

  for (const entry of ordered) {
    try {
      if (entry.handler()) {
        return true;
      }
    } catch {
      // continue to outer layer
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

let installedGlobalBridge = false;

export function installGlobalHardwareBackBridge(): void {
  if (installedGlobalBridge || typeof window === 'undefined') return;
  installedGlobalBridge = true;

  const win = window as unknown as {
    __tsHandleHardwareBack?: () => boolean;
  };
  win.__tsHandleHardwareBack = () => dispatchHardwareBack();
}
