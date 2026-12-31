import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CloudUpload, Copy, Download, ShareAndroid, Xmark } from 'iconoir-react';
import { AmbientLevels, Playlist, Track } from '../types/music';
import { buildCapsuleUrl } from '../lib/capsule';
import { exportPlaylistAsM3u, triggerFileDownload } from '../lib/playlistImport';
import { publishPlaylistToCloud } from '../lib/cloudService';
import { isQuotaError, isSchemaMissingError } from '../lib/supabase';

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  /** Either share a playlist capsule OR a direct URL (like a Hear Together room). */
  directUrl?: string;
  playlist?: Playlist;
  playlistTracks?: Track[];
  ambientLevels?: AmbientLevels;
  isSignedIn?: boolean;
  onSignIn?: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function QRShareModal({
  open,
  onClose,
  title,
  subtitle,
  directUrl,
  playlist,
  playlistTracks = [],
  ambientLevels,
  isSignedIn,
  onSignIn,
  onNotify,
}: Props) {
  const [mode, setMode] = useState<'capsule' | 'cloud'>('capsule');
  const [cloudUrl, setCloudUrl] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [qrSvg, setQrSvg] = useState<string>('');

  const capsuleUrl =
    directUrl ??
    (playlist && ambientLevels
      ? buildCapsuleUrl(playlist, playlistTracks, ambientLevels)
      : window.location.href);

  const activeUrl = mode === 'cloud' && cloudUrl ? cloudUrl : capsuleUrl;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    QRCode.toString(activeUrl, {
      type: 'svg',
      margin: 1,
      width: 220,
      color: {
        dark: '#0A0A0C',
        light: '#F4F4F6',
      },
    })
      .then((svg) => {
        if (!cancelled) setQrSvg(svg);
      })
      .catch(() => {
        if (!cancelled) setQrSvg('');
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeUrl]);

  useEffect(() => {
    if (!open) {
      setMode('capsule');
      setCloudUrl(null);
    }
  }, [open]);

  if (!open) return null;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(activeUrl);
      onNotify('Link copied to clipboard.');
    } catch {
      onNotify('Unable to copy automatically — select the URL manually.');
    }
  };

  const nativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title,
          text: `Listen on the hymn lab — ${title}`,
          url: activeUrl,
        });
      } catch {
        // user cancelled share
      }
    } else {
      await copyLink();
    }
  };

  const handlePublishCloud = async () => {
    if (!playlist || !ambientLevels) return;
    if (!isSignedIn && onSignIn) {
      try {
        await onSignIn();
      } catch {
        onNotify('Sign-in cancelled. You can still share using the Zero-DB QR Capsule.');
        return;
      }
    }
    setPublishing(true);
    try {
      const id = await publishPlaylistToCloud(playlist, playlistTracks, ambientLevels);
      const url = `${window.location.origin}/app?playlist=${id}`;
      setCloudUrl(url);
      setMode('cloud');
      onNotify('Published cloud link (Supabase free tier).');
    } catch (err) {
      if (isSchemaMissingError(err)) {
        onNotify('Run supabase_schema.sql in your Supabase SQL Editor first.');
      } else if (isQuotaError(err)) {
        onNotify('Free cloud limit reached. Use the Zero-DB QR Capsule instead!');
      } else {
        onNotify('Could not publish cloud link. Zero-DB QR Capsule still works offline.');
      }
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/75 backdrop-blur-sm md:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl md:rounded-2xl bg-[#121216] border border-white/10 p-5 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:pb-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full bg-white/15 mx-auto mb-4 md:hidden" />

        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-[#F4F4F6] truncate">{title}</h2>
            <p className="mt-0.5 text-xs text-[#9494A0]">
              {subtitle || 'Scan to open immediately in the hymn lab'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#9494A0] hover:text-[#F4F4F6] hover:bg-white/5 cursor-pointer"
            aria-label="Close share dialog"
          >
            <Xmark width={20} height={20} />
          </button>
        </div>

        {/* Mode toggle for playlist sharing */}
        {playlist && !directUrl && (
          <div className="mt-4 grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0A0A0C] border border-white/6">
            <button
              type="button"
              onClick={() => setMode('capsule')}
              className={`py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                mode === 'capsule' ? 'bg-[#1A1A20] text-[#F4F4F6]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
              }`}
            >
              Zero-DB Capsule
            </button>
            <button
              type="button"
              disabled={publishing}
              onClick={() => {
                if (cloudUrl) setMode('cloud');
                else handlePublishCloud();
              }}
              className={`py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                mode === 'cloud' ? 'bg-[#1A1A20] text-[#F4F4F6]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
              }`}
            >
              <CloudUpload width={13} height={13} />
              {publishing ? 'Publishing…' : cloudUrl ? 'Cloud Link' : 'Publish Cloud'}
            </button>
          </div>
        )}

        {/* Inline SVG QR code generated 100% locally ($0 API cost) */}
        <div className="mt-5 flex flex-col items-center">
          <div className="p-3.5 rounded-2xl bg-[#F4F4F6]">
            {qrSvg ? (
              <div
                className="w-48 h-48 [&>svg]:w-full [&>svg]:h-full"
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
            ) : (
              <div className="w-48 h-48 flex items-center justify-center text-xs text-[#0A0A0C]">
                Generating QR…
              </div>
            )}
          </div>
          <p className="mt-3 text-[11px] text-[#9494A0] text-center max-w-xs">
            {directUrl
              ? 'Anyone scanning this QR joins the room immediately.'
              : mode === 'capsule'
                ? 'Playlist and ambient mixer levels live right inside the link — 0 cloud reads or writes forever.'
                : 'Cloud link stores compact metadata only on Supabase free tier.'}
          </p>
        </div>

        {/* URL readout */}
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-[#0A0A0C] border border-white/10 px-3 py-2">
          <input
            type="text"
            readOnly
            value={activeUrl}
            aria-label="Share URL"
            className="flex-1 bg-transparent text-xs font-mono text-[#9494A0] focus:outline-none truncate"
          />
          <button
            type="button"
            onClick={copyLink}
            className="p-1.5 rounded-md text-[#E6D5B8] hover:bg-white/5 cursor-pointer"
            aria-label="Copy link"
          >
            <Copy width={15} height={15} />
          </button>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={nativeShare}
            className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] transition-colors cursor-pointer"
          >
            <ShareAndroid width={15} height={15} />
            Share Link
          </button>
          {playlist && (
            <button
              type="button"
              onClick={() => {
                const m3u = exportPlaylistAsM3u(playlist, playlistTracks);
                triggerFileDownload(`${playlist.title.toLowerCase().replace(/\s+/g, '-')}.m3u8`, m3u, 'audio/x-mpegurl');
                onNotify('Exported M3U8 playlist.');
              }}
              className="px-4 py-2.5 rounded-lg bg-[#1A1A20] border border-white/10 text-xs font-medium text-[#F4F4F6] hover:bg-white/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download width={14} height={14} />
              M3U8
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
