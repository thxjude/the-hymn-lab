import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { RefreshDouble, Xmark } from 'iconoir-react';

const CHECK_INTERVAL_MS = 15 * 60 * 1000;

export function PWAUpdatePrompt() {
  const [updating, setUpdating] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;

      const checkForUpdate = () => {
        if (!navigator.onLine) return;
        registration.update().catch(() => {});
      };

      // Check shortly after boot, periodically, and whenever the user reopens the PWA
      const timer = window.setInterval(checkForUpdate, CHECK_INTERVAL_MS);
      const onVisibility = () => {
        if (!document.hidden) checkForUpdate();
      };
      document.addEventListener('visibilitychange', onVisibility);
      checkForUpdate();

      return () => {
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', onVisibility);
      };
    },
  });

  useEffect(() => {
    if (!needRefresh) setUpdating(false);
  }, [needRefresh]);

  if (!needRefresh) return null;

  const handleUpdate = async () => {
    setUpdating(true);
    try {
      await updateServiceWorker(true);
    } catch {
      setUpdating(false);
    }
  };

  return (
    <div
      role="alertdialog"
      aria-live="polite"
      aria-label="New app version available"
      className="fixed top-[calc(4.5rem+env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-2rem)] max-w-md rounded-2xl bg-[#1A1A20]/98 backdrop-blur-md border border-[#E6D5B8]/35 shadow-2xl px-4 py-3 flex items-center justify-between gap-3"
    >
      <div className="flex items-center gap-3 min-w-0">
        <span className="h-9 w-9 rounded-xl bg-[#E6D5B8]/12 text-[#E6D5B8] flex items-center justify-center shrink-0">
          <RefreshDouble width={18} height={18} strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#F4F4F6] truncate">
            New version available
          </div>
          <div className="text-[11px] text-[#9494A0] truncate">
            Tap Update to install the latest build.
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={updating}
          onClick={handleUpdate}
          className="px-3.5 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-semibold hover:bg-[#f0e3cb] active:scale-95 transition-all whitespace-nowrap cursor-pointer disabled:opacity-60"
        >
          {updating ? 'Updating…' : 'Update'}
        </button>
        <button
          type="button"
          onClick={() => setNeedRefresh(false)}
          aria-label="Dismiss update notification"
          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#9494A0] hover:text-[#F4F4F6] hover:bg-white/5 cursor-pointer"
        >
          <Xmark width={16} height={16} />
        </button>
      </div>
    </div>
  );
}
