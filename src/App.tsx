import { useCallback, useEffect, useState } from 'react';
import { LandingWebsite } from './components/LandingWebsite';
import { PWAUpdatePrompt } from './components/PWAUpdatePrompt';
import { MusicApp } from './MusicApp';
import { AppView } from './types/music';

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
  if (params.has('room') || params.has('playlist') || params.get('view') === 'studio') return 'app';
  if (window.location.hash.startsWith('#capsule=')) return 'app';

  return 'website';
}

function detectInitialView(): AppView {
  if (typeof window === 'undefined') return 'moods';
  const params = new URLSearchParams(window.location.search);
  if (params.get('view') === 'studio') return 'studio';
  return 'moods';
}

export default function App() {
  const [mode, setMode] = useState<AppMode>(detectInitialMode);
  const [initialView, setInitialView] = useState<AppView>(detectInitialView);

  useEffect(() => {
    const onPopState = () => {
      setMode(detectInitialMode());
      setInitialView(detectInitialView());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const launchApp = useCallback(() => {
    if (window.location.pathname !== '/app' || window.location.search) {
      window.history.pushState({}, '', '/app');
    }
    setInitialView('moods');
    setMode('app');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const launchStudio = useCallback(() => {
    window.history.pushState({}, '', '/app?view=studio');
    setInitialView('studio');
    setMode('app');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const backToWebsite = useCallback(() => {
    if (window.location.pathname !== '/' || window.location.search) {
      window.history.pushState({}, '', '/');
    }
    setMode('website');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  return (
    <>
      {mode === 'app' ? (
        <MusicApp onBackToWebsite={backToWebsite} initialView={initialView} />
      ) : (
        <LandingWebsite onLaunchApp={launchApp} onLaunchStudio={launchStudio} />
      )}
      <PWAUpdatePrompt />
    </>
  );
}
