import React, { useEffect, useState } from 'react';
import { InkProvider } from '@/lib/ink/react';
import { StudioPage } from '@/pages/StudioPage';
import { CollabSheetPage } from '@/pages/CollabSheetPage';

function parseCollabShortId(pathname: string): string | null {
  const match = pathname.match(/^\/s\/([a-zA-Z0-9_-]{4,40})\/?$/);
  return match ? match[1] : null;
}

export function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [inAppShortId, setInAppShortId] = useState<string | null>(null);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const routeShortId = parseCollabShortId(pathname);
  const activeShortId = inAppShortId ?? routeShortId;

  return (
    <InkProvider
      tier="hi"
      textures={['fibre', 'relief', 'cloud', 'slip', 'kraft', 'linen']}
    >
      {activeShortId ? (
        <CollabSheetPage
          shortId={activeShortId}
          onBackToLocalBinder={inAppShortId ? () => setInAppShortId(null) : undefined}
        />
      ) : (
        <StudioPage onOpenCollabShortId={(sid) => setInAppShortId(sid)} />
      )}
    </InkProvider>
  );
}
