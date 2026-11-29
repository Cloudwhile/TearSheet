import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { InkProvider } from '@/lib/ink/react';
import {
  applyWorkspaceAppearanceToDom,
  loadWorkspaceAppearance,
} from '@/lib/theme/workspaceTheme';
import {
  installGlobalHardwareBackBridge,
  registerBackHandler,
} from '@/lib/native/backNavigation';
import { StudioPage } from '@/pages/StudioPage';
import { CollabSheetPage } from '@/pages/CollabSheetPage';
import { WebSharePortalPage } from '@/pages/WebSharePortalPage';

const MOBILE_PERF_QUERY = '(pointer: coarse), (max-width: 1023px)';

function detectMobilePerfMode(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(MOBILE_PERF_QUERY).matches;
}

function parseCollabShortId(pathname: string): string | null {
  const match = pathname.match(/^\/s\/([a-zA-Z0-9_-]{4,40})\/?$/);
  return match ? match[1] : null;
}

export function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [inAppShortId, setInAppShortId] = useState<string | null>(null);
  const [webPublishResetKey, setWebPublishResetKey] = useState(0);
  const [mobilePerf, setMobilePerf] = useState<boolean>(detectMobilePerfMode);

  useEffect(() => {
    installGlobalHardwareBackBridge();
    applyWorkspaceAppearanceToDom(loadWorkspaceAppearance());
    const onPopState = () => setPathname(window.location.pathname);
    const preventMultiTouchViewportZoom = (e: TouchEvent) => {
      if (e.touches.length > 1 && e.cancelable) {
        e.preventDefault();
      }
    };
    const preventCtrlWheelZoom = (e: WheelEvent) => {
      if (e.ctrlKey && e.cancelable) {
        e.preventDefault();
      }
    };
    const preventWebkitGestureZoom = (e: Event) => {
      if (e.cancelable) {
        e.preventDefault();
      }
    };

    window.addEventListener('popstate', onPopState);
    document.addEventListener('touchmove', preventMultiTouchViewportZoom, {
      passive: false,
      capture: true,
    });
    document.addEventListener('wheel', preventCtrlWheelZoom, { passive: false });
    document.addEventListener('gesturestart', preventWebkitGestureZoom, {
      passive: false,
    } as AddEventListenerOptions);
    document.addEventListener('gesturechange', preventWebkitGestureZoom, {
      passive: false,
    } as AddEventListenerOptions);
    return () => {
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('touchmove', preventMultiTouchViewportZoom, true);
      document.removeEventListener('wheel', preventCtrlWheelZoom);
      document.removeEventListener('gesturestart', preventWebkitGestureZoom);
      document.removeEventListener('gesturechange', preventWebkitGestureZoom);
    };
  }, []);

  useEffect(() => {
    if (!inAppShortId) return;
    return registerBackHandler(25, () => {
      setInAppShortId(null);
      return true;
    });
  }, [inAppShortId]);

  useEffect(() => {
    if (Capacitor.isNativePlatform() || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(MOBILE_PERF_QUERY);
    const onChange = () => setMobilePerf(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  const isNativeApp = Capacitor.isNativePlatform();
  const routeShortId = parseCollabShortId(pathname);
  const activeShortId = inAppShortId ?? routeShortId;

  const navigateWebPath = (nextPath: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
      setPathname(nextPath);
    }
  };

  return (
    <InkProvider
      tier={mobilePerf ? 'lo' : 'hi'}
      grain={!mobilePerf}
      defs={!mobilePerf}
      textures={mobilePerf ? false : ['fibre', 'relief', 'cloud', 'slip', 'kraft', 'linen']}
    >
      {activeShortId ? (
        <CollabSheetPage
          shortId={activeShortId}
          onBackToLocalBinder={
            isNativeApp && inAppShortId ? () => setInAppShortId(null) : undefined
          }
          onNavigatePublish={
            !isNativeApp
              ? () => {
                  setInAppShortId(null);
                  setWebPublishResetKey((k) => k + 1);
                  navigateWebPath('/');
                }
              : undefined
          }
        />
      ) : isNativeApp ? (
        <StudioPage onOpenCollabShortId={(sid) => setInAppShortId(sid)} />
      ) : (
        <WebSharePortalPage
          resetDraftKey={webPublishResetKey}
          onOpenCollabShortId={(sid) => navigateWebPath(`/s/${encodeURIComponent(sid)}`)}
        />
      )}
    </InkProvider>
  );
}
