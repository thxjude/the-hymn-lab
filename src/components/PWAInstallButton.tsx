import { useState } from 'react';
import { Download, ShareIos, Xmark } from 'iconoir-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center gap-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] font-medium hover:bg-[#f0e2c8] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-xs'
        }`}
      >
        <Download width={15} height={15} strokeWidth={1.8} />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={`inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#121216] text-[#F4F4F6] font-medium hover:bg-[#1A1A20] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-xs'
          }`}
        >
          <Download width={15} height={15} strokeWidth={1.7} />
          Install iOS
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-2xl bg-[#121216] border border-white/10 p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-[#F4F4F6]">Install on iPhone or iPad</h3>
                  <p className="mt-1 text-xs text-[#9494A0]">Add the hymn lab to your home screen for full-screen background listening.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="p-2 -mr-2 -mt-2 text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
                  aria-label="Close install guide"
                >
                  <Xmark width={18} height={18} />
                </button>
              </div>
              <ol className="mt-5 space-y-3 text-sm text-[#F4F4F6]/90">
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs text-[#E6D5B8] mt-0.5">01</span>
                  <span className="flex items-center gap-1.5 flex-wrap">
                    Tap the <ShareIos width={16} height={16} className="inline text-[#E6D5B8]" /> <strong>Share</strong> button in Safari.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs text-[#E6D5B8] mt-0.5">02</span>
                  <span>Scroll down and select <strong>Add to Home Screen</strong>.</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs text-[#E6D5B8] mt-0.5">03</span>
                  <span>Tap <strong>Add</strong> to launch ad-free in standalone mode.</span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-6 w-full py-2.5 rounded-lg bg-[#1A1A20] border border-white/10 text-sm font-medium text-[#F4F4F6] hover:bg-white/10 transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
