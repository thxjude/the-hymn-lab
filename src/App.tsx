import { useCallback, useEffect, useState } from 'react';
import { LandingWebsite } from './components/LandingWebsite';
import { MusicApp } from './MusicApp';

type AppMode = 'website' | 'app';

function detectInitialMode(): AppMode {
  if (typeof window === 'undefined') return 'website';

  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  if (isStandalone) return 'app';

  const path = window.location.pathname;
  if (path.startsWith('/app')) return 'app';

  const params = new URLSearchParams(window.location.search);
  if (params.has('room') || params.has('playlist')) return 'app';
  if (window.location.hash.startsWith('#capsule=')) return 'app';

  return 'website';
}

export default function App() {
  const [mode, setMode] = useState<AppMode>(detectInitialMode);

  useEffect(() => {
    const onPopState = () => {
      setMode(detectInitialMode());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const launchApp = useCallback(() => {
    if (window.location.pathname !== '/app') {
      window.history.pushState({}, '', '/app');
    }
    setMode('app');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const backToWebsite = useCallback(() => {
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
    setMode('website');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  if (mode === 'app') {
    return <MusicApp onBackToWebsite={backToWebsite} />;
  }

  return <LandingWebsite onLaunchApp={launchApp} />;
}
