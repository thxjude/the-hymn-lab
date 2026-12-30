import React from 'react';
import { Refresh } from 'iconoir-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Application boundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0A0A0C] text-[#F4F4F6] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#121216] border border-white/10 p-6 text-center">
            <img
              src="/logo-mark.png"
              alt="the hymn lab"
              className="w-12 h-12 mx-auto mb-4 opacity-80 object-contain"
            />
            <h2 className="text-xl font-semibold">Something interrupted playback</h2>
            <p className="mt-2 text-sm text-[#9494A0] leading-relaxed">
              Your local audio vault and saved playlists remain safe on this device.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-sm font-medium hover:bg-[#f0e3cb] transition-colors cursor-pointer"
            >
              <Refresh width={16} height={16} strokeWidth={1.7} />
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
